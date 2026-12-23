// =====================================================================
// RedijaApp — Catálogo, Avaliação de Conquistas e Linha do Tempo (RDJ-11)
// =====================================================================

import type {
  Block,
  DocumentProject,
  ProjectJourneyData,
  ProjectMilestoneEvent,
  UnlockedAchievementRecord,
} from '@/types/document';
import { countWords } from '@/core/transpiler/abntLinter';
import { runDocumentLinter } from '@/core/transpiler/linters';
import { getTemplateCapabilities } from '@/core/templates/templateCapabilities';
import { computeStreakStats, type AccountJourneyState } from './streakTracker';

export type JourneyFeatureFlag = 'checklist_readiness' | 'defense_slides';

/**
 * Funcionalidades opcionais já lançadas nesta versão do app.
 * Conquistas dependentes de épicos futuros (ex.: checklist RDJ-05, slides RDJ-09)
 * ficam ocultas até que a funcionalidade correspondente esteja ativa (RDJ-11.1 Cenário 4).
 */
export const LAUNCHED_JOURNEY_FEATURES: ReadonlySet<JourneyFeatureFlag> = new Set();

export type AchievementScope = 'project' | 'account';
export type AchievementCategory = 'words' | 'references' | 'structure' | 'quality' | 'streak';

export interface ProjectMetricsSnapshot {
  totalWords: number;
  totalReferences: number;
  userAddedReferences: number;
  figuresCount: number;
  populatedMainSectionsCount: number;
  abntWarningsCount: number;
  abstractWords: number;
  pdfExportsCount: number;
  currentStreak: number;
  longestStreak: number;
  checklistScore?: number;
  hasGeneratedSlides?: boolean;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  scope: AchievementScope;
  category: AchievementCategory;
  badgeEmoji: string;
  target: number;
  requiredFeature?: JourneyFeatureFlag;
  getCurrentValue: (metrics: ProjectMetricsSnapshot) => number;
  formatRemaining: (metrics: ProjectMetricsSnapshot) => string;
}

export interface EvaluatedAchievement {
  definition: AchievementDefinition;
  unlocked: boolean;
  unlockedAt?: string;
  currentValue: number;
  targetValue: number;
  progressRatio: number;
  remainingText: string;
}

export interface AchievementEvaluationResult {
  newlyUnlockedProjectIds: string[];
  newlyUnlockedAccountIds: string[];
  newlyUnlockedDefinitions: AchievementDefinition[];
  nextProjectJourney: ProjectJourneyData;
  nextAccountAchievements: Record<string, UnlockedAchievementRecord>;
  achievements: EvaluatedAchievement[];
  metrics: ProjectMetricsSnapshot;
}

export type JourneyTimelineEventKind =
  'project_created' | 'achievement' | 'milestone' | 'pdf_export';

export interface JourneyTimelineEvent {
  id: string;
  kind: JourneyTimelineEventKind;
  title: string;
  subtitle: string;
  badgeEmoji: string;
  timestamp: string;
  achievementId?: string;
}

export interface ProjectTimelineSummary {
  /** Verdadeiro quando o projeto acabou de ser criado e ainda não tem conquistas, marcos nem exportações. */
  isInitialState: boolean;
  events: JourneyTimelineEvent[];
}

function formatNumberPtBr(n: number): string {
  return n.toLocaleString('pt-BR');
}

/** Conta palavras totais dos blocos textuais do projeto (incluindo células de tabela). */
export function countProjectWords(project: Pick<DocumentProject, 'blocks'>): number {
  let total = 0;
  for (const block of project.blocks) {
    if (
      block.type === 'code' ||
      block.type === 'equation' ||
      block.type === 'raw_typst' ||
      block.type === 'pagebreak'
    ) {
      continue;
    }
    if (block.type === 'table') {
      const headers = block.meta?.headers ?? [];
      const rows = block.meta?.rows ?? [];
      for (const h of headers) total += countWords(h);
      for (const row of rows) {
        for (const cell of row) total += countWords(cell);
      }
      continue;
    }
    total += countWords(block.content);
  }
  return total;
}

