// =====================================================================
// RedijaApp — Web Worker Sob Demanda para Otimização Local de Imagens
// =====================================================================
// Executa decodificação (createImageBitmap), redimensionamento/varredura de
// transparência (OffscreenCanvas) e compressão WebP/JPEG fora da main thread.

import {
  optimizeImageForPrint,
  type ImageOptimizationOptions,
  type ImageOptimizationResult,
} from './imageOptimizer';

export interface ImageOptimizerWorkerRequest {
  id: number;
  blob: Blob;
  options?: ImageOptimizationOptions;
}

export type ImageOptimizerWorkerResponse =
  | { id: number; ok: true; result: ImageOptimizationResult }
  | { id: number; ok: false; error: string };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<ImageOptimizerWorkerRequest>) => void) | null;
  postMessage: (message: ImageOptimizerWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<ImageOptimizerWorkerRequest>) => {
  const { id, blob, options } = event.data;

  void optimizeImageForPrint(blob, options)
    .then((result) => {
      workerScope.postMessage({ id, ok: true, result });
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Erro desconhecido no worker de imagem';
      workerScope.postMessage({ id, ok: false, error: message });
    });
};
