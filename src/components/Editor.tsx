import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Y from 'yjs';
import {
  AcademicReference,
  Block,
  BlockType,
  CitationFormat,
  DocumentMetadata,
  DocumentProject,
  PresentationAspectRatio,
  PresentationTheme,
  ProjectFormat,
  ProjectTemplateType,
  ReferenceOrdering,
  SubImageItem,
} from '@/types/document';
import { getReferenceIndexMap } from '@/core/transpiler/abntLinter';
import { CollaboratorPresence } from '@/core/collaboration/yjsCollabProvider';
import {
  calculateProjectImageBytes,
  dismissProjectMediaAdvisory,
  evaluateFileMediaAdvisory,
  evaluateProjectMediaAdvisories,
  formatBytes,
  getBlockImages,
  getDataUrlByteSize,
  isProjectMediaAdvisoryDismissed,
  MAX_IMAGES_PER_BLOCK,
  validateMultipleImageUploadsForProject,
} from '@/core/storage/imageQuota';
import { readImageDimensions } from '@/core/storage/imageOptimizer';
import {
  optimizeImageForPrintOffThread,
  optimizeProjectImagesBatch,
  type BatchImageOptimizationItem,
  type BatchOptimizationProgress,
} from '@/core/storage/imageOptimizerClient';
import {
  blobToDataUrl,
  dataUrlToBlob,
  getProjectAssetBlobs,
  getProjectAssetByteSizes,
} from '@/core/storage/db';
import { isAssetReference } from '@/core/collaboration/yjsDocument';
import { copyVisualBlockToPresentation } from '@/core/transpiler/slideGenerator';
import {
  AlertTriangle,
  ArrowUpRight,
  FileEdit,
  FileText,
  Image as ImageIcon,
  Info,
  LayoutTemplate,
  Loader2,
  Mic,
  Minus,
  Palette,
  Plus,
  Presentation,
  RefreshCw,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { PaneWindowControls } from '@/components/ui/PaneWindowControls';
import { useVoiceDictation } from '@/hooks/useVoiceDictation';
import {
  DictationAiSetupModal,
  DictationErrorModal,
  DictationFormalizeModal,
  DictationPrivacyModal,
  DictationUnsupportedModal,
} from './dictation/DictationModals';
import { AiOnboardingModal } from '@/components/ai/AiOnboardingModal';
import { toast } from '@/components/ui/toastStore';
import { isAiReadyToUse, loadAiSettings } from '@/core/ai/aiSettingsStore';
import {
  SlashCommandType,
  computeSectionNumbers,
  createDefaultMetaForType,
  reorderBlocks,
  shouldSkipContentUpdate,
} from './editor/blockHelpers';
import { SourceFigurePickerModal } from './editor/SourceFigurePickerModal';
import { EditorBlockRow } from './editor/EditorBlockRow';
import type {
  FileImageAdvisoryEntry,
  ImageOptimizationFeedback,
} from './editor/blocks/ImageBlockItem';

interface EditorProps {
  projectId?: string;
  blocks: Block[];
  metadata?: DocumentMetadata;
  references: AcademicReference[];
  templateType?: ProjectTemplateType;
  presentationTheme?: PresentationTheme;
  presentationAspectRatio?: PresentationAspectRatio;
  sourceProject?: DocumentProject | null;
  sourceProjectName?: string;
  /** Projeto suporta alternar entre Trabalho | Defesa | Pôster no mesmo projeto. */
  supportsUnifiedFormats?: boolean;
  activeFormat?: ProjectFormat;
  hasDefenseVariant?: boolean;
  hasPosterVariant?: boolean;
  onSwitchFormat?: (format: ProjectFormat) => void;
  onGenerateFormatVariant?: (
    format: 'defense' | 'poster',
    mode: 'from_work' | 'blank',
    options?: { overwrite?: boolean },
  ) => void;
  citationStyle?: 'uppercase' | 'titlecase';
  citationFormat?: CitationFormat;
  referenceOrdering?: ReferenceOrdering;
  isFullWidth?: boolean;
  isCompact?: boolean;
  activeCollaborators?: CollaboratorPresence[];
  /** Documento Yjs ativo para edição colaborativa em tempo real no mesmo parágrafo. */
  collabYDoc?: Y.Doc | null;
  /** Modo somente leitura (convidado com permissão `canEdit === false`). */
  readOnly?: boolean;
  /** Callback para duplicar um trabalho somente leitura na conta do usuário. */
  onMakeCopy?: () => void;
  onOpenReferenceModal?: () => void;
  onChangeBlocks: (blocks: Block[]) => void;
  onChangePresentationSettings?: (settings: {
    presentationTheme?: PresentationTheme;
    presentationAspectRatio?: PresentationAspectRatio;
  }) => void;
  onOpenSourceProject?: (sourceProject: DocumentProject) => void;
  onFocusBlock?: (blockId: string) => void;
  onLocateBlockInPdf?: (blockId: string) => void;
  onMinimize?: () => void;
  /** Deixa só este painel visível (desktop). */
  onMaximize?: () => void;
  /** Volta a exibir todos os painéis (quando este está maximizado). */
  onRestoreLayout?: () => void;
  /** Este é o único painel visível. */
  isMaximized?: boolean;
}

export const Editor = React.memo<EditorProps>(({
  projectId,
  blocks,
  metadata,
  references,
  templateType,
  presentationTheme = 'institucional',
  presentationAspectRatio = '16:9',
  sourceProject = null,
  sourceProjectName,
  supportsUnifiedFormats = false,
  activeFormat = 'work',
  hasDefenseVariant = false,
  hasPosterVariant = false,
  onSwitchFormat,
  onGenerateFormatVariant,
  citationStyle = 'titlecase',
  citationFormat,
  referenceOrdering = 'alphabetical',
  isFullWidth = false,
  isCompact = false,
  activeCollaborators = [],
  collabYDoc = null,
  readOnly = false,
  onMakeCopy,
  onOpenReferenceModal,
  onChangeBlocks,
  onChangePresentationSettings,
  onOpenSourceProject,
  onFocusBlock,
  onLocateBlockInPdf,
  onMinimize,
  onMaximize,
  onRestoreLayout,
  isMaximized = false,
}) => {
  const [activeMenuBlockId, setActiveMenuBlockId] = useState<string | null>(null);
  const [menuSearch, setMenuSearch] = useState('');
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [citationTriggerByBlock, setCitationTriggerByBlock] = useState<Record<string, number>>({});
  const [draggedBlockId, setDraggedBlockId] = useState<string | null>(null);
  const [dragOverBlockId, setDragOverBlockId] = useState<string | null>(null);
  const [imageErrorByBlock, setImageErrorByBlock] = useState<Record<string, string | null>>({});
  const [fileAdvisoriesByBlock, setFileAdvisoriesByBlock] = useState<
    Record<string, FileImageAdvisoryEntry[]>
  >({});
  const [optimizingImageByBlock, setOptimizingImageByBlock] = useState<
    Record<string, string | null>
  >({});
  const [optimizationFeedbackByBlock, setOptimizationFeedbackByBlock] = useState<
    Record<string, ImageOptimizationFeedback | null>
  >({});
  const [dismissedProjectAdvisoryKeys, setDismissedProjectAdvisoryKeys] = useState<
    Record<string, boolean>
  >({});
  const [assetByteSizesByHash, setAssetByteSizesByHash] = useState<Record<string, number>>({});
  const [batchOptProgress, setBatchOptProgress] = useState<BatchOptimizationProgress | null>(null);
  const [moveAnnouncement, setMoveAnnouncement] = useState('');
  const [isSourceFigurePickerOpen, setIsSourceFigurePickerOpen] = useState(false);

  const isPresentation = templateType === 'presentation';
  const isPoster = templateType === 'poster';
  const isVariantEmpty =
    supportsUnifiedFormats &&
    ((activeFormat === 'defense' && !hasDefenseVariant) ||
      (activeFormat === 'poster' && !hasPosterVariant));
  const slideCount = useMemo(
    () => (isPresentation ? blocks.filter((b) => b.type === 'h1').length : 0),
    [isPresentation, blocks],
  );
  const dictation = useVoiceDictation();
  const [isAiOnboardingOpen, setIsAiOnboardingOpen] = useState(false);

  const refIndexMapBlocks = referenceOrdering === 'citation_order' ? blocks : undefined;
  const prevRefIndexMapRef = useRef<Map<string, number>>(new Map());
  const refIndexMap = useMemo(() => {
    const next = getReferenceIndexMap(references, referenceOrdering, refIndexMapBlocks);
    const prev = prevRefIndexMapRef.current;
    if (prev.size === next.size) {
      let same = true;
      for (const [k, v] of next.entries()) {
        if (prev.get(k) !== v) {
          same = false;
          break;
        }
      }
      if (same) return prev;
    }
    prevRefIndexMapRef.current = next;
    return next;
  }, [references, referenceOrdering, refIndexMapBlocks]);
  const hasAnyImageBlock = useMemo(() => blocks.some((b) => b.type === 'image'), [blocks]);
  const referencedAssetHashes = useMemo(() => {
    const hashes = new Set<string>();
    if (metadata?.institutionLogoDataUrl && isAssetReference(metadata.institutionLogoDataUrl)) {
      hashes.add(metadata.institutionLogoDataUrl);
    }
    if (
      metadata?.coverBackgroundImageDataUrl &&
      isAssetReference(metadata.coverBackgroundImageDataUrl)
    ) {
      hashes.add(metadata.coverBackgroundImageDataUrl);
    }
    for (const block of blocks) {
      if (block.type !== 'image') continue;
      for (const item of getBlockImages(block)) {
        if (isAssetReference(item.dataUrl)) {
          hashes.add(item.dataUrl);
        }
      }
    }
    return Array.from(hashes);
  }, [blocks, metadata?.institutionLogoDataUrl, metadata?.coverBackgroundImageDataUrl]);

  useEffect(() => {
    const missing = referencedAssetHashes.filter((hash) => assetByteSizesByHash[hash] === undefined);
    if (missing.length === 0) return;
    let cancelled = false;
    void getProjectAssetByteSizes(missing).then((sizes) => {
      if (cancelled || Object.keys(sizes).length === 0) return;
      setAssetByteSizesByHash((prev) => ({ ...prev, ...sizes }));
    });
    return () => {
      cancelled = true;
    };
  }, [referencedAssetHashes, assetByteSizesByHash]);

  const totalProjectImageBytes = useMemo(() => {
    if (
      !hasAnyImageBlock &&
      !metadata?.institutionLogoDataUrl &&
      !metadata?.coverBackgroundImageDataUrl
    ) {
      return 0;
    }
    let total = 0;
    if (metadata?.institutionLogoDataUrl) {
      total += isAssetReference(metadata.institutionLogoDataUrl)
        ? (assetByteSizesByHash[metadata.institutionLogoDataUrl] ?? 0)
        : getDataUrlByteSize(metadata.institutionLogoDataUrl);
    }
    if (metadata?.coverBackgroundImageDataUrl) {
      total += isAssetReference(metadata.coverBackgroundImageDataUrl)
        ? (assetByteSizesByHash[metadata.coverBackgroundImageDataUrl] ?? 0)
        : getDataUrlByteSize(metadata.coverBackgroundImageDataUrl);
    }
    for (const block of blocks) {
      if (block.type !== 'image') continue;
      for (const item of getBlockImages(block)) {
        total += isAssetReference(item.dataUrl)
          ? (assetByteSizesByHash[item.dataUrl] ?? 0)
          : getDataUrlByteSize(item.dataUrl);
      }
    }
    return total;
  }, [
    hasAnyImageBlock,
    blocks,
    metadata?.institutionLogoDataUrl,
    metadata?.coverBackgroundImageDataUrl,
    assetByteSizesByHash,
  ]);

  const effectiveProjectId = projectId || 'local-project';
  const projectMediaAdvisories = useMemo(() => {
    if (
      !hasAnyImageBlock &&
      !metadata?.institutionLogoDataUrl &&
      !metadata?.coverBackgroundImageDataUrl
    ) {
      return [];
    }
    return evaluateProjectMediaAdvisories(
      {
        id: effectiveProjectId,
        blocks,
        metadata: metadata ?? ({} as DocumentMetadata),
      } as DocumentProject,
      { totalBytesOverride: totalProjectImageBytes },
    );
  }, [effectiveProjectId, hasAnyImageBlock, blocks, metadata, totalProjectImageBytes]);

  const visibleProjectMediaAdvisories = useMemo(
    () =>
      projectMediaAdvisories.filter((adv) => {
        const key = `${effectiveProjectId}:${adv.id}`;
        if (dismissedProjectAdvisoryKeys[key]) return false;
        return !isProjectMediaAdvisoryDismissed(effectiveProjectId, adv.id);
      }),
    [projectMediaAdvisories, effectiveProjectId, dismissedProjectAdvisoryKeys],
  );

  const handleDismissProjectAdvisory = useCallback(
    (advisoryId: string) => {
      dismissProjectMediaAdvisory(effectiveProjectId, advisoryId);
      setDismissedProjectAdvisoryKeys((prev) => ({
        ...prev,
        [`${effectiveProjectId}:${advisoryId}`]: true,
      }));
    },
    [effectiveProjectId],
  );

  const sectionNumbers = useMemo(() => computeSectionNumbers(blocks), [blocks]);
  const collabByBlockId = useMemo(() => {
    const map = new Map<string, CollaboratorPresence>();
    for (const collab of activeCollaborators) {
      if (collab.activeBlockId) map.set(collab.activeBlockId, collab);
    }
    return map;
  }, [activeCollaborators]);

  // Refs para manter callbacks de bloco referencialmente estáveis e permitir React.memo efetivo
  const blocksRef = useRef(blocks);
  const metadataRef = useRef(metadata);
  const readOnlyRef = useRef(readOnly);
  const isPresentationRef = useRef(isPresentation);
  const onChangeBlocksRef = useRef(onChangeBlocks);
  const onFocusBlockRef = useRef(onFocusBlock);
  const draggedBlockIdRef = useRef(draggedBlockId);
  const dictationRequestRef = useRef(dictation.requestStartDictation);
  const assetByteSizesByHashRef = useRef(assetByteSizesByHash);
  const batchOptAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    blocksRef.current = blocks;
    metadataRef.current = metadata;
    readOnlyRef.current = readOnly;
    isPresentationRef.current = isPresentation;
    onChangeBlocksRef.current = onChangeBlocks;
    onFocusBlockRef.current = onFocusBlock;
    draggedBlockIdRef.current = draggedBlockId;
    dictationRequestRef.current = dictation.requestStartDictation;
    assetByteSizesByHashRef.current = assetByteSizesByHash;
  }, [
    blocks,
    metadata,
    readOnly,
    isPresentation,
    onChangeBlocks,
    onFocusBlock,
    draggedBlockId,
    dictation.requestStartDictation,
    assetByteSizesByHash,
  ]);

  useEffect(() => {
    return () => {
      batchOptAbortRef.current?.abort();
      batchOptAbortRef.current = null;
    };
  }, []);

  const updateBlockContent = useCallback((id: string, content: string) => {
    if (readOnlyRef.current) return;
    const currentBlocks = blocksRef.current;
    const current = currentBlocks.find((b) => b.id === id);
    if (!current || shouldSkipContentUpdate(current.content, content)) return;
    onChangeBlocksRef.current(currentBlocks.map((b) => (b.id === id ? { ...b, content } : b)));
  }, []);

  const updateBlockMeta = useCallback((id: string, meta: NonNullable<Block['meta']>) => {
    if (readOnlyRef.current) return;
    const currentBlocks = blocksRef.current;
    const current = currentBlocks.find((b) => b.id === id);
    if (current && JSON.stringify(current.meta) === JSON.stringify({ ...current.meta, ...meta })) {
      return;
    }
    onChangeBlocksRef.current(
      currentBlocks.map((b) => (b.id === id ? { ...b, meta: { ...b.meta, ...meta } } : b)),
    );
  }, []);

  const addBlock = useCallback((afterId: string, type: BlockType = 'paragraph') => {
    if (readOnlyRef.current) return;
    const newId = crypto.randomUUID();
    const newBlock: Block = {
      id: newId,
      type,
      content: '',
      meta: createDefaultMetaForType(type),
    };

    const currentBlocks = blocksRef.current;
    const index = currentBlocks.findIndex((b) => b.id === afterId);
    if (index === -1) {
      onChangeBlocksRef.current([...currentBlocks, newBlock]);
    } else {
      const next = [...currentBlocks];
      next.splice(index + 1, 0, newBlock);
      onChangeBlocksRef.current(next);
    }
    setActiveMenuBlockId(null);
    setMenuSearch('');
    setFocusedBlockId(newId);
  }, []);

  const addParagraphBelow = useCallback(
    (afterId: string) => {
      addBlock(afterId, isPresentationRef.current ? 'bullet' : 'paragraph');
    },
    [addBlock],
  );

  const addBelowDefault = useCallback(
    (afterId: string) => {
      addBlock(afterId);
    },
    [addBlock],
  );

  const splitBlock = useCallback(
    (id: string, beforeHtml: string, afterHtml: string, nextType: BlockType = 'paragraph') => {
      if (readOnlyRef.current) return;
      const currentBlocks = blocksRef.current;
      const index = currentBlocks.findIndex((b) => b.id === id);
      if (index === -1) return;
      const newId = crypto.randomUUID();
      const newBlock: Block = {
        id: newId,
        type: nextType,
        content: afterHtml,
        meta: createDefaultMetaForType(nextType),
      };
      const next = [...currentBlocks];
      next[index] = { ...next[index], content: beforeHtml };
      next.splice(index + 1, 0, newBlock);
      onChangeBlocksRef.current(next);
      setActiveMenuBlockId(null);
      setMenuSearch('');
      setFocusedBlockId(newId);
    },
    [],
  );

  const mergeBlockWithPrevious = useCallback((id: string, remainingHtml: string) => {
    if (readOnlyRef.current) return;
    const currentBlocks = blocksRef.current;
    const index = currentBlocks.findIndex((b) => b.id === id);
    if (index <= 0) return;
    const prev = currentBlocks[index - 1];
    const mergeableTypes: BlockType[] = ['paragraph', 'bullet', 'numbered', 'quote_long'];
    if (!mergeableTypes.includes(prev.type)) return;

    const stripOuterP = (html: string) =>
      html.trim().replace(/^<p>/i, '').replace(/<\/p>$/i, '');
    const leftInner = stripOuterP(prev.content || '');
    const rightInner = stripOuterP(remainingHtml || '');
    const combined =
      leftInner && rightInner
        ? `<p>${leftInner}${rightInner}</p>`
        : leftInner
          ? `<p>${leftInner}</p>`
          : rightInner
            ? `<p>${rightInner}</p>`
            : '';

    const next = currentBlocks
      .map((b, i) => (i === index - 1 ? { ...b, content: combined } : b))
      .filter((b) => b.id !== id);
    onChangeBlocksRef.current(next);
    setFocusedBlockId(prev.id);
  }, []);

  const navigateAdjacentBlock = useCallback((id: string, direction: 'up' | 'down') => {
    const currentBlocks = blocksRef.current;
    const index = currentBlocks.findIndex((b) => b.id === id);
    if (index === -1) return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    const target = currentBlocks[targetIndex];
    if (!target) return;
    setFocusedBlockId(target.id);
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-block-id="${target.id}"]`);
      const focusable = row?.querySelector<HTMLElement>(
        '.ProseMirror, textarea, input[type="text"]',
      );
      focusable?.focus();
    });
  }, []);

  const addNewSlide = () => {
    const titleId = crypto.randomUUID();
    const bulletId = crypto.randomUUID();
    const nextSlideNumber = slideCount + 1;
    const newSlideTitle: Block = {
      id: titleId,
      type: 'h1',
      content: `Novo Slide ${nextSlideNumber}`,
    };
    const newSlideBullet: Block = {
      id: bulletId,
      type: 'bullet',
      content: 'Tópico principal deste slide.',
    };
    onChangeBlocks([...blocks, newSlideTitle, newSlideBullet]);
    setFocusedBlockId(titleId);
  };

  const handleInsertVisualFromSource = (sourceBlock: Block) => {
    const insertAfterId = focusedBlockId || blocks[blocks.length - 1]?.id;
    const result = copyVisualBlockToPresentation(
      { blocks, metadata: metadata ?? ({} as DocumentMetadata) },
      sourceBlock,
      insertAfterId,
    );
    if (!result.ok || result.error) {
      toast.error(result.error || 'Não foi possível inserir a figura neste slide.');
      return;
    }

    onChangeBlocks(result.updatedBlocks);
    setFocusedBlockId(result.clonedBlock.id);
  };

  const removeBlock = useCallback((id: string) => {
    const currentBlocks = blocksRef.current;
    if (currentBlocks.length <= 1) return;
    const index = currentBlocks.findIndex((b) => b.id === id);
    const next = currentBlocks.filter((b) => b.id !== id);
    onChangeBlocksRef.current(next);
    if (index > 0) {
      setFocusedBlockId(next[index - 1].id);
    }
  }, []);

  /** Move um bloco uma posição para cima (-1) ou para baixo (+1), mantendo o foco nele. */
  const moveBlock = useCallback((id: string, direction: -1 | 1) => {
    const currentBlocks = blocksRef.current;
    const index = currentBlocks.findIndex((b) => b.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= currentBlocks.length) return;
    const next = [...currentBlocks];
    [next[index], next[target]] = [next[target], next[index]];
    onChangeBlocksRef.current(next);
    setActiveMenuBlockId(null);
    setMoveAnnouncement(`Bloco movido para a posição ${target + 1} de ${currentBlocks.length}.`);
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-block-id="${id}"]`);
      if (!row) return;
      row.scrollIntoView({ block: 'nearest' });
      if (!row.contains(document.activeElement)) {
        row
          .querySelector<HTMLElement>(
            '[contenteditable="true"], textarea, input:not([type="file"])',
          )
          ?.focus();
      }
    });
  }, []);

  const moveBlockUp = useCallback((id: string) => moveBlock(id, -1), [moveBlock]);
  const moveBlockDown = useCallback((id: string) => moveBlock(id, 1), [moveBlock]);

  const changeBlockType = useCallback((id: string, type: BlockType) => {
    onChangeBlocksRef.current(
      blocksRef.current.map((b) =>
        b.id === id
          ? {
            ...b,
            type,
            meta: createDefaultMetaForType(type) ?? b.meta,
          }
          : b,
      ),
    );
    setActiveMenuBlockId(null);
    setMenuSearch('');
    setFocusedBlockId(id);
  }, []);

  const handleSelectSlashOption = useCallback(
    (id: string, type: SlashCommandType) => {
      setActiveMenuBlockId(null);
      setMenuSearch('');
      if (type === 'action_ai') {
        void loadAiSettings().then((settings) => {
          if (!isAiReadyToUse(settings)) {
            setIsAiOnboardingOpen(true);
          } else {
            toast.info(
              'Selecione um trecho do texto (até 3.000 caracteres) e clique em "IA" na barra flutuante para reescrever.',
            );
          }
        });
        return;
      }
      if (type === 'action_cite') {
        onChangeBlocksRef.current(
          blocksRef.current.map((b) => (b.id === id ? { ...b, type: 'paragraph' } : b)),
        );
        setCitationTriggerByBlock((prev) => ({
          ...prev,
          [id]: (prev[id] ?? 0) + 1,
        }));
        setFocusedBlockId(id);
        return;
      }
      if (type === 'action_dictate') {
        onChangeBlocksRef.current(
          blocksRef.current.map((b) => (b.id === id ? { ...b, type: 'paragraph' } : b)),
        );
        setFocusedBlockId(id);
        dictationRequestRef.current(id);
        return;
      }
      changeBlockType(id, type);
    },
    [changeBlockType],
  );

  const handleUploadImages = useCallback(
    (blockId: string, files: File[], replaceIndex?: number) => {
      const currentBlocks = blocksRef.current;
      const targetBlock = currentBlocks.find((b) => b.id === blockId);
      const existingImages = targetBlock ? getBlockImages(targetBlock) : [];
      const isReplacingSingle =
        typeof replaceIndex === 'number' && replaceIndex >= 0 && replaceIndex < existingImages.length;

      const filesToProcess = isReplacingSingle
        ? files.slice(0, 1)
        : files.slice(0, Math.max(0, MAX_IMAGES_PER_BLOCK - existingImages.length));

      if (filesToProcess.length === 0) {
        setImageErrorByBlock((prev) => ({
          ...prev,
          [blockId]: `Cada bloco de Figura comporta até ${MAX_IMAGES_PER_BLOCK} imagens juntas.`,
        }));
        return;
      }

      const projectBytesWithoutThisBlock = calculateProjectImageBytes(
        currentBlocks,
        metadataRef.current,
        blockId,
      );
      const keptExistingBytes = existingImages.reduce((acc, item, idx) => {
        if (isReplacingSingle && idx === replaceIndex) return acc;
        return acc + getDataUrlByteSize(item.dataUrl);
      }, 0);

      const check = validateMultipleImageUploadsForProject(
        filesToProcess,
        projectBytesWithoutThisBlock + keptExistingBytes,
        isReplacingSingle ? existingImages.length - 1 : existingImages.length,
      );

      if (!check.valid) {
        setImageErrorByBlock((prev) => ({
          ...prev,
          [blockId]: check.error || 'Imagem excede o limite do projeto.',
        }));
        return;
      }

      setImageErrorByBlock((prev) => ({ ...prev, [blockId]: null }));
      setOptimizationFeedbackByBlock((prev) => ({ ...prev, [blockId]: null }));

      Promise.all(
        filesToProcess.map(async (file, fileIdx) => {
          const [dataUrl, dims] = await Promise.all([
            new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === 'string') {
                  resolve(reader.result);
                } else {
                  reject(new Error('Falha ao ler imagem'));
                }
              };
              reader.onerror = () => reject(new Error('Falha ao ler imagem'));
              reader.readAsDataURL(file);
            }),
            readImageDimensions(file).catch(() => null),
          ]);

          const targetId =
            isReplacingSingle && replaceIndex !== undefined && fileIdx === 0
              ? existingImages[replaceIndex].id
              : crypto.randomUUID();

          const advisories = evaluateFileMediaAdvisory({
            byteSize: file.size,
            width: dims?.width,
            height: dims?.height,
            mime: file.type,
          });

          const item: SubImageItem = {
            id: targetId,
            dataUrl,
            mime: file.type,
            label:
              isReplacingSingle && replaceIndex !== undefined && fileIdx === 0
                ? existingImages[replaceIndex].label
                : '',
          };

          const advisoryEntry: FileImageAdvisoryEntry | null =
            advisories.length > 0
              ? {
                  imageId: targetId,
                  byteSize: file.size,
                  width: dims?.width,
                  height: dims?.height,
                  mime: file.type,
                  advisories,
                }
              : null;

          return { item, advisoryEntry };
        }),
      )
        .then((loadedEntries) => {
          const loadedItems = loadedEntries.map((e) => e.item);
          let nextImages: SubImageItem[];
          if (isReplacingSingle && replaceIndex !== undefined) {
            nextImages = existingImages.map((item, idx) =>
              idx === replaceIndex ? loadedItems[0] : item,
            );
          } else {
            nextImages = [...existingImages, ...loadedItems].slice(0, MAX_IMAGES_PER_BLOCK);
          }

          updateBlockMeta(blockId, {
            subImages: nextImages,
            imageDataUrl: undefined,
            imageMime: undefined,
          });

          const newAdvisories = loadedEntries
            .map((e) => e.advisoryEntry)
            .filter((entry): entry is FileImageAdvisoryEntry => entry !== null);

          setFileAdvisoriesByBlock((prev) => {
            const currentList = prev[blockId] ?? [];
            const validIds = new Set(nextImages.map((img) => img.id));
            const replacedIds = new Set(loadedItems.map((img) => img.id));
            const kept = currentList.filter(
              (entry) => validIds.has(entry.imageId) && !replacedIds.has(entry.imageId),
            );
            return {
              ...prev,
              [blockId]: [...kept, ...newAdvisories],
            };
          });
        })
        .catch(() => {
          setImageErrorByBlock((prev) => ({
            ...prev,
            [blockId]: 'Não foi possível carregar uma das imagens selecionadas.',
          }));
        });
    },
    [updateBlockMeta],
  );

  const handleImageUpload = useCallback(
    (blockId: string, file: File) => {
      handleUploadImages(blockId, [file]);
    },
    [handleUploadImages],
  );

  const handleRemoveSubImage = useCallback(
    (blockId: string, removeIndex: number) => {
      const targetBlock = blocksRef.current.find((b) => b.id === blockId);
      if (!targetBlock) return;
      const existingImages = getBlockImages(targetBlock);
      const removedImage = existingImages[removeIndex];
      const nextImages = existingImages.filter((_, idx) => idx !== removeIndex);
      setImageErrorByBlock((prev) => ({ ...prev, [blockId]: null }));
      if (removedImage) {
        setFileAdvisoriesByBlock((prev) => ({
          ...prev,
          [blockId]: (prev[blockId] ?? []).filter((entry) => entry.imageId !== removedImage.id),
        }));
      }
      updateBlockMeta(blockId, {
        subImages: nextImages.length > 0 ? nextImages : undefined,
        imageDataUrl: undefined,
        imageMime: undefined,
      });
    },
    [updateBlockMeta],
  );

  const handleClearImage = useCallback(
    (blockId: string) => {
      setImageErrorByBlock((prev) => ({ ...prev, [blockId]: null }));
      setFileAdvisoriesByBlock((prev) => ({ ...prev, [blockId]: [] }));
      setOptimizationFeedbackByBlock((prev) => ({ ...prev, [blockId]: null }));
      updateBlockMeta(blockId, {
        subImages: undefined,
        imageDataUrl: undefined,
        imageMime: undefined,
      });
    },
    [updateBlockMeta],
  );

  const handleDismissFileAdvisory = useCallback((blockId: string, imageId: string) => {
    setFileAdvisoriesByBlock((prev) => ({
      ...prev,
      [blockId]: (prev[blockId] ?? []).filter((entry) => entry.imageId !== imageId),
    }));
  }, []);

  const handleDismissOptimizationFeedback = useCallback((blockId: string) => {
    setOptimizationFeedbackByBlock((prev) => ({ ...prev, [blockId]: null }));
  }, []);

  const handleOptimizeBlockImage = useCallback(
    async (blockId: string, imageId: string) => {
      if (readOnlyRef.current) return;
      const targetBlock = blocksRef.current.find((b) => b.id === blockId);
      if (!targetBlock) return;
      const existingImages = getBlockImages(targetBlock);
      const targetIndex = existingImages.findIndex((img) => img.id === imageId);
      if (targetIndex === -1) return;

      const targetItem = existingImages[targetIndex];
      setOptimizingImageByBlock((prev) => ({ ...prev, [blockId]: imageId }));

      try {
        let sourceBlob: Blob | null = null;
        if (isAssetReference(targetItem.dataUrl)) {
          const blobs = await getProjectAssetBlobs([targetItem.dataUrl]);
          sourceBlob = blobs[targetItem.dataUrl] ?? null;
        } else {
          sourceBlob = dataUrlToBlob(targetItem.dataUrl).blob;
        }

        if (!sourceBlob) {
          toast.error('Não foi possível localizar os dados da imagem para otimização.');
          return;
        }

        const result = await optimizeImageForPrintOffThread(sourceBlob);

        if (result.wasOptimized) {
          const nextDataUrl = await blobToDataUrl(result.blob, result.mime);
          const latestBlock = blocksRef.current.find((b) => b.id === blockId);
          const latestImages = latestBlock ? getBlockImages(latestBlock) : existingImages;
          const nextImages = latestImages.map((img) =>
            img.id === imageId ? { ...img, dataUrl: nextDataUrl, mime: result.mime } : img,
          );

          updateBlockMeta(blockId, {
            subImages: nextImages,
            imageDataUrl: undefined,
            imageMime: undefined,
          });
        }

        setFileAdvisoriesByBlock((prev) => ({
          ...prev,
          [blockId]: (prev[blockId] ?? []).filter((entry) => entry.imageId !== imageId),
        }));

        setOptimizationFeedbackByBlock((prev) => ({
          ...prev,
          [blockId]: {
            imageId,
            originalBytes: result.originalBytes,
            optimizedBytes: result.optimizedBytes,
            savedBytes: result.savedBytes,
            wasOptimized: result.wasOptimized,
            wasResized: result.wasResized,
            width: result.width,
            height: result.height,
          },
        }));
      } catch {
        toast.error('Não foi possível otimizar a imagem. O arquivo original foi mantido.');
      } finally {
        setOptimizingImageByBlock((prev) => ({ ...prev, [blockId]: null }));
      }
    },
    [updateBlockMeta],
  );

  const handleCancelBatchOptimization = useCallback(() => {
    batchOptAbortRef.current?.abort();
  }, []);

  const handleOptimizeProjectImagesBatch = useCallback(async () => {
    if (readOnlyRef.current || batchOptAbortRef.current) return;

    const MIN_BATCH_CANDIDATE_BYTES = 250 * 1024;
    const items: BatchImageOptimizationItem[] = [];

    for (const block of blocksRef.current) {
      if (block.type !== 'image') continue;
      for (const img of getBlockImages(block)) {
        const estimatedBytes = isAssetReference(img.dataUrl)
          ? (assetByteSizesByHashRef.current[img.dataUrl] ?? null)
          : getDataUrlByteSize(img.dataUrl);

        if (estimatedBytes !== null && estimatedBytes < MIN_BATCH_CANDIDATE_BYTES) {
          continue;
        }

        const capturedDataUrl = img.dataUrl;
        items.push({
          blockId: block.id,
          imageId: img.id,
          loadBlob: async () => {
            if (isAssetReference(capturedDataUrl)) {
              const blobs = await getProjectAssetBlobs([capturedDataUrl]);
              return blobs[capturedDataUrl] ?? null;
            }
            return dataUrlToBlob(capturedDataUrl).blob;
          },
        });
      }
    }

    if (items.length === 0) {
      toast.info('Todas as figuras do projeto já são leves (abaixo de 250 KB).');
      return;
    }

    const controller = new AbortController();
    batchOptAbortRef.current = controller;

    try {
      const summary = await optimizeProjectImagesBatch(items, {
        signal: controller.signal,
        onProgress: (progress) => {
          setBatchOptProgress(progress);
        },
        onItemOptimized: async (item, result) => {
          const nextDataUrl = await blobToDataUrl(result.blob, result.mime);
          const latestBlock = blocksRef.current.find((b) => b.id === item.blockId);
          if (!latestBlock) return;
          const latestImages = getBlockImages(latestBlock);
          const nextImages = latestImages.map((img) =>
            img.id === item.imageId ? { ...img, dataUrl: nextDataUrl, mime: result.mime } : img,
          );
          updateBlockMeta(item.blockId, {
            subImages: nextImages,
            imageDataUrl: undefined,
            imageMime: undefined,
          });
          setFileAdvisoriesByBlock((prev) => ({
            ...prev,
            [item.blockId]: (prev[item.blockId] ?? []).filter(
              (entry) => entry.imageId !== item.imageId,
            ),
          }));
        },
      });

      if (summary.optimizedCount > 0) {
        const figLabel =
          summary.optimizedCount === 1 ? 'figura otimizada' : 'figuras otimizadas';
        if (summary.cancelled) {
          toast.info(
            `Otimização interrompida: ${summary.optimizedCount} ${figLabel} (−${formatBytes(summary.totalSavedBytes)}).`,
          );
        } else {
          toast.success(
            `Otimização concluída: ${summary.optimizedCount} ${figLabel} (−${formatBytes(summary.totalSavedBytes)}).`,
          );
        }
      } else if (!summary.cancelled) {
        toast.info(
          'As figuras do projeto já estão bem compactadas — os arquivos originais foram mantidos.',
        );
      }
    } finally {
      batchOptAbortRef.current = null;
      setBatchOptProgress(null);
    }
  }, [updateBlockMeta]);

  const handleFocusRow = useCallback((blockId: string) => {
    setFocusedBlockId(blockId);
    onFocusBlockRef.current?.(blockId);
  }, []);

  const handleToggleMenu = useCallback((id: string) => {
    setActiveMenuBlockId((prev) => (prev === id ? null : id));
    setMenuSearch('');
  }, []);

  const handleOpenSlashMenu = useCallback((id: string) => {
    setActiveMenuBlockId(id);
    setMenuSearch('');
  }, []);

  const handleCloseMenu = useCallback(() => {
    setActiveMenuBlockId(null);
  }, []);

  const handleTriggerDictation = useCallback((targetId: string) => {
    dictationRequestRef.current(targetId);
  }, []);

  const handleDragStart = useCallback((id: string) => {
    setDraggedBlockId(id);
  }, []);

  const handleDragEnd = useCallback(() => {
    setDraggedBlockId(null);
    setDragOverBlockId(null);
  }, []);

  const handleDragOverBlock = useCallback((blockId: string, e: React.DragEvent<HTMLDivElement>) => {
    const dragged = draggedBlockIdRef.current;
    if (!dragged || dragged === blockId) return;
    e.preventDefault();
    setDragOverBlockId((prev) => (prev === blockId ? prev : blockId));
  }, []);

  const handleDragLeaveBlock = useCallback((blockId: string) => {
    setDragOverBlockId((prev) => (prev === blockId ? null : prev));
  }, []);

  const handleDropOnBlock = useCallback((blockId: string, e: React.DragEvent<HTMLDivElement>) => {
    const dragged = draggedBlockIdRef.current;
    if (!dragged) return;
    e.preventDefault();
    onChangeBlocksRef.current(reorderBlocks(blocksRef.current, dragged, blockId));
    setDraggedBlockId(null);
    setDragOverBlockId(null);
  }, []);

  const dictationControls = (
    <div className="flex items-center gap-1.5 flex-wrap">
      {dictation.isRecording && (
        <span
          role="status"
          aria-live="polite"
          data-testid="dictation-recording-indicator"
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-xs font-semibold"
        >
          <Mic className="w-3.5 h-3.5 text-rose-600 animate-pulse shrink-0" aria-hidden="true" />
          <span>Gravando</span>
        </span>
      )}

      {/* Botão de microfone: só aparece quando o navegador suporta Web Speech API (RDJ-12.1 Cenário 4) */}
      {dictation.isSupported && (
        <button
          type="button"
          onClick={() => dictation.requestStartDictation(focusedBlockId)}
          aria-label={dictation.isRecording ? 'Parar ditado por voz' : 'Ditar texto por voz'}
          aria-pressed={dictation.isRecording}
          title={
            dictation.isRecording
              ? 'Parar ditado por voz (Esc)'
              : 'Ditar texto por voz em português (/ditar)'
          }
          data-testid="editor-dictation-mic-button"
          className={`touch-target inline-flex items-center gap-1 px-2 py-1 rounded-md border text-xs font-medium transition-colors ${
            dictation.isRecording
              ? 'bg-rose-600 border-rose-600 text-white hover:bg-rose-700'
              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
          }`}
        >
          {dictation.isRecording ? (
            <>
              <Square className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
              <span>Parar</span>
            </>
          ) : (
            <>
              <Mic className="w-3.5 h-3.5 text-brand-700 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Ditar</span>
            </>
          )}
        </button>
      )}

      {/* Ação pós-ditado: formalizar trecho ditado com IA (RDJ-12.2) */}
      {!dictation.isRecording && dictation.lastSession && (
        <div className="inline-flex items-center gap-1 rounded-lg bg-brand-50 border border-brand-200 px-2 py-0.5 text-xs">
          <button
            type="button"
            onClick={dictation.handleClickFormalize}
            disabled={dictation.isFormalizing}
            data-testid="dictation-formalize-button"
            className="inline-flex items-center gap-1 font-semibold text-brand-800 hover:text-brand-900 disabled:opacity-60"
            title="Transformar o último trecho ditado em linguagem acadêmica"
          >
            {dictation.isFormalizing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-brand-700" />
            )}
            <span>Formalizar</span>
          </button>
          <button
            type="button"
            onClick={dictation.dismissLastSession}
            aria-label="Dispensar ação de formalizar"
            className="p-0.5 rounded text-slate-400 hover:text-slate-700"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );

  const formatTabs: {
    id: ProjectFormat;
    label: string;
    icon: React.ReactNode;
    hasContent: boolean;
  }[] = [
    {
      id: 'work',
      label: 'Trabalho',
      icon: <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      hasContent: true,
    },
    {
      id: 'defense',
      label: 'Defesa',
      icon: <Presentation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      hasContent: hasDefenseVariant,
    },
    {
      id: 'poster',
      label: 'Pôster',
      icon: <LayoutTemplate className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      hasContent: hasPosterVariant,
    },
  ];

  const handleRegenerateFromWork = (targetFormat: 'defense' | 'poster') => {
    if (!onGenerateFormatVariant || readOnly) return;
    const label = targetFormat === 'defense' ? 'os slides de defesa' : 'o pôster A0';
    const confirmed = window.confirm(
      `Atualizar ${label} a partir do texto atual do Trabalho? As edições feitas manualmente neste formato serão substituídas (você pode desfazer com Ctrl+Z).`,
    );
    if (!confirmed) return;
    onGenerateFormatVariant(targetFormat, 'from_work', { overwrite: true });
  };

  const formatSwitcher =
    supportsUnifiedFormats && onSwitchFormat ? (
      <div
        role="tablist"
        aria-label="Formato do projeto"
        data-testid="editor-format-switcher"
        className="inline-flex items-center gap-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5 border border-slate-200/80 dark:border-slate-700"
      >
        {formatTabs.map((tab) => {
          const isActive = activeFormat === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`format-tab-${tab.id}`}
              onClick={() => onSwitchFormat(tab.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-white dark:bg-slate-900 text-brand-800 dark:text-brand-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.id !== 'work' && tab.hasContent && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-brand-600 dark:bg-brand-400 shrink-0"
                  title={`${tab.label} criado neste projeto`}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    ) : null;

  return (
    <section
      aria-label="Editor de texto"
      className="flex-1 min-w-0 h-full flex flex-col bg-surface"
    >
      {/* Barra do painel: seletor de formato no topo da área do editor, ditado por voz e controles */}
      {!isCompact ? (
        <div className="min-h-10 shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2 min-w-0">
            {formatSwitcher ?? (
              <div className="flex items-center gap-1.5 min-w-0">
                <FileEdit className="w-3.5 h-3.5 text-brand-700 shrink-0" aria-hidden="true" />
                <span className="font-medium truncate">Texto</span>
              </div>
            )}
            {!isVariantEmpty && (
              <span className="text-slate-500 shrink-0 hidden xl:inline">
                • {blocks.length} blocos
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!isVariantEmpty && dictationControls}
            <PaneWindowControls
              label="Texto"
              isMaximized={isMaximized}
              onMaximize={onMaximize}
              onRestore={onRestoreLayout}
              onMinimize={onMinimize}
              minimizeIcon={<Minus className="w-4 h-4" />}
            />
          </div>
        </div>
      ) : (
        (formatSwitcher ||
          (!isVariantEmpty &&
            (dictation.isSupported || dictation.isRecording || Boolean(dictation.lastSession)))) && (
          <div className="min-h-10 shrink-0 border-b border-slate-200 bg-slate-50 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0 overflow-x-auto">{formatSwitcher}</div>
            {!isVariantEmpty && dictationControls}
          </div>
        )
      )}

      <div
        className={`@container flex-1 min-h-0 overflow-y-auto flex justify-center ${isCompact ? 'px-4 py-4' : 'py-8 pl-24 pr-6 @3xl:pl-28 @3xl:pr-14'
          }`}
      >
        <p className="sr-only" role="status" aria-live="polite">
          {moveAnnouncement}
        </p>
        <div
          className={`w-full ${
            isFullWidth || isCompact ? 'max-w-5xl' : 'max-w-2xl'
          } space-y-2 sm:space-y-3 pb-28`}
        >
          {/* Banner de Modo Somente Leitura (RDJ-03.11) */}
          {readOnly && (
            <div
              role="status"
              data-testid="readonly-banner"
              className="mb-4 p-3 rounded-xl border border-amber-200 bg-amber-50/90 dark:bg-amber-950/40 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200"
            >
              <span>
                <strong>Modo somente leitura</strong> — você pode visualizar e exportar o PDF deste
                trabalho, mas não pode editá-lo diretamente.
              </span>
              {onMakeCopy && (
                <button
                  type="button"
                  onClick={onMakeCopy}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold transition-colors shrink-0"
                >
                  Fazer uma cópia editável
                </button>
              )}
            </div>
          )}

          {/* Progresso da otimização local em lote (Web Worker sequencial, cancelável) */}
          {batchOptProgress && (
            <div
              role="status"
              aria-live="polite"
              data-testid="project-batch-optimization-progress"
              className="mb-3 px-3 py-2 rounded-xl border border-brand-200 bg-brand-50/90 dark:bg-brand-950/30 dark:border-brand-800/60 text-xs flex flex-wrap items-center justify-between gap-2 text-brand-950 dark:text-brand-200"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400 animate-spin shrink-0" aria-hidden="true" />
                <span>
                  Otimizando figuras para impressão em segundo plano (
                  <strong>
                    {batchOptProgress.completed}/{batchOptProgress.total}
                  </strong>
                  )
                  {batchOptProgress.totalSavedBytes > 0 && (
                    <>
                      {' '}
                      • economia parcial:{' '}
                      <strong>−{formatBytes(batchOptProgress.totalSavedBytes)}</strong>
                    </>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCancelBatchOptimization}
                data-testid="cancel-batch-optimization-button"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium shrink-0 transition-colors"
              >
                <X className="w-3 h-3" aria-hidden="true" />
                <span>Cancelar</span>
              </button>
            </div>
          )}

          {/* Avisos acumulados de mídia do projeto (contagem / MB totais — não bloqueante) */}
          {visibleProjectMediaAdvisories.length > 0 && (
            <div className="mb-3 space-y-2" data-testid="project-media-advisories">
              {visibleProjectMediaAdvisories.map((advisory, idx) => {
                const isWarning = advisory.severity === 'warning';
                return (
                  <div
                    key={advisory.id}
                    role="status"
                    data-testid={`project-media-advisory-${advisory.id}`}
                    className={`px-3.5 py-2.5 rounded-xl border text-xs flex flex-col gap-2 overflow-hidden ${
                      isWarning
                        ? 'bg-amber-50/90 border-amber-200 text-amber-950 dark:bg-amber-950/30 dark:border-amber-800/60 dark:text-amber-200'
                        : 'bg-sky-50/90 border-sky-200 text-sky-950 dark:bg-sky-950/30 dark:border-sky-800/60 dark:text-sky-200'
                    }`}
                  >
                    <div className="flex justify-between items-center gap-3 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        {isWarning ? (
                          <AlertTriangle
                            className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Info
                            className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="font-semibold">
                          {isWarning ? 'Volume alto de mídia no projeto' : 'Uso de mídia no projeto'}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0 ${
                            isWarning
                              ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100'
                              : 'bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100'
                          }`}
                        >
                          {formatBytes(totalProjectImageBytes)} / 250 MB
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        {idx === 0 && !readOnly && hasAnyImageBlock && !batchOptProgress && (
                          <button
                            type="button"
                            onClick={() => void handleOptimizeProjectImagesBatch()}
                            data-testid="optimize-project-images-batch-button"
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold text-xs transition-colors ${
                              isWarning
                                ? 'bg-amber-700 hover:bg-amber-800 text-white'
                                : 'bg-brand-700 hover:bg-brand-800 text-white'
                            }`}
                            title="Otimizar localmente figuras pesadas deste projeto em segundo plano"
                          >
                            <Sparkles className="w-3 h-3" aria-hidden="true" />
                            <span>Otimizar figuras pesadas</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDismissProjectAdvisory(advisory.id)}
                          data-testid={`dismiss-project-advisory-${advisory.id}`}
                          aria-label="Dispensar aviso de mídia do projeto"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/80 hover:bg-white dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-medium shrink-0 transition-colors"
                        >
                          <span>Dispensar</span>
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <p className="w-full text-slate-700 dark:text-slate-300 leading-relaxed break-words">
                      {advisory.message}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          {/* Estado inicial quando Defesa ou Pôster ainda não foi criado neste projeto */}
          {isVariantEmpty && (activeFormat === 'defense' || activeFormat === 'poster') && (
            <div
              data-testid={`empty-format-${activeFormat}`}
              className="my-6 p-6 sm:p-8 rounded-2xl border border-brand-200/80 dark:border-brand-800/60 bg-gradient-to-br from-brand-50/60 to-white dark:from-brand-950/30 dark:to-slate-900 text-center space-y-4"
            >
              <div className="w-12 h-12 rounded-2xl bg-brand-100 dark:bg-brand-900/60 text-brand-700 dark:text-brand-300 flex items-center justify-center mx-auto">
                {activeFormat === 'defense' ? (
                  <Presentation className="w-6 h-6" />
                ) : (
                  <LayoutTemplate className="w-6 h-6" />
                )}
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {activeFormat === 'defense'
                    ? 'Slides de Defesa deste projeto'
                    : 'Pôster Científico A0 deste projeto'}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {activeFormat === 'defense'
                    ? 'Gere uma apresentação 16:9 com capa, seções, figuras e referências sem criar um projeto separado. Título, autor, instituição e referências continuam sincronizados com o Trabalho.'
                    : 'Gere um pôster científico A0 em 3 colunas com síntese das seções e principais figuras dentro deste mesmo projeto. Metadados e referências continuam sincronizados com o Trabalho.'}
                </p>
              </div>
              {!readOnly && onGenerateFormatVariant && (
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                  <button
                    type="button"
                    data-testid={`generate-${activeFormat}-from-work-button`}
                    onClick={() => onGenerateFormatVariant(activeFormat, 'from_work')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold shadow-sm transition-colors"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {activeFormat === 'defense'
                        ? 'Gerar slides a partir do trabalho'
                        : 'Gerar pôster a partir do trabalho'}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid={`generate-${activeFormat}-blank-button`}
                    onClick={() => onGenerateFormatVariant(activeFormat, 'blank')}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Começar em branco</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Barra Contextual de Apresentação de Defesa (RDJ-09.2, RDJ-09.3, RDJ-09.4, RDJ-09.5) */}
          {isPresentation && !isVariantEmpty && (
            <div className="mb-4 p-3 rounded-xl border border-brand-200 bg-brand-50/60 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-brand-700 text-white text-xs font-bold uppercase tracking-wide shrink-0">
                    <Presentation className="w-3.5 h-3.5" />
                    <span>{slideCount} Slides (+ Capa)</span>
                  </span>
                  {!supportsUnifiedFormats && (sourceProjectName || sourceProject?.name) && (
                    <span
                      data-testid="generated-from-banner"
                      className="text-xs text-brand-900 truncate flex items-center gap-1"
                    >
                      <span>
                        Gerado a partir de{' '}
                        <strong className="font-semibold">
                          {sourceProject?.name || sourceProjectName}
                        </strong>
                      </span>
                      {sourceProject && onOpenSourceProject && (
                        <button
                          type="button"
                          onClick={() => onOpenSourceProject(sourceProject)}
                          className="inline-flex items-center gap-0.5 text-brand-700 hover:underline font-semibold ml-1"
                          title="Abrir trabalho acadêmico de origem"
                        >
                          <span>Abrir origem</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {onChangePresentationSettings && (
                    <>
                      <div className="inline-flex items-center gap-1 bg-white border border-brand-200 rounded-lg px-2 py-1 text-xs">
                        <Palette className="w-3 h-3 text-brand-700 shrink-0" />
                        <select
                          aria-label="Tema dos slides"
                          value={presentationTheme}
                          onChange={(e) =>
                            onChangePresentationSettings({
                              presentationTheme: e.target.value as PresentationTheme,
                            })
                          }
                          className="bg-transparent font-medium text-slate-700 focus:outline-none cursor-pointer"
                        >
                          <option value="institucional">Tema Institucional</option>
                          <option value="sobrio">Tema Sóbrio</option>
                          <option value="dark">Tema Escuro</option>
                        </select>
                      </div>

                      <div className="inline-flex items-center gap-1 bg-white border border-brand-200 rounded-lg px-2 py-1 text-xs">
                        <select
                          aria-label="Proporção dos slides"
                          value={presentationAspectRatio}
                          onChange={(e) =>
                            onChangePresentationSettings({
                              presentationAspectRatio: e.target.value as PresentationAspectRatio,
                            })
                          }
                          className="bg-transparent font-semibold text-slate-700 focus:outline-none cursor-pointer"
                        >
                          <option value="16:9">16:9 (Widescreen)</option>
                          <option value="4:3">4:3 (Tradicional)</option>
                        </select>
                      </div>
                    </>
                  )}

                  {(sourceProject || sourceProjectName) && (
                    <button
                      type="button"
                      onClick={() => setIsSourceFigurePickerOpen(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-brand-300 hover:bg-brand-100 text-brand-800 text-xs font-semibold transition-colors"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-brand-700" />
                      <span>Inserir figura do trabalho</span>
                    </button>
                  )}

                  {supportsUnifiedFormats && !readOnly && onGenerateFormatVariant && (
                    <button
                      type="button"
                      onClick={() => handleRegenerateFromWork('defense')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-medium transition-colors"
                      title="Regerar os slides a partir do texto atual do Trabalho"
                    >
                      <RefreshCw className="w-3 h-3 text-brand-700" />
                      <span>Atualizar do trabalho</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={addNewSlide}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold shadow-xs transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Novo Slide</span>
                  </button>
                </div>
              </div>
              <p className="text-xs text-brand-800">
                Cada título <strong>Slide N (H1)</strong> inicia um novo slide no PDF. Reordene blocos
                arrastando pela lateral ou digite <kbd className="px-1 py-0.5 bg-white border rounded font-mono">/</kbd> para inserir tópicos, figuras, tabelas ou equações.
              </p>
            </div>
          )}

          {/* Barra Contextual de Pôster A0 quando unificado ao projeto */}
          {isPoster && supportsUnifiedFormats && !isVariantEmpty && (
            <div className="mb-4 p-3 rounded-xl border border-brand-200 bg-brand-50/60 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-brand-700 text-white text-xs font-bold uppercase tracking-wide shrink-0">
                  <LayoutTemplate className="w-3.5 h-3.5" />
                  <span>Pôster A0</span>
                </span>
                <span className="text-xs text-brand-900">
                  Vinculado ao Trabalho (título, autores, instituição e referências sincronizados)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {sourceProject && (
                  <button
                    type="button"
                    onClick={() => setIsSourceFigurePickerOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-brand-300 hover:bg-brand-100 text-brand-800 text-xs font-semibold transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-brand-700" />
                    <span>Inserir figura do trabalho</span>
                  </button>
                )}
                {!readOnly && onGenerateFormatVariant && (
                  <button
                    type="button"
                    onClick={() => handleRegenerateFromWork('poster')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-medium transition-colors"
                    title="Regerar o pôster a partir do texto atual do Trabalho"
                  >
                    <RefreshCw className="w-3 h-3 text-brand-700" />
                    <span>Atualizar do trabalho</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Banner de Origem para Pôster A0 gerado em 1 clique (projetos legados avulsos) */}
          {!isPresentation && !supportsUnifiedFormats && (sourceProjectName || sourceProject?.name) && (
            <div
              data-testid="generated-from-banner"
              className="mb-3 px-3 py-2 rounded-xl border border-brand-200 bg-brand-50/50 text-xs text-brand-900 flex items-center justify-between gap-2"
            >
              <span>
                Gerado a partir de{' '}
                <strong className="font-semibold">
                  {sourceProject?.name || sourceProjectName}
                </strong>
              </span>
              {sourceProject && onOpenSourceProject && (
                <button
                  type="button"
                  onClick={() => onOpenSourceProject(sourceProject)}
                  className="inline-flex items-center gap-1 text-brand-700 hover:underline font-semibold"
                >
                  <span>Abrir trabalho de origem</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {blocks.map((block, blockIndex) => (
            <EditorBlockRow
              key={block.id}
              block={block}
              sectionNumber={sectionNumbers[block.id]}
              isPresentation={isPresentation}
              isCompact={isCompact}
              isFocused={focusedBlockId === block.id}
              isMenuOpen={activeMenuBlockId === block.id}
              menuSearch={activeMenuBlockId === block.id ? menuSearch : ''}
              templateType={templateType}
              canDelete={blocks.length > 1}
              canMoveUp={blockIndex > 0}
              canMoveDown={blockIndex < blocks.length - 1}
              isDragged={draggedBlockId === block.id}
              isDragOver={dragOverBlockId === block.id}
              isAnyBlockDragging={Boolean(draggedBlockId)}
              activeCollab={collabByBlockId.get(block.id)}
              collabYDoc={collabYDoc}
              readOnly={readOnly}
              references={references}
              refIndexMap={refIndexMap}
              citationStyle={citationStyle}
              citationFormat={citationFormat}
              openCitationTrigger={citationTriggerByBlock[block.id] ?? 0}
              interimDictationText={
                dictation.isRecording && dictation.recordingBlockId === block.id
                  ? dictation.interimText
                  : ''
              }
              totalProjectImageBytes={totalProjectImageBytes}
              imageError={imageErrorByBlock[block.id]}
              imageFileAdvisories={fileAdvisoriesByBlock[block.id]}
              optimizingImageId={optimizingImageByBlock[block.id]}
              imageOptimizationFeedback={optimizationFeedbackByBlock[block.id]}
              onFocusRow={handleFocusRow}
              onMoveBlock={moveBlock}
              onMoveUp={moveBlockUp}
              onMoveDown={moveBlockDown}
              onAddBelow={addBelowDefault}
              onAddParagraphBelow={addParagraphBelow}
              onAddBlock={addBlock}
              onSplitBlock={splitBlock}
              onMergeWithPrevious={mergeBlockWithPrevious}
              onNavigateBlock={navigateAdjacentBlock}
              onToggleMenu={handleToggleMenu}
              onOpenSlashMenu={handleOpenSlashMenu}
              onChangeMenuSearch={setMenuSearch}
              onCloseMenu={handleCloseMenu}
              onSelectSlashOption={handleSelectSlashOption}
              onRemoveBlock={removeBlock}
              onChangeBlockType={changeBlockType}
              onUpdateContent={updateBlockContent}
              onUpdateMeta={updateBlockMeta}
              onUploadImage={handleImageUpload}
              onUploadImages={handleUploadImages}
              onRemoveSubImage={handleRemoveSubImage}
              onClearImage={handleClearImage}
              onOptimizeImage={handleOptimizeBlockImage}
              onDismissFileAdvisory={handleDismissFileAdvisory}
              onDismissOptimizationFeedback={handleDismissOptimizationFeedback}
              onTriggerDictation={handleTriggerDictation}
              onOpenReferenceModal={onOpenReferenceModal}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragOverBlock={handleDragOverBlock}
              onDragLeaveBlock={handleDragLeaveBlock}
              onDropOnBlock={handleDropOnBlock}
              onLocateInPdf={onLocateBlockInPdf}
            />
          ))}

          {/* Botão para adicionar bloco no final */}
          {!isVariantEmpty && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  addBlock(blocks[blocks.length - 1]?.id ?? '', isPresentation ? 'bullet' : 'paragraph')
                }
                className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-brand-600 py-2 px-3 rounded-md hover:bg-slate-50 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isPresentation ? 'Adicionar tópico ao slide' : 'Adicionar parágrafo'}</span>
              </button>

              {isPresentation && (
                <button
                  type="button"
                  onClick={addNewSlide}
                  className="flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:text-brand-800 py-2 px-3 rounded-md bg-brand-50 hover:bg-brand-100 transition-colors"
                >
                  <Presentation className="w-3.5 h-3.5" />
                  <span>Adicionar Slide</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <SourceFigurePickerModal
        isOpen={isSourceFigurePickerOpen}
        onClose={() => setIsSourceFigurePickerOpen(false)}
        sourceProject={sourceProject ?? null}
        sourceProjectName={sourceProjectName}
        onInsertVisualBlock={handleInsertVisualFromSource}
      />

      <DictationPrivacyModal
        isOpen={dictation.isPrivacyModalOpen}
        onClose={dictation.closePrivacyModal}
        onConfirm={dictation.confirmPrivacyAndStart}
      />
      <DictationUnsupportedModal
        isOpen={dictation.isUnsupportedModalOpen}
        onClose={dictation.closeUnsupportedModal}
      />
      <DictationErrorModal
        error={dictation.dictationError}
        onClose={dictation.clearDictationError}
      />
      <DictationAiSetupModal
        isOpen={dictation.isAiSetupModalOpen}
        existingConfig={dictation.aiConfig}
        onClose={dictation.closeAiSetupModal}
        onSaved={dictation.handleAiConfigSaved}
      />
      <DictationFormalizeModal
        proposal={dictation.formalizeProposal}
        onAccept={dictation.handleAcceptFormalization}
        onReject={dictation.handleRejectFormalization}
      />
      <AiOnboardingModal
        isOpen={isAiOnboardingOpen}
        onClose={() => setIsAiOnboardingOpen(false)}
      />
    </section>
  );
});
Editor.displayName = 'Editor';