/** Conta blocos de figura com imagem real anexada (dataUrl ou sub-imagens). */
export function countProjectFigures(blocks: Block[]): number {
  let count = 0;
  for (const b of blocks) {
    if (b.type !== 'image') continue;
    const hasMainImage = Boolean(b.meta?.imageDataUrl && b.meta.imageDataUrl.trim().length > 0);
    const hasSubImages = Boolean(b.meta?.subImages && b.meta.subImages.length > 0);
    if (hasMainImage || hasSubImages) {
      count += 1;
    }
  }
  return count;
}

/** Conta quantas seções de nível 1 (`h1`) possuem título preenchido e texto subsequente desenvolvido. */
export function countPopulatedMainSections(blocks: Block[]): number {
  let populatedSections = 0;
  let currentHeadingHasTitle = false;
  let currentSectionWords = 0;

  const flush = () => {
    if (currentHeadingHasTitle && currentSectionWords >= 15) {
      populatedSections += 1;
    }
  };

  for (const b of blocks) {
    if (b.type === 'h1') {
      flush();
      currentHeadingHasTitle = countWords(b.content) >= 1;
      currentSectionWords = 0;
    } else if (
      currentHeadingHasTitle &&
      b.type !== 'code' &&
      b.type !== 'equation' &&
      b.type !== 'raw_typst' &&
      b.type !== 'pagebreak'
    ) {
      currentSectionWords += countWords(b.content);
    }
  }
  flush();

  return populatedSections;
}

/** Extrai todas as métricas de progresso do projeto e da conta. */
export function computeProjectMetrics(
  project: DocumentProject,
  accountState: AccountJourneyState,
  referenceDate: Date | string = new Date(),
  precomputedLintWarningsCount?: number,
): ProjectMetricsSnapshot {
  const totalWords = countProjectWords(project);
  const totalReferences = project.references.length;

  const baselineIds = project.journey?.baselineReferenceIds;
  const baselineSet = baselineIds ? new Set(baselineIds) : null;
  const userAddedReferences = baselineSet
    ? project.references.filter((r) => !baselineSet.has(r.id)).length
    : totalReferences;

  const figuresCount = countProjectFigures(project.blocks);
  const populatedMainSectionsCount = countPopulatedMainSections(project.blocks);
  const abstractWords = countWords(project.metadata.abstract || '');

  let abntWarningsCount: number;
  if (typeof precomputedLintWarningsCount === 'number') {
    abntWarningsCount = precomputedLintWarningsCount;
  } else {
    const capabilities = getTemplateCapabilities(project);
    const lintReport = runDocumentLinter(project, capabilities);
    abntWarningsCount = lintReport.warnings.length;
  }

  const pdfExportsCount = project.journey?.pdfExports?.length ?? 0;
  const streak = computeStreakStats(accountState, referenceDate);

  const extra = project as unknown as Record<string, unknown>;
  const checklistScore =
    typeof extra.readinessScore === 'number' ? extra.readinessScore : undefined;
  const hasGeneratedSlides = Boolean(extra.defenseSlidesGenerated);

  return {
    totalWords,
    totalReferences,
    userAddedReferences,
    figuresCount,
    populatedMainSectionsCount,
    abntWarningsCount,
    abstractWords,
    pdfExportsCount,
    currentStreak: streak.currentStreak,
    longestStreak: Math.max(streak.longestStreak, streak.currentStreak),
    checklistScore,
    hasGeneratedSlides,
  };
}

