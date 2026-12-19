import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryLocalStorage } from '@/core/storage/__tests__/fakeDrive';
import { applySpokenPunctuation, formatSegmentForInsertion } from '../speechPunctuation';
import {
  classifySpeechError,
  isDictationPrivacyAccepted,
  isSpeechRecognitionSupported,
  markDictationPrivacyAccepted,
  startSpeechRecognitionSession,
  type SpeechRecognitionInstanceLike,
} from '../speechRecognitionClient';
import {
  clearLocalAiConfig,
  computeWordDiff,
  formalizeDictatedText,
  loadLocalAiConfig,
  maskApiKey,
  saveLocalAiConfig,
  testAiProviderConnection,
} from '../formalizeAiClient';

beforeAll(() => {
  installMemoryLocalStorage();
});

beforeEach(() => {
  localStorage.clear();
  clearLocalAiConfig();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (typeof window !== 'undefined') {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
  }
});

describe('RDJ-12.1 — Comandos de pontuação por voz e sessão Web Speech API', () => {
  it('converte "vírgula", "ponto final", "ponto de interrogação" e "nova linha" sem espaços sobrando (Cenário 2)', () => {
    const raw =
      'analisamos a amostra vírgula obtendo bons dados ponto final nova linha qual o impacto disso ponto de interrogação';
    expect(applySpokenPunctuation(raw)).toBe(
      'analisamos a amostra, obtendo bons dados.\nQual o impacto disso?',
    );
  });

  it('formata segmentos contínuos respeitando caractere anterior ao cursor', () => {
    expect(formatSegmentForInsertion('olá mundo ponto final', '')).toBe('Olá mundo.');
    expect(formatSegmentForInsertion('continuando a frase', 'Olá mundo.')).toBe(
      ' Continuando a frase',
    );
    expect(formatSegmentForInsertion('vírgula mas com ressalvas', 'Texto inicial')).toBe(
      ', mas com ressalvas',
    );
  });

  it('configura idioma pt-BR, emite texto provisório/final e trata erro de microfone bloqueado (Cenários 1, 3, 4 e 5)', () => {
    expect(isSpeechRecognitionSupported()).toBe(false);

    const instances: SpeechRecognitionInstanceLike[] = [];
    class MockSpeechRecognition implements SpeechRecognitionInstanceLike {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult: SpeechRecognitionInstanceLike['onresult'] = null;
      onerror: SpeechRecognitionInstanceLike['onerror'] = null;
      onend: SpeechRecognitionInstanceLike['onend'] = null;
      constructor() {
        instances.push(this);
      }
      start() {}
      stop() {
        this.onend?.();
      }
    }

    if (typeof window !== 'undefined') {
      window.webkitSpeechRecognition = MockSpeechRecognition;
    }

    const interims: string[] = [];
    const finals: string[] = [];
    const errors: string[] = [];
    let stopped = false;

    if (typeof window !== 'undefined') {
      expect(isSpeechRecognitionSupported()).toBe(true);

      const ctrl = startSpeechRecognitionSession({
        onInterim: (t) => interims.push(t),
        onFinalSegment: (t) => finals.push(t),
        onError: (e) => errors.push(e.kind),
        onStop: () => {
          stopped = true;
        },
      });

      const activeInstance = instances[0];
      expect(activeInstance?.lang).toBe('pt-BR');
      expect(activeInstance?.continuous).toBe(true);
      expect(activeInstance?.interimResults).toBe(true);

      activeInstance?.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: false, length: 1, 0: { transcript: 'testando rascunho' } },
        },
      });
      expect(interims).toContain('testando rascunho');

      activeInstance?.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: true, length: 1, 0: { transcript: 'frase confirmada' } },
        },
      });
      expect(finals).toEqual(['frase confirmada']);

      activeInstance?.onerror?.({ error: 'not-allowed' });
      expect(errors).toEqual(['mic-blocked']);

      ctrl?.stop();
      expect(stopped).toBe(true);
    }

    expect(classifySpeechError('not-allowed').kind).toBe('mic-blocked');
    expect(isDictationPrivacyAccepted()).toBe(false);
    markDictationPrivacyAccepted();
    expect(isDictationPrivacyAccepted()).toBe(true);
  });
});

describe('RDJ-12.2 — Formalização do trecho ditado com IA (BYOK)', () => {
  it('salva chave mascarada localmente, valida erro de chave inválida e envia exclusivamente o trecho ditado', async () => {
    expect(loadLocalAiConfig()).toBeNull();
    expect(maskApiKey('AIzaSy1234567890XYZ')).toBe('AIza••••••••0XYZ');

    await expect(testAiProviderConnection('gemini', 'curta')).rejects.toThrow(/Chave inválida/);

    const capturedBodies: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      capturedBodies.push(String(init?.body ?? ''));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: 'Realizaram-se os experimentos preliminares, obtendo-se resultados consistentes.',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    await testAiProviderConnection('gemini', 'AIzaSyValidKeyExample12345');
    saveLocalAiConfig({
      provider: 'gemini',
      apiKey: 'AIzaSyValidKeyExample12345',
      updatedAt: '2026-11-30T10:00:00.000Z',
    });

    const loaded = loadLocalAiConfig();
    expect(loaded?.provider).toBe('gemini');

    capturedBodies.length = 0;
    const dictatedOnly = 'A gente fez os primeiros testes e deu um resultado legal.';
    const result = await formalizeDictatedText(dictatedOnly, loaded!);
    expect(result).toBe(
      'Realizaram-se os experimentos preliminares, obtendo-se resultados consistentes.',
    );
    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0]).toContain(dictatedOnly);

    const diff = computeWordDiff(dictatedOnly, result);
    expect(diff.some((t) => t.type === 'added')).toBe(true);
    expect(diff.some((t) => t.type === 'removed')).toBe(true);
  });
});
