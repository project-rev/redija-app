import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Crop,
  ExternalLink,
  Grid2X2,
  Image as ImageIcon,
  Info,
  Loader2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Block,
  BlockCaptionPosition,
  HorizontalAlign,
  ImageGridLayout,
} from '@/types/document';
import {
  calculateBlockImageBytes,
  formatBytes,
  getBlockImages,
  MAX_IMAGES_PER_BLOCK,
  MAX_PROJECT_IMAGE_BYTES,
  MEDIA_ADVISORY_THRESHOLDS,
  type MediaAdvisory,
} from '@/core/storage/imageQuota';
import { isAssetReference } from '@/core/collaboration/yjsDocument';
import { getCachedAssetObjectUrl, resolveAssetObjectUrl } from '@/core/storage/db';
import { ImageEditorModal } from '../ImageEditorModal';

export interface FileImageAdvisoryEntry {
  imageId: string;
  byteSize: number;
  width?: number;
  height?: number;
  mime?: string;
  advisories: MediaAdvisory[];
}

export interface ImageOptimizationFeedback {
  imageId: string;
  originalBytes: number;
  optimizedBytes: number;
  savedBytes: number;
  wasOptimized: boolean;
  wasResized: boolean;
  width?: number;
  height?: number;
}

interface ResolvedAssetImageProps {
  src: string;
  alt: string;
  className?: string;
}

/**
 * Exibe imagens imediatamente mesmo quando o bloco ainda carrega um ponteiro `redija-asset:<hash>`,
 * resolvendo para `ObjectURL` nativo do `Blob` no IndexedDB sem bloquear a Main Thread com Base64.
 */