export const ACHIEVEMENTS_CATALOG: readonly AchievementDefinition[] = [
  {
    id: 'first_reference',
    title: 'Primeira referência',
    description: 'Cadastrou a primeira referência bibliográfica no trabalho.',
    scope: 'project',
    category: 'references',
    badgeEmoji: '📚',
    target: 1,
    getCurrentValue: (m) => Math.min(1, m.userAddedReferences),
    formatRemaining: () => 'Adicione 1 referência bibliográfica ao projeto',
  },
  {
    id: 'refs_10',
    title: '10 referências',
    description: 'Reuniu 10 referências na bibliografia do projeto.',
    scope: 'project',
    category: 'references',
    badgeEmoji: '📖',
    target: 10,
    getCurrentValue: (m) => m.totalReferences,
    formatRemaining: (m) => {
      const rem = Math.max(0, 10 - m.totalReferences);
      return rem === 1
        ? 'Falta 1 referência (9 de 10)'
        : `Faltam ${rem} referências (${m.totalReferences} de 10)`;
    },
  },
  {
    id: 'refs_50',
    title: '50 referências',
    description: 'Construiu um referencial teórico sólido com 50 obras.',
    scope: 'project',
    category: 'references',
    badgeEmoji: '🏛️',
    target: 50,
    getCurrentValue: (m) => m.totalReferences,
    formatRemaining: (m) => {
      const rem = Math.max(0, 50 - m.totalReferences);
      return rem === 1
        ? 'Falta 1 referência (49 de 50)'
        : `Faltam ${rem} referências (${m.totalReferences} de 50)`;
    },
  },
  {
    id: 'refs_100',
    title: '100 referências',
    description: 'Alcançou 100 referências bibliográficas cadastradas.',
    scope: 'project',
    category: 'references',
    badgeEmoji: '🎓',
    target: 100,
    getCurrentValue: (m) => m.totalReferences,
    formatRemaining: (m) => {
      const rem = Math.max(0, 100 - m.totalReferences);
      return rem === 1
        ? 'Falta 1 referência (99 de 100)'
        : `Faltam ${rem} referências (${m.totalReferences} de 100)`;
    },
  },
  {
    id: 'words_1k',
    title: 'Mil palavras',
    description: 'Ultrapassou a marca de 1.000 palavras escritas no projeto.',
    scope: 'project',
    category: 'words',
    badgeEmoji: '✍️',
    target: 1000,
    getCurrentValue: (m) => m.totalWords,
    formatRemaining: (m) => {
      const rem = Math.max(0, 1000 - m.totalWords);
      return `Faltam ${formatNumberPtBr(rem)} palavras (${formatNumberPtBr(m.totalWords)} de 1.000)`;
    },
  },
  {
    id: 'words_5k',
    title: '5 mil palavras',
    description: 'Escreveu 5.000 palavras desenvolvendo os capítulos do trabalho.',
    scope: 'project',
    category: 'words',
    badgeEmoji: '📝',
    target: 5000,
    getCurrentValue: (m) => m.totalWords,
    formatRemaining: (m) => {
      const rem = Math.max(0, 5000 - m.totalWords);
      return `Faltam ${formatNumberPtBr(rem)} palavras (${formatNumberPtBr(m.totalWords)} de 5.000)`;
    },
  },
  {
    id: 'words_10k',
    title: '10 mil palavras',
    description: 'Atingiu 10.000 palavras de produção acadêmica no projeto.',
    scope: 'project',
    category: 'words',
    badgeEmoji: '🚀',
    target: 10000,
    getCurrentValue: (m) => m.totalWords,
    formatRemaining: (m) => {
      const rem = Math.max(0, 10000 - m.totalWords);
      return `Faltam ${formatNumberPtBr(rem)} palavras (${formatNumberPtBr(m.totalWords)} de 10.000)`;
    },
  },
  {
    id: 'words_30k',
    title: '30 mil palavras',
    description: 'Alcançou a extensão de uma monografia ou dissertação completa: 30.000 palavras.',
    scope: 'project',
    category: 'words',
    badgeEmoji: '🏆',
    target: 30000,
    getCurrentValue: (m) => m.totalWords,
    formatRemaining: (m) => {
      const rem = Math.max(0, 30000 - m.totalWords);
      return `Faltam ${formatNumberPtBr(rem)} palavras (${formatNumberPtBr(m.totalWords)} de 30.000)`;
    },
  },
  {
    id: 'first_figure',
    title: 'Primeira figura',
    description: 'Inseriu a primeira ilustração ou gráfico no corpo do trabalho.',
    scope: 'project',
    category: 'structure',
    badgeEmoji: '🖼️',
    target: 1,
    getCurrentValue: (m) => m.figuresCount,
    formatRemaining: () => 'Insira 1 imagem ou figura no editor',
  },
  {
    id: 'complete_toc',
    title: 'Sumário completo',
    description: 'Estruturou pelo menos 3 capítulos ou seções principais com texto desenvolvido.',
    scope: 'project',
    category: 'structure',
    badgeEmoji: '📑',
    target: 3,
    getCurrentValue: (m) => m.populatedMainSectionsCount,
    formatRemaining: (m) => {
      const rem = Math.max(0, 3 - m.populatedMainSectionsCount);
      return rem === 1
        ? 'Falta 1 seção principal desenvolvida (2 de 3)'
        : `Faltam ${rem} seções principais desenvolvidas (${m.populatedMainSectionsCount} de 3)`;
    },
  },
  {
    id: 'zero_abnt_warnings',
    title: 'Zero avisos ABNT',
    description: 'Deixou o trabalho com texto, resumo e referências sem avisos normativos.',
    scope: 'project',
    category: 'quality',
    badgeEmoji: '✅',
    target: 1,
    getCurrentValue: (m) =>
      m.totalWords >= 250 && m.userAddedReferences >= 1 && m.abntWarningsCount === 0 ? 1 : 0,
    formatRemaining: (m) => {
      if (m.totalWords < 250) {
        return `Escreva pelo menos 250 palavras (${m.totalWords} de 250) e resolva os avisos da norma`;
      }
      if (m.userAddedReferences < 1) {
        return 'Cadastre pelo menos 1 referência própria e cite-a no texto';
      }
      return m.abntWarningsCount === 1
        ? 'Resolva 1 aviso pendente na verificação normativa'
        : `Resolva ${m.abntWarningsCount} avisos pendentes na verificação normativa`;
    },
  },
  {
    id: 'first_pdf_export',
    title: 'Primeiro PDF exportado',
    description: 'Gerou e baixou o primeiro PDF diagramado do trabalho.',
    scope: 'project',
    category: 'structure',
    badgeEmoji: '📄',
    target: 1,
    getCurrentValue: (m) => m.pdfExportsCount,
    formatRemaining: () => 'Baixe o PDF do trabalho pela primeira vez',
  },
  {
    id: 'streak_3',
    title: 'Sequência de 3 dias',
    description: 'Escreveu pelo menos 50 palavras líquidas por 3 dias seguidos.',
    scope: 'account',
    category: 'streak',
    badgeEmoji: '🔥',
    target: 3,
    getCurrentValue: (m) => Math.max(m.currentStreak, m.longestStreak),
    formatRemaining: (m) => {
      const rem = Math.max(0, 3 - m.currentStreak);
      return rem === 1
        ? 'Falta 1 dia ativo na sequência atual (2 de 3 dias)'
        : `Faltam ${rem} dias ativos seguidos (${m.currentStreak} de 3 dias)`;
    },
  },
  {
    id: 'streak_7',
    title: 'Sequência de 7 dias',
    description: 'Manteve uma semana inteira de escrita consistente.',
    scope: 'account',
    category: 'streak',
    badgeEmoji: '⚡',
    target: 7,
    getCurrentValue: (m) => Math.max(m.currentStreak, m.longestStreak),
    formatRemaining: (m) => {
      const rem = Math.max(0, 7 - m.currentStreak);
      return rem === 1
        ? 'Falta 1 dia ativo na sequência atual (6 de 7 dias)'
        : `Faltam ${rem} dias ativos seguidos (${m.currentStreak} de 7 dias)`;
    },
  },
  {
    id: 'streak_30',
    title: 'Sequência de 30 dias',
    description: 'Completou 30 dias seguidos mantendo o hábito diário de escrita.',
    scope: 'account',
    category: 'streak',
    badgeEmoji: '🌟',
    target: 30,
    getCurrentValue: (m) => Math.max(m.currentStreak, m.longestStreak),
    formatRemaining: (m) => {
      const rem = Math.max(0, 30 - m.currentStreak);
      return rem === 1
        ? 'Falta 1 dia ativo na sequência atual (29 de 30 dias)'
        : `Faltam ${rem} dias ativos seguidos (${m.currentStreak} de 30 dias)`;
    },
  },
  // Conquistas de funcionalidades futuras (filtradas automaticamente quando não lançadas - RDJ-11.1 Cenário 4)
  {
    id: 'checklist_100',
    title: 'Nota 100 no checklist',
    description: 'Alcançou nota máxima no checklist "Pronto para Entregar".',
    scope: 'project',
    category: 'quality',
    badgeEmoji: '💯',
    target: 100,
    requiredFeature: 'checklist_readiness',
    getCurrentValue: (m) => m.checklistScore ?? 0,
    formatRemaining: (m) => `Atinja 100 pontos no checklist (atual: ${m.checklistScore ?? 0})`,
  },
  {
    id: 'defense_ready',
    title: 'Defesa pronta',
    description: 'Gerou a apresentação de slides de defesa a partir do trabalho.',
    scope: 'project',
    category: 'structure',
    badgeEmoji: '🎤',
    target: 1,
    requiredFeature: 'defense_slides',
    getCurrentValue: (m) => (m.hasGeneratedSlides ? 1 : 0),
    formatRemaining: () => 'Gere os slides de defesa do trabalho',
  },
];

