/// <reference lib="webworker" />
// =====================================================================
// RedijaApp — Web Worker do Compilador e Renderizador Typst WASM
// Executa tanto a compilação quanto a renderização vetorial fora da
// thread principal para garantir digitação e UI sempre a 60 fps.
// =====================================================================

import {
  createTypstCompiler,
  createTypstFontBuilder,
  CompileFormatEnum,
  type TypstCompiler,
} from '@myriaddreamin/typst.ts/dist/esm/compiler.mjs';
import {
  createTypstRenderer,
  type TypstRenderer,
  type RenderSession,
} from '@myriaddreamin/typst.ts/dist/esm/renderer.mjs';
import {
  loadFonts,
  withAccessModel,
  withPackageRegistry,
} from '@myriaddreamin/typst.ts/dist/esm/options.init.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasmUrl from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import type { TypstDiagnostic } from './diagnostics';
import {
  BUNDLED_FONT_FILES,
  getCdnUrlsForFont,
  getFontCacheKey,
  type RequestedFontDescriptor,
} from './fontCatalog';
import {
  createTypstMemoryAccessModel,
  splitCompileFiles,
  WorkerPackageRegistry,
} from './packageRegistry';
import {
  createSerializedCompileQueue,
  createSerializedTaskQueue,
  storeWorkerBinaryAssets,
} from './workerQueueHelpers';
import { normalizeSyncAnchors, type SyncAnchor } from './syncAnchors';

export interface PageDimension {
  pageOffset: number;
  width: number;
  height: number;
}

export interface WorkerCompileRequest {
  id: number;
  type: 'compile-vector' | 'compile-pdf';
  files: Record<string, string>;
  binaryFiles?: Record<string, Uint8Array>;
  binaryAssetManifest?: Record<string, string>;
  newBinaryAssets?: Record<string, Uint8Array>;
  keepArtifactInWorker?: boolean;
  extractSyncAnchors?: boolean;
  requestedFont?: RequestedFontDescriptor;
  packageArchives?: Record<string, Uint8Array>;
}

export interface WorkerRenderPagesRequest {
  id: number;
  type: 'render-pages';
  artifact?: Uint8Array;
  artifactId?: number;
  pixelPerPt?: number;
  backgroundColor?: string;
  /** Índices específicos a rasterizar (em ordem de prioridade). Omitido = todas as páginas. */
  pageIndices?: number[];
}

export interface WorkerCancelRenderRequest {
  type: 'cancel-render';
}

export interface WorkerGetPagesInfoRequest {
  id: number;
  type: 'get-pages-info';
  artifact?: Uint8Array;
  artifactId?: number;
}

export type WorkerRequest =
  | WorkerCompileRequest
  | WorkerRenderPagesRequest
  | WorkerCancelRenderRequest
  | WorkerGetPagesInfoRequest;

export interface WorkerCompileResponse {
  id: number;
  type: 'compile-vector' | 'compile-pdf';
  artifact?: Uint8Array;
  artifactId?: number;
  pages?: PageDimension[];
  syncAnchors?: SyncAnchor[];
  diagnostics: TypstDiagnostic[];
  compileTimeMs: number;
  superseded?: boolean;
  error?: string;
}

export interface WorkerPageRenderedMessage {
  id: number;
  type: 'page-rendered';
  pageIndex: number;
  totalPages: number;
  info: PageDimension;
  imageBitmap: ImageBitmap;
  widthPx: number;
  heightPx: number;
}

export interface WorkerRenderPagesDoneMessage {
  id: number;
  type: 'render-pages-done';
  pagesInfo: PageDimension[];
  error?: string;
}

export interface WorkerGetPagesInfoResponse {
  id: number;
  type: 'get-pages-info';
  pages?: PageDimension[];
  error?: string;
}

let compilerPromise: Promise<TypstCompiler> | null = null;
let rendererPromise: Promise<TypstRenderer> | null = null;
let latestRenderRequestId = 0;
let baseFontBuffersPromise: Promise<Uint8Array[]> | null = null;
const remoteFontBufferCache = new Map<string, Uint8Array | null>();
let activeFontCacheKey = 'bundled';
let fontUpdateQueue: Promise<void> = Promise.resolve();
const workerAccessModel = createTypstMemoryAccessModel();
const workerPackageRegistry = new WorkerPackageRegistry(workerAccessModel);
const binaryAssetCache = new Map<string, Uint8Array>();
const compileQueue = createSerializedCompileQueue();
const renderQueue = createSerializedTaskQueue();
const MAX_RETAINED_VECTOR_ARTIFACTS = 4;
const compiledVectorArtifacts = new Map<number, Uint8Array>();

