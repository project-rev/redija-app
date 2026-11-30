// =====================================================================
// RedijaApp — Rastreamento de Sequência de Escrita e Estado da Conta (RDJ-11)
// =====================================================================

import type { UnlockedAchievementRecord } from '@/types/document';

/** Mínimo de palavras líquidas no dia local para contar como dia ativo (RDJ-11 / RDJ-06). */
export const ACTIVE_DAY_MIN_NET_WORDS = 50;

export interface DailyAccountWordLog {
  /** Palavras líquidas por projeto na data local YYYY-MM-DD. */
  netWordsByProject: Record<string, number>;
  /** Carimbo ISO da última atualização de cada projeto nessa data (para mesclagem entre dispositivos). */
  updatedAtByProject?: Record<string, string>;
  updatedAt: string;
}

export interface ProjectDailyBaseline {
  date: string;
  startWords: number;
  lastWords: number;
  updatedAt: string;
}

export interface AccountJourneyState {
  version: 1;
  /** Preferência "Mostrar conquistas e sequência" (ligada por padrão, RDJ-11.5). */
  gamificationEnabled: boolean;
  preferencesUpdatedAt: string;
  /** Histórico diário consolidado entre todos os projetos da conta. */
  dailyWordTotals: Record<string, DailyAccountWordLog>;
  /** Linha de base de palavras por projeto no dia atual (local). */
  projectWordBaselines: Record<string, ProjectDailyBaseline>;
  /** Conquistas de nível de conta (ex.: sequências de 3, 7 e 30 dias). */
  unlockedAccountAchievements: Record<string, UnlockedAchievementRecord>;
  /** Maior sequência já atingida pela conta. */
  longestStreak: number;
  updatedAt: string;
}

export interface StreakStats {
  currentStreak: number;
  longestStreak: number;
  todayNetWords: number;
  todayIsActive: boolean;
  wordsRemainingToday: number;
  activeDates: string[];
}

/** Formata uma data no calendário do fuso horário local como `YYYY-MM-DD`. */
export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Converte `YYYY-MM-DD` para Date local ao meio-dia (imune a transições de horário de verão). */
export function parseLocalDate(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const dt = new Date(year, month, day, 12, 0, 0, 0);
  if (dt.getFullYear() !== year || dt.getMonth() !== month || dt.getDate() !== day) {
    return null;
  }
  return dt;
}

/** Soma ou subtrai dias de uma string `YYYY-MM-DD` no calendário local. */
export function shiftLocalDate(dateStr: string, deltaDays: number): string {
  const parsed = parseLocalDate(dateStr) ?? new Date();
  const next = new Date(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate() + deltaDays,
    12,
    0,
    0,
    0,
  );
  return formatLocalDate(next);
}

/** Diferença inteira em dias entre duas datas locais `YYYY-MM-DD` (`b - a`). */
export function diffLocalDays(aDateStr: string, bDateStr: string): number {
  const a = parseLocalDate(aDateStr);
  const b = parseLocalDate(bDateStr);
  if (!a || !b) return 0;
  const aUtc = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const bUtc = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((bUtc - aUtc) / (24 * 60 * 60 * 1000));
}

export function createInitialAccountJourneyState(
  nowIso = new Date().toISOString(),
): AccountJourneyState {
  return {
    version: 1,
    gamificationEnabled: true,
    preferencesUpdatedAt: '1970-01-01T00:00:00.000Z',
    dailyWordTotals: {},
    projectWordBaselines: {},
    unlockedAccountAchievements: {},
    longestStreak: 0,
    updatedAt: nowIso,
  };
}

/** Soma as palavras líquidas registradas em todos os projetos numa data `YYYY-MM-DD`. */
export function getNetWordsForDate(state: AccountJourneyState, dateStr: string): number {
  const entry = state.dailyWordTotals[dateStr];
  if (!entry || !entry.netWordsByProject) return 0;
  return Object.values(entry.netWordsByProject).reduce(
    (sum, val) => sum + (Number.isFinite(val) ? val : 0),
    0,
  );
}

/** Lista todas as datas ativas (`>= 50` palavras líquidas) em ordem cronológica. */
export function getActiveDates(state: AccountJourneyState): string[] {
  return Object.keys(state.dailyWordTotals)
    .filter(
      (d) => parseLocalDate(d) !== null && getNetWordsForDate(state, d) >= ACTIVE_DAY_MIN_NET_WORDS,
    )
    .sort();
}

