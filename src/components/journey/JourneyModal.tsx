import React, { useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  Compass,
  Flame,
  Lock,
  Share2,
  Trophy,
  X,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import type {
  EvaluatedAchievement,
  JourneyTimelineEvent,
  ProjectTimelineSummary,
} from '@/core/journey/achievementsCatalog';
import { ACTIVE_DAY_MIN_NET_WORDS, type StreakStats } from '@/core/journey/streakTracker';
import { formatPtBrShortDate } from '@/hooks/useJourney';

interface JourneyModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectName: string;
  streakStats: StreakStats;
  achievements: EvaluatedAchievement[];
  timeline: ProjectTimelineSummary;
  onShareAchievement: (achievement: EvaluatedAchievement) => void;
  onShareTimelineEvent: (event: JourneyTimelineEvent) => void;
  initialTab?: 'timeline' | 'achievements';
}

export const JourneyModal: React.FC<JourneyModalProps> = ({
  isOpen,
  onClose,
  projectName,
  streakStats,
  achievements,
  timeline,
  onShareAchievement,
  onShareTimelineEvent,
  initialTab = 'timeline',
}) => {
  const [activeTab, setActiveTab] = useState<'timeline' | 'achievements'>(initialTab);

  if (!isOpen) return null;

  const unlockedList = achievements.filter((a) => a.unlocked);
  const lockedList = achievements.filter((a) => !a.unlocked);
  const todayProgressPct = Math.min(
    100,
    Math.round((Math.max(0, streakStats.todayNetWords) / ACTIVE_DAY_MIN_NET_WORDS) * 100),
  );

  return (
    <Modal onClose={onClose} labelledBy="journey-modal-title">
      <div
        className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand-100 dark:bg-brand-950/70 text-brand-700 dark:text-brand-400 flex items-center justify-center shrink-0">
              <Compass className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="journey-modal-title"
                className="text-base font-bold text-slate-900 dark:text-slate-100"
              >
                Minha Jornada
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {projectName} · Tudo privado neste dispositivo e no seu Drive
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fechar Minha Jornada"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Painel Superior de Metas Diárias e Sequência (RDJ-11.2 Cenário 3) */}
        <section
          aria-label="Painel de metas e sequência"
          className="px-6 py-4 bg-gradient-to-r from-brand-50/80 via-white to-amber-50/60 dark:from-slate-800/80 dark:via-slate-900 dark:to-slate-800/60 border-b border-slate-100 dark:border-slate-800 shrink-0"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Flame className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                  Sequência atual
                </p>
                <p
                  data-testid="journey-current-streak"
                  className="text-lg font-extrabold text-slate-900 dark:text-white"
                >
                  {streakStats.currentStreak} {streakStats.currentStreak === 1 ? 'dia' : 'dias'}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-brand-100 dark:bg-brand-950/60 text-brand-700 dark:text-brand-400 flex items-center justify-center shrink-0">
                <Trophy className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                  Meu recorde
                </p>
                <p
                  data-testid="journey-longest-streak"
                  className="text-lg font-extrabold text-slate-900 dark:text-white"
                >
                  {streakStats.longestStreak} {streakStats.longestStreak === 1 ? 'dia' : 'dias'}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 flex flex-col justify-center">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  Dia ativo hoje
                </span>
                <span className="font-bold text-brand-700 dark:text-brand-400">
                  {Math.max(0, streakStats.todayNetWords)} / {ACTIVE_DAY_MIN_NET_WORDS} palavras
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
                <div
                  className="h-full bg-brand-600 transition-all duration-300"
                  style={{ width: `${todayProgressPct}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                {streakStats.todayIsActive
                  ? 'Dia ativo garantido hoje!'
                  : `Escreva mais ${streakStats.wordsRemainingToday} palavras líquidas hoje`}
              </p>
            </div>
          </div>
        </section>

        {/* Abas Linha do Tempo | Conquistas */}
        <div
          role="tablist"
          aria-label="Seções de Minha Jornada"
          className="px-6 pt-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-4 bg-white dark:bg-slate-900 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'timeline'}
            onClick={() => setActiveTab('timeline')}
            className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'timeline'
                ? 'border-brand-700 text-brand-800 dark:border-brand-400 dark:text-brand-300'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Linha do tempo ({timeline.events.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'achievements'}
            onClick={() => setActiveTab('achievements')}
            className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'achievements'
                ? 'border-brand-700 text-brand-800 dark:border-brand-400 dark:text-brand-300'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>
              Conquistas ({unlockedList.length}/{achievements.length})
            </span>
          </button>
        </div>

        {/* Conteúdo rolável */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {activeTab === 'timeline' ? (
            <>
              {timeline.isInitialState && (
                <div
                  data-testid="journey-initial-empty-state"
                  className="p-5 rounded-2xl border border-dashed border-brand-200 dark:border-brand-800/60 bg-brand-50/40 dark:bg-brand-950/20 text-center space-y-2"
                >
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Sua jornada acadêmica está apenas começando!
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">
                    À medida que você escreve seus capítulos, cadastra referências, conclui marcos e
                    exporta versões em PDF, cada passo aparece aqui em ordem cronológica — pronto
                    para comemorar ou guardar de recordação.
                  </p>
                </div>
              )}

              <ol
                aria-label="Eventos da linha do tempo"
                className="relative border-l-2 border-slate-200 dark:border-slate-700 ml-3 space-y-4"
              >
                {timeline.events.map((ev) => (
                  <li key={ev.id} className="ml-5 relative">
                    <span
                      aria-hidden="true"
                      className="absolute -left-[31px] top-1 w-6 h-6 rounded-full bg-white dark:bg-slate-800 border-2 border-brand-600 flex items-center justify-center text-xs"
                    >
                      {ev.badgeEmoji}
                    </span>
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {ev.title}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                          {ev.subtitle}
                        </p>
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                          {formatPtBrShortDate(ev.timestamp)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onShareTimelineEvent(ev)}
                        aria-label={`Compartilhar ${ev.title}`}
                        className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 hover:bg-brand-50 dark:hover:bg-brand-950/40 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-brand-800 dark:hover:text-brand-300 transition-colors"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Compartilhar</span>
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <div className="space-y-6">
              {/* Conquistas Desbloqueadas */}
              <section className="space-y-2.5" aria-label="Conquistas desbloqueadas">
                <h3 className="text-xs font-bold uppercase tracking-wider text-brand-800 dark:text-brand-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Desbloqueadas ({unlockedList.length})</span>
                </h3>
                {unlockedList.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40">
                    Nenhuma conquista desbloqueada ainda neste projeto. Continue escrevendo para
                    liberar a primeira!
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5">
                    {unlockedList.map((item) => (
                      <div
                        key={item.definition.id}
                        data-testid={`achievement-unlocked-${item.definition.id}`}
                        className="p-3.5 rounded-xl border border-brand-200 dark:border-brand-800/60 bg-brand-50/40 dark:bg-brand-950/25 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <span
                            className="text-2xl leading-none shrink-0 mt-0.5"
                            aria-hidden="true"
                          >
                            {item.definition.badgeEmoji}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {item.definition.title}
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {item.definition.description}
                            </p>
                            {item.unlockedAt && (
                              <p className="text-[11px] font-medium text-brand-700 dark:text-brand-400 mt-1">
                                Desbloqueada em {formatPtBrShortDate(item.unlockedAt)}
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onShareAchievement(item)}
                          aria-label={`Compartilhar conquista ${item.definition.title}`}
                          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold transition-colors"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Compartilhar</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Conquistas Bloqueadas */}
              <section className="space-y-2.5" aria-label="Conquistas bloqueadas">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Próximas conquistas ({lockedList.length})</span>
                </h3>
                <div className="grid grid-cols-1 gap-2.5">
                  {lockedList.map((item) => (
                    <div
                      key={item.definition.id}
                      data-testid={`achievement-locked-${item.definition.id}`}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 space-y-2"
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className="text-xl leading-none grayscale opacity-60 shrink-0 mt-0.5"
                          aria-hidden="true"
                        >
                          {item.definition.badgeEmoji}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                              {item.definition.title}
                            </p>
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {Math.round(item.progressRatio * 100)}%
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {item.definition.description}
                          </p>
                          <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-1">
                            {item.remainingText}
                          </p>
                        </div>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
                        <div
                          className="h-full bg-slate-400 dark:bg-slate-500 transition-all duration-300"
                          style={{ width: `${Math.round(item.progressRatio * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
