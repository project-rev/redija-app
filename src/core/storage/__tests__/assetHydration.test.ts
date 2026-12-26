import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearAssetDataUrlCacheForTests,
  db,
  getCachedAssetObjectUrl,
  hydrateProjectAssets,
  listProjects,
  resolveAssetObjectUrl,
  resolveProjectAssetDataUrls,
  saveProject,
} from '../db';
import { createProjectFromTemplate } from '../projectTemplates';
import {
  collectProjectAssetReferences,
  isAssetReference,
  rehydrateProjectBinaryAssets,
} from '@/core/collaboration/yjsDocument';
import type { DocumentProject } from '@/types/document';

const PNG_WORK =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_DEFENSE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const PNG_POSTER =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function buildMultiFormatProject(): DocumentProject {
  const proj = createProjectFromTemplate('tcc', 'TCC Multi-Formato');
  proj.activeFormat = 'work';
  proj.blocks = [
    { id: 'p-1', type: 'paragraph', content: '<p>Texto inicial</p>' },
    {
      id: 'fig-work',
      type: 'image',
      content: '',
      meta: { caption: 'Figura Trabalho', imageDataUrl: PNG_WORK },
    },
  ];
  proj.formats = {
    defense: {
      blocks: [
        {
          id: 'fig-defense',
          type: 'image',
          content: '',
          meta: { caption: 'Figura Slide', imageDataUrl: PNG_DEFENSE },
        },
      ],
      templateConfig: proj.templateConfig,
    },
    poster: {
      blocks: [
        {
          id: 'fig-poster',
          type: 'image',
          content: '',
          meta: { caption: 'Figura Pôster', imageDataUrl: PNG_POSTER },
        },
      ],
      templateConfig: proj.templateConfig,
    },
  };
  return proj;
}

describe('Marco 6A — Hidratação sob demanda por formato ativo e resolução leve de assets', () => {
  beforeEach(async () => {
    await db.projects.clear();
    await db.projectAssets.clear();
    clearAssetDataUrlCacheForTests();
  });

  it('coleta e hidrata apenas os assets do formato ativo, preservando ponteiros nos demais formatos', async () => {
    const proj = buildMultiFormatProject();
    await saveProject(proj, false);
    clearAssetDataUrlCacheForTests();

    const listed = await listProjects();
    const rawFromHome = listed[0];

    expect(collectProjectAssetReferences(rawFromHome)).toHaveLength(3);
    expect(collectProjectAssetReferences(rawFromHome, { scope: 'active' })).toHaveLength(1);
    expect(
      collectProjectAssetReferences(rawFromHome, { scope: 'active', format: 'defense' }),
    ).toHaveLength(1);
    expect(
      collectProjectAssetReferences(rawFromHome, { scope: 'active', format: 'poster' }),
    ).toHaveLength(1);

    // Hidrata apenas o formato ativo ('work')
    const hydratedWork = await hydrateProjectAssets(rawFromHome, { scope: 'active' });
    expect(hydratedWork.blocks.find((b) => b.id === 'fig-work')?.meta?.imageDataUrl).toBe(PNG_WORK);
    // Slides e Pôster permanecem leves (ponteiros `redija-asset:<hash>`) até o usuário trocar de aba
    expect(
      isAssetReference(hydratedWork.formats?.defense?.blocks[0]?.meta?.imageDataUrl),
    ).toBe(true);
    expect(
      isAssetReference(hydratedWork.formats?.poster?.blocks[0]?.meta?.imageDataUrl),
    ).toBe(true);
    // Referência em memória de formatos não alterados é preservada
    expect(hydratedWork.formats).toBe(rawFromHome.formats);

    // Ao trocar para Pôster, hidrata sob demanda apenas o Pôster
    const hydratedPoster = await hydrateProjectAssets(hydratedWork, {
      scope: 'active',
      format: 'poster',
    });
    expect(hydratedPoster.formats?.poster?.blocks[0]?.meta?.imageDataUrl).toBe(PNG_POSTER);
    expect(
      isAssetReference(hydratedPoster.formats?.defense?.blocks[0]?.meta?.imageDataUrl),
    ).toBe(true);
  });

  it('preserva edições concorrentes feitas no texto antes de concluir a hidratação em background', async () => {
    const proj = buildMultiFormatProject();
    await saveProject(proj, false);
    clearAssetDataUrlCacheForTests();

    const rawFromHome = (await listProjects())[0];
    const refs = collectProjectAssetReferences(rawFromHome, { scope: 'active' });
    const resolvedAssets = await resolveProjectAssetDataUrls(refs);

    // Simula o usuário editando o parágrafo logo após abrir o editor instantaneamente
    const editedWhileHydrating: DocumentProject = {
      ...rawFromHome,
      blocks: [
        { id: 'p-1', type: 'paragraph', content: '<p>Texto digitado imediatamente</p>' },
        rawFromHome.blocks[1],
      ],
    };

    const merged = rehydrateProjectBinaryAssets(editedWhileHydrating, resolvedAssets);
    expect(merged.blocks[0].content).toBe('<p>Texto digitado imediatamente</p>');
    expect(merged.blocks[1].meta?.imageDataUrl).toBe(PNG_WORK);
  });

  it('resolveAssetObjectUrl retorna URL pronta para <img> e mantém cache por hash', async () => {
    const proj = buildMultiFormatProject();
    await saveProject(proj, false);
    clearAssetDataUrlCacheForTests();

    const rawFromHome = (await listProjects())[0];
    const ref = rawFromHome.blocks[1].meta!.imageDataUrl!;
    expect(isAssetReference(ref)).toBe(true);
    expect(getCachedAssetObjectUrl(ref)).toBeUndefined();

    const url = await resolveAssetObjectUrl(ref);
    expect(url).toBeTruthy();
    expect(url!.startsWith('blob:') || url!.startsWith('data:image/png;base64,')).toBe(true);
    expect(getCachedAssetObjectUrl(ref)).toBe(url);
  });
});
