import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  Loader2,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import {
  applyImageTransform,
  clampCropRect,
  FULL_CROP_RECT,
  type ImageTransformResult,
  type NormalizedCropRect,
  type RotationDegrees,
} from '@/core/storage/imageTransform';
import { isAssetReference } from '@/core/collaboration/yjsDocument';
import { getCachedAssetObjectUrl, resolveAssetObjectUrl } from '@/core/storage/db';

interface ImageEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Data URL ou ponteiro `redija-asset:<hash>` da imagem a ser editada. */
  imageSrc: string;
  /** MIME preferencial de saída (ex.: `image/png`, `image/jpeg`, `image/webp`). */
  imageMime?: string;
  title?: string;
  onApply: (result: ImageTransformResult) => void;
}

type AspectPresetId = 'free' | '1:1' | '4:3' | '16:9' | '3:4';

const ASPECT_PRESETS: Array<{ id: AspectPresetId; label: string; ratio?: number }> = [
  { id: 'free', label: 'Livre' },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
];

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

export const ImageEditorModal: React.FC<ImageEditorModalProps> = (props) => {
  if (!props.isOpen) return null;
  return <ImageEditorModalContent key={props.imageSrc} {...props} />;
};

const ImageEditorModalContent: React.FC<ImageEditorModalProps> = ({
  onClose,
  imageSrc,
  imageMime,
  title = 'Editar Imagem (Recorte e Rotação)',
  onApply,
}) => {
  const isAssetRef = isAssetReference(imageSrc);
  const immediateResolvedUrl = !imageSrc
    ? null
    : !isAssetRef
      ? imageSrc
      : (getCachedAssetObjectUrl(imageSrc) ?? null);
  const [asyncResolved, setAsyncResolved] = useState<{ src: string; url: string } | null>(null);
  const resolvedUrl =
    immediateResolvedUrl ?? (asyncResolved?.src === imageSrc ? asyncResolved.url : null);

  const [previewState, setPreviewState] = useState<{
    key: string;
    dataUrl: string;
    dims: { w: number; h: number };
  } | null>(null);
  const [rotation, setRotation] = useState<RotationDegrees>(0);
  const [flipX, setFlipX] = useState(false);
  const [flipY, setFlipY] = useState(false);
  const [crop, setCrop] = useState<NormalizedCropRect>({ ...FULL_CROP_RECT });
  const [aspectPreset, setAspectPreset] = useState<AspectPresetId>('free');
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    mode: DragMode;
    startClientX: number;
    startClientY: number;
    startCrop: NormalizedCropRect;
  } | null>(null);

  // Resolve ponteiro `redija-asset:<hash>` assincronamente quando ainda não está em cache
  useEffect(() => {
    if (!imageSrc || !isAssetRef || immediateResolvedUrl) return;
    let cancelled = false;
    void resolveAssetObjectUrl(imageSrc).then((url) => {
      if (!cancelled && url) {
        setAsyncResolved({ src: imageSrc, url });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [imageSrc, isAssetRef, immediateResolvedUrl]);

  const previewKey = resolvedUrl ? `${resolvedUrl}|${rotation}|${flipX}|${flipY}` : '';
  const previewDataUrl = previewState?.key === previewKey ? previewState.dataUrl : null;
  const previewDims = previewState?.key === previewKey ? previewState.dims : null;

  // Gera prévia já rotacionada/espelhada para o overlay de recorte bater 1:1 com o resultado
  useEffect(() => {
    if (!resolvedUrl) return;
    let cancelled = false;
    void applyImageTransform(
      resolvedUrl,
      { rotation, flipX, flipY, crop: FULL_CROP_RECT },
      'image/png',
    )
      .then((res) => {
        if (!cancelled) {
          setPreviewState({
            key: previewKey,
            dataUrl: res.dataUrl,
            dims: { w: res.width, h: res.height },
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erro ao preparar imagem.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedUrl, rotation, flipX, flipY, previewKey]);

  const applyAspectPreset = (presetId: AspectPresetId) => {
    setAspectPreset(presetId);
    const preset = ASPECT_PRESETS.find((p) => p.id === presetId);
    if (!preset?.ratio || !previewDims) {
      return;
    }
    const imgRatio = previewDims.w / previewDims.h;
    const targetRatio = preset.ratio;
    const width = imgRatio > targetRatio ? targetRatio / imgRatio : 1;
    const height = imgRatio > targetRatio ? 1 : imgRatio / targetRatio;
    setCrop(
      clampCropRect({
        x: (1 - width) / 2,
        y: (1 - height) / 2,
        width,
        height,
      }),
    );
  };

  const handlePointerDown = (mode: DragMode, e: React.PointerEvent) => {
    if (!mode) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragStateRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: { ...crop },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = (e.clientX - drag.startClientX) / rect.width;
    const dy = (e.clientY - drag.startClientY) / rect.height;
    const s = drag.startCrop;
    const minSize = 0.08;

    if (drag.mode === 'move') {
      const nextX = Math.min(1 - s.width, Math.max(0, s.x + dx));
      const nextY = Math.min(1 - s.height, Math.max(0, s.y + dy));
      setCrop({ x: nextX, y: nextY, width: s.width, height: s.height });
      return;
    }

    let nextX = s.x;
    let nextY = s.y;
    let nextW = s.width;
    let nextH = s.height;

    if (drag.mode === 'se') {
      nextW = Math.min(1 - s.x, Math.max(minSize, s.width + dx));
      nextH = Math.min(1 - s.y, Math.max(minSize, s.height + dy));
    } else if (drag.mode === 'sw') {
      const clampedDx = Math.min(s.width - minSize, Math.max(-s.x, dx));
      nextX = s.x + clampedDx;
      nextW = s.width - clampedDx;
      nextH = Math.min(1 - s.y, Math.max(minSize, s.height + dy));
    } else if (drag.mode === 'ne') {
      const clampedDy = Math.min(s.height - minSize, Math.max(-s.y, dy));
      nextY = s.y + clampedDy;
      nextH = s.height - clampedDy;
      nextW = Math.min(1 - s.x, Math.max(minSize, s.width + dx));
    } else if (drag.mode === 'nw') {
      const clampedDx = Math.min(s.width - minSize, Math.max(-s.x, dx));
      const clampedDy = Math.min(s.height - minSize, Math.max(-s.y, dy));
      nextX = s.x + clampedDx;
      nextW = s.width - clampedDx;
      nextY = s.y + clampedDy;
      nextH = s.height - clampedDy;
    }

    setAspectPreset('free');
    setCrop(clampCropRect({ x: nextX, y: nextY, width: nextW, height: nextH }));
  };

  const handlePointerUp = () => {
    dragStateRef.current = null;
  };

  const handleRotate = (delta: 90 | -90) => {
    setRotation((prev) => (((prev + delta + 360) % 360) as RotationDegrees));
    setCrop({ ...FULL_CROP_RECT });
    setAspectPreset('free');
  };

  const handleReset = () => {
    setRotation(0);
    setFlipX(false);
    setFlipY(false);
    setCrop({ ...FULL_CROP_RECT });
    setAspectPreset('free');
    setError(null);
  };

  const handleSave = async () => {
    if (!resolvedUrl) return;
    setIsApplying(true);
    setError(null);
    try {
      const result = await applyImageTransform(
        resolvedUrl,
        { rotation, flipX, flipY, crop },
        imageMime,
      );
      onApply(result);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao aplicar edição na imagem.');
    } finally {
      setIsApplying(false);
    }
  };

  const cropPxLabel = previewDims
    ? `${Math.max(1, Math.round(crop.width * previewDims.w))} × ${Math.max(1, Math.round(crop.height * previewDims.h))} px`
    : '';

  return (
    <Modal onClose={onClose} ariaLabel={title} closeOnBackdrop>
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh] w-full max-w-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2">
            <Crop className="w-4 h-4 text-brand-700" />
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar editor de imagem"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          {/* Barra de Ferramentas */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleRotate(-90)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-medium"
                title="Girar 90° à esquerda"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                -90°
              </button>
              <button
                type="button"
                onClick={() => handleRotate(90)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-medium"
                title="Girar 90° à direita"
              >
                <RotateCw className="w-3.5 h-3.5" />
                +90°
              </button>
              <button
                type="button"
                onClick={() => setFlipX((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border font-medium ${
                  flipX
                    ? 'border-brand-500 bg-brand-50 text-brand-800'
                    : 'border-slate-200 bg-white hover:bg-slate-100 text-slate-700'
                }`}
                title="Espelhar horizontalmente"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
                Espelhar H
              </button>
              <button
                type="button"
                onClick={() => setFlipY((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border font-medium ${
                  flipY
                    ? 'border-brand-500 bg-brand-50 text-brand-800'
                    : 'border-slate-200 bg-white hover:bg-slate-100 text-slate-700'
                }`}
                title="Espelhar verticalmente"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
                Espelhar V
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] font-medium text-slate-500 mr-1">Proporção:</span>
              {ASPECT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyAspectPreset(preset.id)}
                  className={`px-2 py-1 rounded text-[11px] font-medium border ${
                    aspectPreset === preset.id
                      ? 'bg-brand-700 text-white border-brand-700'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Palco Interativo de Recorte */}
          <div className="bg-slate-900/95 rounded-xl p-4 flex items-center justify-center min-h-[260px] max-h-[52vh] overflow-hidden select-none">
            {previewDataUrl ? (
              <div
                ref={stageRef}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="relative inline-block max-w-full max-h-[46vh] touch-none"
              >
                <img
                  src={previewDataUrl}
                  alt="Prévia da imagem em edição"
                  draggable={false}
                  className="block max-w-full max-h-[46vh] object-contain pointer-events-none"
                />

                {/* Caixa de recorte arrastável */}
                <div
                  onPointerDown={(e) => handlePointerDown('move', e)}
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.width * 100}%`,
                    height: `${crop.height * 100}%`,
                    boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.55)',
                  }}
                  className="absolute border-2 border-white cursor-move"
                >
                  {/* Grade dos terços */}
                  <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                    {Array.from({ length: 9 }).map((_, idx) => (
                      <div key={idx} className="border border-white/25" />
                    ))}
                  </div>

                  {/* Alças de redimensionamento nos 4 cantos */}
                  <div
                    onPointerDown={(e) => handlePointerDown('nw', e)}
                    className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-brand-700 cursor-nwse-resize"
                  />
                  <div
                    onPointerDown={(e) => handlePointerDown('ne', e)}
                    className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-brand-700 cursor-nesw-resize"
                  />
                  <div
                    onPointerDown={(e) => handlePointerDown('sw', e)}
                    className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-brand-700 cursor-nesw-resize"
                  />
                  <div
                    onPointerDown={(e) => handlePointerDown('se', e)}
                    className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-brand-700 cursor-nwse-resize"
                  />
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Carregando imagem...</span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Arraste os cantos ou a área destacada para recortar.</span>
            {cropPxLabel && <span className="font-mono text-slate-700">{cropPxLabel}</span>}
          </div>

          {error && (
            <div className="p-2 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={handleReset}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 px-2.5 py-1.5 rounded-md hover:bg-slate-200/70"
          >
            Restaurar original
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isApplying || !resolvedUrl}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold disabled:opacity-60"
            >
              {isApplying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>{isApplying ? 'Aplicando...' : 'Aplicar edição'}</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
