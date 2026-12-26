import React, { useState, useEffect, useRef, useMemo, useId, useCallback } from 'react';
import { DocumentProject } from '@/types/document';
import {
  generateTypstFiles,
  extractBinaryAssetManifest,
  getTemplateFileName,
} from '@/core/transpiler/typstGenerator';
import { getTemplateCapabilities } from '@/core/templates/templateCapabilities';
import { resolveProjectUniverseAssets } from '@/core/universe/universeResolver';
import { exportToBibtex, getOrderedReferences } from '@/core/transpiler/abntLinter';
import { collectProjectAssetReferences } from '@/core/collaboration/yjsDocument';
import { hydrateProjectAssets } from '@/core/storage/db';
import {
  cancelActiveRender,
  compileToVector,
  getVectorPagesInfo,
  renderVectorToCanvases,
  type PageDimension,
} from '@/core/typst/typstClient';
import {
  computeAdaptivePixelPerPt,
  computeVisibleRenderWindow,
  createCanvasVramLruBudget,
} from '@/core/typst/previewViewportHelpers';
import {
  findAnchorAtPdfPoint,
  findAnchorForTarget,
  formatPageSyncChipLabel,
  getPrimaryAnchorForPage,
  resolveSyncAnchorToNavigation,
  type PdfJumpTarget,
  type SyncAnchor,
  type SyncNavigationTarget,
} from '@/core/typst/syncAnchors';
import { scrollBehavior } from '@/core/motion';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import type { FriendlyDiagnostic } from '@/core/typst/diagnostics';
import { PaneWindowControls } from '@/components/ui/PaneWindowControls';
import {
  ArrowUpLeft,
  Eye,
  FileCode,
  Check,
  Copy,
  Link2,
  Loader2,
  AlertTriangle,
  ZoomIn,
  ZoomOut,
  FileText,
  Moon,
  Sun,
  PanelRightClose,
  FolderArchive,
  Code2,
  Terminal,
  Download,
} from 'lucide-react';

interface PdfPageCanvasProps {
  pageIndex: number;
  canvasRefs: React.MutableRefObject<Map<number, HTMLCanvasElement>>;
  onUnmountCanvas: (pageIndex: number) => void;
}

/**
 * Isola o ciclo de vida do `<canvas>` usando `useRef` estável + `useEffect`,
 * impedindo que re-renders do `PdfPreview` disparem `oldRef(null)` e apaguem o buffer.
 */
const PdfPageCanvas = React.memo<PdfPageCanvasProps>(
  ({ pageIndex, canvasRefs, onUnmountCanvas }) => {
    const localCanvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
      const el = localCanvasRef.current;
      if (!el) return;
      const map = canvasRefs.current;
      map.set(pageIndex, el);
      return () => {
        el.width = 0;
        el.height = 0;
        map.delete(pageIndex);
        onUnmountCanvas(pageIndex);
      };
    }, [pageIndex, canvasRefs, onUnmountCanvas]);

    return <canvas ref={localCanvasRef} className="w-full h-full block" />;
  },
);
PdfPageCanvas.displayName = 'PdfPageCanvas';

interface PdfPreviewProps {
  widthPx?: number;
  isFullWidth?: boolean;
  isCompact?: boolean;
  project: DocumentProject;
  showCode: boolean;
  onToggleCode?: () => void;
  onMinimize?: () => void;
  /** Deixa só este painel visível (desktop). */
  onMaximize?: () => void;
  /** Volta a exibir todos os painéis (quando este está maximizado). */
  onRestoreLayout?: () => void;
  /** Este é o único painel visível. */
  isMaximized?: boolean;
  onDownloadPdf?: () => void;
  isExportingPdf?: boolean;
  onDownloadDocx?: () => void;
  isExportingDocx?: boolean;
  onExportProjectZip?: () => void;
  onExportTypst?: () => void;
  isExportingProject?: boolean;
  onCompiledPagesChange?: (pageCount: number) => void;
  /** Solicitação externa para rolar e destacar um bloco ou seção no PDF. */
  jumpTarget?: PdfJumpTarget | null;
  /** Quando ativo, o PDF acompanha automaticamente o bloco/seção em edição. */
  autoSyncEnabled?: boolean;
  onToggleAutoSync?: () => void;
  /** Navega do PDF de volta para o bloco, seção da Sidebar ou configuração correspondente. */
  onNavigateToEditor?: (target: SyncNavigationTarget) => void;
}

