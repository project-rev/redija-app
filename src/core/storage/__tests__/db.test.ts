import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  db,
  clearAssetDataUrlCacheForTests,
  getProject,
  listProjects,
  listTrashedProjects,
  saveProject,
  duplicateProject,
  moveProjectToTrash,
  restoreProjectFromTrash,
  purgeExpiredTrash,
  getRemainingTrashDays,
  deleteProject,
  loadInitialActiveProject,
  serializeBackup,
  parseBackup,
} from '../db';
import { createProjectFromTemplate } from '../projectTemplates';
import {
  calculateProjectImageBytes,
  getDataUrlByteSize,
  MAX_PROJECT_IMAGE_BYTES,
  validateImageUploadForProject,
} from '../imageQuota';

describe('Persistência IndexedDB (Dexie) e Backup .redija', () => {
  beforeEach(async () => {
    await db.projects.clear();
    await db.projectAssets.clear();
    clearAssetDataUrlCacheForTests();
  });

  it('retorna lista vazia quando o banco está vazio sem criar projetos automáticos', async () => {
    const { activeProject, allProjects } = await loadInitialActiveProject();
    expect(allProjects).toHaveLength(0);
    expect(activeProject).toBeNull();
  });

  it('salva, duplica e exclui projetos no IndexedDB', async () => {
    const proj = createProjectFromTemplate('artigo', 'Artigo sobre IA');
    await saveProject(proj, false);

    let list = await listProjects();
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('Artigo sobre IA');

    const clone = await duplicateProject(proj.id);
    expect(clone).toBeDefined();
    expect(clone?.name).toBe('Artigo sobre IA (Cópia)');
    expect(clone?.id).not.toBe(proj.id);

    list = await listProjects();
    expect(list).toHaveLength(2);

    await deleteProject(proj.id);
    list = await listProjects();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(clone?.id);
  });

  it('exporta e importa um backup .redija preservando metadados, blocos e referências', () => {
    const original = createProjectFromTemplate('projeto_pesquisa', 'Projeto Mestrado');
    const serialized = serializeBackup(original);

    const restored = parseBackup(serialized);
    expect(restored.id).not.toBe(original.id);
    expect(restored.name).toBe('Projeto Mestrado');
    expect(restored.templateType).toBe('projeto_pesquisa');
    expect(restored.metadata.title).toBe(original.metadata.title);
    expect(restored.blocks).toHaveLength(original.blocks.length);
  });

  it('rejeita arquivos de backup inválidos com mensagem em português', () => {
    expect(() => parseBackup('nao-e-json')).toThrow(/não é um JSON válido/);
    expect(() => parseBackup(JSON.stringify({ foo: 'bar' }))).toThrow(
      /não contém os dados obrigatórios/,
    );
  });

  it('move para lixeira (30 dias), restaura e expurga itens vencidos automaticamente', async () => {
    const blank = createProjectFromTemplate('em_branco', 'Rascunho Livre');
    await saveProject(blank, false);

    expect(await listProjects()).toHaveLength(1);
    expect(await listTrashedProjects()).toHaveLength(0);

    await moveProjectToTrash(blank.id);
    expect(await listProjects()).toHaveLength(0);
    const trashed = await listTrashedProjects();
    expect(trashed).toHaveLength(1);
    expect(getRemainingTrashDays(trashed[0].deletedAt)).toBe(30);

    await restoreProjectFromTrash(blank.id);
    expect(await listProjects()).toHaveLength(1);
    expect(await listTrashedProjects()).toHaveLength(0);

    // Simula item na lixeira há 31 dias
    const thirtyOneDaysAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    await saveProject({ ...blank, deletedAt: thirtyOneDaysAgo }, false);
    expect(await listTrashedProjects()).toHaveLength(1);

    const purged = await purgeExpiredTrash();
    expect(purged).toBe(1);
    expect(await listTrashedProjects()).toHaveLength(0);
  });

  it('controla a quota de 250 MB de imagens por projeto sem limitar a quantidade de figuras', () => {
    const sampleDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const byteSize = getDataUrlByteSize(sampleDataUrl);
    expect(byteSize).toBeGreaterThan(40);

    // Simula 50 figuras leves no mesmo projeto (permitido pois depende apenas do peso total <= 250 MB)
    const blocks = Array.from({ length: 50 }, (_, idx) => ({
      id: `img_${idx}`,
      type: 'image' as const,
      content: '',
      meta: { imageDataUrl: sampleDataUrl },
    }));

    const usedBytes = calculateProjectImageBytes(blocks);
    expect(usedBytes).toBe(byteSize * 50);
    expect(usedBytes).toBeLessThan(MAX_PROJECT_IMAGE_BYTES);

    const smallFile = new File([new Uint8Array(1024)], 'figura.png', { type: 'image/png' });
    expect(validateImageUploadForProject(smallFile, usedBytes).valid).toBe(true);

    // Bloqueia quando a soma ultrapassa 250 MB
    const nearLimitCheck = validateImageUploadForProject(
      smallFile,
      MAX_PROJECT_IMAGE_BYTES - 500,
    );
    expect(nearLimitCheck.valid).toBe(false);
    expect(nearLimitCheck.error).toContain('250 MB');
  });

  it('isola estritamente os projetos do Perfil Local dos projetos de contas Google', async () => {
    // 1. Projeto criado no perfil local
    const localProj = createProjectFromTemplate('tcc', 'Meu TCC Local');
    localProj.ownerEmail = 'local';
    await saveProject(localProj, false);

    // 2. Projeto criado por um colega autenticado no Google
    const colleagueProj = createProjectFromTemplate('artigo', 'Artigo do Colega');
    colleagueProj.ownerEmail = 'colega@gmail.com';
    await saveProject(colleagueProj, false);

    // Consulta de projetos do Perfil Local: vê apenas o seu próprio trabalho
    const localList = await listProjects('local');
    expect(localList).toHaveLength(1);
    expect(localList[0].name).toBe('Meu TCC Local');

    // Consulta de projetos do Colega Google: vê apenas o artigo dele
    const colleagueList = await listProjects('colega@gmail.com');
    expect(colleagueList).toHaveLength(1);
    expect(colleagueList[0].name).toBe('Artigo do Colega');

    // Consulta global (sem filtro): retorna todos para compatibilidade interna
    const allList = await listProjects();
    expect(allList).toHaveLength(2);

    // loadInitialActiveProject carrega isoladamente cada perfil
    const localSession = await loadInitialActiveProject('local');
    expect(localSession.allProjects).toHaveLength(1);
    expect(localSession.activeProject?.name).toBe('Meu TCC Local');

    const colleagueSession = await loadInitialActiveProject('colega@gmail.com');
    expect(colleagueSession.allProjects).toHaveLength(1);
    expect(colleagueSession.activeProject?.name).toBe('Artigo do Colega');
  });

  it('armazena imagens como Blob na tabela projectAssets (Dexie v8) e rehidrata transparentemente', async () => {
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const proj = createProjectFromTemplate('artigo', 'Artigo com Figuras');
    proj.metadata.institutionLogoDataUrl = tinyPng;
    proj.blocks = [
      ...proj.blocks,
      {
        id: 'fig-blob-1',
        type: 'image',
        content: '',
        meta: {
          caption: 'Figura 1',
          subImages: [{ id: 's1', dataUrl: tinyPng, mime: 'image/png', label: '' }],
        },
      },
    ];

    await saveProject(proj, false);

    // A tabela `projects` guarda apenas ponteiros leves `redija-asset:<hash>`
    const rawInDb = await db.projects.get(proj.id);
    expect(rawInDb?.metadata.institutionLogoDataUrl).toMatch(/^redija-asset:/);
    expect(rawInDb?.blocks.find((b) => b.id === 'fig-blob-1')?.meta?.subImages?.[0]?.dataUrl).toMatch(
      /^redija-asset:/,
    );

    // A tabela `projectAssets` guarda exatamente 1 Blob deduplicado
    const assets = await db.projectAssets.toArray();
    expect(assets).toHaveLength(1);
    expect(assets[0].blob).toBeInstanceOf(Blob);
    expect(assets[0].mime).toBe('image/png');

    // Novo save apenas de texto não duplica o Blob
    await saveProject({ ...proj, name: 'Artigo com Figuras (Rev 2)' }, false, {
      skipEmergencySnapshot: true,
    });
    expect(await db.projectAssets.count()).toBe(1);

    // Limpa o cache em memória para testar leitura real do Blob no IndexedDB
    clearAssetDataUrlCacheForTests();

    // `listProjects` permanece leve (sem hidratar projetos fechados)
    const listed = await listProjects();
    expect(listed[0].metadata.institutionLogoDataUrl).toMatch(/^redija-asset:/);

    // `getProject`, `loadInitialActiveProject` e `duplicateProject` hidratam transparentemente
    const hydrated = await getProject(proj.id);
    expect(hydrated?.metadata.institutionLogoDataUrl).toBe(tinyPng);
    expect(hydrated?.blocks.find((b) => b.id === 'fig-blob-1')?.meta?.subImages?.[0]?.dataUrl).toBe(
      tinyPng,
    );

    clearAssetDataUrlCacheForTests();
    const initial = await loadInitialActiveProject();
    expect(initial.activeProject?.metadata.institutionLogoDataUrl).toBe(tinyPng);

    clearAssetDataUrlCacheForTests();
    const copy = await duplicateProject(proj.id);
    expect(copy?.metadata.institutionLogoDataUrl).toBe(tinyPng);
    expect(await db.projectAssets.count()).toBe(1);
  });
});
