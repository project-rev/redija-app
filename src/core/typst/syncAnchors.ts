// =====================================================================
// RedijaApp — Mapeamento Bidirecional Texto/Estrutura <-> Prévia PDF
// Tipos, resolução de coordenadas e helpers puros para sincronização
// entre blocos do Editor, seções da Sidebar e páginas renderizadas do PDF.
// =====================================================================

import type { CustomizerTabId } from '@/components/customizer/presets';

export type SyncSectionId =
  | 'cover'
  | 'title_page'
  | 'approval_sheet'
  | 'dedicatory'
  | 'acknowledgments'
  | 'epigraph'
  | 'abstract'
  | 'abstract_foreign'
  | 'list_figures'
  | 'list_boxes'
  | 'list_tables'
  | 'abbreviations'
  | 'symbols'
  | 'toc'
  | 'references'
  | 'glossary'
  | 'appendices'
  | 'annexes';

export type SidebarAccordionId =
  | 'identification'
  | 'pretextuals'
  | 'abstract'
  | 'posttextuals';

export interface SyncAnchor {
  kind: 'block' | 'section';
  /** `block.id` quando `kind === 'block'`, ou `SyncSectionId` quando `kind === 'section'`. */
  id: string;
  /** Rótulo curto para exibição na UI (ex.: "Capa", "Resumo", "1. Introdução"). */
  label: string;
  /** Número da página (1-indexed), conforme `here().position().page` no Typst. */
  page: number;
  /** Posição horizontal na página em pontos (`pt`). */
  x: number;
  /** Posição vertical na página em pontos (`pt`). */
  y: number;
}

export type SyncNavigationTarget =
  | {
      kind: 'block';
      blockId: string;
      label: string;
    }
  | {
      kind: 'sidebar-field';
      accordion: SidebarAccordionId;
      elementId: string;
      label: string;
    }
  | {
      kind: 'references';
      label: string;
    }
  | {
      kind: 'customizer';
      tab: CustomizerTabId;
      label: string;
    };

export interface PdfJumpTarget {
  kind: 'block' | 'section';
  id: string;
  /** Fallback opcional de seção (ex.: se o modelo não tiver capa, ir para folha de rosto). */
  fallbackSectionIds?: SyncSectionId[];
  /** Identificador único de disparo para permitir pular novamente para o mesmo alvo. */
  nonce: number;
}

type SectionNavigationTarget =
  | {
      kind: 'sidebar-field';
      accordion: SidebarAccordionId;
      elementId: string;
    }
  | {
      kind: 'references';
    }
  | {
      kind: 'customizer';
      tab: CustomizerTabId;
    };

interface SectionNavigationMeta {
  label: string;
  target: SectionNavigationTarget;
}

export const SYNC_SECTION_META: Record<SyncSectionId, SectionNavigationMeta> = {
  cover: {
    label: 'Capa',
    target: {
      kind: 'sidebar-field',
      accordion: 'identification',
      elementId: 'sb-id-titulo-do-trabalho',
    },
  },
  title_page: {
    label: 'Folha de rosto',
    target: {
      kind: 'sidebar-field',
      accordion: 'identification',
      elementId: 'sb-id-natureza-do-trabalho-folha-de-rosto',
    },
  },
  approval_sheet: {
    label: 'Folha de aprovação',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-folha-de-aprovacao',
    },
  },
  dedicatory: {
    label: 'Dedicatória',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-dedicatoria-opcional',
    },
  },
  acknowledgments: {
    label: 'Agradecimentos',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-agradecimentos-opcional',
    },
  },
  epigraph: {
    label: 'Epígrafe',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-epigrafe-opcional',
    },
  },
  abstract: {
    label: 'Resumo',
    target: {
      kind: 'sidebar-field',
      accordion: 'abstract',
      elementId: 'sb-abs-resumo',
    },
  },
  abstract_foreign: {
    label: 'Abstract',
    target: {
      kind: 'sidebar-field',
      accordion: 'abstract',
      elementId: 'sb-abs-abstract-lingua-estrangeira-opcional',
    },
  },
  list_figures: {
    label: 'Lista de ilustrações',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-lista-figuras',
    },
  },
  list_boxes: {
    label: 'Lista de quadros',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-lista-quadros',
    },
  },
  list_tables: {
    label: 'Lista de tabelas',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-lista-tabelas',
    },
  },
  abbreviations: {
    label: 'Abreviaturas e siglas',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-lista-de-abreviaturas-e-siglas-opcional',
    },
  },
  symbols: {
    label: 'Lista de símbolos',
    target: {
      kind: 'sidebar-field',
      accordion: 'pretextuals',
      elementId: 'sb-pre-lista-de-simbolos-opcional',
    },
  },
  toc: {
    label: 'Sumário',
    target: {
      kind: 'customizer',
      tab: 'structure',
    },
  },
  references: {
    label: 'Referências',
    target: {
      kind: 'references',
    },
  },
  glossary: {
    label: 'Glossário',
    target: {
      kind: 'sidebar-field',
      accordion: 'posttextuals',
      elementId: 'sb-pos-glossario-definicao-de-termos-tecnicos-o',
    },
  },
  appendices: {
    label: 'Apêndices',
    target: {
      kind: 'sidebar-field',
      accordion: 'posttextuals',
      elementId: 'sb-pos-apendices-elaborados-pelo-autor-opcional',
    },
  },
  annexes: {
    label: 'Anexos',
    target: {
      kind: 'sidebar-field',
      accordion: 'posttextuals',
      elementId: 'sb-pos-anexos-documentos-de-terceiros-opcional',
    },
  },
};