function storeCompiledVectorArtifact(artifactId: number, bytes: Uint8Array): void {
  if (compiledVectorArtifacts.has(artifactId)) {
    compiledVectorArtifacts.delete(artifactId);
  } else if (compiledVectorArtifacts.size >= MAX_RETAINED_VECTOR_ARTIFACTS) {
    const oldest = compiledVectorArtifacts.keys().next().value;
    if (oldest !== undefined) compiledVectorArtifacts.delete(oldest);
  }
  compiledVectorArtifacts.set(artifactId, bytes);
}

function resolveVectorArtifact(artifact?: Uint8Array, artifactId?: number): Uint8Array | null {
  if (artifact) return artifact;
  if (typeof artifactId === 'number') {
    return compiledVectorArtifacts.get(artifactId) ?? null;
  }
  return null;
}

function resolveFontUrls(): string[] {
  const origin = self.location?.origin || '';
  const base = import.meta.env.BASE_URL || '/';
  const cleanBase = base === './' || base === '.' ? '/' : base.endsWith('/') ? base : `${base}/`;
  const basePath = cleanBase.startsWith('/') ? cleanBase : `/${cleanBase}`;
  const root = origin ? `${origin}${basePath}` : basePath;
  const normalizedRoot = root.endsWith('/') ? root : `${root}/`;
  return BUNDLED_FONT_FILES.map((file) => `${normalizedRoot}${file.replace(/^\/+/, '')}`);
}

function isValidFontBinary(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];
  const isTtf = b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00;
  const isTrue = b0 === 0x74 && b1 === 0x72 && b2 === 0x75 && b3 === 0x65; // 'true'
  const isOtf = b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f; // 'OTTO'
  const isTtc = b0 === 0x74 && b1 === 0x74 && b2 === 0x63 && b3 === 0x66; // 'ttcf'
  return isTtf || isTrue || isOtf || isTtc;
}

