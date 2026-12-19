import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectFromTemplate } from '@/core/storage/projectTemplates';
import {
  createFakeDrive,
  installMemoryLocalStorage,
  type FakeDrive,
} from '@/core/storage/__tests__/fakeDrive';
import {
  ACHIEVEMENTS_CATALOG,
  buildProjectTimeline,
  evaluateAchievements,
  getVisibleAchievementCatalog,
  recordProjectPdfExport,
  type JourneyFeatureFlag,
} from '../achievementsCatalog';
import {
  computeStreakStats,
  createInitialAccountJourneyState,
  mergeAccountJourneyStates,
  recordProjectWordsForDay,
  setGamificationPreference,
  shiftLocalDate,
} from '../streakTracker';
import {
  loadAccountJourneyState,
  purgeAccountJourneyForOwner,
  saveAccountJourneyState,
} from '../journeyStorage';
import { syncJourneyWithDrive } from '../journeySync';
import {
  buildCardFileName,
  renderAchievementCardToCanvas,
  SHARE_CARD_DIMENSIONS,
  shareOrDownloadAchievementCard,
} from '../cardGenerator';

const ACCOUNT = 'estudante@gmail.com';
const TOKEN = 'real_oauth_token';
let drive: FakeDrive;

beforeAll(() => {
  installMemoryLocalStorage();
});