/** Calcula a maior sequência histórica a partir de uma lista ordenada de datas ativas. */
export function computeHistoricalLongestStreak(sortedActiveDates: string[]): number {
  if (sortedActiveDates.length === 0) return 0;
  let longest = 1;
  let current = 1;
  for (let i = 1; i < sortedActiveDates.length; i++) {
    const gap = diffLocalDays(sortedActiveDates[i - 1], sortedActiveDates[i]);
    if (gap === 1) {
      current += 1;
      if (current > longest) longest = current;
    } else if (gap > 1) {
      current = 1;
    }
  }
  return longest;
}

/**
 * Calcula a sequência atual, o recorde e o progresso do dia local:
 * - Se hoje é dia ativo (`>= 50` palavras), conta os dias consecutivos terminando em hoje.
 * - Se hoje ainda não atingiu 50 palavras, mas ontem foi dia ativo, mantém a sequência até ontem.
 * - Se ontem não foi dia ativo e hoje também não, a sequência atual é `0` e o recorde é preservado.
 */
export function computeStreakStats(
  state: AccountJourneyState,
  referenceDate: Date | string = new Date(),
): StreakStats {
  const todayStr =
    typeof referenceDate === 'string' ? referenceDate : formatLocalDate(referenceDate);
  const yesterdayStr = shiftLocalDate(todayStr, -1);

  const activeDates = getActiveDates(state);
  const activeSet = new Set(activeDates);
  const historicalLongest = computeHistoricalLongestStreak(activeDates);

  const todayNetWords = getNetWordsForDate(state, todayStr);
  const todayIsActive = activeSet.has(todayStr);

  let currentStreak = 0;
  let cursor: string | null = null;
  if (todayIsActive) {
    cursor = todayStr;
  } else if (activeSet.has(yesterdayStr)) {
    cursor = yesterdayStr;
  }

  while (cursor && activeSet.has(cursor)) {
    currentStreak += 1;
    cursor = shiftLocalDate(cursor, -1);
  }

  const longestStreak = Math.max(state.longestStreak || 0, historicalLongest, currentStreak);
  const wordsRemainingToday = Math.max(0, ACTIVE_DAY_MIN_NET_WORDS - Math.max(0, todayNetWords));

  return {
    currentStreak,
    longestStreak,
    todayNetWords,
    todayIsActive,
    wordsRemainingToday,
    activeDates,
  };
}

export interface RecordProjectWordsOptions {
  /** Data local `YYYY-MM-DD` (padrão: hoje no fuso local). */
  dateStr?: string;
  /** Carimbo ISO da operação. */
  nowIso?: string;
  /** Apenas registra a linha de base ao abrir/criar/importar o projeto sem contar palavras antigas como escritas hoje. */
  initializeBaselineOnly?: boolean;
  /** Quantidade anterior de palavras antes desta edição (usada se ainda não havia baseline hoje). */
  previousWords?: number;
}

/**
 * Atualiza a contagem diária de palavras líquidas para um projeto específico e recalcula o recorde.
 */
export function recordProjectWordsForDay(
  state: AccountJourneyState,
  projectId: string,
  currentWords: number,
  options: RecordProjectWordsOptions = {},
): AccountJourneyState {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const dateStr = options.dateStr ?? formatLocalDate(new Date(nowIso));
  const safeWords = Math.max(0, Math.floor(currentWords));

  const existingBaseline = state.projectWordBaselines[projectId];

  if (options.initializeBaselineOnly) {
    if (existingBaseline && existingBaseline.date === dateStr) {
      return state;
    }
    return {
      ...state,
      projectWordBaselines: {
        ...state.projectWordBaselines,
        [projectId]: {
          date: dateStr,
          startWords: safeWords,
          lastWords: safeWords,
          updatedAt: nowIso,
        },
      },
      updatedAt: nowIso,
    };
  }

  let startWords: number;
  if (existingBaseline && existingBaseline.date === dateStr) {
    startWords = existingBaseline.startWords;
  } else if (typeof options.previousWords === 'number' && Number.isFinite(options.previousWords)) {
    startWords = Math.max(0, Math.floor(options.previousWords));
  } else if (existingBaseline) {
    startWords = existingBaseline.lastWords;
  } else {
    startWords = safeWords;
  }

  const netForProject = safeWords - startWords;
  const prevDaily = state.dailyWordTotals[dateStr];
  const nextDaily: DailyAccountWordLog = {
    netWordsByProject: {
      ...(prevDaily?.netWordsByProject ?? {}),
      [projectId]: netForProject,
    },
    updatedAtByProject: {
      ...(prevDaily?.updatedAtByProject ?? {}),
      [projectId]: nowIso,
    },
    updatedAt: nowIso,
  };

  const nextState: AccountJourneyState = {
    ...state,
    dailyWordTotals: {
      ...state.dailyWordTotals,
      [dateStr]: nextDaily,
    },
    projectWordBaselines: {
      ...state.projectWordBaselines,
      [projectId]: {
        date: dateStr,
        startWords,
        lastWords: safeWords,
        updatedAt: nowIso,
      },
    },
    updatedAt: nowIso,
  };

  const stats = computeStreakStats(nextState, dateStr);
  if (stats.longestStreak > nextState.longestStreak) {
    nextState.longestStreak = stats.longestStreak;
  }

  return nextState;
}