async function getBaseFontBuffers(): Promise<Uint8Array[]> {
  if (!baseFontBuffersPromise) {
    baseFontBuffersPromise = Promise.all(
      resolveFontUrls().map(async (url) => {
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Falha ao carregar fonte base ${url}: ${res.status}`);
        }
        return new Uint8Array(await res.arrayBuffer());
      }),
    ).catch((err) => {
      baseFontBuffersPromise = null;
      throw err;
    });
  }
  return baseFontBuffersPromise;
}

async function fetchRemoteFontBuffer(url: string): Promise<Uint8Array | null> {
  if (remoteFontBufferCache.has(url)) {
    return remoteFontBufferCache.get(url) ?? null;
  }

  try {
    const fetchOpts: RequestInit =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? { signal: AbortSignal.timeout(8000) }
        : {};
    const res = await fetch(url, fetchOpts);
    if (!res.ok) {
      if (res.status === 404 || res.status === 400) {
        remoteFontBufferCache.set(url, null);
      }
      return null;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!isValidFontBinary(bytes)) {
      remoteFontBufferCache.set(url, null);
      return null;
    }
    remoteFontBufferCache.set(url, bytes);
    return bytes;
  } catch {
    // Falha de rede / offline: não envenena cache para permitir nova tentativa se voltar online
    return null;
  }
}

async function ensureCompilerFonts(
  compiler: TypstCompiler,
  requestedFont?: RequestedFontDescriptor,
): Promise<void> {
  if (!requestedFont || requestedFont.fontFamily === 'serif' || requestedFont.fontFamily === 'sans') {
    return;
  }

  const urls = getCdnUrlsForFont(requestedFont.fontFamily, requestedFont.customFontFamily);
  if (urls.length === 0) return;

  const targetKey = getFontCacheKey(requestedFont.fontFamily, requestedFont.customFontFamily);
  if (activeFontCacheKey === targetKey) return;

  const task = fontUpdateQueue.then(async () => {
    if (activeFontCacheKey === targetKey) return;

    const fetched = await Promise.all(urls.map(fetchRemoteFontBuffer));
    const extraBuffers = fetched.filter((b): b is Uint8Array => b !== null);
    if (extraBuffers.length === 0) {
      return;
    }

    const baseBuffers = await getBaseFontBuffers();
    const builder = createTypstFontBuilder();
    await builder.init({ getModule: () => compilerWasmUrl });

    for (const buf of baseBuffers) {
      await builder.addFontData(buf);
    }
    for (const buf of extraBuffers) {
      await builder.addFontData(buf);
    }

    await builder.build(async (fonts) => {
      compiler.setFonts(fonts);
    });
    activeFontCacheKey = targetKey;
  });

  fontUpdateQueue = task.catch((err) => {
    console.warn('[TypstFonts] Fallback silencioso para fontes locais embutidas:', err);
  });

  await fontUpdateQueue;
}

async function getCompiler(): Promise<TypstCompiler> {
  if (!compilerPromise) {
    compilerPromise = (async () => {
      try {
        const instance = createTypstCompiler();
        const baseBuffers = await getBaseFontBuffers();
        await instance.init({
          getModule: () => compilerWasmUrl,
          beforeBuild: [
            loadFonts(baseBuffers, {
              assets: false,
            }),
            withAccessModel(workerAccessModel),
            withPackageRegistry(workerPackageRegistry),
          ],
        });
        return instance;
      } catch (err) {
        compilerPromise = null;
        throw err;
      }
    })();
  }
  return compilerPromise;
}

/**
 * Idade máxima (em compilações) dos resultados memoizados pelo Typst. O editor
 * recompila a cada alteração, como um modo watch; 30 é o valor que o typst.ts
 * sugere para esse uso.
 */
const COMPILE_CACHE_MAX_AGE = 30;

/**
 * Sem esta limpeza, os resultados memoizados de cada versão compilada ficam na
 * memória do WASM e uma sessão longa de edição pode esgotá-la. O typst.ts expõe
 * `evictCache` a partir da 0.8.
 */
async function evictCompilerCache(compiler: TypstCompiler): Promise<void> {
  try {
    await compiler.evictCache(COMPILE_CACHE_MAX_AGE);
  } catch (err) {
    console.warn('[Typst] Falha ao limpar o cache de compilação:', err);
  }
}

async function getRenderer(): Promise<TypstRenderer> {
  if (!rendererPromise) {
    rendererPromise = (async () => {
      try {
        const instance = createTypstRenderer();
        await instance.init({
          getModule: () => rendererWasmUrl,
        });
        return instance;
      } catch (err) {
        rendererPromise = null;
        throw err;
      }
    })();
  }
  return rendererPromise;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const data = event.data;

  if (data.type === 'compile-vector' || data.type === 'compile-pdf') {
    const {
      id,
      type,
      files,
      binaryFiles,
      binaryAssetManifest,
      newBinaryAssets,
      keepArtifactInWorker,
      extractSyncAnchors,
      requestedFont,
      packageArchives,
    } = data;

    // Registra novos binários imediatamente ao receber a mensagem (mesmo se o job for superseded)
    storeWorkerBinaryAssets(binaryAssetCache, newBinaryAssets);

    void compileQueue.enqueue({
      id,
      kind: type,
      onSuperseded: () => {
        const response: WorkerCompileResponse = {
          id,
          type,
          diagnostics: [],
          compileTimeMs: 0,
          superseded: true,
        };
        self.postMessage(response);
      },
      run: async () => {
        const start = performance.now();
        try {
          const compiler = await getCompiler();
          await ensureCompilerFonts(compiler, requestedFont);

          if (type === 'compile-vector' && id < compileQueue.getLatestVectorId()) {
            const response: WorkerCompileResponse = {
              id,
              type,
              diagnostics: [],
              compileTimeMs: 0,
              superseded: true,
            };
            self.postMessage(response);
            return;
          }

          const { sourceFiles, packageFiles } = splitCompileFiles(files);
          workerPackageRegistry.setRequestPackages(packageArchives, packageFiles);
          compiler.resetShadow();

          for (const [name, content] of Object.entries(sourceFiles)) {
            const virtualPath = name.startsWith('/') ? name : `/${name}`;
            compiler.addSource(virtualPath, content);
          }

          if (binaryAssetManifest) {
            for (const [path, hash] of Object.entries(binaryAssetManifest)) {
              const bytes = binaryAssetCache.get(hash);
              if (bytes) {
                // Atualiza recência no cache LRU
                binaryAssetCache.delete(hash);
                binaryAssetCache.set(hash, bytes);
                const virtualPath = path.startsWith('/') ? path : `/${path}`;
                compiler.mapShadow(virtualPath, bytes);
              }
            }
          }

          if (binaryFiles) {
            for (const [path, bytes] of Object.entries(binaryFiles)) {
              const virtualPath = path.startsWith('/') ? path : `/${path}`;
              compiler.mapShadow(virtualPath, bytes);
            }
          }

          const format =
            type === 'compile-pdf' ? CompileFormatEnum.pdf : CompileFormatEnum.vector;

          let artifact: Uint8Array | undefined;
          let diagnostics: TypstDiagnostic[];
          let syncAnchors: SyncAnchor[] | undefined = undefined;

          if (type === 'compile-vector' && extractSyncAnchors) {
            // Usa `runWithWorld` para compilar o vetor e consultar `<redija-sync>` no mesmo
            // snapshot já compilado (evita também o bug de duplo `JSON.parse` em `compiler.query`
            // no `@myriaddreamin/typst.ts@0.8.0-rc4`).
            const worldResult = await compiler.runWithWorld(
              { mainFilePath: '/main.typ' },
              async (world) => {
                const res = await world.vector({ diagnostics: 'full' });
                let anchors: SyncAnchor[] | undefined;
                if (res.result) {
                  try {
                    const rawAnchors = await world.query({
                      selector: '<redija-sync>',
                      field: 'value',
                    });
                    anchors = normalizeSyncAnchors(rawAnchors);
                  } catch (syncErr) {
                    console.warn('[TypstSync] Falha ao consultar âncoras de sincronização:', syncErr);
                  }
                }
                return {
                  result: res.result,
                  diagnostics: (res.diagnostics ?? []) as TypstDiagnostic[],
                  syncAnchors: anchors,
                };
              },
            );
            artifact = worldResult.result;
            diagnostics = worldResult.diagnostics;
            syncAnchors = worldResult.syncAnchors;
          } else {
            const compileResult = await compiler.compile({
              mainFilePath: '/main.typ',
              format,
              diagnostics: 'full',
            });
            artifact = compileResult.result;
            diagnostics = (compileResult.diagnostics ?? []) as TypstDiagnostic[];
          }

          const compileTimeMs = Math.round(performance.now() - start);
          await evictCompilerCache(compiler);

          let pages: PageDimension[] | undefined = undefined;

          // Se for compilação vetorial com sucesso, já extrai os metadados de página no próprio worker
          if (type === 'compile-vector' && artifact) {
            if (keepArtifactInWorker) {
              storeCompiledVectorArtifact(id, artifact);
            }
            try {
              pages = await renderQueue.enqueue(async () => {
                const renderer = await getRenderer();
                return renderer.runWithSession(
                  {
                    format: 'vector',
                    artifactContent: artifact,
                  },
                  async (session: RenderSession) => session.retrievePagesInfo(),
                );
              });
            } catch (pageErr) {
              console.warn('Erro ao obter metadados de páginas no compilador:', pageErr);
            }
          }

          if (type === 'compile-vector' && artifact && keepArtifactInWorker) {
            const response: WorkerCompileResponse = {
              id,
              type,
              artifactId: id,
              pages,
              syncAnchors,
              diagnostics,
              compileTimeMs,
            };
            self.postMessage(response);
            return;
          }

          const response: WorkerCompileResponse = {
            id,
            type,
            artifact,
            pages,
            syncAnchors,
            diagnostics,
            compileTimeMs,
          };

          if (artifact) {
            self.postMessage(response, [artifact.buffer]);
          } else {
            self.postMessage(response);
          }
        } catch (err) {
          const compileTimeMs = Math.round(performance.now() - start);
          const response: WorkerCompileResponse = {
            id,
            type,
            diagnostics: [],
            compileTimeMs,
            error: err instanceof Error ? err.message : String(err),
          };
          self.postMessage(response);
        }
      },
    });
    return;
  }

  if (data.type === 'get-pages-info') {
    const { id, artifact, artifactId } = data;
    void renderQueue.enqueue(async () => {
      try {
        const resolved = resolveVectorArtifact(artifact, artifactId);
        if (!resolved) {
          throw new Error('Artefato vetorial não disponível no worker.');
        }
        const renderer = await getRenderer();
        const pages = await renderer.runWithSession(
          {
            format: 'vector',
            artifactContent: resolved,
          },
          async (session: RenderSession) => session.retrievePagesInfo(),
        );
        const res: WorkerGetPagesInfoResponse = { id, type: 'get-pages-info', pages };
        self.postMessage(res);
      } catch (err) {
        const res: WorkerGetPagesInfoResponse = {
          id,
          type: 'get-pages-info',
          error: err instanceof Error ? err.message : String(err),
        };
        self.postMessage(res);
      }
    });
    return;
  }

  if (data.type === 'cancel-render') {
    latestRenderRequestId = 0;
    return;
  }

  if (data.type === 'render-pages') {
    const {
      id,
      artifact,
      artifactId,
      pixelPerPt = 2.5,
      backgroundColor = '#ffffff',
      pageIndices,
    } = data;
    latestRenderRequestId = id;

    void renderQueue.enqueue(async () => {
      // Descarta imediatamente se já chegou um pedido mais recente ou cancelamento enquanto aguardava na fila
      if (latestRenderRequestId !== id) {
        return;
      }
      try {
        const resolved = resolveVectorArtifact(artifact, artifactId);
        if (!resolved) {
          if (latestRenderRequestId === id) {
            const doneMsg: WorkerRenderPagesDoneMessage = {
              id,
              type: 'render-pages-done',
              pagesInfo: [],
            };
            self.postMessage(doneMsg);
          }
          return;
        }
        const renderer = await getRenderer();
        await renderer.runWithSession(
          {
            format: 'vector',
            artifactContent: resolved,
          },
          async (session: RenderSession) => {
            const pagesInfo = session.retrievePagesInfo();
            const indicesToRender =
              Array.isArray(pageIndices) && pageIndices.length > 0
                ? pageIndices.filter((idx) => idx >= 0 && idx < pagesInfo.length)
                : Array.from({ length: pagesInfo.length }, (_, idx) => idx);

            for (const i of indicesToRender) {
              // Se uma solicitação de renderização mais recente chegou ou foi cancelada, interrompe
              if (latestRenderRequestId !== id) {
                return;
              }

              const info = pagesInfo[i];
              const widthPx = Math.ceil(info.width * pixelPerPt);
              const heightPx = Math.ceil(info.height * pixelPerPt);

              if (typeof OffscreenCanvas !== 'undefined') {
                const offscreen = new OffscreenCanvas(widthPx, heightPx);
                const ctx = offscreen.getContext('2d');
                if (ctx) {
                  await renderer.renderCanvas({
                    renderSession: session,
                    canvas: ctx as unknown as CanvasRenderingContext2D,
                    pageOffset: info.pageOffset,
                    pixelPerPt,
                    backgroundColor,
                    dataSelection: {
                      body: true,
                    },
                  });

                  if (latestRenderRequestId !== id) {
                    return;
                  }

                  const imageBitmap = offscreen.transferToImageBitmap();
                  const msg: WorkerPageRenderedMessage = {
                    id,
                    type: 'page-rendered',
                    pageIndex: i,
                    totalPages: pagesInfo.length,
                    info,
                    imageBitmap,
                    widthPx,
                    heightPx,
                  };
                  self.postMessage(msg, [imageBitmap]);
                }
              }
            }

            if (latestRenderRequestId === id) {
              const doneMsg: WorkerRenderPagesDoneMessage = {
                id,
                type: 'render-pages-done',
                pagesInfo,
              };
              self.postMessage(doneMsg);
            }
          },
        );
      } catch (err) {
        if (latestRenderRequestId === id) {
          const doneMsg: WorkerRenderPagesDoneMessage = {
            id,
            type: 'render-pages-done',
            pagesInfo: [],
            error: err instanceof Error ? err.message : String(err),
          };
          self.postMessage(doneMsg);
        }
      }
    });
  }
};
