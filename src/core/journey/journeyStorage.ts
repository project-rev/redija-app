// =====================================================================
// RedijaApp — Persistência Local do Estado de Jornada da Conta (RDJ-11)
// =====================================================================

import {
  createInitialAccountJourneyState,
  normalizeAccountJourneyState,
  type AccountJourneyState,
} from './streakTracker';

const STORAGE_PREFIX = 'redija:journey:v1:';

const memoryCache = new Map<string, AccountJourneyState>();
const listeners = new Set<(owner: string) => void>();
const mutationListeners = new Set<(owner: string) => void>();

export function normalizeJourneyOwner(owner?: string | null): string {
  const trimmed = (owner ?? '').trim().toLowerCase();
  return trimmed && trimmed !== 'local' ? trimmed : 'local';
}

export function isSyncableJourneyOwner(owner?: string | null): boolean {
  const norm = normalizeJourneyOwner(owner);
  return norm !== 'local' && norm.includes('@');
}

function storageKey(owner?: string | null): string {
  return `${STORAGE_PREFIX}${normalizeJourneyOwner(owner)}`;
}

function notifyChange(owner: string, isUserMutation: boolean): void {
  for (const l of listeners) l(owner);
  if (isUserMutation) {
    for (const m of mutationListeners) m(owner);
  }
}

export function loadAccountJourneyState(owner?: string | null): AccountJourneyState {
  const normOwner = normalizeJourneyOwner(owner);
  const cached = memoryCache.get(normOwner);
  if (cached) return cached;

  try {
    const raw = localStorage.getItem(storageKey(normOwner));
    if (raw) {
      const parsed = normalizeAccountJourneyState(JSON.parse(raw));
      memoryCache.set(normOwner, parsed);
      return parsed;
    }
  } catch {
    // Fallback em memória caso localStorage esteja indisponível
  }

  const initial = createInitialAccountJourneyState();
  memoryCache.set(normOwner, initial);
  return initial;
}

/** Recarrega do `localStorage` ignorando o cache em memória (útil antes de mesclar com o Drive). */
export function refreshAccountJourneyFromStorage(owner?: string | null): AccountJourneyState {
  const normOwner = normalizeJourneyOwner(owner);
  memoryCache.delete(normOwner);
  return loadAccountJourneyState(normOwner);
}

export function saveAccountJourneyState(
  owner: string | null | undefined,
  state: AccountJourneyState,
  options: { isRemoteSync?: boolean } = {},
): AccountJourneyState {
  const normOwner = normalizeJourneyOwner(owner);
  const normalized = normalizeAccountJourneyState(state);
  memoryCache.set(normOwner, normalized);

  try {
    localStorage.setItem(storageKey(normOwner), JSON.stringify(normalized));
  } catch {
    // Ignorar falha de cota
  }

  notifyChange(normOwner, !options.isRemoteSync);
  return normalized;
}

export function purgeAccountJourneyForOwner(owner?: string | null): void {
  const normOwner = normalizeJourneyOwner(owner);
  memoryCache.delete(normOwner);
  try {
    localStorage.removeItem(storageKey(normOwner));
  } catch {
    // Ignorar
  }
  notifyChange(normOwner, false);
}

export function subscribeAccountJourneyChanges(listener: (owner: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function subscribeAccountJourneyMutations(listener: (owner: string) => void): () => void {
  mutationListeners.add(listener);
  return () => mutationListeners.delete(listener);
}
