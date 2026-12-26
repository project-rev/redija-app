import { describe, expect, it } from 'vitest';
import { pandocResponseToProject } from '../astToProject';
import { analyzeImportCompatibility } from '../compatibility';
import { extractLatexMetadata } from '../latexMetadata';
import { texToPlain } from '../texToPlain';
import type { ConvertResponse } from '../types';

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeResponse(overrides: Partial<ConvertResponse> = {}): ConvertResponse {
  return {
    format: 'latex',
    mainFile: 'monografia.tex',
    ast: { 'pandoc-api-version': [1, 23], meta: {}, blocks: [] },
    mathTypst: {},
    media: {},
    bibliography: [],
    mainSource: '',
    warnings: [],
    ...overrides,
  };
}

describe('texToPlain', () => {
  it('converte símbolos gregos, subscritos e operadores curtos para texto Unicode', () => {
    expect(texToPlain('\\Delta W')).toBe('ΔW');
    expect(texToPlain('\\alpha_{\\text{LoRA}}')).toBe('α_LoRA');
    expect(texToPlain('x_1 \\leq y_{20}')).toBe('x₁ ≤ y₂₀');
  });
});

describe('extractLatexMetadata (UNEB / folha de aprovação / listas)', () => {
  it('separa curso de \\instituicao com \\par, extrai banca, data de defesa e flags de listas', () => {
    const tex = `
      \\instituicao{
        UNIVERSIDADE DO ESTADO DA BAHIA (UNEB)
        \\par
        DEPARTAMENTO DE CIÊNCIAS EXATAS E DA TERRA, CAMPUS I
        \\par
        CURSO DE BACHARELADO EM SISTEMAS DE INFORMAÇÃO
      }
      \\primeiroexaminador{Prof. Dr. João Silva}
      \\dadosprimeiroexaminador{Examinador interno (DCET-I/UNEB)}
      \\segundoexaminador{Profa. Dra. Maria Souza}
      \\dadossegundoexaminador{Examinadora externa}
      \\datadefesa{14/12/2026}
      \\newif\\iffiguras
      \\figurastrue
      \\newif\\iftabelas
      %\\tabelastrue
      \\newif\\ifquadros
      \\quadrostrue
    `;
    const meta = extractLatexMetadata(tex);
    expect(meta.institution).toBe(
      'UNIVERSIDADE DO ESTADO DA BAHIA (UNEB), DEPARTAMENTO DE CIÊNCIAS EXATAS E DA TERRA, CAMPUS I',
    );
    expect(meta.course).toBe('CURSO DE BACHARELADO EM SISTEMAS DE INFORMAÇÃO');
    expect(meta.includeApprovalPage).toBe(true);
    expect(meta.approvalDate).toBe('14/12/2026');
    expect(meta.committeeMembers).toEqual([
      'Prof. Dr. João Silva (Examinador interno (DCET-I/UNEB))',
      'Profa. Dra. Maria Souza (Examinadora externa)',
    ]);
    expect(meta.includeFiguresList).toBe(true);
    expect(meta.includeTablesList).toBe(false);
    expect(meta.includeBoxesList).toBe(true);
  });
});