const ResolvedAssetImage: React.FC<ResolvedAssetImageProps> = ({ src, alt, className }) => {
  const isRef = isAssetReference(src);
  const immediateSrc = isRef ? (getCachedAssetObjectUrl(src) ?? null) : src;
  const [asyncResolved, setAsyncResolved] = useState<{ key: string; url: string } | null>(null);

  useEffect(() => {
    if (!isRef || immediateSrc) return;
    let cancelled = false;
    void resolveAssetObjectUrl(src).then((url) => {
      if (!cancelled && url) {
        setAsyncResolved({ key: src, url });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [src, isRef, immediateSrc]);

  const effectiveSrc = immediateSrc ?? (asyncResolved?.key === src ? asyncResolved.url : null);
  if (!effectiveSrc) {
    return (
      <div
        className="w-full h-36 rounded bg-slate-200/70 animate-pulse"
        role="img"
        aria-label={`Carregando ${alt}`}
      />
    );
  }

  return <img src={effectiveSrc} alt={alt} className={className} />;
};

interface ImageBlockItemProps {
  block: Block;
  totalProjectImageBytes: number;
  imageError?: string | null;
  fileAdvisories?: FileImageAdvisoryEntry[];
  optimizingImageId?: string | null;
  optimizationFeedback?: ImageOptimizationFeedback | null;
  isBlockReorderDragging: boolean;
  onUpdateMeta: (id: string, meta: NonNullable<Block['meta']>) => void;
  onUploadImage: (blockId: string, file: File) => void;
  onUploadImages?: (blockId: string, files: File[], replaceIndex?: number) => void;
  onRemoveSubImage?: (blockId: string, index: number) => void;
  onClearImage: (blockId: string) => void;
  onOptimizeImage?: (blockId: string, imageId: string) => void;
  onDismissFileAdvisory?: (blockId: string, imageId: string) => void;
  onDismissOptimizationFeedback?: (blockId: string) => void;
}

export const ImageBlockItem = React.memo<ImageBlockItemProps>(({
  block,
  totalProjectImageBytes,
  imageError,
  fileAdvisories,
  optimizingImageId,
  optimizationFeedback,
  isBlockReorderDragging,
  onUpdateMeta,
  onUploadImage,
  onUploadImages,
  onRemoveSubImage,
  onClearImage,
  onOptimizeImage,
  onDismissFileAdvisory,
  onDismissOptimizationFeedback,
}) => {
  const [isDragOverFile, setIsDragOverFile] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const images = getBlockImages(block);
  const blockBytes = calculateBlockImageBytes(block);
  const canAddMore = images.length < MAX_IMAGES_PER_BLOCK;
  const currentLayout: ImageGridLayout = block.meta?.imageLayout ?? 'auto';
  const currentWidthPct = Math.min(100, Math.max(10, Number(block.meta?.imageWidthPct) || 75));
  const currentAlign: HorizontalAlign = block.meta?.imageAlign ?? 'center';
  const currentCaptionPos: BlockCaptionPosition = block.meta?.captionPosition ?? 'inherit';
  const hideSource = Boolean(block.meta?.hideSource);
  const hasBorder = Boolean(block.meta?.imageBorder);
  const maxHeightCm = block.meta?.imageMaxHeightCm;
  const currentRatios = block.meta?.imageColumnRatios;
  const ratioKey =
    currentRatios && currentRatios.length === 2
      ? `${currentRatios[0]}:${currentRatios[1]}`
      : '1:1';

  const handleFilesSelected = (fileList: FileList | File[] | null, replaceIndex?: number) => {
    if (!fileList) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;
    if (onUploadImages) {
      onUploadImages(block.id, files, replaceIndex);
    } else {
      onUploadImage(block.id, files[0]);
    }
  };

  const handleUpdateSubLabel = (idx: number, nextLabel: string) => {
    const nextSubImages = images.map((item, i) =>
      i === idx ? { ...item, label: nextLabel } : item,
    );
    onUpdateMeta(block.id, {
      subImages: nextSubImages,
      imageDataUrl: undefined,
      imageMime: undefined,
    });
  };

  const handleMoveSubImage = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= images.length) return;
    const next = [...images];
    [next[idx], next[target]] = [next[target], next[idx]];
    onUpdateMeta(block.id, {
      subImages: next,
      imageDataUrl: undefined,
      imageMime: undefined,
    });
  };

  const handleApplyImageEdit = (idx: number, dataUrl: string, mime: string) => {
    if (images.length <= 1 && !block.meta?.subImages?.length) {
      onUpdateMeta(block.id, {
        imageDataUrl: dataUrl,
        imageMime: mime,
      });
      return;
    }
    const nextSubImages = images.map((item, i) =>
      i === idx ? { ...item, dataUrl, mime } : item,
    );
    onUpdateMeta(block.id, {
      subImages: nextSubImages,
      imageDataUrl: undefined,
      imageMime: undefined,
    });
  };

  const gridClass =
    images.length <= 1
      ? 'grid-cols-1'
      : currentLayout === 'stack'
        ? 'grid-cols-1'
        : currentLayout === 'grid_2x2'
          ? 'grid-cols-1 sm:grid-cols-2'
          : currentLayout === 'row'
            ? images.length === 2
              ? 'grid-cols-1 sm:grid-cols-2'
              : images.length === 3
                ? 'grid-cols-1 sm:grid-cols-3'
                : 'grid-cols-2 sm:grid-cols-4'
            : images.length === 3
              ? 'grid-cols-1 sm:grid-cols-3'
              : 'grid-cols-1 sm:grid-cols-2';

  return (
    <div
      tabIndex={0}
      onPaste={(e) => {
        const items = e.clipboardData?.items;
        if (!items) return;
        const pastedFiles: File[] = [];
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) pastedFiles.push(file);
          }
        }
        if (pastedFiles.length > 0) {
          e.preventDefault();
          handleFilesSelected(pastedFiles);
        }
      }}
      onDragOver={(e) => {
        if (isBlockReorderDragging) return;
        e.preventDefault();
        e.stopPropagation();
        setIsDragOverFile(true);
      }}
      onDragLeave={(e) => {
        e.stopPropagation();
        setIsDragOverFile(false);
      }}
      onDrop={(e) => {
        if (isBlockReorderDragging) return;
        e.preventDefault();
        e.stopPropagation();
        setIsDragOverFile(false);
        if (e.dataTransfer?.files?.length) {
          handleFilesSelected(e.dataTransfer.files);
        }
      }}
      className={`border rounded-xl p-4 bg-slate-50/70 space-y-3 transition-colors focus:outline-none ${
        isDragOverFile
          ? 'border-blue-500 bg-blue-50/40 ring-2 ring-blue-400'
          : 'border-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-700 flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
            Figura
          </span>
          <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-700">
            {images.length}/{MAX_IMAGES_PER_BLOCK} {images.length === 1 ? 'imagem' : 'imagens'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {images.length > 1 && (
            <div className="flex items-center gap-1">
              <Grid2X2 className="w-3.5 h-3.5 text-slate-500" />
              <select
                aria-label="Disposição das imagens na figura"
                value={currentLayout}
                onChange={(e) =>
                  onUpdateMeta(block.id, {
                    imageLayout: e.target.value as ImageGridLayout,
                  })
                }
                title="Modo de disposição das imagens juntas na figura"
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded text-slate-700"
              >
                <option value="auto">Disposição: Automática (Grade / Lado a lado)</option>
                <option value="grid_2x2">Grade 2×2 (2 por linha)</option>
                <option value="row">Lado a lado na mesma linha (1×{images.length})</option>
                <option value="stack">Uma abaixo da outra (Mesma figura)</option>
              </select>
            </div>
          )}

          {/* Largura contínua (10% a 100%) com presets rápidos */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded px-2 py-0.5">
            <span className="text-[11px] text-slate-500">Largura</span>
            <input
              type="range"
              aria-label="Largura da figura na página"
              min={10}
              max={100}
              step={5}
              value={currentWidthPct}
              onChange={(e) =>
                onUpdateMeta(block.id, {
                  imageWidthPct: Number(e.target.value),
                })
              }
              className="w-16 accent-brand-700 cursor-pointer"
            />
            <span className="text-[11px] font-semibold text-slate-700 w-8 text-right">
              {currentWidthPct}%
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-xs font-medium transition-colors ${
              showAdvanced
                ? 'bg-brand-50 border-brand-300 text-brand-800'
                : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-700'
            }`}
            title="Altura máxima, alinhamento, moldura, posição da legenda e fonte"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>Ajustes</span>
          </button>

          {canAddMore && (
            <label className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-medium text-xs shadow-2xs">
              {images.length === 0 ? (
                <>
                  <Upload className="w-3 h-3 text-blue-600" />
                  <span>Upload de imagens (até 4)</span>
                </>
              ) : (
                <>
                  <Plus className="w-3 h-3 text-blue-600" />
                  <span>Adicionar imagem ({images.length}/{MAX_IMAGES_PER_BLOCK})</span>
                </>
              )}
              <input
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => {
                  handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          )}

          {images.length > 0 && (
            <button
              type="button"
              onClick={() => onClearImage(block.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-red-200 hover:bg-red-50 text-red-600 font-medium text-xs transition-colors"
              title="Remover todas as imagens deste bloco (mantendo a legenda e fonte)"
            >
              <Trash2 className="w-3 h-3" />
              <span>{images.length > 1 ? 'Limpar imagens' : 'Remover imagem'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Painel de Ajustes Avançados da Figura */}
      {showAdvanced && (
        <div className="p-2.5 rounded-lg bg-white border border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600">
              Altura máx. (cm)
            </label>
            <input
              type="number"
              min={2}
              max={25}
              step={0.5}
              placeholder="Auto"
              value={maxHeightCm ?? ''}
              onChange={(e) => {
                const raw = e.target.value.trim();
                onUpdateMeta(block.id, {
                  imageMaxHeightCm: raw === '' ? undefined : Math.min(25, Math.max(2, Number(raw))),
                });
              }}
              className="w-full px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded"
            />
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-slate-600">Alinhamento</span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'left', icon: AlignLeft, label: 'Esquerda' },
                  { id: 'center', icon: AlignCenter, label: 'Centro' },
                  { id: 'right', icon: AlignRight, label: 'Direita' },
                ] as const
              ).map(({ id, icon: Icon, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onUpdateMeta(block.id, { imageAlign: id })}
                  title={label}
                  className={`flex-1 inline-flex items-center justify-center py-1 rounded border ${
                    currentAlign === id
                      ? 'bg-brand-50 border-brand-400 text-brand-800'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600">
              Posição da legenda
            </label>
            <select
              value={currentCaptionPos}
              onChange={(e) =>
                onUpdateMeta(block.id, {
                  captionPosition: e.target.value as BlockCaptionPosition,
                })
              }
              className="w-full px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded text-slate-700"
            >
              <option value="inherit">Padrão do modelo</option>
              <option value="top">Acima (ABNT)</option>
              <option value="bottom">Abaixo (IEEE / APA)</option>
            </select>
          </div>

          <div className="flex flex-col justify-center gap-1.5">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={hasBorder}
                onChange={(e) => onUpdateMeta(block.id, { imageBorder: e.target.checked })}
                className="rounded text-brand-700"
              />
              <span>Moldura / borda sutil</span>
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={hideSource}
                onChange={(e) => onUpdateMeta(block.id, { hideSource: e.target.checked })}
                className="rounded text-brand-700"
              />
              <span>Ocultar linha &quot;Fonte:&quot;</span>
            </label>
          </div>

          {images.length === 2 && currentLayout !== 'stack' && (
            <div className="sm:col-span-2 lg:col-span-4 flex items-center gap-2 pt-1 border-t border-slate-100">
              <span className="text-[11px] font-medium text-slate-600">
                Proporção lado a lado:
              </span>
              {(
                [
                  { key: '1:1', label: '1 : 1 (Iguais)', ratios: undefined },
                  { key: '2:1', label: '2 : 1 (Esquerda maior)', ratios: [2, 1] },
                  { key: '1:2', label: '1 : 2 (Direita maior)', ratios: [1, 2] },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() =>
                    onUpdateMeta(block.id, {
                      imageColumnRatios: opt.ratios ? [...opt.ratios] : undefined,
                    })
                  }
                  className={`px-2 py-0.5 rounded text-[11px] border ${
                    ratioKey === opt.key
                      ? 'bg-brand-700 text-white border-brand-700'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Barra de Quota de Armazenamento de Imagens do Projeto (250 MB) */}
      <div className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs">
        <span className="text-slate-500">
          Uso de imagens no projeto:{' '}
          <strong className="text-slate-800">{formatBytes(totalProjectImageBytes)}</strong> / 250
          MB
          {images.length > 0 && (
            <span className="text-slate-500 ml-1.5">
              (esta figura: {formatBytes(blockBytes)})
            </span>
          )}
        </span>
        <div className="w-28 h-1.5 bg-slate-200 rounded-full overflow-hidden shrink-0">
          <div
            className={`h-full rounded-full transition-all ${
              totalProjectImageBytes / MAX_PROJECT_IMAGE_BYTES > 0.85
                ? 'bg-red-500'
                : totalProjectImageBytes >= MEDIA_ADVISORY_THRESHOLDS.project.totalBytesInfo
                  ? 'bg-amber-500'
                  : 'bg-brand-500'
            }`}
            style={{
              width: `${Math.min(
                100,
                Math.max(1, (totalProjectImageBytes / MAX_PROJECT_IMAGE_BYTES) * 100),
              )}%`,
            }}
          />
        </div>
      </div>

      {imageError && (
        <div className="p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
          {imageError}
        </div>
      )}

      {/* Avisos unitários não bloqueantes de mídia (tamanho / resolução) */}
      {fileAdvisories && fileAdvisories.length > 0 && (
        <div className="space-y-2" data-testid="image-file-advisories">
          {fileAdvisories.map((entry) => {
            const hasWarning = entry.advisories.some((adv) => adv.severity === 'warning');
            const isOptimizing = optimizingImageId === entry.imageId;
            const dimensionsLabel =
              entry.width && entry.height ? `${entry.width}×${entry.height} px` : null;

            return (
              <div
                key={entry.imageId}
                role="status"
                data-testid="image-file-advisory-banner"
                className={`p-2.5 rounded-lg border text-xs space-y-2 ${
                  hasWarning
                    ? 'bg-amber-50/90 border-amber-200 text-amber-950'
                    : 'bg-sky-50/90 border-sky-200 text-sky-950'
                }`}
              >
                <div className="flex items-start gap-2">
                  {hasWarning ? (
                    <AlertTriangle
                      className="w-4 h-4 text-amber-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <Info
                      className="w-4 h-4 text-sky-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  )}
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                      <span>{hasWarning ? 'Imagem pesada detectada' : 'Dica de desempenho'}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${
                          hasWarning
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-sky-100 text-sky-900'
                        }`}
                      >
                        {formatBytes(entry.byteSize)}
                        {dimensionsLabel ? ` • ${dimensionsLabel}` : ''}
                      </span>
                    </div>
                    <div className="space-y-0.5 text-slate-700 leading-relaxed">
                      {entry.advisories.map((adv) => (
                        <p key={adv.id}>{adv.message}</p>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-6">
                  {onOptimizeImage && (
                    <button
                      type="button"
                      disabled={Boolean(optimizingImageId)}
                      onClick={() => onOptimizeImage(block.id, entry.imageId)}
                      data-testid="optimize-image-for-print-button"
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold text-xs transition-colors disabled:opacity-60 ${
                        hasWarning
                          ? 'bg-amber-700 hover:bg-amber-800 text-white'
                          : 'bg-brand-700 hover:bg-brand-800 text-white'
                      }`}
                    >
                      {isOptimizing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{isOptimizing ? 'Otimizando...' : 'Otimizar para impressão'}</span>
                    </button>
                  )}

                  {onDismissFileAdvisory && (
                    <button
                      type="button"
                      disabled={isOptimizing}
                      onClick={() => onDismissFileAdvisory(block.id, entry.imageId)}
                      data-testid="keep-original-image-button"
                      className="inline-flex items-center px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-medium text-xs transition-colors disabled:opacity-60"
                    >
                      Manter original
                    </button>
                  )}

                  <a
                    href="https://squoosh.app/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 ml-auto"
                    title="Abrir ferramenta gratuita open-source Squoosh em nova aba para compressão manual"
                  >
                    <span>Compressão manual (Squoosh)</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Feedback discreto pós-otimização */}
      {optimizationFeedback && (
        <div
          role="status"
          data-testid="image-optimization-feedback"
          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
            optimizationFeedback.wasOptimized
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-slate-100 border-slate-200 text-slate-700'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <CheckCircle2
              className={`w-3.5 h-3.5 shrink-0 ${
                optimizationFeedback.wasOptimized ? 'text-emerald-600' : 'text-slate-500'
              }`}
              aria-hidden="true"
            />
            <span>
              {optimizationFeedback.wasOptimized ? (
                <>
                  Otimizada para impressão:{' '}
                  <strong>{formatBytes(optimizationFeedback.originalBytes)}</strong> →{' '}
                  <strong>{formatBytes(optimizationFeedback.optimizedBytes)}</strong> (redução de{' '}
                  <strong>{formatBytes(optimizationFeedback.savedBytes)}</strong>
                  {optimizationFeedback.wasResized &&
                  optimizationFeedback.width &&
                  optimizationFeedback.height
                    ? ` • ${optimizationFeedback.width}×${optimizationFeedback.height} px`
                    : ''}
                  ).
                </>
              ) : (
                <>
                  A imagem já está bem compactada — mantivemos o arquivo original (
                  {formatBytes(optimizationFeedback.originalBytes)}).
                </>
              )}
            </span>
          </span>
          {onDismissOptimizationFeedback && (
            <button
              type="button"
              onClick={() => onDismissOptimizationFeedback(block.id)}
              aria-label="Fechar aviso de otimização"
              className="p-0.5 rounded text-slate-500 hover:text-slate-800 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Legenda no topo */}
      <div>
        <label className="text-xs font-semibold uppercase text-slate-500 block mb-0.5">
          Título / Legenda Superior
        </label>
        <input
          type="text"
          autoComplete="off"
          data-1p-ignore="true"
          data-lpignore="true"
          data-bwignore="true"
          data-form-type="other"
          value={block.meta?.caption || ''}
          onChange={(e) => onUpdateMeta(block.id, { caption: e.target.value })}
          placeholder="Ex: Comparação dos cenários avaliados (a, b, c, d)"
          aria-label="Legenda da figura"
          className="w-full text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
        />
      </div>

      {/* Preview das Imagens (1 a 4 imagens juntas) ou Área de Arrastar e Colar */}
      {images.length > 0 ? (
        <div className={`grid ${gridClass} gap-2.5`}>
          {images.map((item, idx) => {
            const subLetter = String.fromCharCode(97 + idx);
            return (
              <div
                key={item.id || idx}
                className="bg-white p-2 rounded-lg border border-slate-200 flex flex-col justify-between gap-2"
              >
                <div className="relative flex items-center justify-center min-h-[120px] bg-slate-50/60 rounded overflow-hidden">
                  <ResolvedAssetImage
                    src={item.dataUrl}
                    alt={item.label || block.meta?.caption || `Imagem ${idx + 1}`}
                    className="max-h-52 object-contain rounded"
                  />
                  <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                    {images.length > 1 && idx > 0 && (
                      <button
                        type="button"
                        onClick={() => handleMoveSubImage(idx, -1)}
                        className="p-1 rounded bg-white/90 hover:bg-white border border-slate-200 text-slate-700 shadow-2xs"
                        title="Mover imagem para a esquerda"
                        aria-label="Mover imagem para a esquerda"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                    )}
                    {images.length > 1 && idx < images.length - 1 && (
                      <button
                        type="button"
                        onClick={() => handleMoveSubImage(idx, 1)}
                        className="p-1 rounded bg-white/90 hover:bg-white border border-slate-200 text-slate-700 shadow-2xs"
                        title="Mover imagem para a direita"
                        aria-label="Mover imagem para a direita"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingIndex(idx)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/90 hover:bg-white border border-slate-200 text-xs font-medium text-brand-700 shadow-2xs"
                      title="Recortar, girar ou espelhar esta imagem"
                    >
                      <Crop className="w-3 h-3" />
                      <span>Editar</span>
                    </button>
                    <label
                      className="cursor-pointer px-1.5 py-0.5 rounded bg-white/90 hover:bg-white border border-slate-200 text-xs font-medium text-slate-700 shadow-2xs"
                      title="Trocar esta imagem"
                    >
                      Trocar
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={(e) => {
                          handleFilesSelected(e.target.files, idx);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    {images.length > 1 && onRemoveSubImage && (
                      <button
                        type="button"
                        onClick={() => onRemoveSubImage(block.id, idx)}
                        className="px-1.5 py-0.5 rounded bg-white/90 hover:bg-red-50 border border-red-200 text-xs font-medium text-red-600 shadow-2xs"
                        title="Remover esta imagem do conjunto"
                      >
                        Remover
                      </button>
                    )}
                  </div>
                </div>

                {images.length > 1 && (
                  <input
                    type="text"
                    autoComplete="off"
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                    data-form-type="other"
                    value={item.label || ''}
                    onChange={(e) => handleUpdateSubLabel(idx, e.target.value)}
                    placeholder={`(${subLetter}) Sublegenda opcional`}
                    aria-label={`Sublegenda (${subLetter})`}
                    className="w-full text-xs px-2 py-1 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-brand-600"
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <label className="w-full h-28 bg-slate-100 hover:bg-slate-200/50 border border-dashed border-slate-300 rounded-lg flex flex-col items-center justify-center text-slate-500 text-xs cursor-pointer transition-colors px-4 text-center">
          <Upload className="w-5 h-5 mb-1.5 text-blue-600" />
          <span className="font-medium text-slate-600">
            Clique para selecionar até 4 imagens juntas, arraste os arquivos aqui ou cole (Ctrl+V)
          </span>
          <span className="text-xs text-slate-500 mt-0.5">
            Suporta PNG, JPG, WebP, GIF • Lado a lado ou em grade 2×2 (limite do projeto: 250 MB)
          </span>
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
        </label>
      )}

      {/* Fonte na base */}
      {!hideSource && (
        <div>
          <label className="text-xs font-semibold uppercase text-slate-500 block mb-0.5">
            Fonte Inferior
          </label>
          <input
            type="text"
            autoComplete="off"
            data-1p-ignore="true"
            data-lpignore="true"
            data-bwignore="true"
            data-form-type="other"
            value={block.meta?.source || ''}
            onChange={(e) => onUpdateMeta(block.id, { source: e.target.value })}
            placeholder="Ex: Elaborado pelo autor (2026)"
            aria-label="Fonte da figura"
            className="w-full text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
          />
        </div>
      )}

      {editingIndex !== null && images[editingIndex] && (
        <ImageEditorModal
          isOpen
          onClose={() => setEditingIndex(null)}
          imageSrc={images[editingIndex].dataUrl}
          imageMime={images[editingIndex].mime}
          title={
            images.length > 1
              ? `Editar Imagem (${String.fromCharCode(97 + editingIndex)})`
              : 'Editar Imagem da Figura'
          }
          onApply={(result) => {
            handleApplyImageEdit(editingIndex, result.dataUrl, result.mime);
            setEditingIndex(null);
          }}
        />
      )}
    </div>
  );
});
ImageBlockItem.displayName = 'ImageBlockItem';