/** Altera a preferência de exibição de conquistas e sequência (RDJ-11.5). */
export function setGamificationPreference(
  state: AccountJourneyState,
  enabled: boolean,
  nowIso = new Date().toISOString(),
): AccountJourneyState {
  if (
    state.gamificationEnabled === enabled &&
    state.preferencesUpdatedAt !== '1970-01-01T00:00:00.000Z'
  ) {
    return state;
  }
  return {
    ...state,
    gamificationEnabled: enabled,
    preferencesUpdatedAt: nowIso,
    updatedAt: nowIso,
  };
}

export interface AccountJourneyMergeResult {
  merged: AccountJourneyState;
  changedLocal: boolean;
  changedRemote: boolean;
}

/**
 * Normaliza um objeto desconhecido (localStorage ou Google Drive) para `AccountJourneyState`.
 */
export function normalizeAccountJourneyState(raw: unknown): AccountJourneyState {
  const fallback = createInitialAccountJourneyState();
  if (!raw || typeof raw !== 'object') return fallback;
  const data = raw as Record<string, unknown>;

  const gamificationEnabled =
    typeof data.gamificationEnabled === 'boolean' ? data.gamificationEnabled : true;
  const preferencesUpdatedAt =
    typeof data.preferencesUpdatedAt === 'string' && data.preferencesUpdatedAt
      ? data.preferencesUpdatedAt
      : fallback.preferencesUpdatedAt;

  const dailyWordTotals: Record<string, DailyAccountWordLog> = {};
  if (data.dailyWordTotals && typeof data.dailyWordTotals === 'object') {
    for (const [dateKey, val] of Object.entries(data.dailyWordTotals as Record<string, unknown>)) {
      if (!parseLocalDate(dateKey) || !val || typeof val !== 'object') continue;
      const item = val as Record<string, unknown>;
      const rawMap =
        item.netWordsByProject && typeof item.netWordsByProject === 'object'
          ? (item.netWordsByProject as Record<string, unknown>)
          : {};
      const netWordsByProject: Record<string, number> = {};
      for (const [projId, count] of Object.entries(rawMap)) {
        if (typeof count === 'number' && Number.isFinite(count)) {
          netWordsByProject[projId] = Math.trunc(count);
        }
      }
      const updatedAtByProject: Record<string, string> = {};
      if (item.updatedAtByProject && typeof item.updatedAtByProject === 'object') {
        for (const [projId, ts] of Object.entries(
          item.updatedAtByProject as Record<string, unknown>,
        )) {
          if (typeof ts === 'string' && ts) {
            updatedAtByProject[projId] = ts;
          }
        }
      }
      dailyWordTotals[dateKey] = {
        netWordsByProject,
        updatedAtByProject,
        updatedAt:
          typeof item.updatedAt === 'string' && item.updatedAt
            ? item.updatedAt
            : fallback.updatedAt,
      };
    }
  }

  const projectWordBaselines: Record<string, ProjectDailyBaseline> = {};
  if (data.projectWordBaselines && typeof data.projectWordBaselines === 'object') {
    for (const [projId, val] of Object.entries(
      data.projectWordBaselines as Record<string, unknown>,
    )) {
      if (!val || typeof val !== 'object') continue;
      const b = val as Record<string, unknown>;
      if (typeof b.date === 'string' && parseLocalDate(b.date)) {
        projectWordBaselines[projId] = {
          date: b.date,
          startWords:
            typeof b.startWords === 'number' && Number.isFinite(b.startWords)
              ? Math.max(0, Math.floor(b.startWords))
              : 0,
          lastWords:
            typeof b.lastWords === 'number' && Number.isFinite(b.lastWords)
              ? Math.max(0, Math.floor(b.lastWords))
              : 0,
          updatedAt:
            typeof b.updatedAt === 'string' && b.updatedAt ? b.updatedAt : fallback.updatedAt,
        };
      }
    }
  }

  const unlockedAccountAchievements: Record<string, UnlockedAchievementRecord> = {};
  if (data.unlockedAccountAchievements && typeof data.unlockedAccountAchievements === 'object') {
    for (const [achId, val] of Object.entries(
      data.unlockedAccountAchievements as Record<string, unknown>,
    )) {
      if (!val || typeof val !== 'object') continue;
      const rec = val as Record<string, unknown>;
      if (typeof rec.unlockedAt === 'string' && rec.unlockedAt) {
        unlockedAccountAchievements[achId] = {
          id: achId,
          unlockedAt: rec.unlockedAt,
        };
      }
    }
  }

  const rawLongest =
    typeof data.longestStreak === 'number' && Number.isFinite(data.longestStreak)
      ? Math.max(0, Math.floor(data.longestStreak))
      : 0;

  const state: AccountJourneyState = {
    version: 1,
    gamificationEnabled,
    preferencesUpdatedAt,
    dailyWordTotals,
    projectWordBaselines,
    unlockedAccountAchievements,
    longestStreak: rawLongest,
    updatedAt:
      typeof data.updatedAt === 'string' && data.updatedAt ? data.updatedAt : fallback.updatedAt,
  };

  const activeDates = getActiveDates(state);
  const computedLongest = computeHistoricalLongestStreak(activeDates);
  if (computedLongest > state.longestStreak) {
    state.longestStreak = computedLongest;
  }

  return state;
}

