// =====================================================================
// RedijaApp — Injetor de Âncoras de Sincronização (somente Prévia)
// Insere marcadores invisíveis `#metadata(...) <redija-sync>` nas cópias
// em memória dos arquivos `.typ` usadas para a prévia, sem alterar o
// código-fonte exibido/exportado ao usuário.
// =====================================================================

import type { Block, ProjectTemplateType } from '@/types/document';
import { stripHtmlTags, typstString } from './escape';
import type { SyncSectionId } from '@/core/typst/syncAnchors';

export const REDIJA_SYNC_HELPER_TYPST = `#let __redija-sync(kind, id, label: "") = context {
  let pos = here().position()
  [#metadata((kind: kind, id: id, label: label, page: pos.page, x: pos.x.pt(), y: pos.y.pt())) <redija-sync>]
}`;

function formatAnchorCall(
  kind: 'block' | 'section',
  id: string,
  label: string,
  codeMode = false,
): string {
  const prefix = codeMode ? '' : '#';
  return `${prefix}__redija-sync(${typstString(kind)}, ${typstString(id)}, label: ${typstString(label)})`;
}

export function formatSectionAnchor(sectionId: SyncSectionId, label: string): string {
  return formatAnchorCall('section', sectionId, label, false);
}

function formatSectionAnchorCode(sectionId: SyncSectionId, label: string): string {
  return formatAnchorCall('section', sectionId, label, true);
}

function getBlockAnchorLabel(block: Block): string {
  if (block.type === 'image') {
    const caption = block.meta?.caption?.trim();
    return caption ? `Figura: ${caption.slice(0, 32)}` : 'Figura';
  }
  if (block.type === 'table') {
    const caption = block.meta?.caption?.trim();
    return caption ? `Tabela: ${caption.slice(0, 32)}` : 'Tabela';
  }
  if (block.type === 'equation') {
    return 'Equação';
  }
  if (block.type === 'code') {
    const caption = block.meta?.caption?.trim();
    return caption ? `Código: ${caption.slice(0, 32)}` : 'Bloco de código';
  }
  if (block.type === 'quote_long') {
    return 'Citação longa';
  }
  const plain = stripHtmlTags(block.content).replace(/\s+/g, ' ').trim();
  if (!plain) return 'Trecho do texto';
  return plain.length > 36 ? `${plain.slice(0, 35).trimEnd()}…` : plain;
}

/**
 * Anexa a âncora de sincronização a um bloco já transpilado para Typst,
 * preservando exatamente o fluxo de parágrafos, `first-line-indent`, listas e títulos.
 */
export function attachBlockSyncAnchor(block: Block, transpiledCode: string): string {
  const label = getBlockAnchorLabel(block);
  const call = formatAnchorCall('block', block.id, label, false);

  switch (block.type) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
      return `${transpiledCode} ${call}`;

    case 'unnumbered_heading':
      return transpiledCode.endsWith(']')
        ? `${transpiledCode.slice(0, -1)} ${call}]`
        : `${transpiledCode}\n${call}`;

    case 'bullet':
    case 'numbered':
      // Dentro do mesmo item de lista para não quebrar a lista.
      return `${transpiledCode} ${call}`;

    case 'paragraph':
      // Inline no início do parágrafo para preservar recuo de primeira linha (`first-line-indent`).
      return `${call}${transpiledCode}`;

    default:
      return `${call}\n${transpiledCode}`;
  }
}

function replaceFirst(source: string, search: string, replacement: string): string {
  const idx = source.indexOf(search);
  if (idx === -1) return source;
  return `${source.slice(0, idx)}${replacement}${source.slice(idx + search.length)}`;
}

/**
 * Injeta o helper `__redija-sync` e âncoras de seções estruturais (Capa, Folha de Rosto,
 * Pré-textuais, Resumo, Listas automáticas, Sumário) na cópia em memória do template.
 */
