import {
  Block,
  DEFAULT_TEMPLATE_CONFIG,
  DocumentProject,
  ProjectFormat,
  ProjectFormatVariant,
  TemplateConfig,
} from '@/types/document';
import {
  canGenerateDefenseFromProject,
  generateDefenseSlidesProject,
  generatePosterFromWorkProject,
} from '@/core/transpiler/slideGenerator';

export const DEFAULT_DEFENSE_TEMPLATE_CONFIG: TemplateConfig = {
  ...DEFAULT_TEMPLATE_CONFIG,
  preset: 'presentation',
  fontFamily: 'sans',
  fontSizePt: 12,
  lineSpacing: '1.0',
  paragraphIndentCm: 0,
  marginTopCm: 1.5,
  marginLeftCm: 1.5,
  marginBottomCm: 1.5,
  marginRightCm: 1.5,
  columns: 1,
  includeCoverPage: true,
  includeTitlePage: false,
  includeToc: false,
  presentationTheme: 'institucional',
  presentationAspectRatio: '16:9',
};

export const DEFAULT_POSTER_TEMPLATE_CONFIG: TemplateConfig = {
  ...DEFAULT_TEMPLATE_CONFIG,
  preset: 'poster',
  fontFamily: 'sans',
  fontSizePt: 12,
  lineSpacing: '1.0',
  paragraphIndentCm: 0,
  marginTopCm: 1.5,
  marginLeftCm: 1.5,
  marginBottomCm: 1.5,
  marginRightCm: 1.5,
  columns: 3,
  includeCoverPage: false,
  includeTitlePage: false,
  includeToc: false,
};

/**
 * Indica se o projeto suporta os formatos unificados (Trabalho | Defesa | Pôster).
 * Projetos avulsos criados diretamente como Apresentação ou Pôster permanecem standalone.
 */
export function supportsUnifiedFormats(project: DocumentProject): boolean {
  return canGenerateDefenseFromProject(project);
}

/**
 * Retorna o formato atualmente ativo no projeto.
 * Sempre retorna `'work'` para projetos standalone (apresentação/pôster avulsos).
 */
export function getActiveFormat(project: DocumentProject): ProjectFormat {
  if (!supportsUnifiedFormats(project)) return 'work';
  return project.activeFormat ?? 'work';
}

/**
 * Indica se o formato especificado já possui conteúdo criado dentro do projeto.
 */
export function hasFormatVariant(project: DocumentProject, format: ProjectFormat): boolean {
  if (format === 'work') return true;
  return Boolean(project.formats?.[format]);
}

/**
 * Projeta o `DocumentProject` no formato ativo (ou no formato solicitado), preservando
 * `metadata`, `references`, `writingGoals`, `journey` e vínculos de Drive/compartilhamento,
 * mas substituindo `templateType`, `blocks` e `templateConfig` pelos da variante ativa.
 */
export function getEffectiveProject(
  project: DocumentProject,
  formatOverride?: ProjectFormat,
): DocumentProject {
  const format = formatOverride ?? getActiveFormat(project);
  if (format === 'work' || !supportsUnifiedFormats(project)) {
    return project;
  }

  if (format === 'defense') {
    const variant = project.formats?.defense;
    return {
      ...project,
      templateType: 'presentation',
      blocks: variant?.blocks ?? [],
      templateConfig: variant?.templateConfig ?? DEFAULT_DEFENSE_TEMPLATE_CONFIG,
    };
  }

  const variant = project.formats?.poster;
  return {
    ...project,
    templateType: 'poster',
    blocks: variant?.blocks ?? [],
    templateConfig: variant?.templateConfig ?? DEFAULT_POSTER_TEMPLATE_CONFIG,
  };
}

/**
 * Retorna uma projeção do projeto com nome sufixado para exportação de arquivos
 * (PDF, DOCX, Typst, ZIP) quando o formato ativo é Defesa ou Pôster.
 */