export function isSyncSectionId(value: string): value is SyncSectionId {
  return Object.prototype.hasOwnProperty.call(SYNC_SECTION_META, value);
}

/**
 * Normaliza e ordena as âncoras brutas retornadas por `compiler.query(<redija-sync>)`.
 */
export function normalizeSyncAnchors(raw: unknown): SyncAnchor[] {
  if (!Array.isArray(raw)) return [];
  const result: SyncAnchor[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kind = rec.kind === 'block' || rec.kind === 'section' ? rec.kind : null;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : null;
    const page = typeof rec.page === 'number' && Number.isFinite(rec.page) ? Math.floor(rec.page) : 0;
    const x = typeof rec.x === 'number' && Number.isFinite(rec.x) ? rec.x : 0;
    const y = typeof rec.y === 'number' && Number.isFinite(rec.y) ? rec.y : 0;
    if (!kind || !id || page < 1) continue;

    const rawLabel = typeof rec.label === 'string' ? rec.label.trim() : '';
    const fallbackLabel =
      kind === 'section' && isSyncSectionId(id) ? SYNC_SECTION_META[id].label : 'Trecho do texto';

    result.push({
      kind,
      id,
      label: rawLabel || fallbackLabel,
      page,
      x,
      y,
    });
  }

  result.sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    if (a.y !== b.y) return a.y - b.y;
    return a.x - b.x;
  });
  return result;
}

/**
 * Encontra a âncora correspondente a um bloco ou seção (suportando fallbacks opcionais).
 */
export function findAnchorForTarget(
  anchors: SyncAnchor[],
  kind: 'block' | 'section',
  id: string,
  fallbackSectionIds?: SyncSectionId[],
): SyncAnchor | null {
  const direct = anchors.find((a) => a.kind === kind && a.id === id);
  if (direct) return direct;

  if (kind === 'section' && fallbackSectionIds && fallbackSectionIds.length > 0) {
    for (const fallbackId of fallbackSectionIds) {
      const match = anchors.find((a) => a.kind === 'section' && a.id === fallbackId);
      if (match) return match;
    }
  }

  return null;
}

/**
 * Dado um ponto `(page1Indexed, yPt)` clicado em uma página do PDF, encontra
 * a âncora mais precisa correspondente àquele trecho.
 *
 * Estratégia:
 * 1. Considera todas as âncoras na página clicada cujo `y <= yPt + 14pt` (tolerância
 *    de ~1 linha para cliques na parte superior de um título ou parágrafo) e escolhe
 *    a última (mais próxima acima do clique).
 * 2. Se o usuário clicou acima da primeira âncora da página (ex.: continuação de um
 *    parágrafo longo que começou na página anterior), usa a última âncora de página anterior
 *    caso exista, senão a primeira âncora da própria página.
 * 3. Se a página não tem âncoras próprias (ex.: continuação de seção ou texto longo),
 *    usa a última âncora anterior mais próxima.
 */
