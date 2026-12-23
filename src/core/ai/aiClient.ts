// =====================================================================
// RedijaApp — Cliente do Assistente de Escrita Acadêmica (RDJ-10.2 a 10.6)
// =====================================================================

import type { Block, DocumentProject } from '@/types/document';
import { stripHtmlTags } from '@/core/transpiler/escape';
import { countWords } from '@/core/transpiler/abntLinter';
import {
  getActiveApiKey,
  type AiSettingsRecord,
} from './aiSettingsStore';
import { runLocalOfflineInference } from './localWebGpuEngine';

export const MAX_AI_SELECTION_CHARS = 3000;
export const MIN_WORDS_FOR_ABSTRACT = 500;
export const AI_REQUEST_TIMEOUT_MS = 30_000;

export type AiRewriteAction = 'academic' | 'cohesion' | 'summarize';

export interface AiRewriteResult {
  originalHtml: string;
  originalPlain: string;
  suggestedText: string;
  removedAcademicElements: boolean;
}

export interface AiAbstractSuggestionResult {
  abstract: string;
  wordCount: number;
  minWords: number;
  maxWords: number;
  outOfLimits: boolean;
}

export interface AiEnglishAbstractResult {
  abstract: string;
  keywords: string[];
}

export interface WordDiffToken {
  type: 'equal' | 'removed' | 'added';
  text: string;
}

/**
 * Calcula diff simples por palavras para destacar mudanças lado a lado (RDJ-10.3).
 */
export function computeWordDiff(original: string, suggested: string): WordDiffToken[] {
  const a = original.trim().split(/\s+/).filter(Boolean);
  const b = suggested.trim().split(/\s+/).filter(Boolean);
  const m = a.length;
  const n = b.length;

  // LCS matrix
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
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
      tokens.push({ type: 'equal', text: a[i] });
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
  while (i < m) {
    tokens.push({ type: 'removed', text: a[i++] });
  }
  while (j < n) {
    tokens.push({ type: 'added', text: b[j++] });
  }
  return tokens;
}

/**
 * Detecta se a sugestão da IA removeu citações (`<cite>`, `(AUTOR, 2024)`) ou equações (`data-inline-math`, `$...$`).
 */
export function detectRemovedAcademicElements(
  originalHtml: string,
  suggestedText: string,
): boolean {
  const hasCiteTag = /<cite\b[^>]*>([\s\S]*?)<\/cite>/gi;
  const hasMathTag = /<span\b[^>]*data-inline-math[^>]*>([\s\S]*?)<\/span>/gi;

  let match: RegExpExecArray | null;
  while ((match = hasCiteTag.exec(originalHtml)) !== null) {
    const citeLabel = stripHtmlTags(match[1] ?? '').trim();
    if (citeLabel && !suggestedText.includes(citeLabel)) {
      return true;
    }
  }
  while ((match = hasMathTag.exec(originalHtml)) !== null) {
    const mathExpr = stripHtmlTags(match[1] ?? '').trim();
    if (mathExpr && !suggestedText.includes(mathExpr)) {
      return true;
    }
  }

  // Também detecta fórmulas inline $...$ em texto puro
  const inlineDollarRe = /\$[^$]+\$/g;
  const originalDollars = originalHtml.match(inlineDollarRe) ?? [];
  for (const expr of originalDollars) {
    if (!suggestedText.includes(expr)) {
      return true;
    }
  }

  return false;
}

export function extractProjectPlainText(blocks: Block[]): string {
  return blocks
    .map((b) => stripHtmlTags(b.content).trim())
    .filter(Boolean)
    .join('\n\n');
}

export function countProjectWords(project: DocumentProject): number {
  return countWords(extractProjectPlainText(project.blocks));
}

function mapHttpErrorMessage(status: number, rawBody: string): string {
  if (status === 401 || status === 403 || /API_KEY_INVALID|invalid_api_key|incorrect api key/i.test(rawBody)) {
    return 'Chave inválida. Confira se copiou a chave inteira.';
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|insufficient_quota|rate_limit|quota/i.test(rawBody)) {
    return 'Cota da chave esgotada ou limite de requisições atingido. Aguarde alguns instantes ou verifique os créditos na sua conta do provedor.';
  }
  return `Erro ao consultar o provedor de IA (HTTP ${status}). Tente novamente em instantes.`;
}

