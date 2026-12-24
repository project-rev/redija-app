import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createAdaptiveSyncScheduler } from '../driveSyncScheduler';

describe('createAdaptiveSyncScheduler (Marco 6B)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('usa debounce curto (8s) para payloads leves e longo (15s) para payloads pesados', async () => {
    const onFlush = vi.fn(async () => {});
    const scheduler = createAdaptiveSyncScheduler({ onFlush });

    scheduler.markDirty(100 * 1024); // 100 KB (leve)
    await vi.advanceTimersByTimeAsync(7_999);
    expect(onFlush).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onFlush).toHaveBeenCalledTimes(1);

    onFlush.mockClear();
    scheduler.markDirty(600 * 1024); // 600 KB (pesado)
    await vi.advanceTimersByTimeAsync(14_999);
    expect(onFlush).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onFlush).toHaveBeenCalledTimes(1);

    scheduler.dispose();
  });

  it('respeita maxWait de 60s durante digitação contínua', async () => {
    const onFlush = vi.fn(async () => {});
    const scheduler = createAdaptiveSyncScheduler({ onFlush });

    for (let elapsed = 0; elapsed < 55_000; elapsed += 5_000) {
      scheduler.markDirty(10 * 1024);
      await vi.advanceTimersByTimeAsync(5_000);
    }
    expect(onFlush).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(onFlush).toHaveBeenCalledTimes(1);

    scheduler.dispose();
  });

  it('coalesceia edições ocorridas durante um upload em andamento', async () => {
    let resolveFirst!: () => void;
    const firstPromise = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });

    let call = 0;
    const onFlush = vi.fn(async () => {
      call++;
      if (call === 1) await firstPromise;
    });

    const scheduler = createAdaptiveSyncScheduler({ onFlush });
    scheduler.markDirty(1024);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(onFlush).toHaveBeenCalledTimes(1);
    expect(scheduler.isSyncing()).toBe(true);

    // Nova edição durante o upload em andamento
    scheduler.markDirty(1024);
    expect(scheduler.hasPending()).toBe(true);

    resolveFirst();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(onFlush).toHaveBeenCalledTimes(2);

    scheduler.dispose();
  });

  it('flushNow executa imediatamente e cancela timers pendentes', async () => {
    const onFlush = vi.fn(async () => {});
    const scheduler = createAdaptiveSyncScheduler({ onFlush });

    scheduler.markDirty(1024);
    await scheduler.flushNow();
    expect(onFlush).toHaveBeenCalledTimes(1);
    expect(scheduler.hasPending()).toBe(false);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(onFlush).toHaveBeenCalledTimes(1);

    scheduler.dispose();
  });
});