/**
 * Retorna apenas as conquistas cujas funcionalidades já estão disponíveis nesta versão (RDJ-11.1 Cenário 4).
 */
export function getVisibleAchievementCatalog(
  enabledFeatures: ReadonlySet<JourneyFeatureFlag> = LAUNCHED_JOURNEY_FEATURES,
): AchievementDefinition[] {
  return ACHIEVEMENTS_CATALOG.filter(
    (ach) => !ach.requiredFeature || enabledFeatures.has(ach.requiredFeature),
  );
}

/** Garante um objeto `ProjectJourneyData` inicializado para projetos novos ou legados. */
export function ensureProjectJourneyData(
  project: DocumentProject,
  options: { treatCurrentAsBaseline?: boolean; nowIso?: string } = {},
): ProjectJourneyData {
  if (project.journey) {
    return {
      createdAt:
        project.journey.createdAt ||
        project.updatedAt ||
        options.nowIso ||
        new Date().toISOString(),
      baselineReferenceIds: project.journey.baselineReferenceIds,
      baselineWordsCount: project.journey.baselineWordsCount,
      unlockedAchievements: { ...(project.journey.unlockedAchievements ?? {}) },
      pdfExports: [...(project.journey.pdfExports ?? [])],
      ...(project.journey.milestones ? { milestones: [...project.journey.milestones] } : {}),
    };
  }

  const createdAt = project.updatedAt || options.nowIso || new Date().toISOString();
  if (options.treatCurrentAsBaseline) {
    return {
      createdAt,
      baselineReferenceIds: project.references.map((r) => r.id),
      baselineWordsCount: countProjectWords(project),
      unlockedAchievements: {},
      pdfExports: [],
    };
  }

  return {
    createdAt,
    unlockedAchievements: {},
    pdfExports: [],
  };
}

