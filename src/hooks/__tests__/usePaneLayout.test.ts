import { describe, it, expect, vi } from 'vitest';
import { createPaneDragSession } from '../usePaneLayout';

describe('createPaneDragSession (rAF throttling + persistência apenas no fim do arraste)', () => {
  it('agrupa múltiplos pointermove em um único frame e persiste apenas em end()', () => {
    const queuedFrames: Array<() => void> = [];
    const applyWidthPx = vi.fn();
    const persistFinal = vi.fn();
    const cancelFrame = vi.fn();

    const session = createPaneDragSession({
      pane: 'sidebar',
      getViewportWidth: () => 1440,
      applyWidthPx,
      persistFinal,
      scheduleFrame: (cb) => {
        queuedFrames.push(cb);
        return queuedFrames.length;
      },
      cancelFrame,
    });

    // 4 eventos pointermove no mesmo frame: apenas 1 rAF agendado e 0 persistências
    session.move(280);
    session.move(295);
    session.move(310);
    session.move(325);

    expect(queuedFrames).toHaveLength(1);
    expect(applyWidthPx).not.toHaveBeenCalled();
    expect(persistFinal).not.toHaveBeenCalled();

    // Executa o frame: aplica apenas o último valor (325) sem persistir ainda
    queuedFrames[0]();
    expect(applyWidthPx).toHaveBeenCalledTimes(1);
    expect(applyWidthPx).toHaveBeenCalledWith('sidebar', 325);
    expect(persistFinal).not.toHaveBeenCalled();

    // Novo movimento antes do pointerup: end() cancela o rAF pendente, faz flush e persiste 1 vez
    session.move(340);
    session.end();

    expect(cancelFrame).toHaveBeenCalledWith(2);
    expect(applyWidthPx).toHaveBeenCalledTimes(2);
    expect(applyWidthPx).toHaveBeenLastCalledWith('sidebar', 340);
    expect(persistFinal).toHaveBeenCalledTimes(1);
    expect(persistFinal).toHaveBeenCalledWith('sidebar');
  });

  it('calcula largura correta do painel de preview a partir da borda direita', () => {
    const applyWidthPx = vi.fn();
    const persistFinal = vi.fn();

    const session = createPaneDragSession({
      pane: 'preview',
      getViewportWidth: () => 1440,
      applyWidthPx,
      persistFinal,
      scheduleFrame: () => 1,
      cancelFrame: () => {},
    });

    session.move(940);
    session.end();

    expect(applyWidthPx).toHaveBeenCalledWith('preview', 500);
    expect(persistFinal).toHaveBeenCalledTimes(1);
    expect(persistFinal).toHaveBeenCalledWith('preview');
  });
});
