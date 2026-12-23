// =====================================================================
// RedijaApp — Hook Orquestrador de Conquistas, Sequência e Minha Jornada (RDJ-11)
// =====================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DocumentProject } from '@/types/document';
import { getProject, listProjects, saveProject } from '@/core/storage/db';
import { dismissToast, getToasts, toast } from '@/components/ui/toastStore';
import {
  buildProjectTimeline,
  countProjectWords,
  evaluateAchievements,
  recordProjectPdfExport,
  type AchievementDefinition,
  type EvaluatedAchievement,
  type JourneyTimelineEvent,
} from '@/core/journey/achievementsCatalog';
import {
  computeStreakStats,
  recordProjectWordsForDay,
  setGamificationPreference,
  type AccountJourneyState,
  type StreakStats,
} from '@/core/journey/streakTracker';
import {
  loadAccountJourneyState,
  normalizeJourneyOwner,
  saveAccountJourneyState,
  subscribeAccountJourneyChanges,
} from '@/core/journey/journeyStorage';
import type { ShareableCardInput } from '@/core/journey/cardGenerator';

interface UseJourneyOptions {
  project: DocumentProject;
  setProject: React.Dispatch<React.SetStateAction<DocumentProject>>;
  setProjects: React.Dispatch<React.SetStateAction<DocumentProject[]>>;
  activeOwner: string;
  isStorageReady: boolean;
  isSessionActive: boolean;
  /** Quantidade de avisos já computada pelo linter unificado em App.tsx. */
  lintWarningsCount?: number;
}

function resolveDisplayProjectTitle(project: DocumentProject): string {
  const metaTitle = (project.metadata.title ?? '').trim();
  const isDefaultPlaceholder =
    !metaTitle ||
    /^t[íi]tulo\s+(do|da|de)\b/i.test(metaTitle) ||
    /^desenvolvimento de uma plataforma automatizada/i.test(metaTitle);
  return isDefaultPlaceholder ? project.name : metaTitle;
}

