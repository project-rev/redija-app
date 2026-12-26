import { describe, expect, it } from 'vitest';
import { NodeCompiler } from '@myriaddreamin/typst-ts-node-compiler';
import {
  findAnchorAtPdfPoint,
  findAnchorForTarget,
  formatPageSyncChipLabel,
  getPrimaryAnchorForPage,
  normalizeSyncAnchors,
  resolveSyncAnchorToNavigation,
  type SyncAnchor,
} from '../syncAnchors';
import { generateTypstFiles } from '@/core/transpiler/typstGenerator';
import { DEFAULT_TEMPLATE_CONFIG, type DocumentProject } from '@/types/document';

function makeSampleProject(): DocumentProject {
  return {
    id: 'sync-test-project',
    name: 'Trabalho de Teste Sync',
    templateType: 'tcc',
    templateConfig: {
      ...DEFAULT_TEMPLATE_CONFIG,
      includeCoverPage: true,
      includeTitlePage: true,
      includeToc: true,
    },
    metadata: {
      institution: 'Universidade Federal de Exemplo',
      course: 'Ciência da Computação',
      author: 'Ana Silva',
      title: 'Sincronização Bidirecional em Editores Acadêmicos',
      subtitle: 'Um Estudo com Typst',
      nature: 'Trabalho de Conclusão de Curso',
      advisor: 'Prof. Dr. João Souza',
      location: 'São Paulo',
      year: '2026',
      abstract: 'Este resumo apresenta a sincronização bidirecional entre texto e PDF.',
      keywords: ['Typst', 'ABNT', 'Sync'],
      glossary: 'Sync: Sincronização bidirecional entre editor e prévia.',
    },
    blocks: [
      { id: 'blk-h1', type: 'h1', content: 'Introdução' },
      {
        id: 'blk-p1',
        type: 'paragraph',
        content: 'Primeiro parágrafo da introdução acadêmica com texto de exemplo.',
      },
      { id: 'blk-b1', type: 'bullet', content: 'Primeiro item da lista com marcador.' },
      {
        id: 'blk-q1',
        type: 'quote_long',
        content: 'Citação direta longa utilizada para validar a âncora em blocos citados.',
        meta: { author: 'SILVA', year: '2024', page: '42' },
      },
    ],
    references: [
      {
        id: 'ref-1',
        type: 'book',
        authors: 'SILVA, João',
        title: 'Metodologia Científica Moderna',
        publisher: 'Editora Exemplo',
        city: 'São Paulo',
        year: '2024',
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

describe('syncAnchors helpers', () => {
  const sampleAnchors: SyncAnchor[] = [
    { kind: 'section', id: 'cover', label: 'Capa', page: 1, x: 85, y: 85 },
    { kind: 'section', id: 'title_page', label: 'Folha de rosto', page: 2, x: 85, y: 85 },
    { kind: 'section', id: 'toc', label: 'Sumário', page: 3, x: 85, y: 85 },
    { kind: 'block', id: 'b1', label: 'Introdução', page: 4, x: 85, y: 90 },
    { kind: 'block', id: 'b2', label: 'Primeiro parágrafo', page: 4, x: 85, y: 180 },
    { kind: 'block', id: 'b3', label: 'Segundo parágrafo', page: 4, x: 85, y: 340 },
    { kind: 'block', id: 'b4', label: 'Conclusão', page: 6, x: 85, y: 120 },
  ];

  it('normaliza e ordena âncoras brutas filtrando entradas inválidas', () => {
    const normalized = normalizeSyncAnchors([
      { kind: 'block', id: 'b2', label: 'Segundo', page: 2, x: 50, y: 200 },
      { kind: 'invalid', id: 'x', page: 1, x: 0, y: 0 },
      { kind: 'section', id: 'cover', label: '', page: 1, x: 50, y: 80 },
      { kind: 'block', id: 'b1', label: 'Primeiro', page: 2, x: 50, y: 90 },
    ]);

    expect(normalized).toHaveLength(3);
    expect(normalized.map((a) => a.id)).toEqual(['cover', 'b1', 'b2']);
    expect(normalized[0].label).toBe('Capa');
  });

  it('encontra âncora direta e usa fallback de seção quando necessário', () => {
    expect(findAnchorForTarget(sampleAnchors, 'block', 'b2')?.page).toBe(4);
    expect(
      findAnchorForTarget(
        sampleAnchors.filter((a) => a.id !== 'cover'),
        'section',
        'cover',
        ['title_page'],
      )?.id,
    ).toBe('title_page');
  });

  it('resolve clique em coordenadas (página, y) para o bloco exato e continuações', () => {
    // Clique no meio do primeiro parágrafo (y=240 > b2.y=180 e < b3.y=340)
    expect(findAnchorAtPdfPoint(sampleAnchors, 4, 240)?.id).toBe('b2');
    // Clique exatamente no topo do título com tolerância de 1 linha
    expect(findAnchorAtPdfPoint(sampleAnchors, 4, 82)?.id).toBe('b1');
    // Página 5 não tem âncoras próprias (continuação de b3 da página 4)
    expect(findAnchorAtPdfPoint(sampleAnchors, 5, 200)?.id).toBe('b3');
    // Clique acima da primeira âncora da página 6 (y=60 < b4.y=120) volta para b3
    expect(findAnchorAtPdfPoint(sampleAnchors, 6, 60)?.id).toBe('b3');
  });

  it('mapeia seções automáticas e estruturais para os destinos corretos de navegação', () => {
    expect(resolveSyncAnchorToNavigation(sampleAnchors[0])).toEqual({
      kind: 'sidebar-field',
      accordion: 'identification',
      elementId: 'sb-id-titulo-do-trabalho',
      label: 'Capa',
    });

    expect(resolveSyncAnchorToNavigation(sampleAnchors[2])).toEqual({
      kind: 'customizer',
      tab: 'structure',
      label: 'Sumário',
    });

    expect(formatPageSyncChipLabel(sampleAnchors[2])).toBe('Configurar sumário');
    expect(
      formatPageSyncChipLabel({
        kind: 'section',
        id: 'list_figures',
        label: 'Lista de ilustrações',
        page: 3,
        x: 0,
        y: 0,
      }),
    ).toBe('Configurar lista de ilustrações');

    expect(getPrimaryAnchorForPage(sampleAnchors, 1)?.id).toBe('cover');
    expect(getPrimaryAnchorForPage(sampleAnchors, 4)?.id).toBe('b1');
  });
});

describe('Typst preview sync anchor compilation', () => {
  it('mantém exportações limpas quando includeSyncAnchors não está ativo', () => {
    const project = makeSampleProject();
    const files = generateTypstFiles(project);
    expect(files['main.typ']).not.toContain('__redija-sync');
    expect(files['abnt.typ']).not.toContain('__redija-sync');
  });

  it('compila projeto ABNT com âncoras e extrai posições reais via Typst query', () => {
    const project = makeSampleProject();
    const files = generateTypstFiles(project, undefined, { includeSyncAnchors: true });

    const workspace = process.cwd();
    const compiler = NodeCompiler.create({ workspace });
    for (const [name, content] of Object.entries(files)) {
      if (name !== 'main.typ') {
        compiler.addSource(`${workspace}/${name}`, content);
      }
    }

    const raw = compiler.query(
      { mainFileContent: files['main.typ'] },
      { selector: '<redija-sync>', field: 'value' },
    );
    const anchors = normalizeSyncAnchors(raw);

    const byId = new Map(anchors.map((a) => [`${a.kind}:${a.id}`, a]));
    expect(byId.get('section:cover')?.page).toBe(1);
    expect(byId.get('section:title_page')?.page).toBe(2);
    expect(byId.get('section:abstract')?.page).toBeGreaterThan(2);
    expect(byId.get('section:toc')?.page).toBeGreaterThan(2);

    const h1Anchor = byId.get('block:blk-h1');
    const p1Anchor = byId.get('block:blk-p1');
    const b1Anchor = byId.get('block:blk-b1');
    const q1Anchor = byId.get('block:blk-q1');
    const refsAnchor = byId.get('section:references');
    const glossaryAnchor = byId.get('section:glossary');

    expect(h1Anchor).toBeDefined();
    expect(p1Anchor).toBeDefined();
    expect(b1Anchor).toBeDefined();
    expect(q1Anchor).toBeDefined();
    expect(refsAnchor).toBeDefined();
    expect(glossaryAnchor).toBeDefined();

    // Ordem espacial coerente dentro do documento
    expect(h1Anchor!.page).toBeGreaterThan(byId.get('section:toc')!.page);
    expect(p1Anchor!.y).toBeGreaterThan(h1Anchor!.y);
    expect(b1Anchor!.y).toBeGreaterThan(p1Anchor!.y);
    expect(refsAnchor!.page).toBeGreaterThanOrEqual(q1Anchor!.page);
    expect(glossaryAnchor!.page).toBeGreaterThanOrEqual(refsAnchor!.page);
  });
});
