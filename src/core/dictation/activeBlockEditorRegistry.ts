// =====================================================================
// RedijaApp — Registro de Cursor Ativo por Bloco para Inserção de Ditado (RDJ-12)
// =====================================================================

export interface DictatedInsertionReceipt {
  blockId: string;
  insertedPlainText: string;
  fromPos: number;
  toPos: number;
}

export interface RegisteredBlockDictationTarget {
  blockId: string;
  focus: () => void;
  getCharBeforeCursor: () => string;
  insertDictatedText: (formattedText: string) => DictatedInsertionReceipt | null;
  replaceTextRange: (fromPos: number, toPos: number, replacementText: string) => boolean;
}

const targets = new Map<string, RegisteredBlockDictationTarget>();
let lastFocusedBlockId: string | null = null;

export function registerBlockDictationTarget(target: RegisteredBlockDictationTarget): () => void {
  targets.set(target.blockId, target);
  return () => {
    if (targets.get(target.blockId) === target) {
      targets.delete(target.blockId);
    }
  };
}

export function setActiveDictationBlockId(blockId: string | null): void {
  lastFocusedBlockId = blockId;
}

export function getActiveDictationTarget(
  preferredBlockId?: string | null,
): RegisteredBlockDictationTarget | null {
  if (preferredBlockId && targets.has(preferredBlockId)) {
    return targets.get(preferredBlockId) ?? null;
  }
  if (lastFocusedBlockId && targets.has(lastFocusedBlockId)) {
    return targets.get(lastFocusedBlockId) ?? null;
  }
  const first = targets.values().next();
  return first.done ? null : first.value;
}