export const PdfPreview = React.memo<PdfPreviewProps>(({
  widthPx = 500,
  isFullWidth = false,
  isCompact = false,
  project,
  showCode,
  onToggleCode,
  onMinimize,
  onMaximize,
  onRestoreLayout,
  isMaximized = false,
  onDownloadPdf,
  isExportingPdf = false,
  onDownloadDocx,
  isExportingDocx = false,
  onExportProjectZip,
  onExportTypst,
  isExportingProject = false,
  onCompiledPagesChange,
  jumpTarget = null,
  autoSyncEnabled = false,
  onToggleAutoSync,
  onNavigateToEditor,
}) => {
  const onCompiledPagesChangeRef = useRef(onCompiledPagesChange);
  useEffect(() => {
    onCompiledPagesChangeRef.current = onCompiledPagesChange;
  }, [onCompiledPagesChange]);
  const [copied, setCopied] = useState(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const exportMenuId = useId();
  const hasExtraExports = Boolean(onDownloadDocx || onExportProjectZip || onExportTypst);

  // Fecha o menu de exportação ao clicar fora ou com Esc
  useEffect(() => {
    if (!isExportMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setIsExportMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsExportMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExportMenuOpen]);
  const [codeTab, setCodeTab] = useState<'main' | 'abnt' | 'bibtex'>('main');
  const [isCompiling, setIsCompiling] = useState(true);
  const [isInitialized, setIsInitialized] = useState(false);
  const isInitializedRef = useRef(false);
  const [compileTimeMs, setCompileTimeMs] = useState<number | null>(null);
  const [pages, setPages] = useState<PageDimension[]>([]);
  const [syncAnchors, setSyncAnchors] = useState<SyncAnchor[]>([]);
  const [activeHighlight, setActiveHighlight] = useState<{
    pageIndex: number;
    yRatio: number;
    label: string;
  } | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const lastHandledJumpNonceRef = useRef<number>(0);
  const [diagnostics, setDiagnostics] = useState<FriendlyDiagnostic[]>([]);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(100);
  const [nightPaper, setNightPaper] = useState<boolean>(false);

  const [artifactId, setArtifactId] = useState<number | null>(null);
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([0]));
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pageContainerRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const renderedPageKeysRef = useRef<Map<number, string>>(new Map());
  const activeWindowRef = useRef<Set<number>>(new Set([0]));
  const vramBudget = useMemo(() => createCanvasVramLruBudget(), []);
  const latestCompileId = useRef(0);
  const universeAssetsCacheRef = useRef<
    Map<string, { extraFiles?: Record<string, string>; packageArchives?: Record<string, Uint8Array> }>
  >(new Map());
  const sentUniverseArchivesRef = useRef<Set<string>>(new Set());

  const capabilities = useMemo(() => getTemplateCapabilities(project), [project]);
  const templateFileName = useMemo(
    () => getTemplateFileName(capabilities.effectiveType),
    [capabilities.effectiveType],
  );

  // Debounce da geração de código apenas quando a aba "Código Typst" estiver ativa
  const debouncedProjectForCode = useDebouncedValue(project, 250, `${project.id}:${showCode}`);

  // Computa typstFiles e bibtexCode somente quando a aba de código estiver ativa
  const typstFilesForCode = useMemo(() => {
    if (!showCode) return null;
    return generateTypstFiles(debouncedProjectForCode);
  }, [showCode, debouncedProjectForCode]);

  const bibtexCode = useMemo(() => {
    if (!showCode) return '';
    if (debouncedProjectForCode.references.length === 0) {
      return '// Nenhuma referência cadastrada ainda no projeto.';
    }
    const ordered = getOrderedReferences(
      debouncedProjectForCode.references,
      debouncedProjectForCode.templateConfig?.referenceOrdering ?? 'alphabetical',
      debouncedProjectForCode.blocks,
    );
    return exportToBibtex(ordered);
  }, [
    showCode,
    debouncedProjectForCode.references,
    debouncedProjectForCode.templateConfig?.referenceOrdering,
    debouncedProjectForCode.blocks,
  ]);

  const getCurrentCode = () => {
    if (codeTab === 'bibtex') return bibtexCode;
    if (!typstFilesForCode) return '';
    if (codeTab === 'abnt') return typstFilesForCode[templateFileName] || typstFilesForCode['abnt.typ'];
    return typstFilesForCode['main.typ'];
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(getCurrentCode());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Debounce da compilação quando o projeto muda (primeira compilação dispara rápido)
  const latestProjectRef = useRef(project);
  useEffect(() => {
    latestProjectRef.current = project;
  }, [project]);

  useEffect(() => {
    const activeProject = latestProjectRef.current;
    const currentId = ++latestCompileId.current;
    const debounceMs = isInitializedRef.current ? 300 : 50;
    const timer = setTimeout(async () => {
      setIsCompiling(true);
      setRuntimeError(null);

      try {
        let extraFiles: Record<string, string> | undefined = undefined;
        let packageArchives: Record<string, Uint8Array> | undefined = undefined;
        if (capabilities.effectiveType === 'universe_custom') {
          const pkgId =
            activeProject.templateConfig?.universePackage || '@preview/charged-ieee:0.1.4';
          let pkgAssets = universeAssetsCacheRef.current.get(pkgId);
          if (!pkgAssets) {
            pkgAssets = await resolveProjectUniverseAssets(pkgId);
            universeAssetsCacheRef.current.set(pkgId, pkgAssets);
          }
          extraFiles = pkgAssets.extraFiles;
          // O Worker já mantém archiveCache em memória após o primeiro envio do pacote
          if (pkgAssets.packageArchives && !sentUniverseArchivesRef.current.has(pkgId)) {
            packageArchives = pkgAssets.packageArchives;
            sentUniverseArchivesRef.current.add(pkgId);
          }
        }

        // Garante que ponteiros `redija-asset:<hash>` do formato ativo sejam resolvidos antes da compilação
        const compileTarget =
          collectProjectAssetReferences(activeProject, { scope: 'active' }).length > 0
            ? await hydrateProjectAssets(activeProject, { scope: 'active' })
            : activeProject;
        if (currentId !== latestCompileId.current) return;

        const files = generateTypstFiles(compileTarget, extraFiles, { includeSyncAnchors: true });
        const binaryAssetManifest = extractBinaryAssetManifest(compileTarget);
        const result = await compileToVector(
          files,
          binaryAssetManifest,
          {
            fontFamily: compileTarget.templateConfig?.fontFamily ?? 'serif',
            customFontFamily: compileTarget.templateConfig?.customFontFamily,
          },
          packageArchives,
          { keepArtifactInWorker: true, extractSyncAnchors: true },
        );

        if (currentId !== latestCompileId.current || result.superseded) return;

        setDiagnostics(result.diagnostics);
        setCompileTimeMs(result.compileTimeMs);

        if (result.error) {
          setRuntimeError(result.error);
          setIsCompiling(false);
          return;
        }

        if (typeof result.artifactId === 'number') {
          const pageInfos = result.pages || (await getVectorPagesInfo(result.artifactId));
          if (currentId !== latestCompileId.current) return;
          setArtifactId(result.artifactId);
          setPages(pageInfos);
          if (Array.isArray(result.syncAnchors)) {
            setSyncAnchors(result.syncAnchors);
          }
          onCompiledPagesChangeRef.current?.(pageInfos.length);
          isInitializedRef.current = true;
          setIsInitialized(true);
        }
      } catch (err) {
        if (currentId !== latestCompileId.current) return;
        setRuntimeError(err instanceof Error ? err.message : String(err));
      } finally {
        if (currentId === latestCompileId.current) {
          setIsCompiling(false);
        }
      }
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [
    project.id,
    project.templateType,
    project.institutionalTemplateSlug,
    project.metadata,
    project.blocks,
    project.references,
    project.templateConfig,
    project.formats,
    capabilities.effectiveType,
  ]);

  const basePageWidthPx = isFullWidth || isCompact
    ? Math.min(680, typeof window !== 'undefined' ? Math.max(260, window.innerWidth - 48) : 680)
    : Math.max(260, widthPx - 64);
  const scaledWidthPx = Math.round((basePageWidthPx * zoom) / 100);
  const debouncedScaledWidthPx = useDebouncedValue(scaledWidthPx, 150);
  const devicePixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const renderPixelPerPt = useMemo(
    () => computeAdaptivePixelPerPt(pages[0], debouncedScaledWidthPx, devicePixelRatio),
    [pages, debouncedScaledWidthPx, devicePixelRatio],
  );

  const { mountedIndices: activeWindowIndices, priorityOrder } = useMemo(
    () => computeVisibleRenderWindow(pages.length, visiblePages, 3),
    [pages.length, visiblePages],
  );

  useEffect(() => {
    activeWindowRef.current = activeWindowIndices;
  }, [activeWindowIndices]);

  const handleUnmountCanvas = useCallback(
    (pageIndex: number) => {
      renderedPageKeysRef.current.delete(pageIndex);
      vramBudget.remove(pageIndex);
    },
    [vramBudget],
  );

  // Cancela rasterização apenas ao desmontar o preview ou alternar para "Código Typst"
  useEffect(() => {
    if (showCode) {
      cancelActiveRender();
    }
    return () => {
      cancelActiveRender();
    };
  }, [showCode]);

  // Observa quais páginas estão visíveis no container de scroll para priorizar rasterização e proteger LRU
  useEffect(() => {
    if (
      showCode ||
      !isInitialized ||
      pages.length === 0 ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }
    const root = scrollContainerRef.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        setVisiblePages((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const entry of entries) {
            const rawIdx = (entry.target as HTMLElement).dataset.pageIndex;
            const idx = rawIdx !== undefined ? Number.parseInt(rawIdx, 10) : Number.NaN;
            if (!Number.isInteger(idx)) continue;
            if (entry.isIntersecting) {
              if (!next.has(idx)) {
                next.add(idx);
                changed = true;
              }
            } else if (next.has(idx)) {
              next.delete(idx);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      {
        root,
        rootMargin: '800px 0px',
        threshold: 0.01,
      },
    );

    for (const el of pageContainerRefs.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
    };
  }, [pages.length, showCode, isInitialized]);

  // Renderiza sob demanda apenas páginas visíveis + overscan (stale-while-revalidate + despejo LRU sob demanda).
  // Não chama cancelActiveRender() no cleanup de priorityOrder para não abortar a página visível durante o scroll.
  useEffect(() => {
    if (artifactId === null || pages.length === 0 || showCode) {
      return;
    }

    const renderKey = `${artifactId}:${renderPixelPerPt}`;
    const missingIndices = priorityOrder.filter(
      (idx) => renderedPageKeysRef.current.get(idx) !== renderKey,
    );
    if (missingIndices.length === 0) return;

    let cancelled = false;
    renderVectorToCanvases(
      artifactId,
      (pageIndex) => {
        if (cancelled) return null;
        return canvasRefs.current.get(pageIndex) ?? null;
      },
      renderPixelPerPt,
      '#ffffff',
      missingIndices,
      (pageIndex, drawnWidthPx, drawnHeightPx) => {
        if (cancelled) return;
        renderedPageKeysRef.current.set(pageIndex, renderKey);
        const evicted = vramBudget.touch(
          pageIndex,
          drawnWidthPx,
          drawnHeightPx,
          activeWindowRef.current,
        );
        for (const evictedIdx of evicted) {
          const evictedCanvas = canvasRefs.current.get(evictedIdx);
          if (evictedCanvas) {
            evictedCanvas.width = 0;
            evictedCanvas.height = 0;
          }
          renderedPageKeysRef.current.delete(evictedIdx);
        }
      },
    ).catch((err) => {
      if (!cancelled) {
        setRuntimeError(err instanceof Error ? err.message : String(err));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [artifactId, pages.length, showCode, renderPixelPerPt, priorityOrder, vramBudget]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const flashHighlight = useCallback(
    (pageIndex: number, yRatio: number, label: string, durationMs = 2200) => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      setActiveHighlight({
        pageIndex,
        yRatio: Math.max(0.03, Math.min(0.92, yRatio)),
        label,
      });
      highlightTimerRef.current = window.setTimeout(() => {
        setActiveHighlight(null);
        highlightTimerRef.current = null;
      }, durationMs);
    },
    [],
  );

  // Salto Texto / Sidebar -> PDF (com destaque visual suave na região correspondente)
  useEffect(() => {
    if (!jumpTarget || showCode || pages.length === 0 || syncAnchors.length === 0) return;
    if (jumpTarget.nonce <= lastHandledJumpNonceRef.current) return;

    const anchor = findAnchorForTarget(
      syncAnchors,
      jumpTarget.kind,
      jumpTarget.id,
      jumpTarget.fallbackSectionIds,
    );
    if (!anchor) return;

    lastHandledJumpNonceRef.current = jumpTarget.nonce;
    const pageIndex = Math.max(0, Math.min(pages.length - 1, anchor.page - 1));
    const pageInfo = pages[pageIndex];
    const yRatio =
      pageInfo && pageInfo.height > 0 ? Math.max(0, Math.min(1, anchor.y / pageInfo.height)) : 0.15;

    const scrollContainer = scrollContainerRef.current;
    const pageWrapper = pageContainerRefs.current.get(pageIndex);
    if (scrollContainer && pageWrapper) {
      const containerRect = scrollContainer.getBoundingClientRect();
      const pageRect = pageWrapper.getBoundingClientRect();
      const pageTopInScroll = pageRect.top - containerRect.top + scrollContainer.scrollTop;
      const targetOffsetInPage = pageRect.height * yRatio;
      const desiredTop = Math.max(
        0,
        pageTopInScroll + targetOffsetInPage - scrollContainer.clientHeight * 0.35,
      );
      scrollContainer.scrollTo({
        top: desiredTop,
        behavior: scrollBehavior(),
      });
    } else if (pageWrapper) {
      pageWrapper.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
    }

    flashHighlight(pageIndex, yRatio, anchor.label);
  }, [jumpTarget, showCode, pages, syncAnchors, flashHighlight]);

  const handlePageDoubleClick = useCallback(
    (pageIndex: number, page: PageDimension, event: React.MouseEvent<HTMLDivElement>) => {
      if (!onNavigateToEditor || syncAnchors.length === 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.height <= 0) return;
      const yRatio = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      const yPt = yRatio * page.height;
      const anchor = findAnchorAtPdfPoint(syncAnchors, pageIndex + 1, yPt);
      if (!anchor) return;
      const target = resolveSyncAnchorToNavigation(anchor);
      if (!target) return;
      flashHighlight(pageIndex, yRatio, anchor.label, 900);
      onNavigateToEditor(target);
    },
    [onNavigateToEditor, syncAnchors, flashHighlight],
  );

  const handlePageChipClick = useCallback(
    (anchor: SyncAnchor) => {
      if (!onNavigateToEditor) return;
      const target = resolveSyncAnchorToNavigation(anchor);
      if (!target) return;
      onNavigateToEditor(target);
    },
    [onNavigateToEditor],
  );

  return (
    <aside
      aria-label="Prévia do PDF"
      style={isFullWidth || isCompact ? undefined : { width: `${widthPx}px` }}
      className={`@container ${
        isFullWidth || isCompact ? 'flex-1 w-full min-w-0' : 'shrink-0'
      } border-l border-slate-200 bg-slate-100 flex flex-col h-full overflow-hidden`}
    >
      {/* Top Bar do Preview: quebra em duas linhas em vez de cortar botões */}
      <div className="min-h-10 shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-slate-600">
        <div className="flex items-center gap-1.5 overflow-hidden min-w-0">
          {showCode ? (
            <div className="flex items-center gap-1.5 font-medium text-slate-900">
              <FileCode className="w-3.5 h-3.5 text-brand-700 shrink-0" />
              <span>Código Typst</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 truncate">
              <Eye className="w-3.5 h-3.5 text-brand-700 shrink-0" />
              <span className="font-medium truncate">Prévia PDF</span>
              {isCompiling ? (
                <span className="inline-flex items-center gap-1 text-xs text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {isInitialized ? 'Compilando...' : 'Carregando...'}
                </span>
              ) : (
                compileTimeMs !== null && (
                  <span className="text-xs text-slate-500 shrink-0 hidden sm:inline">
                    • {pages.length} pág ({compileTimeMs}ms)
                  </span>
                )
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1 min-w-0">
          {!showCode && (
            <>
              {onToggleAutoSync && !isCompact && (
                <button
                  type="button"
                  onClick={onToggleAutoSync}
                  aria-pressed={autoSyncEnabled}
                  aria-label="Acompanhar edição automaticamente"
                  className={`touch-target flex items-center justify-center p-1.5 rounded-md border transition-colors ${
                    autoSyncEnabled
                      ? 'bg-brand-50 text-brand-700 border-brand-300'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                  title={
                    autoSyncEnabled
                      ? 'Sincronização automática ativa (o PDF acompanha o bloco ou seção em edição)'
                      : 'Ativar sincronização automática (acompanhar o bloco/seção em edição no PDF)'
                  }
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setNightPaper(!nightPaper)}
                aria-pressed={nightPaper}
                aria-label="Papel noturno"
                className={`touch-target flex items-center justify-center p-1.5 rounded-md border transition-colors ${
                  nightPaper
                    ? 'bg-slate-800 text-amber-300 border-slate-700'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
                title={nightPaper ? 'Voltar para o papel claro' : 'Papel noturno (folha escura para ler à noite)'}
              >
                {nightPaper ? (
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Moon className="w-3.5 h-3.5" />
                )}
              </button>

              <div className="flex items-center gap-0.5" role="group" aria-label="Zoom da prévia">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(70, z - 15))}
                  disabled={zoom <= 70}
                  className="touch-target flex items-center justify-center p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded disabled:opacity-40"
                  title="Diminuir zoom"
                  aria-label="Diminuir zoom"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs font-mono text-slate-600 w-9 text-center" aria-live="polite">
                  {zoom}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(145, z + 15))}
                  disabled={zoom >= 145}
                  className="touch-target flex items-center justify-center p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded disabled:opacity-40"
                  title="Aumentar zoom"
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}

          {/* Botão de Alternar entre Ver PDF e Ver Código */}
          {onToggleCode && (
            <button
              type="button"
              onClick={onToggleCode}
              aria-label={showCode ? 'Ver PDF' : 'Ver Typst (código gerado)'}
              className={`touch-target flex items-center justify-center gap-1 rounded-md text-xs font-medium border transition-colors ${
                showCode
                  ? 'px-2 py-1 bg-brand-50 border-brand-300 text-brand-800 font-semibold'
                  : 'p-1.5 bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
              title={showCode ? 'Retornar para a visualização do PDF diagramado' : 'Ver o código Typst gerado'}
            >
              {showCode ? (
                <Eye className="w-3.5 h-3.5 text-brand-700" />
              ) : (
                <Code2 className="w-3.5 h-3.5 text-slate-500" />
              )}
              {/* No código, "Ver PDF" fica escrito: é o caminho de volta */}
              {showCode && <span>Ver PDF</span>}
            </button>
          )}

          {/* Baixar: só o ícone (ação principal da barra, em destaque). Com outros formatos,
              abre o menu com PDF, projeto completo e código Typst; sem eles, baixa o PDF direto. */}
          {onDownloadPdf && (
            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={hasExtraExports ? () => setIsExportMenuOpen((open) => !open) : onDownloadPdf}
                disabled={!hasExtraExports && isExportingPdf}
                aria-label={hasExtraExports ? 'Baixar trabalho' : 'Baixar PDF'}
                aria-expanded={hasExtraExports ? isExportMenuOpen : undefined}
                aria-controls={hasExtraExports ? exportMenuId : undefined}
                title={hasExtraExports ? 'Baixar: PDF, Word (.docx), projeto completo ou código Typst' : 'Baixar o PDF'}
                className="touch-target flex items-center justify-center p-1.5 rounded-md border border-transparent bg-brand-700 hover:bg-brand-800 disabled:opacity-60 text-white shadow-xs transition-colors"
              >
                {isExportingPdf || isExportingDocx || isExportingProject ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
              </button>

              {isExportMenuOpen && (
                <div
                  id={exportMenuId}
                  className="absolute right-0 top-full mt-1.5 w-64 z-40 rounded-xl border border-slate-200 bg-white shadow-xl py-1.5 text-sm animate-in fade-in zoom-in-95 duration-100"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setIsExportMenuOpen(false);
                      onDownloadPdf();
                    }}
                    disabled={isExportingPdf}
                    className="touch-target w-full flex items-start gap-2 px-3 py-2 text-left hover:bg-slate-50 disabled:opacity-60"
                  >
                    {isExportingPdf ? (
                      <Loader2 className="w-4 h-4 mt-0.5 animate-spin text-brand-700" />
                    ) : (
                      <FileText className="w-4 h-4 mt-0.5 text-brand-700" />
                    )}
                    <span>
                      <span className="block font-medium text-slate-800">PDF (.pdf)</span>
                      <span className="block text-xs text-slate-500">Documento final nas normas, pronto para entregar</span>
                    </span>
                  </button>
                  {onDownloadDocx && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsExportMenuOpen(false);
                        onDownloadDocx();
                      }}
                      disabled={isExportingDocx}
                      className="touch-target w-full flex items-start gap-2 px-3 py-2 text-left hover:bg-slate-50 disabled:opacity-60"
                    >
                      {isExportingDocx ? (
                        <Loader2 className="w-4 h-4 mt-0.5 animate-spin text-brand-700" />
                      ) : (
                        <FileText className="w-4 h-4 mt-0.5 text-blue-700" />
                      )}
                      <span>
                        <span className="block font-medium text-slate-800">Baixar .docx (Word)</span>
                        <span className="block text-xs text-slate-500">
                          Documento editável nas medidas da norma para Word e LibreOffice
                        </span>
                      </span>
                    </button>
                  )}
                  {onExportProjectZip && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsExportMenuOpen(false);
                        onExportProjectZip();
                      }}
                      disabled={isExportingProject}
                      className="touch-target w-full flex items-start gap-2 px-3 py-2 text-left hover:bg-slate-50 disabled:opacity-60"
                    >
                      {isExportingProject ? (
                        <Loader2 className="w-4 h-4 mt-0.5 animate-spin text-brand-700" />
                      ) : (
                        <FolderArchive className="w-4 h-4 mt-0.5 text-brand-700" />
                      )}
                      <span>
                        <span className="block font-medium text-slate-800">Projeto completo (.zip)</span>
                        <span className="block text-xs text-slate-500">
                          Imagens, fontes e arquivos .typ para VS Code ou Typst CLI
                        </span>
                      </span>
                    </button>
                  )}
                  {onExportTypst && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsExportMenuOpen(false);
                        onExportTypst();
                      }}
                      className="touch-target w-full flex items-start gap-2 px-3 py-2 text-left hover:bg-slate-50"
                    >
                      <FileCode className="w-4 h-4 mt-0.5 text-slate-500" />
                      <span>
                        <span className="block font-medium text-slate-800">Código Typst (.typ)</span>
                        <span className="block text-xs text-slate-500">Arquivo único gerado pelo editor</span>
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <PaneWindowControls
            label="PDF"
            isMaximized={isMaximized}
            onMaximize={onMaximize}
            onRestore={onRestoreLayout}
            onMinimize={onMinimize}
            minimizeIcon={<PanelRightClose className="w-4 h-4" />}
          />
        </div>
      </div>

      {/* Painel de Diagnósticos / Erros */}
      {(diagnostics.length > 0 || runtimeError) && (
        <div
          role="alert"
          className="bg-red-50 border-b border-red-200 px-4 py-2.5 text-xs text-red-800 space-y-1 shrink-0"
        >
          <div className="flex items-center justify-between gap-2 font-semibold text-red-900">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
              <span>Atenção na compilação do documento</span>
            </span>
            {pages.length > 0 && (
              <span className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                Prévia desatualizada
              </span>
            )}
          </div>
          {runtimeError && <p className="text-xs text-red-700">{runtimeError}</p>}
          {diagnostics.map((d, idx) => (
            <div key={idx} className="text-xs text-red-700">
              <span className="font-medium">{d.location}:</span> {d.message}
            </div>
          ))}
        </div>
      )}

      {/* Conteúdo: Código ou Páginas A4 Reais Renderizadas pelo Typst */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto p-6 pb-16 flex flex-col items-center gap-6"
      >
        {showCode ? (
          <div className="w-full flex flex-col gap-3 max-w-4xl">
            {/* Banner Informativo sobre Liberdade e Portabilidade */}
            <div className="bg-brand-50 border border-brand-200 rounded-xl p-3 text-xs text-brand-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2">
                <Terminal className="w-4 h-4 text-brand-700 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-brand-900">Código-fonte Typst editável</p>
                  <p className="text-xs text-brand-800 leading-snug">
                    Você pode baixar o projeto completo com imagens, modelo e referências (.bib) para editar em outros editores ou compilar localmente.
                  </p>
                </div>
              </div>

              {onExportProjectZip && (
                <button
                  type="button"
                  onClick={onExportProjectZip}
                  disabled={isExportingProject}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 disabled:opacity-60 text-white font-semibold text-xs shadow-xs shrink-0 transition-colors"
                >
                  {isExportingProject ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderArchive className="w-3.5 h-3.5" />
                  )}
                  <span>Baixar Projeto (.zip)</span>
                </button>
              )}
            </div>

            {/* Abas de Navegação entre Arquivos do Projeto */}
            <div className="flex items-center justify-between gap-2 border-b border-slate-300 pb-1">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCodeTab('main')}
                  className={`px-3 py-1 text-xs font-semibold rounded-t-md transition-colors ${
                    codeTab === 'main'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                  }`}
                >
                  main.typ
                </button>
                <button
                  type="button"
                  onClick={() => setCodeTab('abnt')}
                  className={`px-3 py-1 text-xs font-semibold rounded-t-md transition-colors ${
                    codeTab === 'abnt'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                  }`}
                >
                  {templateFileName} (Modelo)
                </button>
                <button
                  type="button"
                  onClick={() => setCodeTab('bibtex')}
                  className={`px-3 py-1 text-xs font-semibold rounded-t-md transition-colors ${
                    codeTab === 'bibtex'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                  }`}
                >
                  referencias.bib
                </button>
              </div>

              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200 rounded transition-colors"
                title="Copiar código do arquivo ativo"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-brand-700" />
                    <span className="text-brand-700 font-semibold">Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar Arquivo</span>
                  </>
                )}
              </button>
            </div>

            {/* Visualizador do Código */}
            <div className="w-full bg-slate-900 text-slate-100 p-4 rounded-xl font-mono text-xs overflow-x-auto shadow-xl leading-relaxed select-text border border-slate-800">
              <pre>{getCurrentCode()}</pre>
            </div>
          </div>
        ) : !isInitialized && isCompiling ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500">
            <Loader2 className="w-8 h-8 text-brand-700 animate-spin mb-3" />
            <p className="text-sm font-medium text-slate-700">Preparando prévia do PDF...</p>
          </div>
        ) : (
          pages.map((page, index) => {
            const aspectRatio = page.height / page.width;
            const pageHeightPx = Math.round(scaledWidthPx * aspectRatio);
            const primaryAnchor = getPrimaryAnchorForPage(syncAnchors, index + 1);
            const isHighlighted = activeHighlight?.pageIndex === index;

            return (
              <div
                key={index}
                data-page-index={index}
                ref={(el) => {
                  if (el) {
                    pageContainerRefs.current.set(index, el);
                  } else {
                    pageContainerRefs.current.delete(index);
                  }
                }}
                className="flex flex-col items-center gap-1.5"
              >
                <div
                  onDoubleClick={(e) => handlePageDoubleClick(index, page, e)}
                  title={
                    onNavigateToEditor && syncAnchors.length > 0
                      ? 'Clique duas vezes em qualquer trecho para editar no texto ou estrutura'
                      : undefined
                  }
                  className={`relative bg-white rounded-sm shadow-md border border-slate-200 overflow-hidden transition-colors ${
                    nightPaper ? 'pdf-paper-night' : ''
                  } ${onNavigateToEditor && syncAnchors.length > 0 ? 'cursor-pointer' : ''}`}
                  style={{
                    width: `${scaledWidthPx}px`,
                    height: `${pageHeightPx}px`,
                  }}
                >
                  <PdfPageCanvas
                    pageIndex={index}
                    canvasRefs={canvasRefs}
                    onUnmountCanvas={handleUnmountCanvas}
                  />
                  {isHighlighted && activeHighlight && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 z-10 border-y border-brand-500/70 bg-brand-500/15 transition-opacity duration-300 animate-pulse"
                      style={{
                        top: `calc(${(activeHighlight.yRatio * 100).toFixed(2)}% - 14px)`,
                        height: '32px',
                      }}
                    >
                      <span className="absolute left-0 top-0 bottom-0 w-1 bg-brand-600" />
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <FileText className="w-3 h-3" aria-hidden="true" />
                    <span>
                      Página {index + 1} de {pages.length}
                    </span>
                  </span>
                  {onNavigateToEditor && primaryAnchor && (
                    <button
                      type="button"
                      onClick={() => handlePageChipClick(primaryAnchor)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 bg-white hover:bg-brand-50 hover:border-brand-300 text-slate-600 hover:text-brand-800 transition-colors shadow-2xs"
                      title={`Ir para "${primaryAnchor.label}" na edição (ou clique duas vezes na página)`}
                    >
                      <ArrowUpLeft className="w-3 h-3 text-brand-700 shrink-0" />
                      <span className="max-w-[180px] truncate">
                        {formatPageSyncChipLabel(primaryAnchor)}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
});
PdfPreview.displayName = 'PdfPreview';