export function injectTemplateSyncAnchors(
  templateType: ProjectTemplateType,
  templateContent: string,
): string {
  let out = `${REDIJA_SYNC_HELPER_TYPST}\n\n${templateContent}`;

  if (templateType === 'sbc') {
    out = replaceFirst(
      out,
      'align(center)[',
      `${formatSectionAnchorCode('cover', 'Cabeçalho e título')}\n  align(center)[`,
    );
    out = replaceFirst(
      out,
      'if resumo != none [',
      `if resumo != none [\n    ${formatSectionAnchor('abstract', 'Resumo')}`,
    );
    out = replaceFirst(
      out,
      'if abstract != none [',
      `if abstract != none [\n    ${formatSectionAnchor('abstract_foreign', 'Abstract')}`,
    );
    return out;
  }

  if (templateType === 'ieee') {
    out = replaceFirst(
      out,
      '#text(size: 2.4em, weight: "regular")[#titulo]',
      `${formatSectionAnchor('cover', 'Título e autores')}\n      #text(size: 2.4em, weight: "regular")[#titulo]`,
    );
    out = replaceFirst(
      out,
      'let mainAbstract = if abstract != none { abstract } else { resumo }',
      `let mainAbstract = if abstract != none { abstract } else { resumo }\n    if mainAbstract != none { ${formatSectionAnchorCode('abstract', 'Abstract / Resumo')} }`,
    );
    return out;
  }

  if (templateType === 'presentation') {
    out = replaceFirst(
      out,
      'if incluir-capa {',
      `if incluir-capa {\n    ${formatSectionAnchorCode('cover', 'Capa da apresentação')}`,
    );
    return out;
  }

  if (templateType === 'poster') {
    out = replaceFirst(
      out,
      '#text(size: 2.36em, weight: "bold")[#titulo]',
      `${formatSectionAnchor('cover', 'Cabeçalho do pôster')}\n          #text(size: 2.36em, weight: "bold")[#titulo]`,
    );
    return out;
  }

  // Todos os modelos da família ABNT (tcc, article, report, etc.) e adaptadores que usam abnt.typ
  const replacements: Array<[string, string]> = [
    // Referências (após o heading que dispara pagebreak(weak: true))
    [
      'heading(numbering: none)[#heading-title]',
      `heading(numbering: none)[#heading-title]\n  ${formatSectionAnchorCode('references', 'Referências')}`,
    ],
    // Capa
    [
      'if incluir-capa {\n    set par(first-line-indent: 0pt, justify: false)',
      `if incluir-capa {\n    set par(first-line-indent: 0pt, justify: false)\n    ${formatSectionAnchorCode('cover', 'Capa')}`,
    ],
    // Folha de rosto (após pagebreak)
    [
      'counter(page).update(1)\n    set par(first-line-indent: 0pt, justify: false)\n    align(center)[',
      `counter(page).update(1)\n    set par(first-line-indent: 0pt, justify: false)\n    ${formatSectionAnchorCode('title_page', 'Folha de rosto')}\n    align(center)[`,
    ],
    // Cabeçalho de artigo sem capa e sem folha de rosto
    [
      'else if not incluir-capa {\n    // Modo Artigo Científico (sem capa e sem folha de rosto): cabeçalho direto no topo\n    counter(page).update(1)',
      `else if not incluir-capa {\n    // Modo Artigo Científico (sem capa e sem folha de rosto): cabeçalho direto no topo\n    counter(page).update(1)\n    ${formatSectionAnchorCode('cover', 'Cabeçalho e título')}`,
    ],
    // Folha de aprovação (após pagebreak)
    [
      'if pre-el == "approval_page" and incluir-folha-aprovacao {\n      pagebreak()',
      `if pre-el == "approval_page" and incluir-folha-aprovacao {\n      pagebreak()\n      ${formatSectionAnchorCode('approval_sheet', 'Folha de aprovação')}`,
    ],
    // Dedicatória (após pagebreak)
    [
      'else if pre-el == "dedicatory" and dedicatoria != none {\n      pagebreak()',
      `else if pre-el == "dedicatory" and dedicatoria != none {\n      pagebreak()\n      ${formatSectionAnchorCode('dedicatory', 'Dedicatória')}`,
    ],
    // Agradecimentos (após pagebreak)
    [
      'else if pre-el == "acknowledgments" and agradecimentos != none {\n      pagebreak()',
      `else if pre-el == "acknowledgments" and agradecimentos != none {\n      pagebreak()\n      ${formatSectionAnchorCode('acknowledgments', 'Agradecimentos')}`,
    ],
    // Epígrafe (após pagebreak)
    [
      'else if pre-el == "epigraph" and epigrafe != none {\n      pagebreak()',
      `else if pre-el == "epigraph" and epigrafe != none {\n      pagebreak()\n      ${formatSectionAnchorCode('epigraph', 'Epígrafe')}`,
    ],
    // Resumo (após pagebreak/v)
    [
      'align(center, text(weight: "bold")[#lbl-resumo])',
      `${formatSectionAnchorCode('abstract', 'Resumo')}\n      align(center, text(weight: "bold")[#lbl-resumo])`,
    ],
    // Abstract (após pagebreak/v)
    [
      'align(center, text(weight: "bold")[ABSTRACT])',
      `${formatSectionAnchorCode('abstract_foreign', 'Abstract')}\n      align(center, text(weight: "bold")[ABSTRACT])`,
    ],
    // Lista de Ilustrações (após pagebreak)
    [
      'else if pre-el == "figures_list" and lista-figuras {\n      pagebreak()',
      `else if pre-el == "figures_list" and lista-figuras {\n      pagebreak()\n      ${formatSectionAnchorCode('list_figures', 'Lista de ilustrações')}`,
    ],
    // Lista de Quadros (após pagebreak)
    [
      'else if pre-el == "boxes_list" and lista-quadros {\n      pagebreak()',
      `else if pre-el == "boxes_list" and lista-quadros {\n      pagebreak()\n      ${formatSectionAnchorCode('list_boxes', 'Lista de quadros')}`,
    ],
    // Lista de Tabelas (após pagebreak)
    [
      'else if pre-el == "tables_list" and lista-tabelas {\n      pagebreak()',
      `else if pre-el == "tables_list" and lista-tabelas {\n      pagebreak()\n      ${formatSectionAnchorCode('list_tables', 'Lista de tabelas')}`,
    ],
    // Lista de Abreviaturas e Siglas (após pagebreak)
    [
      'else if pre-el == "abbreviations" and siglas != none {\n      pagebreak()',
      `else if pre-el == "abbreviations" and siglas != none {\n      pagebreak()\n      ${formatSectionAnchorCode('abbreviations', 'Abreviaturas e siglas')}`,
    ],
    // Lista de Símbolos (após pagebreak)
    [
      'else if pre-el == "symbols" and simbolos != none {\n      pagebreak()',
      `else if pre-el == "symbols" and simbolos != none {\n      pagebreak()\n      ${formatSectionAnchorCode('symbols', 'Lista de símbolos')}`,
    ],
    // Sumário (após pagebreak)
    [
      'if incluir-sumario {\n        pagebreak()',
      `if incluir-sumario {\n        pagebreak()\n        ${formatSectionAnchorCode('toc', 'Sumário')}`,
    ],
  ];

  for (const [search, replacement] of replacements) {
    out = replaceFirst(out, search, replacement);
  }
  return out;
}
