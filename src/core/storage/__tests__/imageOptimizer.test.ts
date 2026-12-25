import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  computeTargetDimensions,
  DEFAULT_PRINT_MAX_SIDE_PX,
  optimizeImageForPrint,
} from '../imageOptimizer';

const originalCreateImageBitmap = globalThis.createImageBitmap;
const originalOffscreenCanvas = globalThis.OffscreenCanvas;

function restoreGlobals(): void {
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    writable: true,
    value: originalCreateImageBitmap,
  });
  Object.defineProperty(globalThis, 'OffscreenCanvas', {
    configurable: true,
    writable: true,
    value: originalOffscreenCanvas,
  });
}

afterEach(() => {
  restoreGlobals();
  vi.restoreAllMocks();
});

describe('computeTargetDimensions', () => {
  it('mantém dimensões inalteradas quando maior lado <= 2500 px', () => {
    expect(computeTargetDimensions(1920, 1080)).toEqual({
      width: 1920,
      height: 1080,
      wasResized: false,
    });
    expect(computeTargetDimensions(2500, 1500)).toEqual({
      width: 2500,
      height: 1500,
      wasResized: false,
    });
  });

  it('redimensiona proporcionalmente imagens paisagem e retrato acima de 2500 px', () => {
    expect(computeTargetDimensions(5000, 2500)).toEqual({
      width: DEFAULT_PRINT_MAX_SIDE_PX,
      height: 1250,
      wasResized: true,
    });
    expect(computeTargetDimensions(2000, 4000)).toEqual({
      width: 1250,
      height: DEFAULT_PRINT_MAX_SIDE_PX,
      wasResized: true,
    });
  });
});

describe('optimizeImageForPrint', () => {
  it('redimensiona > 2500 px e reduz tamanho convertendo imagem opaca para WebP/JPEG', async () => {
    const closeSpy = vi.fn();
    const drawImageSpy = vi.fn();
    const encodedMimes: string[] = [];

    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: vi.fn(async () => ({
        width: 5000,
        height: 3000,
        close: closeSpy,
      })),
    });

    class MockOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext() {
        return {
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'high',
          drawImage: drawImageSpy,
          getImageData: () => ({
            // Todos os pixels opacos (alpha = 255)
            data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]),
          }),
        };
      }
      async convertToBlob(opts?: { type?: string; quality?: number }) {
        const mime = opts?.type ?? 'image/png';
        encodedMimes.push(mime);
        const bytes = mime === 'image/webp' ? new Uint8Array(120) : new Uint8Array(180);
        return new Blob([bytes], { type: mime });
      }
    }

    Object.defineProperty(globalThis, 'OffscreenCanvas', {
      configurable: true,
      writable: true,
      value: MockOffscreenCanvas,
    });

    const originalBlob = new Blob([new Uint8Array(2000)], { type: 'image/png' });
    const result = await optimizeImageForPrint(originalBlob);

    expect(result.wasOptimized).toBe(true);
    expect(result.wasResized).toBe(true);
    expect(result.reason).toBe('optimized');
    expect(result.width).toBe(2500);
    expect(result.height).toBe(1500);
    expect(result.mime).toBe('image/webp');
    expect(result.optimizedBytes).toBe(120);
    expect(result.savedBytes).toBe(2000 - 120);
    expect(encodedMimes).toContain('image/webp');
    expect(drawImageSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('preserva transparência (nunca tenta JPEG quando há pixels com alpha < 255)', async () => {
    const encodedMimes: string[] = [];

    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: vi.fn(async () => ({
        width: 1200,
        height: 800,
        close: vi.fn(),
      })),
    });

    class TransparentMockCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext() {
        return {
          drawImage: vi.fn(),
          getImageData: () => ({
            // Segundo pixel transparente (alpha = 0)
            data: new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0]),
          }),
        };
      }
      async convertToBlob(opts?: { type?: string }) {
        const mime = opts?.type ?? 'image/png';
        encodedMimes.push(mime);
        return new Blob([new Uint8Array(300)], { type: mime });
      }
    }

    Object.defineProperty(globalThis, 'OffscreenCanvas', {
      configurable: true,
      writable: true,
      value: TransparentMockCanvas,
    });

    const originalBlob = new Blob([new Uint8Array(1500)], { type: 'image/png' });
    const result = await optimizeImageForPrint(originalBlob);

    expect(result.wasOptimized).toBe(true);
    expect(encodedMimes).not.toContain('image/jpeg');
    expect(encodedMimes).toEqual(['image/webp', 'image/png']);
  });

  it('descarta resultado e mantém original quando não há redução real de bytes', async () => {
    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: vi.fn(async () => ({
        width: 1000,
        height: 800,
        close: vi.fn(),
      })),
    });

    class LargerOutputCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext() {
        return {
          drawImage: vi.fn(),
          getImageData: () => ({
            data: new Uint8ClampedArray([255, 255, 255, 255]),
          }),
        };
      }
      async convertToBlob(opts?: { type?: string }) {
        return new Blob([new Uint8Array(900)], { type: opts?.type ?? 'image/webp' });
      }
    }

    Object.defineProperty(globalThis, 'OffscreenCanvas', {
      configurable: true,
      writable: true,
      value: LargerOutputCanvas,
    });

    const originalBlob = new Blob([new Uint8Array(500)], { type: 'image/jpeg' });
    const result = await optimizeImageForPrint(originalBlob);

    expect(result.wasOptimized).toBe(false);
    expect(result.reason).toBe('no_size_reduction');
    expect(result.blob).toBe(originalBlob);
    expect(result.savedBytes).toBe(0);
    expect(result.optimizedBytes).toBe(500);
  });

  it('faz fallback seguro retornando o original quando a decodificação falha', async () => {
    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: vi.fn(async () => {
        throw new Error('Decode failure');
      }),
    });

    const originalBlob = new Blob([new Uint8Array(400)], { type: 'image/png' });
    const result = await optimizeImageForPrint(originalBlob);

    expect(result.wasOptimized).toBe(false);
    expect(result.reason).toBe('error');
    expect(result.blob).toBe(originalBlob);
    expect(result.savedBytes).toBe(0);
  });

  it('faz fallback seguro quando createImageBitmap não existe no ambiente', async () => {
    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    const originalBlob = new Blob([new Uint8Array(400)], { type: 'image/webp' });
    const result = await optimizeImageForPrint(originalBlob);

    expect(result.wasOptimized).toBe(false);
    expect(result.reason).toBe('unsupported_environment');
    expect(result.blob).toBe(originalBlob);
  });
});

