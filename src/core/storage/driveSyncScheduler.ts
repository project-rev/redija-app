export interface AdaptiveSyncSchedulerConfig {
  /** Debounce (ms) quando o payload é leve (ex.: modo externalized ou < 500 KB). */
  lightDebounceMs?: number;
  /** Debounce (ms) quando o payload é pesado (ex.: modo inline >= 500 KB). */
  heavyDebounceMs?: number;
  /** Limiar (bytes) para classificar payload como pesado. */
  heavyPayloadBytesThreshold?: number;
  /** Tempo máximo (ms) entre o primeiro dirty e uma execução forçada. */
  maxWaitMs?: number;
  /** Função que executa o sync de fato. */
  onFlush: () => Promise<void> | void;
}

export interface AdaptiveSyncScheduler {
  markDirty: (payloadBytes: number) => void;
  flushNow: () => Promise<void>;
  cancel: () => void;
  dispose: () => void;
  hasPending: () => boolean;
  isSyncing: () => boolean;
}

const DEFAULT_LIGHT_DEBOUNCE_MS = 8_000;
const DEFAULT_HEAVY_DEBOUNCE_MS = 15_000;
const DEFAULT_HEAVY_PAYLOAD_THRESHOLD_BYTES = 500 * 1024;
const DEFAULT_MAX_WAIT_MS = 60_000;

/**
 * Agendador puro e testável para sincronização adaptativa com o Google Drive:
 * - Debounce adaptativo (8 s leve / 15 s pesado por padrão)
 * - Teto `maxWait` (60 s) durante digitação contínua
 * - Coalescência de concorrência (`pendingResync` se houver edição durante upload)
 */
export function createAdaptiveSyncScheduler(
  config: AdaptiveSyncSchedulerConfig,
): AdaptiveSyncScheduler {
  const lightDebounceMs = config.lightDebounceMs ?? DEFAULT_LIGHT_DEBOUNCE_MS;
  const heavyDebounceMs = config.heavyDebounceMs ?? DEFAULT_HEAVY_DEBOUNCE_MS;
  const heavyThreshold =
    config.heavyPayloadBytesThreshold ?? DEFAULT_HEAVY_PAYLOAD_THRESHOLD_BYTES;
  const maxWaitMs = config.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  let syncing = false;
  let pendingResync = false;
  let disposed = false;
  let activeRunPromise: Promise<void> | null = null;

  const clearTimers = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (maxWaitTimer !== null) {
      clearTimeout(maxWaitTimer);
      maxWaitTimer = null;
    }
  };

  const runFlush = async (): Promise<void> => {
    if (disposed) return;

    if (syncing && activeRunPromise) {
      pendingResync = true;
      await activeRunPromise;
      if (pendingResync && !disposed) {
        await runFlush();
      }
      return;
    }

    clearTimers();
    if (!dirty && !pendingResync) return;

    dirty = false;
    pendingResync = false;
    syncing = true;

    const run = (async () => {
      try {
        await config.onFlush();
      } finally {
        syncing = false;
        activeRunPromise = null;
        if (pendingResync && !disposed) {
          pendingResync = false;
          dirty = true;
          scheduleDebounce(lightDebounceMs);
        }
      }
    })();

    activeRunPromise = run;
    await run;
  };

  const scheduleDebounce = (delayMs: number) => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void runFlush();
    }, delayMs);
  };

  const markDirty = (payloadBytes: number) => {
    if (disposed) return;

    if (syncing) {
      pendingResync = true;
      return;
    }

    dirty = true;
    const isHeavy = payloadBytes >= heavyThreshold;
    scheduleDebounce(isHeavy ? heavyDebounceMs : lightDebounceMs);

    if (maxWaitTimer === null) {
      maxWaitTimer = setTimeout(() => {
        maxWaitTimer = null;
        void runFlush();
      }, maxWaitMs);
    }
  };

  const flushNow = async (): Promise<void> => {
    if (disposed) return;
    await runFlush();
  };

  const cancel = () => {
    clearTimers();
    dirty = false;
    pendingResync = false;
  };

  const dispose = () => {
    disposed = true;
    cancel();
  };

  return {
    markDirty,
    flushNow,
    cancel,
    dispose,
    hasPending: () => dirty || pendingResync || debounceTimer !== null || maxWaitTimer !== null,
    isSyncing: () => syncing,
  };
}