function canonicalSignature(state: AccountJourneyState): string {
  const sortedDates = Object.keys(state.dailyWordTotals).sort();
  const dailyEntries = sortedDates.map((d) => {
    const entry = state.dailyWordTotals[d];
    const projects = Object.keys(entry.netWordsByProject)
      .sort()
      .map((p) => [p, entry.netWordsByProject[p], entry.updatedAtByProject?.[p] ?? '']);
    return [d, projects];
  });
  const achievements = Object.keys(state.unlockedAccountAchievements)
    .sort()
    .map((id) => [id, state.unlockedAccountAchievements[id].unlockedAt]);

  return JSON.stringify({
    gamificationEnabled: state.gamificationEnabled,
    preferencesUpdatedAt: state.preferencesUpdatedAt,
    longestStreak: state.longestStreak,
    dailyEntries,
    achievements,
  });
}

/**
 * Mescla determinística entre dois estados de jornada da mesma conta (ex.: dois dispositivos sincronizando pelo Drive).
 * - Preferência `gamificationEnabled`: vence o `preferencesUpdatedAt` mais recente.
 * - `dailyWordTotals`: mescla por data e por projeto (vence o `updatedAtByProject` mais recente; em empate, o maior saldo).
 * - `unlockedAccountAchievements`: união mantendo o menor `unlockedAt` (conquista nunca é perdida).
 * - `longestStreak`: máximo entre ambos os lados e a maior sequência recalculada do histórico unificado.
 */
