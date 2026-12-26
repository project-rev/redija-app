import { describe, expect, it } from 'vitest';
import {
  clampCropRect,
  computeTransformedPixelBounds,
  FULL_CROP_RECT,
} from '../imageTransform';

describe('imageTransform helpers', () => {
  it('normaliza retângulos de recorte fora dos limites para [0, 1]', () => {
    const rect = clampCropRect({ x: -0.2, y: 0.99, width: 2, height: 0.5 });
    expect(rect.x).toBe(0);
    expect(rect.y).toBeCloseTo(0.95);
    expect(rect.width).toBe(1);
    expect(rect.height).toBeCloseTo(0.05);
  });

  it('retorna FULL_CROP_RECT quando crop é nulo ou indefinido', () => {
    expect(clampCropRect(null)).toEqual(FULL_CROP_RECT);
    expect(clampCropRect(undefined)).toEqual(FULL_CROP_RECT);
  });

  it('troca largura e altura ao girar 90° ou 270° e aplica recorte proporcional', () => {
    const bounds = computeTransformedPixelBounds(1000, 500, {
      rotation: 90,
      crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 },
    });
    expect(bounds.rotatedWidth).toBe(500);
    expect(bounds.rotatedHeight).toBe(1000);
    expect(bounds.cropX).toBe(50);
    expect(bounds.cropY).toBe(200);
    expect(bounds.cropWidth).toBe(250);
    expect(bounds.cropHeight).toBe(500);
  });
});
