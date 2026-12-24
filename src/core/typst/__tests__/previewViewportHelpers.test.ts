import { describe, it, expect } from 'vitest';
import {
  computeAdaptivePixelPerPt,
  computeVisibleRenderWindow,
  createCanvasVramLruBudget,
  MAX_CANVAS_PIXELS,
  MAX_CANVAS_SIDE_PX,
} from '../previewViewportHelpers';

describe('previewViewportHelpers — Escala adaptativa, virtualização e orçamento LRU de VRAM', () => {
  it('ajusta pixelPerPt à largura exibida/DPR em A4 e limita supersampling excessivo', () => {
    const a4 = { width: 595.28, height: 841.89 };

    // Painel estreito (360px, DPR 1): não desperdiça 2.5x; fica próximo ao piso legível
    const narrow = computeAdaptivePixelPerPt(a4, 360, 1);
    expect(narrow).toBeGreaterThanOrEqual(1.2);
    expect(narrow).toBeLessThanOrEqual(1.4);

    // Painel amplo em tela Retina (800px, DPR 2): respeita o teto de 2.5
    const wideRetina = computeAdaptivePixelPerPt(a4, 800, 2);
    expect(wideRetina).toBe(2.5);
  });

  it('impõe teto de VRAM seguro para Pôster A0 (evitando canvas de ~200 MB)', () => {
    const posterA0 = { width: 2383.94, height: 3370.39 };
    const ppt = computeAdaptivePixelPerPt(posterA0, 1200, 2);

    const widthPx = Math.ceil(posterA0.width * ppt);
    const heightPx = Math.ceil(posterA0.height * ppt);

    expect(widthPx).toBeLessThanOrEqual(MAX_CANVAS_SIDE_PX + 100);
    expect(heightPx).toBeLessThanOrEqual(MAX_CANVAS_SIDE_PX + 100);
    expect(widthPx * heightPx).toBeLessThanOrEqual(MAX_CANVAS_PIXELS * 1.15);
  });

  it('calcula janela ativa + overscan e prioriza páginas visíveis primeiro', () => {
    // TCC de 60 páginas com usuário visualizando páginas 42 e 43 (índices 41 e 42)
    const { mountedIndices, priorityOrder } = computeVisibleRenderWindow(60, [42, 41], 2);

    // Páginas visíveis vêm primeiro na ordem de rasterização do Worker
    expect(priorityOrder.slice(0, 2)).toEqual([41, 42]);
    expect(Array.from(mountedIndices).sort((a, b) => a - b)).toEqual([39, 40, 41, 42, 43, 44]);
    expect(mountedIndices.size).toBe(6);

    // Fallback inicial (antes do primeiro callback do IntersectionObserver)
    const initial = computeVisibleRenderWindow(20, [], 2);
    expect(initial.priorityOrder).toEqual([0, 1, 2]);
    expect(Array.from(initial.mountedIndices).sort((a, b) => a - b)).toEqual([0, 1, 2]);

    // Documento vazio
    const empty = computeVisibleRenderWindow(0, [0], 2);
    expect(empty.mountedIndices.size).toBe(0);
    expect(empty.priorityOrder).toEqual([]);
  });

  it('mantém páginas em cache enquanto dentro do orçamento e despeja LRU fora da janela protegida', () => {
    // Cada página 100x100 RGBA = 40.000 bytes; orçamento para 2 páginas (80.000 bytes)
    const budget = createCanvasVramLruBudget(80_000);

    expect(budget.touch(0, 100, 100, new Set([0]))).toEqual([]);
    expect(budget.touch(1, 100, 100, new Set([0, 1]))).toEqual([]);
    expect(budget.getTotalBytes()).toBe(80_000);

    // Atualiza recência da página 0 -> página 1 passa a ser a mais antiga
    expect(budget.touch(0, 100, 100, new Set([0]))).toEqual([]);

    // Entra página 2 com janela protegida {2}; página 1 (LRU) é despejada
    expect(budget.touch(2, 100, 100, new Set([2]))).toEqual([1]);
    expect(budget.getTotalBytes()).toBe(80_000);
    expect(budget.size()).toBe(2);

    // Não despeja páginas dentro de protectedIndices mesmo acima do orçamento
    expect(budget.touch(3, 100, 100, new Set([0, 2, 3]))).toEqual([]);
    expect(budget.size()).toBe(3);

    budget.remove(0);
    expect(budget.getTotalBytes()).toBe(80_000);

    budget.clear();
    expect(budget.getTotalBytes()).toBe(0);
    expect(budget.size()).toBe(0);
  });
});
