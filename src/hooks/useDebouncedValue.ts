import { useEffect, useState } from 'react';

/**
 * Retorna uma versão debounced de `value` (atualiza após `delayMs` sem novas mudanças).
 * Quando `resetKey` muda (ex.: troca de projeto aberto ou formato), sincroniza imediatamente sem atraso.
 */
export function useDebouncedValue<T>(value: T, delayMs: number, resetKey?: string): T {
  const [debounced, setDebounced] = useState<T>(value);
  const [trackedResetKey, setTrackedResetKey] = useState<string | undefined>(resetKey);

  if (resetKey !== trackedResetKey) {
    setTrackedResetKey(resetKey);
    setDebounced(value);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return resetKey !== trackedResetKey ? value : debounced;
}