export function formatPtBrShortDate(isoString?: string): string {
  if (!isoString) return '';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function useJourney({
  project,
  setProject,
  setProjects,
  activeOwner,
  isStorageReady,
  isSessionActive,
  lintWarningsCount,
}: UseJourneyOptions) {
  const normOwner = normalizeJourneyOwner(activeOwner);
  const [trackedOwner, setTrackedOwner] = useState(normOwner);
  const [accountState, setAccountState] = useState<AccountJourneyState>(() =>
    loadAccountJourneyState(normOwner),
  );
  const [isJourneyModalOpen, setIsJourneyModalOpen] = useState(false);
  const [shareCardTarget, setShareCardTarget] = useState<ShareableCardInput | null>(null);

  if (trackedOwner !== normOwner) {
    setTrackedOwner(normOwner);
    setAccountState(loadAccountJourneyState(normOwner));
  }

  // Escuta atualizações externas (locais ou vindas do Drive)
  useEffect(() => {
    return subscribeAccountJourneyChanges((changedOwner) => {
      if (changedOwner === normOwner) {
        setAccountState(loadAccountJourneyState(normOwner));
      }
    });
  }, [normOwner]);

  // Descarta notificações pendentes da jornada imediatamente se a gamificação estiver desligada (RDJ-11.5)
  useEffect(() => {
    if (!accountState.gamificationEnabled) {
      for (const item of getToasts()) {
        if (item.message.startsWith('Conquista desbloqueada:')) {
          dismissToast(item.id);
        }
      }
    }
  }, [accountState.gamificationEnabled]);

  const prevProjectTrackRef = useRef<{ id: string; words: number } | null>(null);

  const streakStats: StreakStats = useMemo(() => computeStreakStats(accountState), [accountState]);

  const evaluation = useMemo(
    () => evaluateAchievements(project, accountState, { lintWarningsCount }),
    [project, accountState, lintWarningsCount],
  );

  const timeline = useMemo(
    () => buildProjectTimeline(project, accountState),
    [project, accountState],
  );

  const buildCardFromDefinition = useCallback(
    (def: AchievementDefinition, unlockedAt?: string): ShareableCardInput => ({
      badgeEmoji: def.badgeEmoji,
      categoryLabel: 'Conquista Desbloqueada',
      title: def.title,
      subtitle: def.description,
      unlockedDateLabel: formatPtBrShortDate(unlockedAt ?? new Date().toISOString()),
      projectTitle: resolveDisplayProjectTitle(project),
      showProjectTitle: false,
      progressStats: {
        totalWords: evaluation.metrics.totalWords,
        totalReferences: evaluation.metrics.totalReferences,
        currentStreak: streakStats.currentStreak,
      },
    }),
    [
      project,
      evaluation.metrics.totalWords,
      evaluation.metrics.totalReferences,
      streakStats.currentStreak,
    ],
  );

  // Rastreia progresso diário de palavras e conquistas ao editar o projeto ativo
  useEffect(() => {
    if (!isSessionActive || !isStorageReady || !project.id) return;

    const currentWords = countProjectWords(project);
    const currentAccount = loadAccountJourneyState(normOwner);
    const prev = prevProjectTrackRef.current;

    // Primeira montagem deste projeto na sessão: inicializa a baseline diária sem disparar toasts espúrios
    if (!prev || prev.id !== project.id) {
      prevProjectTrackRef.current = { id: project.id, words: currentWords };
      const baselineSeed = project.journey?.baselineWordsCount ?? currentWords;
      const initializedAccount = recordProjectWordsForDay(
        currentAccount,
        project.id,
        baselineSeed,
        {
          initializeBaselineOnly: true,
        },
      );
      if (initializedAccount !== currentAccount) {
        saveAccountJourneyState(normOwner, initializedAccount);
      }
      return;
    }

    let workingAccount = currentAccount;
    let accountDirty = false;

    if (currentWords !== prev.words) {
      const prevWords = prev.words;
      prevProjectTrackRef.current = { id: project.id, words: currentWords };
      workingAccount = recordProjectWordsForDay(workingAccount, project.id, currentWords, {
        previousWords: prevWords,
      });
      accountDirty = true;
    }

    const evalResult =
      accountDirty || workingAccount !== accountState
        ? evaluateAchievements(project, workingAccount, { lintWarningsCount })
        : evaluation;

    if (evalResult.newlyUnlockedAccountIds.length > 0) {
      workingAccount = {
        ...workingAccount,
        unlockedAccountAchievements: evalResult.nextAccountAchievements,
        updatedAt: new Date().toISOString(),
      };
      accountDirty = true;
    }

    if (accountDirty) {
      saveAccountJourneyState(normOwner, workingAccount);
    }

    if (evalResult.newlyUnlockedProjectIds.length > 0) {
      setProject((prevProj) => {
        if (prevProj.id !== project.id) return prevProj;
        return {
          ...prevProj,
          journey: evalResult.nextProjectJourney,
        };
      });
    }

    // Notificação discreta somente quando a gamificação está ligada (RDJ-11.1 Cenário 1 / RDJ-11.5)
    if (workingAccount.gamificationEnabled && evalResult.newlyUnlockedDefinitions.length > 0) {
      for (const def of evalResult.newlyUnlockedDefinitions) {
        const cardPayload = buildCardFromDefinition(def);
        toast.success(`Conquista desbloqueada: ${def.title}`, {
          action: {
            label: 'Compartilhar',
            onClick: () => setShareCardTarget(cardPayload),
          },
        });
      }
    }
  }, [
    project,
    normOwner,
    isSessionActive,
    isStorageReady,
    setProject,
    buildCardFromDefinition,
    accountState,
    evaluation,
    lintWarningsCount,
  ]);

  const handleToggleGamification = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        setIsJourneyModalOpen(false);
        setShareCardTarget(null);
      }
      const current = loadAccountJourneyState(normOwner);
      const updated = setGamificationPreference(current, enabled);
      saveAccountJourneyState(normOwner, updated);
    },
    [normOwner],
  );

  const handleRecordPdfExport = useCallback(
    async (exportedProject: DocumentProject) => {
      const nowIso = new Date().toISOString();
      if (exportedProject.id === project.id) {
        setProject((prev) => ({
          ...prev,
          journey: recordProjectPdfExport(prev, nowIso),
        }));
        return;
      }

      const stored = await getProject(exportedProject.id);
      if (stored) {
        const withExport: DocumentProject = {
          ...stored,
          journey: recordProjectPdfExport(stored, nowIso),
        };
        const currentAcc = loadAccountJourneyState(normOwner);
        const evalRes = evaluateAchievements(withExport, currentAcc, { nowIso });
        const updatedProj: DocumentProject = {
          ...withExport,
          journey: evalRes.nextProjectJourney,
        };
        await saveProject(updatedProj, false);
        const all = await listProjects(activeOwner);
        setProjects(all);
      }
    },
    [project.id, setProject, normOwner, activeOwner, setProjects],
  );

  const openShareCardForAchievement = useCallback(
    (item: EvaluatedAchievement) => {
      setShareCardTarget(buildCardFromDefinition(item.definition, item.unlockedAt));
    },
    [buildCardFromDefinition],
  );

  const openShareCardForTimelineEvent = useCallback(
    (event: JourneyTimelineEvent) => {
      const categoryByKind: Record<JourneyTimelineEvent['kind'], string> = {
        project_created: 'Minha Jornada',
        achievement: 'Conquista Desbloqueada',
        milestone: 'Marco do Trabalho',
        pdf_export: 'Versão em PDF',
      };
      setShareCardTarget({
        badgeEmoji: event.badgeEmoji,
        categoryLabel: categoryByKind[event.kind],
        title: event.title.replace(/^Conquista:\s*/i, ''),
        subtitle: event.subtitle,
        unlockedDateLabel: formatPtBrShortDate(event.timestamp),
        projectTitle: resolveDisplayProjectTitle(project),
        showProjectTitle: false,
        progressStats: {
          totalWords: evaluation.metrics.totalWords,
          totalReferences: evaluation.metrics.totalReferences,
          currentStreak: streakStats.currentStreak,
        },
      });
    },
    [
      project,
      evaluation.metrics.totalWords,
      evaluation.metrics.totalReferences,
      streakStats.currentStreak,
    ],
  );

  return {
    gamificationEnabled: accountState.gamificationEnabled,
    streakStats,
    achievements: evaluation.achievements,
    metrics: evaluation.metrics,
    timeline,
    isJourneyModalOpen: accountState.gamificationEnabled && isJourneyModalOpen,
    setIsJourneyModalOpen,
    shareCardTarget: accountState.gamificationEnabled ? shareCardTarget : null,
    setShareCardTarget,
    handleToggleGamification,
    handleRecordPdfExport,
    openShareCardForAchievement,
    openShareCardForTimelineEvent,
  };
}
