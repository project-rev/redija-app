// =====================================================================
// RedijaApp — Cliente Lazy do Web Worker de Otimização de Imagens
// =====================================================================
// Instancia o Worker apenas quando o usuário solicita otimização, encerra
// automaticamente após ociosidade e faz fallback transparente para a main
// thread caso o navegador não suporte Worker + OffscreenCanvas.

import {
  optimizeImageForPrint,
  type ImageOptimizationOptions,
  type ImageOptimizationResult,
} from './imageOptimizer';
import type {
  ImageOptimizerWorkerRequest,
  ImageOptimizerWorkerResponse,
} from './imageOptimizer.worker';

const WORKER_TIMEOUT_MS = 30_000;
const WORKER_IDLE_TERMINATE_MS = 15_000;

interface PendingJob {
  resolve: (result: ImageOptimizationResult) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

let workerInstance: Worker | null = null;
let workerFailedPermanently = false;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleTerminate(): void {
  clearIdleTimer();
  if (pendingJobs.size > 0 || !workerInstance) return;
  idleTimer = setTimeout(() => {
    if (pendingJobs.size === 0) {
      terminateImageOptimizerWorker();
    }
  }, WORKER_IDLE_TERMINATE_MS);
}

/**
 * Encerra imediatamente o Worker de otimização de imagens e limpa jobs pendentes.
 */
export function terminateImageOptimizerWorker(): void {
  clearIdleTimer();
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // Ignora erro ao encerrar worker já finalizado
    }
    workerInstance = null;
  }
  for (const [id, job] of pendingJobs.entries()) {
    clearTimeout(job.timer);
    job.reject(new Error('Worker de otimização de imagens foi encerrado.'));
    pendingJobs.delete(id);
  }
}

async function getOrCreateWorker(): Promise<Worker | null> {
  if (workerFailedPermanently) return null;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    return null;
  }

  if (workerInstance) {
    clearIdleTimer();
    return workerInstance;
  }

  try {
    const mod = await import('./imageOptimizer.worker?worker');
    const WorkerCtor = mod.default;
    const worker = new WorkerCtor();

    worker.onmessage = (event: MessageEvent<ImageOptimizerWorkerResponse>) => {
      const data = event.data;
      const job = pendingJobs.get(data.id);
      if (!job) return;
      pendingJobs.delete(data.id);
      clearTimeout(job.timer);
      if (data.ok) {
        job.resolve(data.result);
      } else {
        job.reject(new Error(data.error));
      }
      scheduleIdleTerminate();
    };

    worker.onerror = () => {
      workerFailedPermanently = true;
      terminateImageOptimizerWorker();
    };

    workerInstance = worker;
    return worker;
  } catch {
    workerFailedPermanently = true;
    return null;
  }
}

/**
 * Otimiza uma imagem localmente fora da main thread usando Web Worker sob demanda,
 * com fallback automático e transparente para `optimizeImageForPrint` se o Worker
 * não estiver disponível ou falhar.
 */
export async function optimizeImageForPrintOffThread(
  source: Blob,
  options?: ImageOptimizationOptions,
): Promise<ImageOptimizationResult> {
  const worker = await getOrCreateWorker();
  if (!worker) {
    return optimizeImageForPrint(source, options);
  }

  const id = nextJobId++;

  try {
    return await new Promise<ImageOptimizationResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingJobs.delete(id);
        terminateImageOptimizerWorker();
        reject(new Error('Tempo limite excedido ao otimizar imagem no worker.'));
      }, WORKER_TIMEOUT_MS);

      pendingJobs.set(id, { resolve, reject, timer });

      const request: ImageOptimizerWorkerRequest = {
        id,
        blob: source,
        options,
      };
      worker.postMessage(request);
    });
  } catch {
    // Fallback seguro na main thread se o worker falhar ou sofrer timeout
    return optimizeImageForPrint(source, options);
  }
}

export interface BatchImageOptimizationItem {
  blockId: string;
  imageId: string;
  loadBlob: () => Promise<Blob | null>;
}

export interface BatchOptimizationProgress {
  total: number;
  completed: number;
  optimizedCount: number;
  totalSavedBytes: number;
}

export interface BatchOptimizationSummary {
  total: number;
  processed: number;
  optimizedCount: number;
  skippedCount: number;
  totalSavedBytes: number;
  cancelled: boolean;
}

export interface BatchOptimizationCallbacks {
  options?: ImageOptimizationOptions;
  signal?: AbortSignal;
  /** Permite injetar um otimizador customizado em testes unitários. */
  optimizer?: (
    blob: Blob,
    options?: ImageOptimizationOptions,
  ) => Promise<ImageOptimizationResult>;
  onProgress?: (progress: BatchOptimizationProgress) => void;
  onItemOptimized?: (
    item: BatchImageOptimizationItem,
    result: ImageOptimizationResult,
  ) => Promise<void> | void;
}

/**
 * Executa otimização em lote de forma estritamente sequencial (1 imagem por vez)
 * para evitar picos de RAM/VRAM, com suporte a progresso em tempo real e cancelamento.
 */
export async function optimizeProjectImagesBatch(
  items: BatchImageOptimizationItem[],
  callbacks: BatchOptimizationCallbacks = {},
): Promise<BatchOptimizationSummary> {
  const {
    options,
    signal,
    optimizer = optimizeImageForPrintOffThread,
    onProgress,
    onItemOptimized,
  } = callbacks;

  const total = items.length;
  let processed = 0;
  let optimizedCount = 0;
  let skippedCount = 0;
  let totalSavedBytes = 0;
  let cancelled = false;

  onProgress?.({ total, completed: 0, optimizedCount: 0, totalSavedBytes: 0 });

  for (const item of items) {
    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    try {
      const blob = await item.loadBlob();
      if (signal?.aborted) {
        cancelled = true;
        break;
      }

      if (!blob) {
        skippedCount += 1;
      } else {
        const result = await optimizer(blob, options);
        if (signal?.aborted) {
          cancelled = true;
          break;
        }

        if (result.wasOptimized && result.savedBytes > 0) {
          await onItemOptimized?.(item, result);
          optimizedCount += 1;
          totalSavedBytes += result.savedBytes;
        } else {
          skippedCount += 1;
        }
      }
    } catch {
      skippedCount += 1;
    }

    processed += 1;
    onProgress?.({
      total,
      completed: processed,
      optimizedCount,
      totalSavedBytes,
    });
  }

  return {
    total,
    processed,
    optimizedCount,
    skippedCount,
    totalSavedBytes,
    cancelled,
  };
}