export interface EvaluateAchievementsOptions {
  nowIso?: string;
  referenceDate?: Date | string;
  enabledFeatures?: ReadonlySet<JourneyFeatureFlag>;
  /** Quantidade de avisos já calculada pelo linter ativo, evitando reexecutar `runDocumentLinter`. */
  lintWarningsCount?: number;
}

/**
 * Avalia todas as conquistas visíveis para o projeto e conta.
 * Conquistas já desbloqueadas nunca são perdidas nem geram novo evento de desbloqueio (RDJ-11.1 Cenário 2).
 */
export function evaluateAchievements(
  project: DocumentProject,
  accountState: AccountJourneyState,
  options: EvaluateAchievementsOptions = {},
): AchievementEvaluationResult {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const visibleCatalog = getVisibleAchievementCatalog(options.enabledFeatures);
  const metrics = computeProjectMetrics(
    project,
    accountState,
    options.referenceDate ?? new Date(nowIso),
    options.lintWarningsCount,
  );

  const baseProjectJourney = ensureProjectJourneyData(project, { nowIso });
  const nextProjectUnlocked: Record<string, UnlockedAchievementRecord> = {
    ...baseProjectJourney.unlockedAchievements,
  };
  const nextAccountUnlocked: Record<string, UnlockedAchievementRecord> = {
    ...accountState.unlockedAccountAchievements,
  };

  const newlyUnlockedProjectIds: string[] = [];
  const newlyUnlockedAccountIds: string[] = [];
  const newlyUnlockedDefinitions: AchievementDefinition[] = [];
  const evaluatedList: EvaluatedAchievement[] = [];

  for (const def of visibleCatalog) {
    const rawValue = def.getCurrentValue(metrics);
    const existingRecord =
      def.scope === 'project' ? nextProjectUnlocked[def.id] : nextAccountUnlocked[def.id];

    let unlocked = Boolean(existingRecord);
    let unlockedAt = existingRecord?.unlockedAt;

    if (!unlocked && rawValue >= def.target) {
      unlocked = true;
      unlockedAt = nowIso;
      const record: UnlockedAchievementRecord = { id: def.id, unlockedAt: nowIso };
      if (def.scope === 'project') {
        nextProjectUnlocked[def.id] = record;
        newlyUnlockedProjectIds.push(def.id);
      } else {
        nextAccountUnlocked[def.id] = record;
        newlyUnlockedAccountIds.push(def.id);
      }
      newlyUnlockedDefinitions.push(def);
    }

    const effectiveCurrent = unlocked ? Math.max(rawValue, def.target) : rawValue;
    const progressRatio = Math.min(1, Math.max(0, effectiveCurrent / Math.max(1, def.target)));

    evaluatedList.push({
      definition: def,
      unlocked,
      unlockedAt,
      currentValue: effectiveCurrent,
      targetValue: def.target,
      progressRatio,
      remainingText: unlocked ? 'Conquista desbloqueada' : def.formatRemaining(metrics),
    });
  }

  return {
    newlyUnlockedProjectIds,
    newlyUnlockedAccountIds,
    newlyUnlockedDefinitions,
    nextProjectJourney: {
      ...baseProjectJourney,
      unlockedAchievements: nextProjectUnlocked,
    },
    nextAccountAchievements: nextAccountUnlocked,
    achievements: evaluatedList,
    metrics,
  };
}

