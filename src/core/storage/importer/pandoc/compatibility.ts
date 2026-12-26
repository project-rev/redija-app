import type { Block, DocumentProject } from '@/types/document';
import type { ConvertResponse } from './types';

/**
 * Relatório de compatibilidade da importação: lista, em linguagem simples, o que pode não ter
 * ficado 100% igual ao original e precisa de conferência. Vazio = nada suspeito encontrado.
 *
 * Princípio: a importação deve ser o mais fiel possível; quando não for, o usuário é avisado.
 */
export function analyzeImportCompatibility(response: ConvertResponse, project: DocumentProject): string[] {
  const notes: string[] = [];
  const isLatex = response.format === 'latex';
  const blocks = project.blocks;
  const count = (types: Block['type'][]) => blocks.filter((b) => types.includes(b.type)).length;

  if (isLatex && response.localPackages && response.localPackages.length > 0) {
    notes.push(
      `O modelo usa pacote próprio (${response.localPackages.map((p) => `${p}.sty`).join(', ')}). ` +
        'A capa, a folha de rosto e a formatação foram refeitas no padrão ABNT do Redija — confira a capa e a folha de aprovação.',
    );
  }

  const stats = response.sourceStats;
  if (stats) {
    const tables = count(['table', 'box']);
    const figures = count(['image']);
    if (stats.tables > tables) {
      notes.push(`${stats.tables - tables} de ${stats.tables} tabela(s)/quadro(s) do original não foram encontrados no resultado.`);
    }
    if (stats.figures > figures + (stats.subfigures > 0 ? stats.subfigures : 0)) {
      notes.push(`${stats.figures - figures} de ${stats.figures} figura(s) do original não foram encontradas no resultado.`);
    }
    if (stats.subfigures > 0) {
      notes.push(
        `${stats.subfigures} subfigura(s) (subfigure) foram importadas como imagens separadas; revise as legendas e o agrupamento.`,
      );
    }
    if (stats.acronyms > 0 && !project.metadata.abbreviations?.trim()) {
      notes.push(`${stats.acronyms} sigla(s) (\\newacronym) não foram importadas para a Lista de Abreviaturas.`);
    }
  }

  const refs = blocks.filter((b) => /\[(?:tab|fig|sec|cap|eq|alg|quad|lst|app|ap|an)[:_][^\]\s]+\]/i.test(b.content)).length;
  if (refs > 0) {
    notes.push(`Referências cruzadas (\\ref) não resolvidas em ${refs} trecho(s), aparecendo como [rótulo]; substitua pelo número ou nome do item.`);
  }

  const rawTex = blocks.filter(
    (b) =>
      ['paragraph', 'bullet', 'numbered', 'quote_long'].includes(b.type) &&
      /\\(?:begin|end|[a-zA-Z]{3,})\b\s*[{[]/.test(b.content.replace(/<[^>]*>/g, '')),
  ).length;
  if (rawTex > 0) {
    notes.push(`${rawTex} trecho(s) ainda contêm comandos LaTeX não convertidos; revise o texto.`);
  }

  if (isLatex && response.mainSource) {
    const area = response.mainSource.match(/\\areaconcentracao\s*\{([^}]+)\}/)?.[1]?.trim();
    if (area) {
      notes.push(
        `A área de concentração ("${area}") não tem campo equivalente no Redija; se precisar dela na folha de rosto, inclua-a no texto da natureza do trabalho.`,
      );
    }
  }

  if (project.blocks.some((b) => b.type === 'unnumbered_heading' && /^(?:APÊNDICE|ANEXO)\s/.test(b.content))) {
    notes.push('Apêndices/anexos foram mantidos como seções no fim do corpo do texto (antes das Referências).');
  }

  if (isLatex && !project.metadata.author?.trim()) notes.push('O autor não foi identificado; preencha-o na barra lateral.');
  return notes;
}
