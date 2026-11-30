// =====================================================================
// RedijaApp — Sincronização de Jornada e Sequência com o Google Drive (RDJ-11)
// =====================================================================

import { isMockDriveToken } from '@/core/storage/customTemplatesDrive';
import {
  createInitialAccountJourneyState,
  mergeAccountJourneyStates,
  type AccountJourneyState,
} from './streakTracker';
import {
  isSyncableJourneyOwner,
  normalizeJourneyOwner,
  refreshAccountJourneyFromStorage,
  saveAccountJourneyState,
} from './journeyStorage';
import {
  deleteJourneyDriveFile,
  listJourneyDriveFiles,
  loadJourneyFromDrive,
  saveJourneyToDrive,
} from './journeyDrive';

export const JOURNEY_SYNC_DEBOUNCE_MS = 2000;

export interface JourneySyncResult {
  status: 'synced' | 'skipped';
  changedLocal: boolean;
  uploaded: boolean;
}

const SKIPPED: JourneySyncResult = { status: 'skipped', changedLocal: false, uploaded: false };

const inFlight = new Map<string, Promise<JourneySyncResult>>();
const rerunRequested = new Set<string>();

function isDefaultUntouchedState(state: AccountJourneyState): boolean {
  return (
    state.gamificationEnabled === true &&
    state.preferencesUpdatedAt === '1970-01-01T00:00:00.000Z' &&
    Object.keys(state.dailyWordTotals).length === 0 &&
    Object.keys(state.unlockedAccountAchievements).length === 0 &&
    state.longestStreak === 0
  );
}

async function runSync(owner: string, accessToken: string): Promise<JourneySyncResult> {
  const local = refreshAccountJourneyFromStorage(owner);

  const files = await listJourneyDriveFiles(accessToken);
  let remote: AccountJourneyState | null = null;
  for (const file of files) {
    const loaded = await loadJourneyFromDrive(file.id, accessToken);
    if (!loaded) continue;
    remote = remote ? mergeAccountJourneyStates(remote, loaded).merged : loaded;
  }

  const effectiveRemote = remote ?? createInitialAccountJourneyState(local.updatedAt);
  const { merged, changedLocal, changedRemote } = mergeAccountJourneyStates(local, effectiveRemote);

  if (changedLocal) {
    saveAccountJourneyState(owner, merged, { isRemoteSync: true });
  }

  // Não cria arquivo vazio no Drive se nenhum dispositivo registrou atividade nem alterou preferência.
  if (files.length === 0 && isDefaultUntouchedState(merged)) {
    return { status: 'synced', changedLocal, uploaded: false };
  }

  let uploaded = false;
  const primary = files[0];
  if (!primary || changedRemote || files.length > 1) {
    await saveJourneyToDrive(merged, accessToken, primary?.id);
    uploaded = true;
    for (const extra of files.slice(1)) {
      await deleteJourneyDriveFile(extra.id, accessToken).catch((err) => {
        console.warn('Não foi possível remover cópia duplicada de jornada no Drive:', err);
      });
    }
  }

  return { status: 'synced', changedLocal, uploaded };
}

export function syncJourneyWithDrive(
  owner: string,
  accessToken: string,
): Promise<JourneySyncResult> {
  const normOwner = normalizeJourneyOwner(owner);
  if (!isSyncableJourneyOwner(normOwner) || !accessToken || isMockDriveToken(accessToken)) {
    return Promise.resolve(SKIPPED);
  }

  const running = inFlight.get(normOwner);
  if (running) {
    rerunRequested.add(normOwner);
    return running;
  }

  const task = (async () => {
    try {
      let result: JourneySyncResult;
      let changedLocal = false;
      let uploaded = false;
      do {
        rerunRequested.delete(normOwner);
        result = await runSync(normOwner, accessToken);
        changedLocal ||= result.changedLocal;
        uploaded ||= result.uploaded;
      } while (rerunRequested.has(normOwner));
      return { ...result, changedLocal, uploaded };
    } finally {
      rerunRequested.delete(normOwner);
      inFlight.delete(normOwner);
    }
  })();

  inFlight.set(normOwner, task);
  return task;
}
