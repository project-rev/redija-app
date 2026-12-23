import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DOCS_SECTIONS } from '@/core/docs/documentationCatalog';
import {
  clearAllAiSettings,
  createDefaultAiSettings,
  type AiSettingsRecord,
} from '@/core/ai/aiSettingsStore';
import {
  getContextualHelpSuggestions,
  getHelpKnowledgeChunks,
  searchHelpKnowledge,
} from '../helpKnowledgeBase';
import { answerHelpQuestion } from '../helpRagClient';

describe('helpKnowledgeBase (RDJ-14.1)', () => {
  it('indexa todos os artigos de DOCS_SECTIONS além do FAQ operacional', () => {
    const chunks = getHelpKnowledgeChunks();
    const totalCatalogArticles = DOCS_SECTIONS.reduce((acc, s) => acc + s.articles.length, 0);

    expect(chunks.length).toBeGreaterThan(totalCatalogArticles);
    for (const section of DOCS_SECTIONS) {
      for (const article of section.articles) {
        expect(chunks.some((c) => c.id === article.id)).toBe(true);
      }
    }
  });

  it('recupera resultados relevantes em PT-BR mesmo sem acentos e usando sinônimos', () => {
    const citacaoHits = searchHelpKnowledge('como colocar citacao abnt no texto');
    expect(citacaoHits.length).toBeGreaterThan(0);
    expect(
      citacaoHits.some((h) => h.chunk.id === 'faq-atalhos-editor' || h.chunk.id.includes('abnt')),
    ).toBe(true);

    const offlineHits = searchHelpKnowledge('funciona sem internet para compilar pdf?');
    expect(offlineHits.length).toBeGreaterThan(0);
    expect(
      offlineHits.some((h) => h.chunk.id === 'faq-offline-pwa' || h.chunk.id === 'pwa-offline'),
    ).toBe(true);

    const disconnectedHits = searchHelpKnowledge('como usar desconectado');
    expect(disconnectedHits.length).toBeGreaterThan(0);
    expect(
      disconnectedHits.some((h) => h.chunk.id === 'faq-offline-pwa' || h.chunk.id === 'pwa-offline'),
    ).toBe(true);

    const wordHits = searchHelpKnowledge('como importar arquivo word docx');
    expect(wordHits.length).toBeGreaterThan(0);
    expect(wordHits[0].chunk.id).toBe('importadores');
  });

  it('retorna lista vazia para perguntas sem relação com o Redija', () => {
    const hits = searchHelpKnowledge('zxqvbnm receita de bolo de cenoura espacial 9999');
    expect(hits).toEqual([]);
  });

  it('gera sugestões contextuais para editor, home e modo offline', () => {
    const offlineSuggestions = getContextualHelpSuggestions({ view: 'editor', isOnline: false });
    expect(offlineSuggestions.some((s) => s.toLowerCase().includes('offline'))).toBe(true);

    const homeSuggestions = getContextualHelpSuggestions({ view: 'home', isOnline: true });
    expect(homeSuggestions.length).toBeGreaterThanOrEqual(3);

    const editorSuggestions = getContextualHelpSuggestions({ view: 'editor', isOnline: true });
    expect(editorSuggestions.length).toBeGreaterThanOrEqual(3);
  });
});