export async function callProviderPrompt(
  settings: AiSettingsRecord,
  systemPrompt: string,
  userPrompt: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = AI_REQUEST_TIMEOUT_MS,
  temperature: number = 0.3,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (settings.provider === 'gemini') {
      const apiKey = getActiveApiKey(settings);
      if (!apiKey) {
        throw new Error('Configure sua chave do Google Gemini antes de usar o assistente.');
      }
      const model = settings.geminiModel || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature },
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(mapHttpErrorMessage(res.status, text));
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const out = json.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim();
      if (!out) {
        throw new Error('O Google Gemini retornou uma resposta vazia. Tente novamente.');
      }
      return out;
    }

    if (settings.provider === 'openai') {
      const apiKey = getActiveApiKey(settings);
      if (!apiKey) {
        throw new Error('Configure sua chave da OpenAI antes de usar o assistente.');
      }
      const model = settings.openaiModel || 'gpt-4o-mini';
      const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(mapHttpErrorMessage(res.status, text));
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const out = json.choices?.[0]?.message?.content?.trim();
      if (!out) {
        throw new Error('A OpenAI retornou uma resposta vazia. Tente novamente.');
      }
      return out;
    }

    throw new Error('Provedor de IA desconhecido.');
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      const timeoutErr = Object.assign(
        new Error(
          'Tempo limite de 30 segundos excedido ao aguardar o provedor de IA. Seu texto original foi mantido intacto.',
        ),
        { cause: err },
      );
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function testAiConnection(
  settings: AiSettingsRecord,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  if (settings.provider === 'local') {
    if (!settings.localModelDownloaded) {
      return {
        ok: false,
        message: 'Baixe o modelo local primeiro para testar o modo offline.',
      };
    }
    return { ok: true, message: 'Conexão funcionando' };
  }

  try {
    await callProviderPrompt(
      settings,
      'Responda apenas OK.',
      'Teste de conexão.',
      fetchImpl,
      15_000,
    );
    return { ok: true, message: 'Conexão funcionando' };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error ? err.message : 'Chave inválida. Confira se copiou a chave inteira.',
    };
  }
}

