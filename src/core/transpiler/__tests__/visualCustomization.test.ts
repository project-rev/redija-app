import { describe, expect, it } from 'vitest';
import { normalizeProject } from '@/core/storage/schemaNormalizer';
import { generateTypstFiles, MAIN_FILE } from '@/core/transpiler/typstGenerator';
import { richTextToTypst } from '@/core/transpiler/escape';
import {
  extractProjectBinaryAssets,
  rehydrateProjectBinaryAssets,
} from '@/core/collaboration/yjsDocument';
import { DEFAULT_TEMPLATE_CONFIG, DocumentProject } from '@/types/document';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

describe('Flexibilidade Visual & Personalização Avançada', () => {
  it('normaliza e sanitiza todos os novos campos de capa, títulos, tema e blocos', () => {
    const normalized = normalizeProject({
      id: 'proj-custom-1',
      name: 'Projeto Custom',
      templateType: 'tcc',
      metadata: {
        title: 'Título',
        author: 'Autor',
        institution: 'IFSP',
        institutionLogoDataUrl: TINY_PNG,
        coverBackgroundImageDataUrl: TINY_PNG,
      },
      templateConfig: {
        ...DEFAULT_TEMPLATE_CONFIG,
        coverLogoHeightCm: 12, // clamped para 8
        coverLogoPosition: 'below_institution',
        coverLogoAlign: 'left',
        coverUppercaseInstitution: false,
        coverUppercaseTitle: false,
        coverShowCourse: false,
        coverBackgroundOpacity: 0.25,
        titlePageNatureWidthPct: 65,
        figureCaptionPosition: 'bottom',
        tableCaptionPosition: 'bottom',
        customAccentColor: '#7C3AED',
        headingStyles: {
          h1: { sizePt: 16, bold: true, uppercase: false },
          h2: { sizePt: 14, italic: true },
        },
        preTextualOrder: ['toc', 'abstract', 'toc'], // duplicata deve ser removida
      },
      blocks: [
        {
          id: 'b-img',
          type: 'image',
          content: '',
          meta: {
            imageDataUrl: TINY_PNG,
            imageWidthPct: 63,
            imageMaxHeightCm: 11.5,
            imageAlign: 'right',
            imageBorder: true,
            captionPosition: 'bottom',
            hideSource: true,
          },
        },
        {
          id: 'b-tbl',
          type: 'table',
          content: '',
          meta: {
            headers: ['A', 'B'],
            rows: [
              ['1', '2'],
              ['3', '4'],
            ],
            tableColAligns: ['center', 'right'],
            tableColWidths: [2, 1],
            tableMerges: [{ row: 0, col: 0, rowspan: 1, colspan: 2 }],
            tableFontSizeScale: 80,
            tableLandscape: true,
            hideSource: true,
          },
        },
        {
          id: 'b-list',
          type: 'numbered',
          content: 'Alínea importante',
          meta: { listLevel: 1, listMarker: 'alpha_paren' },
        },
        {
          id: 'b-code',
          type: 'code',
          content: 'fn main() {}',
          meta: {
            language: 'rust',
            codeLineNumbers: true,
            codeLabelPrefix: 'Listagem',
            hideSource: true,
          },
        },
        {
          id: 'b-p',
          type: 'paragraph',
          content:
            '<p>Texto <span data-color="#1d4ed8">azul</span> com <mark data-bg="#fef08a">destaque</mark></p>',
          meta: { textAlign: 'center' },
        },
      ],
      references: [],
    });

    expect(normalized.templateConfig?.coverLogoHeightCm).toBe(8);
    expect(normalized.templateConfig?.coverLogoPosition).toBe('below_institution');
    expect(normalized.templateConfig?.coverLogoAlign).toBe('left');
    expect(normalized.templateConfig?.customAccentColor).toBe('#7c3aed');
    expect(normalized.templateConfig?.preTextualOrder).toEqual(['toc', 'abstract']);
    expect(normalized.templateConfig?.headingStyles?.h1?.sizePt).toBe(16);
    expect(normalized.blocks[0].meta?.imageWidthPct).toBe(63);
    expect(normalized.blocks[0].meta?.imageMaxHeightCm).toBe(11.5);
    expect(normalized.blocks[1].meta?.tableMerges).toHaveLength(1);
    expect(normalized.blocks[2].meta?.listLevel).toBe(1);
    expect(normalized.blocks[3].meta?.codeLineNumbers).toBe(true);
    expect(normalized.blocks[4].meta?.textAlign).toBe('center');
  });

  it('extrai e reidrata coverBackgroundImageDataUrl no pipeline de assets Yjs', () => {
    const project = normalizeProject({
      id: 'proj-bg-1',
      name: 'Capa',
      templateType: 'tcc',
      metadata: {
        title: 'Capa',
        author: 'Autor',
        institution: 'USP',
        coverBackgroundImageDataUrl: TINY_PNG,
      },
      blocks: [],
      references: [],
    });

    const { strippedProject, assets } = extractProjectBinaryAssets(project);
    expect(strippedProject.metadata.coverBackgroundImageDataUrl).toMatch(/^redija-asset:/);
    const hydrated = rehydrateProjectBinaryAssets(strippedProject, assets);
    expect(hydrated.metadata.coverBackgroundImageDataUrl).toBe(TINY_PNG);
  });

  it('converte cor de texto e marca-texto HTML para Typst de forma segura', () => {
    const out = richTextToTypst(
      '<p>Normal <span data-color="#1d4ed8">azul</span> e <mark data-bg="#fef08a">destaque</mark></p>',
    );
    expect(out).toContain('#text(fill: rgb("#1d4ed8"))[azul]');
    expect(out).toContain('#highlight(fill: rgb("#fef08a"))[destaque]');
  });

  it('gera código Typst completo com capa, figuras, tabelas mescladas, alíneas e código customizado', () => {
    const project: DocumentProject = normalizeProject({
      id: 'proj-typ-1',
      name: 'Teste Typst',
      templateType: 'tcc',
      metadata: {
        title: 'Estudo Avançado',
        author: 'Maria Silva',
        institution: 'UFMG',
        course: 'Ciência da Computação',
        institutionLogoDataUrl: TINY_PNG,
        coverBackgroundImageDataUrl: TINY_PNG,
      },
      templateConfig: {
        ...DEFAULT_TEMPLATE_CONFIG,
        coverLogoHeightCm: 3.4,
        coverLogoPosition: 'below_institution',
        coverLogoAlign: 'left',
        coverUppercaseInstitution: false,
        coverUppercaseTitle: false,
        coverShowCourse: false,
        coverBackgroundOpacity: 0.3,
        titlePageNatureWidthPct: 60,
        figureCaptionPosition: 'bottom',
        tableCaptionPosition: 'bottom',
        headingStyles: {
          h1: { sizePt: 15, bold: true, uppercase: false },
        },
        preTextualOrder: ['abstract', 'toc'],
      },
      blocks: [
        {
          id: 'img1',
          type: 'image',
          content: '',
          meta: {
            caption: 'Gráfico',
            imageDataUrl: TINY_PNG,
            imageWidthPct: 60,
            imageMaxHeightCm: 8,
            imageAlign: 'left',
            imageBorder: true,
            captionPosition: 'bottom',
            hideSource: true,
          },
        },
        {
          id: 'tbl1',
          type: 'table',
          content: '',
          meta: {
            caption: 'Comparativo',
            headers: ['Métrica', 'Valor'],
            rows: [['Precisão', '98%']],
            tableColAligns: ['left', 'right'],
            tableColWidths: [2, 1],
            tableFontSizeScale: 80,
            tableLandscape: true,
            hideSource: true,
          },
        },
        {
          id: 'code1',
          type: 'code',
          content: 'let x = 1;',
          meta: {
            caption: 'Exemplo',
            language: 'rust',
            codeLineNumbers: true,
            codeLabelPrefix: 'Listagem',
            hideSource: true,
          },
        },
        {
          id: 'list1',
          type: 'numbered',
          content: 'Primeiro item',
          meta: { listLevel: 1, listMarker: 'alpha_paren' },
        },
      ],
      references: [],
    });

    const files = generateTypstFiles(project);
    const main = files[MAIN_FILE];

    expect(main).toContain('logo: image("/assets/logo_instituicao.png", height: 3.4cm)');
    expect(main).toContain('logo-posicao: "below_institution"');
    expect(main).toContain('logo-alinhamento: left');
    expect(main).toContain('capa-fundo: image("/assets/capa_fundo.png", width: 100%, height: 100%, fit: "cover")');
    expect(main).toContain('capa-fundo-opacidade: 0.3');
    expect(main).toContain('estilos-titulos: (h1: (size: 15pt, bold: true, upper: false))');
    expect(main).toContain('ordem-pre-textual: ("abstract", "toc",)');
    expect(main).toContain('width: 60%, height: 8cm, fit: "contain"');
    expect(main).toContain('mostrar-fonte: false');
    expect(main).toContain('#page(flipped: true)');
    expect(main).toContain('columns: (2fr, 1fr)');
    expect(main).toContain('align: (left, right)');
    expect(main).toContain('prefixo: "Listagem"');
    expect(main).toContain('numerar-linhas: true');
    expect(main).toContain('#enum(numbering: "a)", [Primeiro item])');
  });
});
