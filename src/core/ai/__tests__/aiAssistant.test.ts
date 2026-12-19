import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectFromTemplate } from '@/core/storage/projectTemplates';
import { serializeBackup } from '@/core/storage/db';
import {
  clearAllAiSettings,
  createDefaultAiSettings,
  isAiReadyToUse,
  loadAiSettings,
  maskApiKey,
  removeProviderApiKey,
  saveAiSettings,
} from '@/core/ai/aiSettingsStore';
import {
  computeWordDiff,
  detectRemovedAcademicElements,
  generateEnglishAbstractFromResumo,
  MAX_AI_SELECTION_CHARS,
  rewriteSelectedText,
  suggestAbstractFromProject,
  suggestKeywordsFromProject,
  testAiConnection,
} from '@/core/ai/aiClient';
import {
  downloadLocalModel,
  isWebGpuSupported,
  removeLocalModel,
} from '@/core/ai/localWebGpuEngine';

describe('RDJ-10.2 — Isolated AI settings store, key masking, and connection tests', () => {
  beforeEach(async () => {
    await clearAllAiSettings();
  });

  it('stores API key only in isolated IndexedDB and never leaks into .redija backup', async () => {
    const saved = await saveAiSettings({
      provider: 'gemini',
      geminiApiKey: 'AIzaSySecretKey1234567890',
      privacyAccepted: true,
    });
    expect(isAiReadyToUse(saved)).toBe(true);
    expect(maskApiKey(saved.geminiApiKey)).toBe('AIza••••••••7890');

    const loaded = await loadAiSettings();
    expect(loaded.geminiApiKey).toBe('AIzaSySecretKey1234567890');

    // Must NEVER leak into .redija project export
    const project = createProjectFromTemplate('tcc', 'Meu TCC');
    const backup = serializeBackup(project);
    expect(backup).not.toContain('AIzaSySecretKey1234567890');

    const afterRemove = await removeProviderApiKey('gemini');
    expect(afterRemove.geminiApiKey).toBe('');
    expect(isAiReadyToUse(afterRemove)).toBe(false);
  });

  it('returns clear messages for valid key, invalid key (401), and quota exhausted (429)', async () => {
    const settings = {
      ...createDefaultAiSettings(),
      provider: 'gemini' as const,
      geminiApiKey: 'AIzaTestKey',
      privacyAccepted: true,
    };

    const okFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
        { status: 200 },
      ),
    );
    const okRes = await testAiConnection(settings, okFetch);
    expect(okRes).toEqual({ ok: true, message: 'Conexão funcionando' });

    const invalidFetch = vi.fn(async () => new Response('API_KEY_INVALID', { status: 401 }));
    const invalidRes = await testAiConnection(settings, invalidFetch);
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.message).toContain('Chave inválida');

    const quotaFetch = vi.fn(async () => new Response('RESOURCE_EXHAUSTED', { status: 429 }));
    const quotaRes = await testAiConnection(settings, quotaFetch);
    expect(quotaRes.ok).toBe(false);
    expect(quotaRes.message).toMatch(/cota/i);
  });
});

describe('RDJ-10.3 — Rewrite selected text, 3000-char limit, diff, and citation/math drop warning', () => {
  it('enforces 3000 character limit and detects removed citations or inline math', async () => {
    const settings = {
      ...createDefaultAiSettings(),
      provider: 'openai' as const,
      openaiApiKey: 'sk-test-1234',
      privacyAccepted: true,
    };

    await expect(
      rewriteSelectedText({
        selectedHtml: '<p>x</p>',
        selectedPlain: 'a'.repeat(MAX_AI_SELECTION_CHARS + 1),
        action: 'academic',
        settings,
      }),
    ).rejects.toThrow(/3000/);

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Observa-se que o resultado foi positivo.' } }],
        }),
        { status: 200 },
      ),
    );

    const htmlWithCitation =
      '<p>A gente viu que deu certo segundo <cite data-cite-id="r1">(SILVA, 2024)</cite> e <span data-inline-math="true" data-math="x^2">x^2</span>.</p>';
    const result = await rewriteSelectedText(
      {
        selectedHtml: htmlWithCitation,
        selectedPlain: 'A gente viu que deu certo segundo (SILVA, 2024) e x^2.',
        action: 'academic',
        settings,
      },
      fetchMock,
    );

    expect(result.suggestedText).toBe('Observa-se que o resultado foi positivo.');
    expect(result.removedAcademicElements).toBe(true);
    expect(
      detectRemovedAcademicElements(
        htmlWithCitation,
        'Verificou-se êxito segundo (SILVA, 2024) com x^2.',
      ),
    ).toBe(false);

    const diff = computeWordDiff('texto antigo bom', 'texto revisado excelente');
    expect(diff.some((t) => t.type === 'removed' && t.text === 'antigo')).toBe(true);
    expect(diff.some((t) => t.type === 'added' && t.text === 'revisado')).toBe(true);
  });
});