/** Registra uma exportação de PDF na linha do tempo do projeto (RDJ-11.4). */
export function recordProjectPdfExport(
  project: DocumentProject,
  nowIso = new Date().toISOString(),
): ProjectJourneyData {
  const base = ensureProjectJourneyData(project, { nowIso });
  const wordCount = countProjectWords(project);
  const event = {
    id: crypto.randomUUID(),
    exportedAt: nowIso,
    wordCount,
  };
  return {
    ...base,
    pdfExports: [...base.pdfExports, event],
  };
}

/** Extrai marcos tanto de `project.journey.milestones` quanto de `project.writingGoals.milestones` (RDJ-06). */
function collectProjectMilestones(project: DocumentProject): ProjectMilestoneEvent[] {
  const result: ProjectMilestoneEvent[] = [];
  const seenIds = new Set<string>();

  const add = (m: Partial<ProjectMilestoneEvent>) => {
    if (!m.title || typeof m.title !== 'string') return;
    const id = typeof m.id === 'string' && m.id ? m.id : m.title;
    if (seenIds.has(id)) return;
    seenIds.add(id);
    result.push({
      id,
      title: m.title,
      dueDate: typeof m.dueDate === 'string' ? m.dueDate : undefined,
      completedAt: typeof m.completedAt === 'string' ? m.completedAt : undefined,
    });
  };

  for (const m of project.journey?.milestones ?? []) {
    add(m);
  }

  // Compatibilidade automática com marcos definidos no Painel de Metas (RDJ-06)
  const rawGoals = (project as unknown as Record<string, unknown>).writingGoals;
  if (rawGoals && typeof rawGoals === 'object') {
    const rawMilestones = (rawGoals as Record<string, unknown>).milestones;
    if (Array.isArray(rawMilestones)) {
      for (const item of rawMilestones) {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const completedAt =
            typeof rec.completedAt === 'string'
              ? rec.completedAt
              : rec.completed === true && typeof rec.dueDate === 'string'
                ? `${rec.dueDate}T12:00:00.000Z`
                : undefined;
          add({
            id: typeof rec.id === 'string' ? rec.id : undefined,
            title: typeof rec.title === 'string' ? rec.title : undefined,
            dueDate: typeof rec.dueDate === 'string' ? rec.dueDate : undefined,
            completedAt,
          });
        }
      }
    }
  }

  return result;
}