export function getExportProjectForFormat(
  project: DocumentProject,
  formatOverride?: ProjectFormat,
): DocumentProject {
  const format = formatOverride ?? getActiveFormat(project);
  const effective = getEffectiveProject(project, format);
  if (format === 'defense') {
    return { ...effective, name: `${project.name} - Defesa` };
  }
  if (format === 'poster') {
    return { ...effective, name: `${project.name} - Poster` };
  }
  return effective;
}

/**
 * Gera a variante de Slides de Defesa a partir do trabalho principal (sem criar outro projeto).
 */
export function buildDefenseVariantFromWork(project: DocumentProject): ProjectFormatVariant {
  const generated = generateDefenseSlidesProject(project);
  return {
    blocks: generated.blocks,
    templateConfig: generated.templateConfig ?? DEFAULT_DEFENSE_TEMPLATE_CONFIG,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Cria uma variante de Slides de Defesa em branco.
 */
export function buildBlankDefenseVariant(): ProjectFormatVariant {
  const blocks: Block[] = [
    {
      id: crypto.randomUUID(),
      type: 'h1',
      content: 'Introdução',
    },
    {
      id: crypto.randomUUID(),
      type: 'bullet',
      content: 'Contextualização e objetivo principal do trabalho.',
    },
  ];
  return {
    blocks,
    templateConfig: { ...DEFAULT_DEFENSE_TEMPLATE_CONFIG },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Gera a variante de Pôster Científico A0 a partir do trabalho principal (sem criar outro projeto).
 */
export function buildPosterVariantFromWork(project: DocumentProject): ProjectFormatVariant {
  const generated = generatePosterFromWorkProject(project);
  return {
    blocks: generated.blocks,
    templateConfig: generated.templateConfig ?? DEFAULT_POSTER_TEMPLATE_CONFIG,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Cria uma variante de Pôster Científico A0 em branco.
 */
export function buildBlankPosterVariant(): ProjectFormatVariant {
  const blocks: Block[] = [
    {
      id: crypto.randomUUID(),
      type: 'h1',
      content: 'Introdução',
    },
    {
      id: crypto.randomUUID(),
      type: 'bullet',
      content: 'Contextualização do problema e objetivos da pesquisa.',
    },
    {
      id: crypto.randomUUID(),
      type: 'h1',
      content: 'Metodologia',
    },
    {
      id: crypto.randomUUID(),
      type: 'bullet',
      content: 'Descreva brevemente os procedimentos, materiais ou métodos utilizados.',
    },
    {
      id: crypto.randomUUID(),
      type: 'h1',
      content: 'Resultados',
    },
    {
      id: crypto.randomUUID(),
      type: 'bullet',
      content: 'Principais achados, tabelas ou figuras da pesquisa.',
    },
  ];
  return {
    blocks,
    templateConfig: { ...DEFAULT_POSTER_TEMPLATE_CONFIG },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Aplica uma nova lista de blocos no formato ativo do projeto.
 */
export function updateProjectBlocksForActiveFormat(
  project: DocumentProject,
  blocks: Block[],
): DocumentProject {
  const format = getActiveFormat(project);
  if (format === 'work') {
    return { ...project, blocks };
  }
  const existing = project.formats?.[format];
  const fallbackConfig =
    format === 'defense' ? DEFAULT_DEFENSE_TEMPLATE_CONFIG : DEFAULT_POSTER_TEMPLATE_CONFIG;
  return {
    ...project,
    formats: {
      ...project.formats,
      [format]: {
        blocks,
        templateConfig: existing?.templateConfig ?? fallbackConfig,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

/**
 * Aplica uma nova configuração de template no formato ativo do projeto.
 */
export function updateProjectTemplateConfigForActiveFormat(
  project: DocumentProject,
  templateConfig: TemplateConfig,
): DocumentProject {
  const format = getActiveFormat(project);
  if (format === 'work') {
    return { ...project, templateConfig };
  }
  const existing = project.formats?.[format];
  return {
    ...project,
    formats: {
      ...project.formats,
      [format]: {
        blocks: existing?.blocks ?? [],
        templateConfig,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}
