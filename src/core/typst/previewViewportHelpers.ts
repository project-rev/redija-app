// =====================================================================
// RedijaApp — Helpers de Escala Adaptativa e Virtualização do PdfPreview
// =====================================================================

export const MIN_PREVIEW_PIXEL_PER_PT = 1.25;
export const MAX_PREVIEW_PIXEL_PER_PT = 2.5;
/** Teto de lado (px) e pixels totais por canvas para evitar explosão de VRAM em Pôster A0. */
export const MAX_CANVAS_SIDE_PX = 3200;
export const MAX_CANVAS_PIXELS = 8_000_000;

/**
 * Calcula `pixelPerPt` ideal para a largura exibida na tela e o `devicePixelRatio`,
 * respeitando tetos rígidos de dimensão e área de pixels (proteção crítica para Pôster A0).
 * Arredonda em passos de 0.1 para evitar re-rasterizações desnecessárias em micro-ajustes.
 */
export function computeAdaptivePixelPerPt(
  page: { width: number; height: number } | undefined,
  displayWidthPx: number,
  devicePixelRatio = 1,
): number {
  if (!page || page.width <= 0 || page.height <= 0 || displayWidthPx <= 0) {
    return 2;
  }

  const effectiveDpr = Math.min(Math.max(devicePixelRatio || 1, 1), 2);
  let target = (displayWidthPx / page.width) * effectiveDpr;
  target = Math.max(MIN_PREVIEW_PIXEL_PER_PT, Math.min(MAX_PREVIEW_PIXEL_PER_PT, target));

  // Teto por lado (evita textura gigante acima de 3200px)
  const maxBySide = Math.min(MAX_CANVAS_SIDE_PX / page.width, MAX_CANVAS_SIDE_PX / page.height);
  // Teto por área total de pixels (~32 MB RGBA descomprimido)
  const maxByArea = Math.sqrt(MAX_CANVAS_PIXELS / (page.width * page.height));

  const capped = Math.min(target, maxBySide, maxByArea);
  return Math.max(0.25, Math.round(capped * 10) / 10);
}

export interface VisibleRenderWindow {
  /** Conjunto de índices de páginas que devem manter `<canvas>` montado no DOM. */
  mountedIndices: Set<number>;
  /** Lista ordenada de índices a rasterizar (páginas visíveis primeiro, depois overscan). */
  priorityOrder: number[];
}

/**
 * Calcula quais páginas devem estar montadas e em qual ordem devem ser rasterizadas pelo Worker:
 * 1) Páginas efetivamente visíveis no viewport têm prioridade máxima.
 * 2) Páginas vizinhas dentro de `overscan` entram logo em seguida para rolagem suave.
 * 3) Páginas fora da janela são desmontadas para liberar VRAM.
 */
export function computeVisibleRenderWindow(
  totalPages: number,
  visibleIndices: Iterable<number>,
  overscan = 2,
): VisibleRenderWindow {
  const mountedIndices = new Set<number>();
  const priorityOrder: number[] = [];

  if (totalPages <= 0) {
    return { mountedIndices, priorityOrder };
  }

  const clampedVisible: number[] = [];
  for (const idx of visibleIndices) {
    if (Number.isInteger(idx) && idx >= 0 && idx < totalPages) {
      clampedVisible.push(idx);
    }
  }
  clampedVisible.sort((a, b) => a - b);

  // Fallback inicial antes do primeiro callback do IntersectionObserver
  const anchors = clampedVisible.length > 0 ? clampedVisible : [0];

  for (const idx of anchors) {
    if (!mountedIndices.has(idx)) {
      mountedIndices.add(idx);
      priorityOrder.push(idx);
    }
  }

  for (let dist = 1; dist <= overscan; dist++) {
    for (const anchor of anchors) {
      const next = anchor + dist;
      if (next < totalPages && !mountedIndices.has(next)) {
        mountedIndices.add(next);
        priorityOrder.push(next);
      }
      const prev = anchor - dist;
      if (prev >= 0 && !mountedIndices.has(prev)) {
        mountedIndices.add(prev);
        priorityOrder.push(prev);
      }
    }
  }

  return { mountedIndices, priorityOrder };
}
