import { test, expect } from '@playwright/test';
import { createProject } from './helpers';

test.describe('Épico 12 (RDJ-12) — Ditado por voz em pt-BR e formalização com IA', () => {
  test('dita texto com pontuação por voz, prévia em cinza, parada por Esc e formaliza só o trecho ditado (Aceitar e Recusar)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('redija:beta_notice_dismissed', 'true');
      localStorage.setItem('redija:backup_notice_dismissed', 'true');

      class E2ESpeechRecognition {
        lang = '';
        continuous = false;
        interimResults = false;
        onresult: ((ev: unknown) => void) | null = null;
        onerror: ((ev: unknown) => void) | null = null;
        onend: (() => void) | null = null;

        start() {
          (window as unknown as Record<string, unknown>).__activeSpeechRec = this;
        }

        stop() {
          this.onend?.();
        }
      }

      (window as unknown as Record<string, unknown>).SpeechRecognition = E2ESpeechRecognition;
    });

    let geminiCallsCount = 0;
    let lastGeminiRequestBody = '';
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      geminiCallsCount += 1;
      lastGeminiRequestBody = route.request().postData() ?? '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: 'Os ensaios experimentais demonstraram elevada estabilidade, validando a hipótese proposta.',
                  },
                ],
              },
            },
          ],
        }),
      });
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: /Experimentar como Convidado/i })
      .first()
      .click();
    await createProject(page, 'TCC Ditado Voz', /Criar Em branco/i);

    const firstParagraph = page.locator('.ProseMirror').first();
    await firstParagraph.click();
    await firstParagraph.fill('Parágrafo existente que não deve ir para a IA.');

    // Adiciona um segundo parágrafo limpo para ditar nele
    await page.getByRole('button', { name: 'Adicionar parágrafo' }).click();
    const secondParagraph = page.locator('.ProseMirror').nth(1);
    await secondParagraph.click();

    // 1. Primeiro clique no microfone exibe aviso de privacidade (Cenário 6)
    const micBtn = page.getByTestId('editor-dictation-mic-button');
    await expect(micBtn).toBeVisible();
    await micBtn.click();

    const privacyDialog = page.getByRole('dialog', {
      name: 'Aviso de privacidade do ditado por voz',
    });
    await expect(privacyDialog).toBeVisible();
    await expect(privacyDialog).toContainText('servidores do Google');
    await privacyDialog.getByRole('button', { name: 'Entendi, iniciar ditado' }).click();

    // 2. Indicador "Gravando" com texto e ícone visível (Cenário 1)
    await expect(page.getByTestId('dictation-recording-indicator')).toContainText('Gravando');

    // 3. Resultado provisório aparece em cinza
    await page.evaluate(() => {
      const rec = (window as unknown as Record<string, { onresult?: (ev: unknown) => void }>)
        .__activeSpeechRec;
      rec?.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: false, length: 1, 0: { transcript: 'a gente testou tudo' } },
        },
      });
    });
    await expect(page.getByTestId('dictation-interim-text')).toHaveText('a gente testou tudo');

    // 4. Resultado confirmado aplica pontuação por voz ("vírgula", "ponto final") e fixa no bloco (Cenários 1 e 2)
    await page.evaluate(() => {
      const rec = (window as unknown as Record<string, { onresult?: (ev: unknown) => void }>)
        .__activeSpeechRec;
      rec?.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: {
            isFinal: true,
            length: 1,
            0: {
              transcript:
                'a gente testou tudo vírgula deu super certo e confirmou a ideia ponto final',
            },
          },
        },
      });
    });

    await expect(secondParagraph).toContainText(
      'A gente testou tudo, deu super certo e confirmou a ideia.',
    );
    await expect(page.getByTestId('dictation-interim-text')).toHaveCount(0);

    // 5. Pressionar Esc encerra o ditado imediatamente (Cenário 3)
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dictation-recording-indicator')).toHaveCount(0);

    // 6. Clicar em "Formalizar" sem chave leva ao passo a passo da chave (RDJ-12.2 Cenário 2)
    const formalizeBtn = page.getByTestId('dictation-formalize-button');
    await expect(formalizeBtn).toBeVisible();
    await formalizeBtn.click();

    const aiSetupDialog = page.getByRole('dialog', {
      name: 'Configurar chave de IA para formalizar',
    });
    await expect(aiSetupDialog).toBeVisible();
    await aiSetupDialog.getByLabel('Sua chave de API').fill('AIzaSyFakeKeyForTesting123456');
    await aiSetupDialog.getByRole('button', { name: 'Testar conexão' }).click();

    // 7. Abre comparação lado a lado enviando APENAS o trecho ditado (nunca o primeiro parágrafo!)
    const formalizeDialog = page.getByRole('dialog', {
      name: 'Formalizar trecho ditado em linguagem acadêmica',
    });
    await expect(formalizeDialog).toBeVisible();
    expect(geminiCallsCount).toBe(2); // 1 teste de conexão + 1 formalização
    expect(lastGeminiRequestBody).toContain(
      'A gente testou tudo, deu super certo e confirmou a ideia.',
    );
    expect(lastGeminiRequestBody).not.toContain('Parágrafo existente que não deve ir para a IA');

    // 8. Clicar em "Recusar" preserva o trecho ditado intacto (RDJ-12.2 Cenário 3)
    await formalizeDialog.getByRole('button', { name: 'Recusar' }).click();
    await expect(formalizeDialog).not.toBeVisible();
    await expect(secondParagraph).toContainText(
      'A gente testou tudo, deu super certo e confirmou a ideia.',
    );

    // 9. Clicar em "Formalizar" novamente e "Aceitar" substitui pelo texto acadêmico (RDJ-12.2 Cenário 1)
    await formalizeBtn.click();
    await expect(formalizeDialog).toBeVisible();
    await formalizeDialog.getByRole('button', { name: 'Aceitar' }).click();
    await expect(secondParagraph).toContainText(
      'Os ensaios experimentais demonstraram elevada estabilidade, validando a hipótese proposta.',
    );
  });

  test('oculta o botão de microfone em navegador sem suporte e explica compatibilidade no comando /ditar (Cenário 4)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('redija:beta_notice_dismissed', 'true');
      localStorage.setItem('redija:backup_notice_dismissed', 'true');
      delete (window as unknown as Record<string, unknown>).SpeechRecognition;
      delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: /Experimentar como Convidado/i })
      .first()
      .click();
    await createProject(page, 'Sem Suporte Voz', /Criar Em branco/i);

    await expect(page.getByTestId('editor-dictation-mic-button')).toHaveCount(0);

    // Aciona o comando /ditar no parágrafo vazio pelo menu /
    const paragraph = page.locator('.ProseMirror').first();
    await paragraph.click();
    await page.keyboard.type('/');
    await page.getByLabel('Buscar tipo de bloco').fill('ditar');
    await page.keyboard.press('Enter');

    const unsupportedDialog = page.getByRole('dialog', {
      name: 'Navegador sem suporte a ditado por voz',
    });
    await expect(unsupportedDialog).toBeVisible();
    await expect(unsupportedDialog).toContainText('Google Chrome');
    await expect(unsupportedDialog).toContainText('Microsoft Edge');
  });

  test('exibe instruções para desbloquear o microfone quando o navegador nega permissão (Cenário 5)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('redija:beta_notice_dismissed', 'true');
      localStorage.setItem('redija:backup_notice_dismissed', 'true');
      localStorage.setItem('redija:dictation_privacy_accepted_v1', 'true');

      class BlockedSpeechRecognition {
        lang = '';
        continuous = false;
        interimResults = false;
        onresult: ((ev: unknown) => void) | null = null;
        onerror: ((ev: unknown) => void) | null = null;
        onend: (() => void) | null = null;

        start() {
          setTimeout(() => {
            this.onerror?.({ error: 'not-allowed' });
            this.onend?.();
          }, 10);
        }

        stop() {}
      }

      (window as unknown as Record<string, unknown>).SpeechRecognition = BlockedSpeechRecognition;
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: /Experimentar como Convidado/i })
      .first()
      .click();
    await createProject(page, 'Microfone Bloqueado', /Criar Em branco/i);

    await page.locator('.ProseMirror').first().click();
    await page.getByTestId('editor-dictation-mic-button').click();

    const blockedDialog = page.getByRole('dialog', {
      name: 'Como liberar o microfone no navegador',
    });
    await expect(blockedDialog).toBeVisible();
    await expect(blockedDialog).toContainText('Microfone');
    await expect(blockedDialog).toContainText('Permitir');
  });
});