/**
 * Monta a linha do tempo cronológica de "Minha Jornada" (RDJ-11.4):
 * - Inclui criação do projeto, conquistas desbloqueadas, marcos e exportações de PDF.
 * - Identifica `isInitialState: true` quando o projeto foi recém-criado e ainda não acumulou eventos além da criação.
 */
export function buildProjectTimeline(
  project: DocumentProject,
  accountState: AccountJourneyState,
  enabledFeatures: ReadonlySet<JourneyFeatureFlag> = LAUNCHED_JOURNEY_FEATURES,
): ProjectTimelineSummary {
  const journey = ensureProjectJourneyData(project);
  const visibleCatalog = getVisibleAchievementCatalog(enabledFeatures);
  const catalogById = new Map(visibleCatalog.map((d) => [d.id, d]));

  const historyEvents: JourneyTimelineEvent[] = [];

  // 1. Conquistas do projeto
  for (const [achId, rec] of Object.entries(journey.unlockedAchievements)) {
    const def = catalogById.get(achId);
    if (!def) continue;
    historyEvents.push({
      id: `ach-proj-${achId}`,
      kind: 'achievement',
      title: `Conquista: ${def.title}`,
      subtitle: def.description,
      badgeEmoji: def.badgeEmoji,
      timestamp: rec.unlockedAt,
      achievementId: achId,
    });
  }

  // 2. Conquistas da conta (sequências desbloqueadas)
  for (const [achId, rec] of Object.entries(accountState.unlockedAccountAchievements)) {
    const def = catalogById.get(achId);
    if (!def) continue;
    historyEvents.push({
      id: `ach-acc-${achId}`,
      kind: 'achievement',
      title: `Conquista: ${def.title}`,
      subtitle: def.description,
      badgeEmoji: def.badgeEmoji,
      timestamp: rec.unlockedAt,
      achievementId: achId,
    });
  }

  // 3. Marcos do trabalho (RDJ-06 / personalizados)
  const milestones = collectProjectMilestones(project);
  for (const m of milestones) {
    const ts = m.completedAt || (m.dueDate ? `${m.dueDate}T12:00:00.000Z` : journey.createdAt);
    historyEvents.push({
      id: `milestone-${m.id}`,
      kind: 'milestone',
      title: `Marco: ${m.title}`,
      subtitle: m.completedAt ? 'Marco concluído na sua trajetória' : 'Marco planejado do trabalho',
      badgeEmoji: '🏁',
      timestamp: ts,
    });
  }

  // 4. Exportações de PDF
  journey.pdfExports.forEach((exp, idx) => {
    historyEvents.push({
      id: `pdf-${exp.id}`,
      kind: 'pdf_export',
      title: idx === 0 ? 'Primeira exportação de PDF' : `Exportação de PDF #${idx + 1}`,
      subtitle: `Versão gerada com ${formatNumberPtBr(exp.wordCount)} palavras`,
      badgeEmoji: '📄',
      timestamp: exp.exportedAt,
    });
  });

  const isInitialState = historyEvents.length === 0;

  const creationEvent: JourneyTimelineEvent = {
    id: `created-${project.id}`,
    kind: 'project_created',
    title: 'Início do trabalho',
    subtitle: 'Primeiros passos da jornada acadêmica no Redija',
    badgeEmoji: '🌱',
    timestamp: journey.createdAt,
  };

  const allEvents = [creationEvent, ...historyEvents].sort((a, b) => {
    const cmp = a.timestamp.localeCompare(b.timestamp);
    if (cmp !== 0) return cmp;
    if (a.kind === 'project_created') return -1;
    if (b.kind === 'project_created') return 1;
    return a.id.localeCompare(b.id);
  });

  return {
    isInitialState,
    events: allEvents,
  };
}