describe('helpRagClient (RDJ-14.2)', () => {
  beforeEach(async () => {
    await clearAllAiSettings();
  });

  it('usa busca local determinística quando não há chave de IA configurada', async () => {
    const res = await answerHelpQuestion({
      question: 'O Redija funciona offline sem internet?',
      isOnline: true,
      settings: createDefaultAiSettings(),
    });

    expect(res.mode).toBe('local-search');
    expect(res.canEnableAi).toBe(true);
    expect(res.sources.length).toBeGreaterThan(0);
    expect(res.answer.length).toBeGreaterThan(20);
  });

  it('envia os chunks recuperados para o provedor Gemini BYOK quando configurado e online', async () => {
    const geminiSettings: AiSettingsRecord = {
      ...createDefaultAiSettings(),
      provider: 'gemini',
      geminiApiKey: 'AIzaSyTestKey123',
      privacyAccepted: true,
    };

    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
      };
      const promptText = body.contents?.[0]?.parts?.[0]?.text ?? '';
      expect(promptText).toContain('Trechos da documentação oficial do RedijaApp');
      expect(promptText).toContain('Pergunta do usuário:');

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: 'Sim! Você pode compilar PDFs offline porque o Typst WASM fica em cache no PWA.',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const res = await answerHelpQuestion(
      {
        question: 'Posso compilar PDF sem internet?',
        isOnline: true,
        settings: geminiSettings,
      },
      mockFetch as unknown as typeof fetch,
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(res.mode).toBe('ai-gemini');
    expect(res.canEnableAi).toBe(false);
    expect(res.answer).toContain('Typst WASM');
    expect(res.sources.length).toBeGreaterThan(0);
  });

  it('faz fallback gracioso para busca local quando está offline com chave na nuvem', async () => {
    const geminiSettings: AiSettingsRecord = {
      ...createDefaultAiSettings(),
      provider: 'gemini',
      geminiApiKey: 'AIzaSyTestKey123',
      privacyAccepted: true,
    };
    const mockFetch = vi.fn();

    const res = await answerHelpQuestion(
      {
        question: 'Como compartilhar um projeto com meu orientador?',
        isOnline: false,
        settings: geminiSettings,
      },
      mockFetch as unknown as typeof fetch,
    );

    expect(mockFetch).not.toHaveBeenCalled();
    expect(res.mode).toBe('local-search');
    expect(res.fallbackNotice).toContain('offline');
    expect(res.sources.length).toBeGreaterThan(0);
  });

  it('faz fallback gracioso sem quebrar quando a API na nuvem retorna erro HTTP', async () => {
    const openaiSettings: AiSettingsRecord = {
      ...createDefaultAiSettings(),
      provider: 'openai',
      openaiApiKey: 'sk-test-12345',
      privacyAccepted: true,
    };
    const mockFetch = vi.fn(async () => new Response('Server error', { status: 500 }));

    const res = await answerHelpQuestion(
      {
        question: 'Quais são os atalhos do editor?',
        isOnline: true,
        settings: openaiSettings,
      },
      mockFetch as unknown as typeof fetch,
    );

    expect(res.mode).toBe('local-search');
    expect(res.fallbackNotice).toBeDefined();
    expect(res.sources.length).toBeGreaterThan(0);
  });

  it('usa modo local WebGPU sem fazer chamadas externas de rede', async () => {
    const localSettings: AiSettingsRecord = {
      ...createDefaultAiSettings(),
      provider: 'local',
      localModelDownloaded: true,
      privacyAccepted: true,
    };
    const mockFetch = vi.fn();

    const res = await answerHelpQuestion(
      {
        question: 'Como funciona o link público de leitura?',
        isOnline: false,
        settings: localSettings,
      },
      mockFetch as unknown as typeof fetch,
    );

    expect(mockFetch).not.toHaveBeenCalled();
    expect(res.mode).toBe('ai-local');
    expect(res.canEnableAi).toBe(false);
    expect(res.fallbackNotice).toContain('extrativo');
    expect(res.sources.length).toBeGreaterThan(0);
  });

  it('responde honestamente quando a pergunta não tem correspondência na base', async () => {
    const res = await answerHelpQuestion({
      question: 'qwertyuiop receita secreta intergalatica 42',
      isOnline: true,
      settings: createDefaultAiSettings(),
    });

    expect(res.mode).toBe('local-search');
    expect(res.sources).toEqual([]);
    expect(res.answer).toContain('Não encontrei');
    expect(res.answer).toContain('Relatar problema');
  });
});