export function findAnchorAtPdfPoint(
  anchors: SyncAnchor[],
  page1Indexed: number,
  yPt: number,
): SyncAnchor | null {
  if (anchors.length === 0) return null;

  const LINE_TOLERANCE_PT = 14;
  const pageAnchors = anchors.filter((a) => a.page === page1Indexed);

  if (pageAnchors.length > 0) {
    let bestAbove: SyncAnchor | null = null;
    for (const anchor of pageAnchors) {
      if (anchor.y <= yPt + LINE_TOLERANCE_PT) {
        bestAbove = anchor;
      } else {
        break;
      }
    }
    if (bestAbove) return bestAbove;

    // Clicou acima da primeira âncora desta página: pode ser continuação da página anterior
    const prevAnchor = findLastAnchorBeforePage(anchors, page1Indexed);
    if (prevAnchor && prevAnchor.kind === 'block') {
      return prevAnchor;
    }
    return pageAnchors[0];
  }

  // Página sem âncoras próprias (continuação de bloco/seção anterior)
  return findLastAnchorBeforePage(anchors, page1Indexed) ?? anchors[0];
}

function findLastAnchorBeforePage(anchors: SyncAnchor[], page1Indexed: number): SyncAnchor | null {
  let last: SyncAnchor | null = null;
  for (const anchor of anchors) {
    if (anchor.page < page1Indexed) {
      last = anchor;
    } else {
      break;
    }
  }
  return last;
}

/**
 * Retorna a âncora principal que representa uma página inteira no chip do rodapé
 * (ex.: "Capa", "Folha de rosto", "Sumário", "Resumo", ou primeiro bloco da página).
 */
export function getPrimaryAnchorForPage(
  anchors: SyncAnchor[],
  page1Indexed: number,
): SyncAnchor | null {
  if (anchors.length === 0) return null;

  const pageAnchors = anchors.filter((a) => a.page === page1Indexed);
  if (pageAnchors.length > 0) {
    // Se houver uma seção estrutural na página (ex.: Capa, Folha de rosto, Sumário,
    // Resumo, Referências), ela descreve melhor a página inteira se não houver blocos
    // ou se estiver no topo da página.
    const firstSection = pageAnchors.find((a) => a.kind === 'section');
    const firstBlock = pageAnchors.find((a) => a.kind === 'block');
    if (firstSection && !firstBlock) {
      return firstSection;
    }
    if (firstSection && firstBlock && firstSection.y <= firstBlock.y) {
      // Caso de artigo sem capa onde Resumo e Introdução dividem a página 1:
      // se a página começa com Capa/Resumo, prioriza o primeiro elemento da página.
      return firstSection;
    }
    return pageAnchors[0];
  }

  return findLastAnchorBeforePage(anchors, page1Indexed);
}

/**
 * Converte uma `SyncAnchor` no destino de navegação do Redija
 * (bloco no Editor, campo/accordion na Sidebar, Referências ou Customizer).
 */
export function resolveSyncAnchorToNavigation(anchor: SyncAnchor): SyncNavigationTarget | null {
  if (anchor.kind === 'block') {
    return {
      kind: 'block',
      blockId: anchor.id,
      label: anchor.label,
    };
  }

  if (isSyncSectionId(anchor.id)) {
    const meta = SYNC_SECTION_META[anchor.id];
    return {
      ...meta.target,
      label: anchor.label || meta.label,
    } as SyncNavigationTarget;
  }

  return null;
}

/**
 * Formata um rótulo curto para exibir no chip do rodapé de cada página do PDF.
 */
export function formatPageSyncChipLabel(anchor: SyncAnchor): string {
  if (anchor.kind === 'section') {
    if (anchor.id === 'toc') return 'Configurar sumário';
    if (
      anchor.id === 'list_figures' ||
      anchor.id === 'list_boxes' ||
      anchor.id === 'list_tables'
    ) {
      return `Configurar ${anchor.label.toLowerCase()}`;
    }
    return anchor.label;
  }
  const trimmed = anchor.label.trim();
  if (!trimmed || trimmed === 'Trecho do texto') {
    return 'Editar trecho';
  }
  return trimmed.length > 26 ? `${trimmed.slice(0, 25).trimEnd()}…` : trimmed;
}
