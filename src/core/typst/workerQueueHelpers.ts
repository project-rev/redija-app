// =====================================================================
// RedijaApp — Utilitários Puros da Fila e Cache Binário do Worker Typst
// =====================================================================

export const MAX_WORKER_BINARY_ASSET_CACHE = 128;

/**
 * Seleciona apenas os binários de imagem ainda não conhecidos pelo Worker atual
 * e registra seus hashes no conjunto `knownHashes` respeitando o teto de cache.
 */
export function computeUnsentBinaryAssets(
  bytesByHash: Record<string, Uint8Array>,
  knownHashes: Set<string>,
  maxCacheEntries = MAX_WORKER_BINARY_ASSET_CACHE,
): Record<string, Uint8Array> | undefined {
  let unsent: Record<string, Uint8Array> | undefined;

  for (const [hash, bytes] of Object.entries(bytesByHash)) {
    if (knownHashes.has(hash)) {
      // Atualiza recência (LRU) para coincidir com a política de despejo do Worker
      knownHashes.delete(hash);
      knownHashes.add(hash);
      continue;
    }
    if (!unsent) unsent = {};
    unsent[hash] = bytes;
    if (knownHashes.size >= maxCacheEntries) {
      const oldest = knownHashes.keys().next().value;
      if (oldest !== undefined) knownHashes.delete(oldest);
    }
    knownHashes.add(hash);
  }

  return unsent;
}

/**
 * Armazena novos binários recebidos no cache LRU do Worker.
 */
export function storeWorkerBinaryAssets(
  cache: Map<string, Uint8Array>,
  newAssets?: Record<string, Uint8Array>,
  maxCacheEntries = MAX_WORKER_BINARY_ASSET_CACHE,
): void {
  if (!newAssets) return;
  for (const [hash, bytes] of Object.entries(newAssets)) {
    if (cache.has(hash)) {
      cache.delete(hash);
    } else if (cache.size >= maxCacheEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(hash, bytes);
  }
}

export interface SerializedCompileTask {
  id: number;
  kind: 'compile-vector' | 'compile-pdf';
  run: () => Promise<void>;
  onSuperseded: () => void;
}

/**
 * Fila serializada para o singleton `TypstCompiler` no Worker:
 * - Garante execução estritamente sequencial (evita race condition em `resetShadow()`).
 * - Aplica política *latest-wins* para `compile-vector`: jobs obsoletos aguardando na fila
 *   são descartados imediatamente sem executar o WASM.
 * - Jobs `compile-pdf` (exportação) nunca são descartados.
 */
export function createSerializedCompileQueue() {
  let tail: Promise<void> = Promise.resolve();
  let latestVectorId = 0;

  return {
    enqueue(task: SerializedCompileTask): Promise<void> {
      if (task.kind === 'compile-vector' && task.id > latestVectorId) {
        latestVectorId = task.id;
      }

      const execute = async () => {
        if (task.kind === 'compile-vector' && task.id < latestVectorId) {
          task.onSuperseded();
          return;
        }
        await task.run();
      };

      const next = tail.then(execute, execute);
      tail = next.catch(() => {
        // Erros individuais são tratados pelo próprio task.run()
      });
      return next;
    },
    getLatestVectorId(): number {
      return latestVectorId;
    },
  };
}

/**
 * Fila assíncrona estritamente sequencial (mutex) para o singleton `TypstRenderer` no Worker.
 * O objeto WASM/Rust do `TypstRenderer` não é reentrante: duas chamadas concorrentes a
 * `runWithSession` / `renderCanvas` (por exemplo, `render-pages` sobrepondo-se a outro
 * `render-pages`, `get-pages-info` ou `retrievePagesInfo` pós-compilação) disparam
 * `recursive use of an object detected which would lead to unsafe aliasing in rust`.
 */
export function createSerializedTaskQueue() {
  let tail: Promise<void> = Promise.resolve();

  return {
    enqueue<T>(run: () => Promise<T>): Promise<T> {
      const next = tail.then(run, run);
      tail = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
}

