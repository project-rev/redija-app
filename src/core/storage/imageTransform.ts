// =====================================================================
// RedijaApp — Motor Local de Edição Visual de Imagens (Crop / Rotate / Flip)
// =====================================================================
// Executa 100% no navegador via Canvas 2D sem dependências externas.
// Usado por blocos de Figura, Brasão Institucional e Imagem de Fundo da Capa.

export type RotationDegrees = 0 | 90 | 180 | 270;

export interface NormalizedCropRect {
  /** Posição X inicial normalizada (0..1) na imagem já rotacionada/espelhada. */
  x: number;
  /** Posição Y inicial normalizada (0..1) na imagem já rotacionada/espelhada. */
  y: number;
  /** Largura normalizada (0.05..1). */
  width: number;
  /** Altura normalizada (0.05..1). */
  height: number;
}

export interface ImageTransformSpec {
  rotation?: RotationDegrees;
  flipX?: boolean;
  flipY?: boolean;
  crop?: NormalizedCropRect | null;
  quality?: number;
}

export interface ImageTransformResult {
  dataUrl: string;
  mime: string;
  width: number;
  height: number;
  byteSize: number;
}

export const FULL_CROP_RECT: NormalizedCropRect = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

/**
 * Normaliza e limita um retângulo de recorte para manter coordenadas sempre válidas em [0, 1].
 */
export function clampCropRect(rect?: NormalizedCropRect | null): NormalizedCropRect {
  if (!rect) return { ...FULL_CROP_RECT };
  const minSize = 0.05;
  const x = Math.min(1 - minSize, Math.max(0, Number.isFinite(rect.x) ? rect.x : 0));
  const y = Math.min(1 - minSize, Math.max(0, Number.isFinite(rect.y) ? rect.y : 0));
  const maxW = 1 - x;
  const maxH = 1 - y;
  const width = Math.min(maxW, Math.max(minSize, Number.isFinite(rect.width) ? rect.width : maxW));
  const height = Math.min(
    maxH,
    Math.max(minSize, Number.isFinite(rect.height) ? rect.height : maxH),
  );
  return { x, y, width, height };
}

/**
 * Calcula as dimensões finais em pixels após rotação e recorte normalizado.
 */
export function computeTransformedPixelBounds(
  naturalWidth: number,
  naturalHeight: number,
  spec: ImageTransformSpec,
): {
  rotatedWidth: number;
  rotatedHeight: number;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
} {
  const rot = spec.rotation ?? 0;
  const isQuarterTurn = rot === 90 || rot === 270;
  const rotatedWidth = Math.max(1, Math.round(isQuarterTurn ? naturalHeight : naturalWidth));
  const rotatedHeight = Math.max(1, Math.round(isQuarterTurn ? naturalWidth : naturalHeight));
  const crop = clampCropRect(spec.crop);

  const cropX = Math.max(0, Math.min(rotatedWidth - 1, Math.round(crop.x * rotatedWidth)));
  const cropY = Math.max(0, Math.min(rotatedHeight - 1, Math.round(crop.y * rotatedHeight)));
  const cropWidth = Math.max(1, Math.min(rotatedWidth - cropX, Math.round(crop.width * rotatedWidth)));
  const cropHeight = Math.max(
    1,
    Math.min(rotatedHeight - cropY, Math.round(crop.height * rotatedHeight)),
  );

  return { rotatedWidth, rotatedHeight, cropX, cropY, cropWidth, cropHeight };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('Ambiente sem suporte a decodificação de imagem.'));
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Não foi possível carregar a imagem para edição.'));
    img.src = src;
  });
}

function resolveOutputMime(sourceSrc: string, preferredMime?: string): string {
  if (preferredMime && (preferredMime === 'image/png' || preferredMime === 'image/jpeg' || preferredMime === 'image/webp')) {
    return preferredMime;
  }
  const dataMatch = /^data:(image\/[a-zA-Z0-9.+-]+);/i.exec(sourceSrc);
  const detected = dataMatch?.[1]?.toLowerCase();
  if (detected === 'image/jpeg' || detected === 'image/jpg') return 'image/jpeg';
  if (detected === 'image/webp') return 'image/webp';
  return 'image/png';
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Aplica rotação, espelhamento e recorte a uma imagem (data URL ou ObjectURL)
 * retornando o novo Data URL pronto para persistência e compilação Typst.
 */
export async function applyImageTransform(
  sourceUrl: string,
  spec: ImageTransformSpec,
  preferredMime?: string,
): Promise<ImageTransformResult> {
  if (typeof document === 'undefined') {
    throw new Error('Edição de imagem requer ambiente de navegador.');
  }

  const img = await loadImageElement(sourceUrl);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (natW <= 0 || natH <= 0) {
    throw new Error('Dimensões inválidas da imagem.');
  }

  const rot = spec.rotation ?? 0;
  const flipX = Boolean(spec.flipX);
  const flipY = Boolean(spec.flipY);
  const bounds = computeTransformedPixelBounds(natW, natH, spec);

  // Passo 1: desenha imagem rotacionada + espelhada no canvas intermediário
  const stageCanvas = document.createElement('canvas');
  stageCanvas.width = bounds.rotatedWidth;
  stageCanvas.height = bounds.rotatedHeight;
  const stageCtx = stageCanvas.getContext('2d');
  if (!stageCtx) {
    throw new Error('Contexto 2D indisponível para editar a imagem.');
  }

  stageCtx.save();
  stageCtx.translate(bounds.rotatedWidth / 2, bounds.rotatedHeight / 2);
  if (rot !== 0) {
    stageCtx.rotate((rot * Math.PI) / 180);
  }
  stageCtx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  stageCtx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
  stageCtx.restore();

  // Passo 2: recorta a região selecionada no canvas final
  const outCanvas = document.createElement('canvas');
  outCanvas.width = bounds.cropWidth;
  outCanvas.height = bounds.cropHeight;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('Contexto 2D indisponível para recortar a imagem.');
  }

  outCtx.drawImage(
    stageCanvas,
    bounds.cropX,
    bounds.cropY,
    bounds.cropWidth,
    bounds.cropHeight,
    0,
    0,
    bounds.cropWidth,
    bounds.cropHeight,
  );

  const mime = resolveOutputMime(sourceUrl, preferredMime);
  const quality = spec.quality ?? 0.92;
  const dataUrl =
    mime === 'image/png' ? outCanvas.toDataURL('image/png') : outCanvas.toDataURL(mime, quality);

  return {
    dataUrl,
    mime,
    width: bounds.cropWidth,
    height: bounds.cropHeight,
    byteSize: estimateDataUrlBytes(dataUrl),
  };
}
