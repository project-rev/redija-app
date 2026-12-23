// =====================================================================
// RedijaApp — Pipeline RAG 100% Client-Side para Ajuda do Sistema (RDJ-14.2)
// =====================================================================
// Reaproveita a infraestrutura do Épico 10 (BYOK Gemini/OpenAI ou Modo Local WebGPU)
// e oferece fallback imediato via busca local BM25 quando não há IA configurada.

import { callProviderPrompt } from '@/core/ai/aiClient';
import {
  isAiReadyToUse,
  loadAiSettings,
  type AiSettingsRecord,
} from '@/core/ai/aiSettingsStore';
import { runLocalOfflineInference } from '@/core/ai/localWebGpuEngine';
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
        'Não encontrei essa informação na documentação do RedijaApp. Tente reformular a pergunta com termos como "citação", "PDF", "Word", "Google Drive", "offline", "ditado", consulte a documentação completa ou clique em "Relatar problema" para enviar uma sugestão.',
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

  // Modo Local WebGPU (funciona inclusive 100% offline — fallback extrativo enquanto WebLLM não é integrado)
  if (settings.provider === 'local') {
    const combinedSummary = hits
      .slice(0, 2)
      .map(
        (h) =>
          `${h.chunk.title}: ${h.chunk.summary}\n${h.chunk.bullets
            .slice(0, 2)
            .map((b) => `• ${b}`)
            .join('\n')}`,
      )
      .join('\n\n');
    const answer = await runLocalOfflineInference({
      task: 'help_rag',
      inputText: combinedSummary,
    });
    return {
      answer,
      mode: 'ai-local',
      sources,
      canEnableAi: false,
      fallbackNotice:
        'Modo local em fallback extrativo — exibindo os trechos mais relevantes da documentação enquanto o modelo WebLLM não é integrado.',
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
    const generated = await callProviderPrompt(
      settings,
      HELP_SYSTEM_PROMPT,
      prompt,
      fetchImpl,
      HELP_RAG_TIMEOUT_MS,
      0.2,
    );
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