beforeEach(() => {
  purgeAccountJourneyForOwner('local');
  purgeAccountJourneyForOwner(ACCOUNT);
  drive = createFakeDrive();
  vi.spyOn(globalThis, 'fetch').mockImplementation(drive.fetch);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function makeWords(count: number): string {
  return `<p>${Array.from({ length: count }, (_, i) => `palavra${i + 1}`).join(' ')}</p>`;
}

describe('RDJ-11.1 — Catálogo e desbloqueio de conquistas', () => {
  it('expõe pelo menos 12 conquistas ativas e oculta conquistas de funcionalidades futuras (Cenário 4)', () => {
    const visibleDefault = getVisibleAchievementCatalog();
    expect(visibleDefault.length).toBeGreaterThanOrEqual(12);
    expect(visibleDefault.some((a) => a.id === 'checklist_100')).toBe(false);
    expect(visibleDefault.some((a) => a.id === 'defense_ready')).toBe(false);

    // Quando as funcionalidades futuras são ativadas, elas passam a aparecer no catálogo
    const allFeatures = new Set<JourneyFeatureFlag>(['checklist_readiness', 'defense_slides']);
    const visibleAll = getVisibleAchievementCatalog(allFeatures);
    expect(visibleAll.length).toBe(ACHIEVEMENTS_CATALOG.length);
    expect(visibleAll.some((a) => a.id === 'checklist_100')).toBe(true);
    expect(visibleAll.some((a) => a.id === 'defense_ready')).toBe(true);
  });

  it('desbloqueia "Mil palavras" ao passar de 1.000 palavras e nunca repete nem perde a conquista (Cenários 1 e 2)', () => {
    const proj = createProjectFromTemplate('em_branco', 'Meu TCC');
    const account = createInitialAccountJourneyState('2026-11-30T12:00:00.000Z');

    // 990 palavras -> ainda bloqueada, mostrando o que falta
    proj.blocks = [{ id: 'b1', type: 'paragraph', content: makeWords(990) }];
    const step1 = evaluateAchievements(proj, account, { nowIso: '2026-11-30T12:05:00.000Z' });
    expect(step1.newlyUnlockedProjectIds).not.toContain('words_1k');
    const locked1k = step1.achievements.find((a) => a.definition.id === 'words_1k');
    expect(locked1k?.unlocked).toBe(false);
    expect(locked1k?.remainingText).toContain('Faltam 10 palavras');

    // Passa para 1.005 palavras -> desbloqueia exatamente uma vez
    proj.blocks = [{ id: 'b1', type: 'paragraph', content: makeWords(1005) }];
    const step2 = evaluateAchievements(proj, account, { nowIso: '2026-11-30T12:10:00.000Z' });
    expect(step2.newlyUnlockedDefinitions.map((d) => d.title)).toContain('Mil palavras');
    proj.journey = step2.nextProjectJourney;

    // Apaga texto voltando a 800 palavras -> conquista permanece desbloqueada
    proj.blocks = [{ id: 'b1', type: 'paragraph', content: makeWords(800) }];
    const step3 = evaluateAchievements(proj, account, { nowIso: '2026-11-30T12:15:00.000Z' });
    expect(step3.newlyUnlockedDefinitions).toHaveLength(0);
    expect(step3.achievements.find((a) => a.definition.id === 'words_1k')?.unlocked).toBe(true);

    // Volta a passar de 1.000 palavras -> não dispara nova notificação
    proj.blocks = [{ id: 'b1', type: 'paragraph', content: makeWords(1020) }];
    const step4 = evaluateAchievements(proj, account, { nowIso: '2026-11-30T12:20:00.000Z' });
    expect(step4.newlyUnlockedDefinitions).toHaveLength(0);
    expect(step4.achievements.find((a) => a.definition.id === 'words_1k')?.unlockedAt).toBe(
      '2026-11-30T12:10:00.000Z',
    );
  });
});

describe('RDJ-11.2 — Sequência de dias escrevendo e sincronização', () => {
  it('soma palavras líquidas entre múltiplos projetos e avança a sequência de 4 para 5 dias (Cenário 1)', () => {
    const today = '2026-11-30';
    let state = createInitialAccountJourneyState('2026-11-30T10:00:00.000Z');

    // 4 dias anteriores ativos (D-4 a D-1)
    for (let offset = -4; offset <= -1; offset++) {
      const day = shiftLocalDate(today, offset);
      state = recordProjectWordsForDay(state, 'proj-a', 60, {
        dateStr: day,
        previousWords: 0,
        nowIso: `${day}T18:00:00.000Z`,
      });
    }

    expect(computeStreakStats(state, today).currentStreak).toBe(4);

    // Hoje escreve 30 palavras no projeto A e 25 no projeto B (= 55 >= 50)
    state = recordProjectWordsForDay(state, 'proj-a', 90, {
      dateStr: today,
      previousWords: 60,
      nowIso: `${today}T14:00:00.000Z`,
    });
    expect(computeStreakStats(state, today).currentStreak).toBe(4);
    expect(computeStreakStats(state, today).wordsRemainingToday).toBe(20);

    state = recordProjectWordsForDay(state, 'proj-b', 25, {
      dateStr: today,
      previousWords: 0,
      nowIso: `${today}T15:00:00.000Z`,
    });

    const stats = computeStreakStats(state, today);
    expect(stats.todayIsActive).toBe(true);
    expect(stats.currentStreak).toBe(5);
    expect(stats.longestStreak).toBe(5);
  });

  it('zera a sequência atual quando ontem não foi dia ativo, mantendo o recorde intacto (Cenário 2)', () => {
    const today = '2026-11-30';
    let state = createInitialAccountJourneyState('2026-11-30T10:00:00.000Z');

    // Sequência de 4 dias encerrada em D-2 (ontem D-1 perdido)
    for (let offset = -5; offset <= -2; offset++) {
      const day = shiftLocalDate(today, offset);
      state = recordProjectWordsForDay(state, 'proj-a', 80, {
        dateStr: day,
        previousWords: 0,
        nowIso: `${day}T18:00:00.000Z`,
      });
    }

    const stats = computeStreakStats(state, today);
    expect(stats.currentStreak).toBe(0);
    expect(stats.longestStreak).toBe(4);
  });

  it('sincroniza a sequência e preferências entre dois dispositivos pelo Google Drive (Cenário 4)', async () => {
    // Dispositivo A escreve em D-1
    let stateA = createInitialAccountJourneyState('2026-11-29T18:00:00.000Z');
    stateA = recordProjectWordsForDay(stateA, 'proj-1', 70, {
      dateStr: '2026-11-29',
      previousWords: 0,
      nowIso: '2026-11-29T18:00:00.000Z',
    });
    saveAccountJourneyState(ACCOUNT, stateA);
    const syncA1 = await syncJourneyWithDrive(ACCOUNT, TOKEN);
    expect(syncA1.uploaded).toBe(true);

    // Simula Dispositivo B (limpa estado local, escreve em hoje 2026-11-30 e sincroniza)
    purgeAccountJourneyForOwner(ACCOUNT);
    let stateB = createInitialAccountJourneyState('2026-11-30T18:00:00.000Z');
    stateB = recordProjectWordsForDay(stateB, 'proj-2', 65, {
      dateStr: '2026-11-30',
      previousWords: 0,
      nowIso: '2026-11-30T18:00:00.000Z',
    });
    saveAccountJourneyState(ACCOUNT, stateB);

    await syncJourneyWithDrive(ACCOUNT, TOKEN);
    const mergedOnB = loadAccountJourneyState(ACCOUNT);
    expect(computeStreakStats(mergedOnB, '2026-11-30').currentStreak).toBe(2);

    // Dispositivo A sincroniza novamente e enxerga os mesmos 2 dias
    saveAccountJourneyState(ACCOUNT, stateA);
    await syncJourneyWithDrive(ACCOUNT, TOKEN);
    const mergedOnA = loadAccountJourneyState(ACCOUNT);
    expect(computeStreakStats(mergedOnA, '2026-11-30').currentStreak).toBe(2);
  });
});

describe('RDJ-11.3, RDJ-11.4 e RDJ-11.5 — Cartões, Minha Jornada e preferência de gamificação', () => {
  it('exibe estado inicial em projeto recém-criado e ordena eventos cronologicamente com histórico (RDJ-11.4)', () => {
    const fresh = createProjectFromTemplate('tcc', 'TCC Novo');
    const account = createInitialAccountJourneyState('2026-11-30T10:00:00.000Z');

    const initialTimeline = buildProjectTimeline(fresh, account);
    expect(initialTimeline.isInitialState).toBe(true);
    expect(initialTimeline.events).toHaveLength(1);
    expect(initialTimeline.events[0].kind).toBe('project_created');

    // Adiciona conquista, marco e exportação de PDF
    fresh.journey = {
      ...fresh.journey!,
      createdAt: '2026-11-01T10:00:00.000Z',
      unlockedAchievements: {
        words_1k: { id: 'words_1k', unlockedAt: '2026-11-10T14:00:00.000Z' },
      },
      milestones: [
        {
          id: 'm1',
          title: 'Qualificação aprovada',
          completedAt: '2026-11-15T16:00:00.000Z',
        },
      ],
    };
    fresh.journey = recordProjectPdfExport(fresh, '2026-11-20T18:00:00.000Z');

    const richTimeline = buildProjectTimeline(fresh, account);
    expect(richTimeline.isInitialState).toBe(false);
    expect(richTimeline.events.map((e) => e.kind)).toEqual([
      'project_created',
      'achievement',
      'milestone',
      'pdf_export',
    ]);
  });

  it('renderiza cartão nos formatos 1:1 (1080x1080) e 9:16 (1080x1920), respeitando privacidade do título e fallback PNG (RDJ-11.3)', async () => {
    const fillTextCalls: string[] = [];
    const fakeCtx = {
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {},
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      quadraticCurveTo: () => {},
      closePath: () => {},
      fill: () => {},
      stroke: () => {},
      arc: () => {},
      measureText: (txt: string) => ({ width: txt.length * 12 }),
      fillText: (txt: string) => {
        fillTextCalls.push(txt);
      },
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
    } as unknown as CanvasRenderingContext2D;

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => fakeCtx,
    } as unknown as HTMLCanvasElement;

    const baseCard = {
      badgeEmoji: '✍️',
      categoryLabel: 'Conquista Desbloqueada',
      title: 'Mil palavras',
      subtitle: 'Ultrapassou a marca de 1.000 palavras escritas no projeto.',
      projectTitle: 'Título Secreto do Meu TCC',
      showProjectTitle: false,
      progressStats: { totalWords: 1200, totalReferences: 8, currentStreak: 4 },
    };

    renderAchievementCardToCanvas(fakeCanvas, baseCard, '1:1');
    expect(fakeCanvas.width).toBe(SHARE_CARD_DIMENSIONS['1:1'].width);
    expect(fakeCanvas.height).toBe(SHARE_CARD_DIMENSIONS['1:1'].height);
    expect(fillTextCalls.some((t) => t.includes('Título Secreto do Meu TCC'))).toBe(false);
    expect(fillTextCalls.some((t) => t.includes('Feito com Redija'))).toBe(true);

    fillTextCalls.length = 0;
    renderAchievementCardToCanvas(fakeCanvas, { ...baseCard, showProjectTitle: true }, '9:16');
    expect(fakeCanvas.width).toBe(SHARE_CARD_DIMENSIONS['9:16'].width);
    expect(fakeCanvas.height).toBe(SHARE_CARD_DIMENSIONS['9:16'].height);
    expect(fillTextCalls.some((t) => t.includes('Título Secreto do Meu TCC'))).toBe(true);

    expect(buildCardFileName('Mil palavras', '1:1')).toBe('redija-mil-palavras-feed-1x1.png');
    expect(buildCardFileName('Mil palavras', '9:16')).toBe('redija-mil-palavras-stories-9x16.png');

    // Testa compartilhamento nativo quando suportado
    const shareSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        share: shareSpy,
        canShare: () => true,
      },
      configurable: true,
    });

    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const shareRes = await shareOrDownloadAchievementCard(blob, baseCard, '1:1');
    expect(shareRes.method).toBe('web-share');
    expect(shareSpy).toHaveBeenCalledTimes(1);
  });

  it('sincroniza a preferência de desligar/religar gamificação pelo LWW (RDJ-11.5)', () => {
    const dev1 = setGamificationPreference(
      createInitialAccountJourneyState('2026-11-30T10:00:00.000Z'),
      false,
      '2026-11-30T11:00:00.000Z',
    );
    const dev2 = createInitialAccountJourneyState('2026-11-30T10:30:00.000Z');

    const { merged } = mergeAccountJourneyStates(dev2, dev1);
    expect(merged.gamificationEnabled).toBe(false);
  });
});