export function mergeAccountJourneyStates(
  localRaw: AccountJourneyState,
  remoteRaw: AccountJourneyState,
): AccountJourneyMergeResult {
  const local = normalizeAccountJourneyState(localRaw);
  const remote = normalizeAccountJourneyState(remoteRaw);

  const remotePrefWins = remote.preferencesUpdatedAt > local.preferencesUpdatedAt;
  const gamificationEnabled = remotePrefWins
    ? remote.gamificationEnabled
    : local.gamificationEnabled;
  const preferencesUpdatedAt = remotePrefWins
    ? remote.preferencesUpdatedAt
    : local.preferencesUpdatedAt;

  const allDates = new Set([
    ...Object.keys(local.dailyWordTotals),
    ...Object.keys(remote.dailyWordTotals),
  ]);
  const mergedDaily: Record<string, DailyAccountWordLog> = {};

  for (const dateKey of Array.from(allDates).sort()) {
    const lDay = local.dailyWordTotals[dateKey];
    const rDay = remote.dailyWordTotals[dateKey];
    if (lDay && !rDay) {
      mergedDaily[dateKey] = lDay;
      continue;
    }
    if (!lDay && rDay) {
      mergedDaily[dateKey] = rDay;
      continue;
    }
    if (!lDay || !rDay) continue;

    const allProjIds = new Set([
      ...Object.keys(lDay.netWordsByProject),
      ...Object.keys(rDay.netWordsByProject),
    ]);
    const netWordsByProject: Record<string, number> = {};
    const updatedAtByProject: Record<string, string> = {};

    for (const projId of allProjIds) {
      const hasL = projId in lDay.netWordsByProject;
      const hasR = projId in rDay.netWordsByProject;
      const lVal = lDay.netWordsByProject[projId] ?? 0;
      const rVal = rDay.netWordsByProject[projId] ?? 0;
      const lTs = lDay.updatedAtByProject?.[projId] ?? lDay.updatedAt ?? '';
      const rTs = rDay.updatedAtByProject?.[projId] ?? rDay.updatedAt ?? '';

      if (hasL && !hasR) {
        netWordsByProject[projId] = lVal;
        if (lTs) updatedAtByProject[projId] = lTs;
      } else if (!hasL && hasR) {
        netWordsByProject[projId] = rVal;
        if (rTs) updatedAtByProject[projId] = rTs;
      } else if (rTs > lTs) {
        netWordsByProject[projId] = rVal;
        if (rTs) updatedAtByProject[projId] = rTs;
      } else if (lTs > rTs) {
        netWordsByProject[projId] = lVal;
        if (lTs) updatedAtByProject[projId] = lTs;
      } else {
        netWordsByProject[projId] = Math.max(lVal, rVal);
        if (lTs || rTs) updatedAtByProject[projId] = lTs || rTs;
      }
    }

    mergedDaily[dateKey] = {
      netWordsByProject,
      updatedAtByProject,
      updatedAt: rDay.updatedAt > lDay.updatedAt ? rDay.updatedAt : lDay.updatedAt,
    };
  }

  const mergedBaselines: Record<string, ProjectDailyBaseline> = { ...remote.projectWordBaselines };
  for (const [projId, lBase] of Object.entries(local.projectWordBaselines)) {
    const rBase = mergedBaselines[projId];
    if (
      !rBase ||
      lBase.date > rBase.date ||
      (lBase.date === rBase.date && lBase.updatedAt >= rBase.updatedAt)
    ) {
      mergedBaselines[projId] = lBase;
    }
  }

  const mergedAchievements: Record<string, UnlockedAchievementRecord> = {
    ...remote.unlockedAccountAchievements,
  };
  for (const [achId, lAch] of Object.entries(local.unlockedAccountAchievements)) {
    const rAch = mergedAchievements[achId];
    if (!rAch || lAch.unlockedAt < rAch.unlockedAt) {
      mergedAchievements[achId] = lAch;
    }
  }

  const mergedUpdatedAt = remote.updatedAt > local.updatedAt ? remote.updatedAt : local.updatedAt;

  const candidate: AccountJourneyState = {
    version: 1,
    gamificationEnabled,
    preferencesUpdatedAt,
    dailyWordTotals: mergedDaily,
    projectWordBaselines: mergedBaselines,
    unlockedAccountAchievements: mergedAchievements,
    longestStreak: Math.max(local.longestStreak, remote.longestStreak),
    updatedAt: mergedUpdatedAt,
  };

  const historicalLongest = computeHistoricalLongestStreak(getActiveDates(candidate));
  if (historicalLongest > candidate.longestStreak) {
    candidate.longestStreak = historicalLongest;
  }

  const mergedSig = canonicalSignature(candidate);
  const changedLocal = mergedSig !== canonicalSignature(local);
  const changedRemote = mergedSig !== canonicalSignature(remote);

  return {
    merged: candidate,
    changedLocal,
    changedRemote,
  };
}

export function serializeAccountJourneyPayload(state: AccountJourneyState): string {
  return JSON.stringify(state, null, 2);
}

export function parseAccountJourneyPayload(jsonText: string): AccountJourneyState {
  if (!jsonText.trim()) return createInitialAccountJourneyState();
  try {
    const parsed = JSON.parse(jsonText);
    return normalizeAccountJourneyState(parsed);
  } catch {
    return createInitialAccountJourneyState();
  }
}