describe('pandocResponseToProject (UNEB, capa, apêndices e siglas)', () => {
  it('vincula ao modelo institucional uneb-tcc, extrai brasão da capa, ignora capa/folha de aprovação e trata apêndices', () => {
    const resp = makeResponse({
      localPackages: ['cchetex'],
      mainSource: `
        \\documentclass{abntex2}
        \\usepackage{./nao_editar/config/cchetex}
        \\titulo{Meu TCC na UNEB}
        \\autor{Fulano de Tal}
        \\instituicao{UNIVERSIDADE DO ESTADO DA BAHIA (UNEB) \\par CURSO DE BACHARELADO EM SISTEMAS DE INFORMAÇÃO}
        \\areaconcentracao{Ciências da Computação.}
      `,
      media: { Brasao_da_UNEB: TINY_PNG },
      acronyms: ['UNEB: Universidade do Estado da Bahia', 'ABNT: Associação Brasileira de Normas Técnicas'],
      ast: {
        'pandoc-api-version': [1, 23],
        meta: {},
        blocks: [
          {
            t: 'Div',
            c: [
              ['', ['capa'], []],
              [{ t: 'Para', c: [{ t: 'Image', c: [['', [], []], [{ t: 'Str', c: 'image' }], ['Brasao_da_UNEB', '']] }] }],
            ],
          },
          {
            t: 'Div',
            c: [
              ['', ['folhadeaprovacao'], []],
              [{ t: 'Para', c: [{ t: 'Str', c: 'BANCA EXAMINADORA' }] }],
            ],
          },
          // Parágrafo sem conteúdo visível (strong vazio) deve ser descartado
          { t: 'Para', c: [{ t: 'Strong', c: [] }] },
          { t: 'Header', c: [1, ['intro', [], []], [{ t: 'Str', c: 'Introdução' }]] },
          { t: 'Para', c: [{ t: 'Str', c: 'Texto principal.' }] },
          {
            t: 'Div',
            c: [
              ['', ['apendicesenv'], []],
              [
                { t: 'Header', c: [1, ['ap1', [], []], [{ t: 'Str', c: 'Questionário' }]] },
                { t: 'Para', c: [{ t: 'Str', c: 'Conteúdo do apêndice.' }] },
              ],
            ],
          },
        ],
      },
    });

    const project = pandocResponseToProject(resp, 'TCC UNEB');
    expect(project.institutionalTemplateSlug).toBe('uneb-tcc');
    expect(project.institutionAcronym).toBe('UNEB');
    expect(project.metadata.institutionLogoDataUrl).toBe(TINY_PNG);
    expect(project.metadata.abbreviations).toBe(
      'UNEB: Universidade do Estado da Bahia\nABNT: Associação Brasileira de Normas Técnicas',
    );
    expect(project.blocks.map((b) => [b.type, b.content])).toEqual([
      ['h1', 'Introdução'],
      ['paragraph', '<p>Texto principal.</p>'],
      ['unnumbered_heading', 'APÊNDICE A – Questionário'],
      ['paragraph', '<p>Conteúdo do apêndice.</p>'],
    ]);

    const compat = analyzeImportCompatibility(resp, project);
    expect(compat.some((w) => w.includes('cchetex.sty'))).toBe(true);
    expect(compat.some((w) => w.includes('Ciências da Computação.'))).toBe(true);
    expect(compat.some((w) => w.includes('Apêndices/anexos'))).toBe(true);
  });
});

describe('analyzeImportCompatibility', () => {
  it('retorna lista vazia quando a importação não apresenta indícios de perda', () => {
    const resp = makeResponse({
      mainSource: '\\documentclass{article}\\title{Ok}\\author{Ana}',
      sourceStats: { tables: 0, figures: 0, subfigures: 0, acronyms: 0, listings: 0 },
      ast: {
        'pandoc-api-version': [1, 23],
        meta: {},
        blocks: [
          { t: 'Header', c: [1, ['sec', [], []], [{ t: 'Str', c: 'Introdução' }]] },
          { t: 'Para', c: [{ t: 'Str', c: 'Parágrafo limpo.' }] },
        ],
      },
    });
    const project = pandocResponseToProject(resp, 'Artigo');
    expect(analyzeImportCompatibility(resp, project)).toEqual([]);
  });

  it('sinaliza tabelas ausentes, subfiguras e referências cruzadas não resolvidas', () => {
    const resp = makeResponse({
      mainSource: '\\documentclass{abntex2}\\autor{Ana}',
      sourceStats: { tables: 2, figures: 1, subfigures: 2, acronyms: 0, listings: 0 },
      ast: {
        'pandoc-api-version': [1, 23],
        meta: {},
        blocks: [
          { t: 'Para', c: [{ t: 'Str', c: 'Veja' }, { t: 'Space' }, { t: 'Str', c: '[tab:resumo].' }] },
        ],
      },
    });
    const project = pandocResponseToProject(resp, 'TCC');
    const warnings = analyzeImportCompatibility(resp, project);
    expect(warnings.some((w) => w.includes('2 de 2 tabela(s)/quadro(s)'))).toBe(true);
    expect(warnings.some((w) => w.includes('2 subfigura(s)'))).toBe(true);
    expect(warnings.some((w) => w.includes('Referências cruzadas'))).toBe(true);
  });
});