describe('imageOptimizerClient (Web Worker fallback & otimização em lote)', () => {
  it('faz fallback automático para main thread quando Worker não está disponível', async () => {
    const { optimizeImageForPrintOffThread } = await import('../imageOptimizerClient');
    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    const originalBlob = new Blob([new Uint8Array(300)], { type: 'image/png' });
    const result = await optimizeImageForPrintOffThread(originalBlob);

    expect(result.wasOptimized).toBe(false);
    expect(result.blob).toBe(originalBlob);
  });

  it('processa lote sequencialmente, reporta progresso e contabiliza economia e itens pulados', async () => {
    const { optimizeProjectImagesBatch } = await import('../imageOptimizerClient');
    const order: string[] = [];
    const progressSnapshots: Array<{ completed: number; total: number; totalSavedBytes: number }> =
      [];
    const appliedIds: string[] = [];

    const items = [
      {
        blockId: 'b1',
        imageId: 'img1',
        loadBlob: async () => {
          order.push('load:img1');
          return new Blob([new Uint8Array(1000)], { type: 'image/png' });
        },
      },
      {
        blockId: 'b2',
        imageId: 'img2',
        loadBlob: async () => {
          order.push('load:img2');
          return new Blob([new Uint8Array(500)], { type: 'image/jpeg' });
        },
      },
      {
        blockId: 'b3',
        imageId: 'img3',
        loadBlob: async () => {
          order.push('load:img3');
          return null;
        },
      },
    ];

    const summary = await optimizeProjectImagesBatch(items, {
      optimizer: async (blob) => {
        if (blob.size === 1000) {
          return {
            blob: new Blob([new Uint8Array(300)], { type: 'image/webp' }),
            mime: 'image/webp',
            originalBytes: 1000,
            optimizedBytes: 300,
            savedBytes: 700,
            wasOptimized: true,
            wasResized: true,
            reason: 'optimized',
          };
        }
        return {
          blob,
          mime: blob.type,
          originalBytes: blob.size,
          optimizedBytes: blob.size,
          savedBytes: 0,
          wasOptimized: false,
          wasResized: false,
          reason: 'no_size_reduction',
        };
      },
      onItemOptimized: (item) => {
        order.push(`apply:${item.imageId}`);
        appliedIds.push(item.imageId);
      },
      onProgress: (p) => {
        progressSnapshots.push({
          completed: p.completed,
          total: p.total,
          totalSavedBytes: p.totalSavedBytes,
        });
      },
    });

    expect(order).toEqual(['load:img1', 'apply:img1', 'load:img2', 'load:img3']);
    expect(appliedIds).toEqual(['img1']);
    expect(summary).toEqual({
      total: 3,
      processed: 3,
      optimizedCount: 1,
      skippedCount: 2,
      totalSavedBytes: 700,
      cancelled: false,
    });
    expect(progressSnapshots[0]).toEqual({ completed: 0, total: 3, totalSavedBytes: 0 });
    expect(progressSnapshots[progressSnapshots.length - 1]).toEqual({
      completed: 3,
      total: 3,
      totalSavedBytes: 700,
    });
  });

  it('interrompe imediatamente ao receber AbortSignal preservando imagens já otimizadas', async () => {
    const { optimizeProjectImagesBatch } = await import('../imageOptimizerClient');
    const controller = new AbortController();
    const appliedIds: string[] = [];

    const items = ['img1', 'img2', 'img3'].map((id) => ({
      blockId: `b-${id}`,
      imageId: id,
      loadBlob: async () => new Blob([new Uint8Array(800)], { type: 'image/png' }),
    }));

    const summary = await optimizeProjectImagesBatch(items, {
      signal: controller.signal,
      optimizer: async () => ({
        blob: new Blob([new Uint8Array(200)], { type: 'image/webp' }),
        mime: 'image/webp',
        originalBytes: 800,
        optimizedBytes: 200,
        savedBytes: 600,
        wasOptimized: true,
        wasResized: false,
        reason: 'optimized',
      }),
      onItemOptimized: (item) => {
        appliedIds.push(item.imageId);
        // Cancela após a primeira imagem ser aplicada
        controller.abort();
      },
    });

    expect(appliedIds).toEqual(['img1']);
    expect(summary.cancelled).toBe(true);
    expect(summary.optimizedCount).toBe(1);
    expect(summary.processed).toBe(1);
    expect(summary.totalSavedBytes).toBe(600);
  });
});

