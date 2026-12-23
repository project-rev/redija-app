import { describe, it, expect, vi } from 'vitest';
import {
  computeUnsentBinaryAssets,
  createSerializedCompileQueue,
  storeWorkerBinaryAssets,
} from '../workerQueueHelpers';
import {
  extractBinaryAssetManifest,
  generateTypstFiles,
} from '@/core/transpiler/typstGenerator';
import { createProjectFromTemplate } from '@/core/storage/projectTemplates';

describe('workerQueueHelpers — Cache binário LRU e fila latest-wins do Worker Typst', () => {
  it('envia apenas binários ainda não cacheados e ressincroniza após limpeza (restartWorker)', () => {
    const known = new Set<string>();
    const workerCache = new Map<string, Uint8Array>();

    const imgA = new Uint8Array([1, 2, 3]);
    const imgB = new Uint8Array([4, 5, 6]);

    // 1ª compilação: envia A e B
    const first = computeUnsentBinaryAssets({ hashA: imgA, hashB: imgB }, known);
    expect(first).toEqual({ hashA: imgA, hashB: imgB });
    storeWorkerBinaryAssets(workerCache, first);
    expect(workerCache.get('hashA')).toBe(imgA);
    expect(workerCache.get('hashB')).toBe(imgB);

    // 2ª compilação com mesmas imagens: 0 bytes enviados
    const second = computeUnsentBinaryAssets({ hashA: imgA, hashB: imgB }, known);
    expect(second).toBeUndefined();

    // 3ª compilação com nova imagem C: envia somente C
    const imgC = new Uint8Array([7, 8, 9]);
    const third = computeUnsentBinaryAssets({ hashA: imgA, hashB: imgB, hashC: imgC }, known);
    expect(third).toEqual({ hashC: imgC });
    storeWorkerBinaryAssets(workerCache, third);
    expect(workerCache.size).toBe(3);

    // Após restartWorker (limpeza de known): reenvia tudo
    known.clear();
    const afterRestart = computeUnsentBinaryAssets({ hashA: imgA, hashC: imgC }, known);
    expect(afterRestart).toEqual({ hashA: imgA, hashC: imgC });
  });

  it('descarta compilações compile-vector intermediárias (latest-wins) sem descartar compile-pdf e sem sobrepor execuções', async () => {
    const queue = createSerializedCompileQueue();
    const log: string[] = [];
    const superseded: number[] = [];

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = queue.enqueue({
      id: 1,
      kind: 'compile-vector',
      onSuperseded: () => superseded.push(1),
      run: async () => {
        log.push('start:1');
        await firstGate;
        log.push('end:1');
      },
    });

    // Aguarda p1 entrar em execução no WASM antes de chegarem os jobs seguintes
    await Promise.resolve();

    const p2 = queue.enqueue({
      id: 2,
      kind: 'compile-vector',
      onSuperseded: () => superseded.push(2),
      run: async () => {
        log.push('run:2');
      },
    });

    const pPdf = queue.enqueue({
      id: 3,
      kind: 'compile-pdf',
      onSuperseded: () => superseded.push(3),
      run: async () => {
        log.push('run:pdf:3');
      },
    });

    const p4 = queue.enqueue({
      id: 4,
      kind: 'compile-vector',
      onSuperseded: () => superseded.push(4),
      run: async () => {
        log.push('run:4');
      },
    });

    releaseFirst();
    await Promise.all([p1, p2, pPdf, p4]);

    expect(superseded).toEqual([2]);
    expect(log).toEqual(['start:1', 'end:1', 'run:pdf:3', 'run:4']);
  });

  it('extractBinaryAssetManifest deduplica imagens iguais e generateTypstFiles envia somente o template ativo', () => {
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const project = createProjectFromTemplate('tcc', 'TCC Manifesto');
    project.metadata.institutionLogoDataUrl = tinyPng;
    project.blocks.push({
      id: 'fig-1',
      type: 'image',
      content: '',
      meta: { imageDataUrl: tinyPng, caption: 'Teste' },
    });

    const { manifest, bytesByHash } = extractBinaryAssetManifest(project);
    expect(Object.keys(manifest)).toEqual([
      '/assets/logo_instituicao.png',
      '/assets/img_fig-1.png',
    ]);
    expect(manifest['/assets/logo_instituicao.png']).toBe(manifest['/assets/img_fig-1.png']);
    expect(Object.keys(bytesByHash)).toHaveLength(1);

    const files = generateTypstFiles(project);
    expect(files['abnt.typ']).toBeDefined();
    expect(files['main.typ']).toBeDefined();
    expect(files['ieee.typ']).toBeUndefined();
    expect(files['sbc.typ']).toBeUndefined();
    expect(files['poster.typ']).toBeUndefined();
    expect(files['presentation.typ']).toBeUndefined();

    // Evita warning de import não utilizado caso vi seja usado em extensões futuras
    expect(vi).toBeDefined();
  });
});