describe('RDJ-10.4 & RDJ-10.5 — Abstract, Keywords, and English Abstract generation', () => {
  const settings = {
    ...createDefaultAiSettings(),
    provider: 'gemini' as const,
    geminiApiKey: 'AIzaKey',
    privacyAccepted: true,
  };

  it('flags out-of-limits abstract suggestions and parses 3-5 keywords', async () => {
    const project = createProjectFromTemplate('tcc', 'Meu TCC');
    const shortAbstractFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Resumo curto com poucas palavras.' }] } }],
        }),
        { status: 200 },
      ),
    );

    const abs = await suggestAbstractFromProject(
      { project, minWords: 150, maxWords: 500, settings },
      shortAbstractFetch,
    );
    expect(abs.outOfLimits).toBe(true);
    expect(abs.wordCount).toBeLessThan(150);

    const kwFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '["ABNT", "Typst", "WebAssembly", "Redação Científica"]' }],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const keywords = await suggestKeywordsFromProject({ project, settings }, kwFetch);
    expect(keywords).toEqual(['ABNT', 'Typst', 'WebAssembly', 'Redação Científica']);
  });

  it('rejects English abstract generation when resumo is empty and translates when filled', async () => {
    await expect(
      generateEnglishAbstractFromResumo({ resumoPt: '   ', keywordsPt: [], settings }),
    ).rejects.toThrow(/Preencha o Resumo/i);

    const enFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      abstract: 'This study investigates automated academic typesetting.',
                      keywords: ['Academic Writing', 'Typst', 'ABNT'],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const en = await generateEnglishAbstractFromResumo(
      {
        resumoPt: 'Este estudo investiga a editoração acadêmica automatizada.',
        keywordsPt: ['Escrita Acadêmica', 'Typst', 'ABNT'],
        settings,
      },
      enFetch,
    );
    expect(en.abstract).toContain('automated academic typesetting');
    expect(en.keywords).toEqual(['Academic Writing', 'Typst', 'ABNT']);
  });
});

describe('RDJ-10.6 — Local WebGPU mode (offline execution & cache cleanup) + CSP', () => {
  beforeEach(async () => {
    await clearAllAiSettings();
  });

  it('downloads local model with progress, runs offline without fetch, and removes cleanly', async () => {
    const originalGpu = (navigator as Navigator & { gpu?: unknown }).gpu;
    Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    try {
      expect(isWebGpuSupported()).toBe(true);
      const progressValues: number[] = [];
      await downloadLocalModel(undefined, (pct) => progressValues.push(pct));
      expect(progressValues).toContain(100);

      const loaded = await saveAiSettings({ provider: 'local', privacyAccepted: true });
      expect(loaded.localModelDownloaded).toBe(true);
      expect(isAiReadyToUse(loaded)).toBe(true);

      const rewrite = await rewriteSelectedText({
        selectedHtml: '<p>A gente achou muito bom pra testar.</p>',
        selectedPlain: 'A gente achou muito bom pra testar.',
        action: 'academic',
        settings: loaded,
      });
      expect(rewrite.suggestedText).toContain('altamente satisfatório');
      expect(fetchSpy).not.toHaveBeenCalled();

      await removeLocalModel();
      const afterRemove = await loadAiSettings();
      expect(afterRemove.localModelDownloaded).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      Object.defineProperty(navigator, 'gpu', { value: originalGpu, configurable: true });
    }
  });

  it('allows Gemini and OpenAI endpoints in vercel.json and netlify.toml CSP', () => {
    const root = resolve(__dirname, '../../../..');
    const vercel = readFileSync(resolve(root, 'vercel.json'), 'utf8');
    const netlify = readFileSync(resolve(root, 'netlify.toml'), 'utf8');
    expect(vercel).toContain('https://generativelanguage.googleapis.com');
    expect(vercel).toContain('https://api.openai.com');
    expect(netlify).toContain('https://generativelanguage.googleapis.com');
    expect(netlify).toContain('https://api.openai.com');
  });
});