export async function rewriteSelectedText(
  params: {
    selectedHtml: string;
    selectedPlain: string;
    action: AiRewriteAction;
    settings: AiSettingsRecord;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<AiRewriteResult> {
  const plain = params.selectedPlain.trim();
  if (!plain) {
    throw new Error('Selecione um trecho de texto para usar o assistente.');
  }
  if (plain.length > MAX_AI_SELECTION_CHARS) {
    throw new Error(
      `O trecho selecionado excede o limite de ${MAX_AI_SELECTION_CHARS} caracteres. Selecione um parágrafo menor.`,
    );
  }

  let suggestedText: string;
  if (params.settings.provider === 'local') {
    if (!params.settings.localModelDownloaded) {
      throw new Error('Baixe o modelo local nas configurações antes de usar o modo offline.');
    }
    suggestedText = await runLocalOfflineInference({
      task: params.action,
      inputText: plain,
    });
  } else {
    const actionInstruction: Record<AiRewriteAction, string> = {
      academic:
        'Reescreva o trecho em português acadêmico formal, impessoal e objetivo, mantendo rigorosamente o sentido original e preservando TODAS as citações (ex: (SILVA, 2024)) e equações exatamente como aparecem.',
      cohesion:
        'Melhore a coesão, fluidez e encadeamento lógico do trecho em português acadêmico, sem alterar dados, citações ou equações.',
      summarize:
        'Resuma o trecho de forma concisa em português acadêmico, mantendo os argumentos centrais, citações e equações essenciais.',
    };

    suggestedText = await callProviderPrompt(
      params.settings,
      'Você é um revisor acadêmico em português brasileiro. Retorne APENAS o texto revisado, sem comentários, sem aspas extras e sem markdown.',
      `${actionInstruction[params.action]}\n\nTrecho original:\n${plain}`,
      fetchImpl,
    );
  }

  return {
    originalHtml: params.selectedHtml,
    originalPlain: plain,
    suggestedText: suggestedText.trim(),
    removedAcademicElements: detectRemovedAcademicElements(
      params.selectedHtml,
      suggestedText,
    ),
  };
}

export async function suggestAbstractFromProject(
  params: {
    project: DocumentProject;
    minWords: number;
    maxWords: number;
    settings: AiSettingsRecord;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<AiAbstractSuggestionResult> {
  const bodyText = extractProjectPlainText(params.project.blocks).slice(0, 12_000);
  if (!bodyText) {
    throw new Error('Escreva algum conteúdo no trabalho antes de sugerir o resumo.');
  }

  let abstractText: string;
  if (params.settings.provider === 'local') {
    if (!params.settings.localModelDownloaded) {
      throw new Error('Baixe o modelo local nas configurações antes de usar o modo offline.');
    }
    abstractText = await runLocalOfflineInference({
      task: 'abstract',
      inputText: bodyText,
      minWords: params.minWords,
      maxWords: params.maxWords,
    });
  } else {
    abstractText = await callProviderPrompt(
      params.settings,
      'Você é um especialista em normalização acadêmica ABNT NBR 6028. Retorne APENAS o texto do resumo em parágrafo único, sem título e sem marcadores.',
      `Com base no texto do trabalho abaixo (título: "${params.project.metadata.title}"), redija um resumo informativo em português em parágrafo único contendo objetivo, metodologia, resultados e conclusões, respeitando estritamente o limite entre ${params.minWords} e ${params.maxWords} palavras.\n\nTexto do trabalho:\n${bodyText}`,
      fetchImpl,
    );
  }

  const cleaned = abstractText.trim();
  const wordCount = countWords(cleaned);
  return {
    abstract: cleaned,
    wordCount,
    minWords: params.minWords,
    maxWords: params.maxWords,
    outOfLimits: wordCount < params.minWords || wordCount > params.maxWords,
  };
}

export async function suggestKeywordsFromProject(
  params: {
    project: DocumentProject;
    settings: AiSettingsRecord;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const sourceText = (
    params.project.metadata.abstract ||
    extractProjectPlainText(params.project.blocks)
  ).slice(0, 8000);
  if (!sourceText.trim()) {
    throw new Error('Escreva o resumo ou conteúdo do trabalho antes de sugerir palavras-chave.');
  }

  let raw: string;
  if (params.settings.provider === 'local') {
    if (!params.settings.localModelDownloaded) {
      throw new Error('Baixe o modelo local nas configurações antes de usar o modo offline.');
    }
    raw = await runLocalOfflineInference({
      task: 'keywords',
      inputText: sourceText,
    });
  } else {
    raw = await callProviderPrompt(
      params.settings,
      'Retorne APENAS um array JSON válido contendo entre 3 e 5 palavras-chave acadêmicas curtas em português.',
      `Sugira de 3 a 5 palavras-chave acadêmicas relevantes para o trabalho "${params.project.metadata.title}".\n\nTexto:\n${sourceText}`,
      fetchImpl,
    );
  }

  try {
    const jsonMatch = raw.match(/\[[\s\S]*\]/);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => String(item).trim())
        .filter(Boolean)
        .slice(0, 5);
    }
  } catch {
    // Fallback por vírgula / quebra de linha
  }

  return raw
    .split(/[,\n;]+/)
    .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 5);
}

export async function generateEnglishAbstractFromResumo(
  params: {
    resumoPt: string;
    keywordsPt: string[];
    settings: AiSettingsRecord;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<AiEnglishAbstractResult> {
  const cleanResumo = params.resumoPt.trim();
  if (!cleanResumo) {
    throw new Error('Preencha o Resumo em Português antes de gerar o Abstract em inglês.');
  }

  let raw: string;
  if (params.settings.provider === 'local') {
    if (!params.settings.localModelDownloaded) {
      throw new Error('Baixe o modelo local nas configurações antes de usar o modo offline.');
    }
    raw = await runLocalOfflineInference({
      task: 'english_abstract',
      inputText: cleanResumo,
    });
  } else {
    raw = await callProviderPrompt(
      params.settings,
      'You are an academic translator. Return ONLY a valid JSON object with keys "abstract" (string in formal academic English, single paragraph) and "keywords" (array of 3 to 5 English strings).',
      `Translate the following Portuguese academic abstract and keywords into formal academic English.\n\nResumo:\n${cleanResumo}\n\nPalavras-chave: ${params.keywordsPt.join(', ')}`,
      fetchImpl,
    );
  }

  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : raw) as {
      abstract?: unknown;
      keywords?: unknown;
    };
    const abstract = String(parsed.abstract ?? '').trim();
    const keywords = Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 5)
      : [];
    if (abstract) {
      return { abstract, keywords };
    }
  } catch {
    // Fallback se retornou texto direto
  }

  return {
    abstract: raw.trim(),
    keywords: [],
  };
}
