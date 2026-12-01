// =====================================================================
// RedijaApp — Configuração BYOK Local e Formalização de Ditado com IA (RDJ-12.2)
// =====================================================================
//
// Regras de privacidade e arquitetura:
// - A chave de API fica SOMENTE neste navegador (localStorage/IndexedDB local),
//   nunca no JSON do projeto, nunca no `.redija` e nunca no Google Drive.
// - Apenas o trecho ditado na última sessão é enviado diretamente do navegador
//   ao provedor configurado (zero passagem por servidores do RedijaApp).

export type DictationAiProvider = 'gemini' | 'openai';

export interface LocalAiConfig {
  provider: DictationAiProvider;
  apiKey: string;
  model?: string;
  updatedAt: string;
}

const AI_CONFIG_STORAGE_KEY = 'redija:local_ai_assistant_config_v1';
const AI_CONFIG_CHANGE_EVENT = 'redija:ai-config-change';

export function loadLocalAiConfig(): LocalAiConfig | null {
  try {
    const raw = localStorage.getItem(AI_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalAiConfig>;
    if (
      (parsed.provider === 'gemini' || parsed.provider === 'openai') &&
      typeof parsed.apiKey === 'string' &&
      parsed.apiKey.trim().length > 0
    ) {
      return {
        provider: parsed.provider,
        apiKey: parsed.apiKey.trim(),
        model: typeof parsed.model === 'string' ? parsed.model : undefined,
        updatedAt:
          typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLocalAiConfig(config: LocalAiConfig): void {
  try {
    localStorage.setItem(
      AI_CONFIG_STORAGE_KEY,
      JSON.stringify({
        ...config,
        apiKey: config.apiKey.trim(),
        updatedAt: new Date().toISOString(),
      }),
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(AI_CONFIG_CHANGE_EVENT));
    }
  } catch {
    // Ignora se localStorage estiver bloqueado
  }
}

export function clearLocalAiConfig(): void {
  try {
    localStorage.removeItem(AI_CONFIG_STORAGE_KEY);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(AI_CONFIG_CHANGE_EVENT));
    }
  } catch {
    // Ignora
  }
}

export function subscribeLocalAiConfig(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(AI_CONFIG_CHANGE_EVENT, listener);
  return () => window.removeEventListener(AI_CONFIG_CHANGE_EVENT, listener);
}

export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••••${clean.slice(-4)}`;
}

const FORMALIZE_SYSTEM_INSTRUCTION =
  'Você é um revisor de escrita científica em língua portuguesa (padrão ABNT). ' +
  'Reescreva APENAS o trecho ditado pelo estudante em linguagem acadêmica formal, clara, coesa e impessoal, ' +
  'preservando fielmente o sentido original, sem inventar dados nem citações. ' +
  'Responda exclusivamente com o trecho reescrito, sem comentários adicionais nem aspas envolventes.';

export class AiClientError extends Error {
  readonly kind: 'invalid_key' | 'quota' | 'timeout' | 'network';

  constructor(kind: 'invalid_key' | 'quota' | 'timeout' | 'network', message: string) {
    super(message);
    this.name = 'AiClientError';
    this.kind = kind;
  }
}

async function callGeminiDirect(
  apiKey: string,
  userPrompt: string,
  model = 'gemini-2.5-flash',
  timeoutMs = 30_000,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: FORMALIZE_SYSTEM_INSTRUCTION }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: userPrompt }],
          },
        ],
        generationConfig: {
          temperature: 0.3,
        },
      }),
    });

    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new AiClientError('invalid_key', 'Chave inválida. Confira se copiou a chave inteira.');
    }
    if (res.status === 429) {
      throw new AiClientError(
        'quota',
        'A cota gratuita desta chave de IA foi atingida no momento. Aguarde alguns minutos ou verifique os limites no painel do provedor.',
      );
    }
    if (!res.ok) {
      throw new AiClientError(
        'network',
        `O provedor de IA retornou erro (${res.status}). Seu texto original permanece intacto.`,
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    if (!text) {
      throw new AiClientError(
        'network',
        'O provedor não retornou texto na sugestão. Tente novamente.',
      );
    }
    return text;
  } catch (err) {
    if (err instanceof AiClientError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AiClientError(
        'timeout',
        'A resposta da IA demorou mais de 30 segundos e foi cancelada. Seu texto original está intacto.',
      );
    }
    throw new AiClientError(
      'network',
      'Não foi possível conectar ao provedor de IA. Verifique sua conexão e tente novamente.',
    );
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAiDirect(
  apiKey: string,
  userPrompt: string,
  model = 'gpt-4o-mini',
  timeoutMs = 30_000,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.3,
        messages: [
          { role: 'system', content: FORMALIZE_SYSTEM_INSTRUCTION },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (res.status === 401 || res.status === 403) {
      throw new AiClientError('invalid_key', 'Chave inválida. Confira se copiou a chave inteira.');
    }
    if (res.status === 429) {
      throw new AiClientError(
        'quota',
        'A cota desta chave na OpenAI foi esgotada. Verifique seus créditos ou troque para uma chave gratuita do Google Gemini.',
      );
    }
    if (!res.ok) {
      throw new AiClientError(
        'network',
        `O provedor de IA retornou erro (${res.status}). Seu texto original permanece intacto.`,
      );
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) {
      throw new AiClientError('network', 'Resposta vazia do provedor de IA.');
    }
    return text;
  } catch (err) {
    if (err instanceof AiClientError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AiClientError(
        'timeout',
        'A resposta da IA demorou mais de 30 segundos e foi cancelada.',
      );
    }
    throw new AiClientError(
      'network',
      'Não foi possível conectar ao provedor de IA. Verifique sua conexão.',
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function testAiProviderConnection(
  provider: DictationAiProvider,
  apiKey: string,
): Promise<void> {
  const trimmed = apiKey.trim();
  if (trimmed.length < 10) {
    throw new AiClientError('invalid_key', 'Chave inválida. Confira se copiou a chave inteira.');
  }
  const probe = 'A gente fez uns testes e deu certo.';
  if (provider === 'openai') {
    await callOpenAiDirect(trimmed, probe, 'gpt-4o-mini', 15_000);
  } else {
    await callGeminiDirect(trimmed, probe, 'gemini-2.5-flash', 15_000);
  }
}

/**
 * Envia SOMENTE o trecho ditado na última sessão de ditado para formalização acadêmica (RDJ-12.2).
 */
export async function formalizeDictatedText(
  dictatedSnippet: string,
  config: LocalAiConfig,
): Promise<string> {
  const cleanSnippet = dictatedSnippet.trim().slice(0, 3000);
  if (!cleanSnippet) {
    throw new AiClientError('network', 'Não há trecho ditado para formalizar.');
  }

  if (config.provider === 'openai') {
    return callOpenAiDirect(config.apiKey, cleanSnippet, config.model || 'gpt-4o-mini');
  }
  return callGeminiDirect(config.apiKey, cleanSnippet, config.model || 'gemini-2.5-flash');
}

export interface WordDiffToken {
  type: 'same' | 'added' | 'removed';
  text: string;
}

/** Calcula diff simples palavra a palavra (LCS) para destacar alterações lado a lado. */
export function computeWordDiff(original: string, suggested: string): WordDiffToken[] {
  const a = original.trim().split(/\s+/).filter(Boolean);
  const b = suggested.trim().split(/\s+/).filter(Boolean);
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const tokens: WordDiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      tokens.push({ type: 'same', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      tokens.push({ type: 'removed', text: a[i] });
      i++;
    } else {
      tokens.push({ type: 'added', text: b[j] });
      j++;
    }
  }
  while (i < m) tokens.push({ type: 'removed', text: a[i++] });
  while (j < n) tokens.push({ type: 'added', text: b[j++] });
  return tokens;
}
