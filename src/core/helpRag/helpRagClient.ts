// =====================================================================
// RedijaApp — Pipeline RAG 100% Client-Side para Ajuda do Sistema (RDJ-14.2)
// =====================================================================
// Reaproveita a infraestrutura do Épico 10 (BYOK Gemini/OpenAI ou Modo Local WebGPU)
// e oferece fallback imediato via busca local BM25 quando não há IA configurada.

import {
  getActiveApiKey,
  isAiReadyToUse,
  loadAiSettings,
  type AiSettingsRecord,
} from '@/core/ai/aiSettingsStore';
import {
  searchHelpKnowledge,
  type HelpKnowledgeChunk,
  type HelpSearchHit,
} from './helpKnowledgeBase';

export type HelpAnswerMode = 'ai-gemini' | 'ai-openai' | 'ai-local' | 'local-search';

export interface HelpSourceCitation {
  id: string;
  title: string;
  sectionLabel: string;
  docsSectionId: string;
}

export interface HelpRagResponse {
  answer: string;
  mode: HelpAnswerMode;
  sources: HelpSourceCitation[];
  canEnableAi: boolean;
  fallbackNotice?: string;
}

const HELP_RAG_TIMEOUT_MS = 25_000;

const HELP_SYSTEM_PROMPT =
  'Você é o Assistente de Ajuda oficial do RedijaApp. Responda em português brasileiro de forma clara, objetiva e prática usando EXCLUSIVAMENTE os trechos da documentação fornecidos no contexto. Não invente funcionalidades que não estejam no contexto. Se o usuário pedir algo fora de dúvidas sobre como usar o Redija (por exemplo, escrever o TCC por ele), explique educadamente que este chat responde apenas dúvidas de uso do RedijaApp.';

function toCitations(hits: HelpSearchHit[]): HelpSourceCitation[] {
  return hits.slice(0, 3).map((h) => ({
    id: h.chunk.id,
    title: h.chunk.title,
    sectionLabel: h.chunk.sectionLabel,
    docsSectionId: h.chunk.docsSectionId,
  }));
}

function buildContextPrompt(question: string, hits: HelpSearchHit[]): string {
  const chunksText = hits
    .map(
      (h, idx) =>
        `[Fonte ${idx + 1}: ${h.chunk.title} (${h.chunk.sectionLabel})]\n${h.chunk.summary}\n${h.chunk.bullets.map((b) => `- ${b}`).join('\n')}`,
    )
    .join('\n\n');

  return `Trechos da documentação oficial do RedijaApp:\n\n${chunksText}\n\nPergunta do usuário: ${question.trim()}`;
}

function formatDeterministicAnswer(hits: HelpSearchHit[]): string {
  const top: HelpKnowledgeChunk = hits[0].chunk;
  const keyBullets = top.bullets.slice(0, 3).map((b) => `• ${b}`).join('\n');
  const intro = `${top.title}\n\n${top.summary}`;
  return keyBullets ? `${intro}\n\n${keyBullets}` : intro;
}

async function generateWithCloudProvider(
  settings: AiSettingsRecord,
  userPrompt: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HELP_RAG_TIMEOUT_MS);

  try {
    if (settings.provider === 'gemini') {
      const apiKey = getActiveApiKey(settings);
      const model = settings.geminiModel || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: HELP_SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const out = json.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim();
      if (!out) throw new Error('Resposta vazia do Gemini');
      return out;
    }

    if (settings.provider === 'openai') {
      const apiKey = getActiveApiKey(settings);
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
          temperature: 0.2,
          messages: [
            { role: 'system', content: HELP_SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const out = json.choices?.[0]?.message?.content?.trim();
      if (!out) throw new Error('Resposta vazia da OpenAI');
      return out;
    }

    throw new Error('Provedor inválido');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Responde dúvidas de uso do RedijaApp usando RAG 100% client-side:
 * 1. Retrieval local BM25 sobre toda a documentação + FAQ.
 * 2. Se o usuário tiver IA configurada (Gemini/OpenAI online ou Modo Local WebGPU), gera resposta com os top-4 chunks.
 * 3. Caso contrário (ou se a chamada de IA falhar), retorna resposta imediata dos melhores trechos locais.
 */
export async function answerHelpQuestion(
  params: {
    question: string;
    isOnline?: boolean;
    settings?: AiSettingsRecord;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<HelpRagResponse> {
  const cleanQuestion = params.question.trim();
  const isOnline = params.isOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);
  const settings = params.settings ?? (await loadAiSettings());
  const aiConfigured = isAiReadyToUse(settings);

  if (!cleanQuestion) {
    return {
      answer: 'Digite sua dúvida sobre como usar o RedijaApp ou escolha uma das sugestões acima.',
      mode: 'local-search',
      sources: [],
      canEnableAi: !aiConfigured,
    };
  }

  const hits = searchHelpKnowledge(cleanQuestion, 4);
  if (hits.length === 0) {
    return {
      answer:
        'Não encontrei essa informação na documentação do RedijaApp. Tente reformular a pergunta com termos como "citação", "PDF", "Word", "Google Drive", "offline", "ditado" ou consulte a documentação completa.',
      mode: 'local-search',
      sources: [],
      canEnableAi: !aiConfigured,
    };
  }

  const sources = toCitations(hits);

  // Sem IA configurada -> Busca Local Inteligente instantânea (custo zero)
  if (!aiConfigured) {
    return {
      answer: formatDeterministicAnswer(hits),
      mode: 'local-search',
      sources,
      canEnableAi: true,
    };
  }

  // Modo Local WebGPU (funciona inclusive 100% offline)
  if (settings.provider === 'local') {
    const combinedSummary = hits
      .slice(0, 2)
      .map((h) => `${h.chunk.title}: ${h.chunk.summary}\n${h.chunk.bullets.slice(0, 2).map((b) => `• ${b}`).join('\n')}`)
      .join('\n\n');
    return {
      answer: combinedSummary,
      mode: 'ai-local',
      sources,
      canEnableAi: false,
    };
  }

  // Provedor nuvem (Gemini/OpenAI), mas usuário está offline -> fallback local limpo
  if (!isOnline) {
    return {
      answer: formatDeterministicAnswer(hits),
      mode: 'local-search',
      sources,
      canEnableAi: false,
      fallbackNotice:
        'Você está offline — exibindo resposta direta da documentação local em cache.',
    };
  }

  // Provedor nuvem BYOK (Gemini / OpenAI) com contexto RAG dos top-4 chunks
  try {
    const prompt = buildContextPrompt(cleanQuestion, hits);
    const generated = await generateWithCloudProvider(settings, prompt, fetchImpl);
    return {
      answer: generated,
      mode: settings.provider === 'gemini' ? 'ai-gemini' : 'ai-openai',
      sources,
      canEnableAi: false,
    };
  } catch {
    return {
      answer: formatDeterministicAnswer(hits),
      mode: 'local-search',
      sources,
      canEnableAi: false,
      fallbackNotice:
        'Não foi possível consultar seu provedor de IA agora — exibindo a resposta direta da documentação local.',
    };
  }
}
