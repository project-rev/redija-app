import { expect, test } from '@playwright/test';

async function enterGuestHome(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    localStorage.setItem('redija:beta_notice_dismissed', 'true');
  });
  await page.goto('/');
  const guestBtn = page.getByRole('button', { name: /Experimentar como Convidado/i }).first();
  if (await guestBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
    await guestBtn.click();
  }
  await expect(page.getByRole('button', { name: 'Menu do perfil local' })).toBeVisible({
    timeout: 10_000,
  });
}

async function openHelpAssistant(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Menu do perfil local' }).click();
  await page.getByTestId('header-help-assistant-button').click();
}

test.describe('Épico 14 — Assistente de Ajuda sobre o Redija (RAG 100% no Navegador)', () => {
  test('responde sem chave de IA via busca local BM25 e navega para /docs ao clicar na fonte', async ({
    page,
  }) => {
    await enterGuestHome(page);

    await openHelpAssistant(page);
    const modal = page.getByTestId('help-assistant-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId('help-assistant-mode-badge')).toContainText('Busca local');

    // Clica na primeira sugestão contextual
    const firstChip = modal.getByTestId('help-suggestion-chip').first();
    await expect(firstChip).toBeVisible();
    await firstChip.click();

    const answer = modal.getByTestId('help-assistant-answer').first();
    await expect(answer).toBeVisible();
    await expect(answer.getByTestId('help-answer-mode-tag')).toContainText('Busca local');

    // Clica na primeira fonte e verifica navegação para /docs
    const sourceBtn = answer.getByTestId('help-source-link').first();
    await expect(sourceBtn).toBeVisible();
    await sourceBtn.click();

    await expect(page).toHaveURL(/\/docs/);
  });

  test('funciona 100% offline com sugestões específicas de modo offline', async ({
    page,
    context,
  }) => {
    await enterGuestHome(page);

    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    await openHelpAssistant(page);
    const modal = page.getByTestId('help-assistant-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByText('Offline', { exact: true })).toBeVisible();

    await modal.getByTestId('help-assistant-input').fill('O Redija funciona sem internet?');
    await modal.getByTestId('help-assistant-send').click();

    const answer = modal.getByTestId('help-assistant-answer').first();
    await expect(answer).toBeVisible();
    await expect(answer).toContainText(/offline|Typst|PDF/i);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
  });

  test('usa RAG com Gemini BYOK quando a chave está configurada', async ({ page }) => {
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: 'Para inserir citações ABNT no Redija, digite @ no editor e escolha a referência cadastrada.',
                  },
                ],
              },
            },
          ],
        }),
      });
    });

    await enterGuestHome(page);

    // Configura chave Gemini mockada nas Configurações da Conta
    await page.getByRole('button', { name: 'Menu do perfil local' }).click();
    await page.getByRole('button', { name: 'Configurações da Conta' }).click();
    const aiSection = page.getByTestId('ai-settings-section');
    await expect(aiSection).toBeVisible();
    await aiSection.getByRole('checkbox').check();
    await aiSection.getByLabel(/Chave de API/i).fill('AIzaSyMockHelpRagKey');
    await aiSection.getByRole('button', { name: 'Salvar chave' }).click();
    await page.getByRole('button', { name: /Fechar/i }).first().click();

    // Abre o Assistente de Ajuda e envia uma pergunta
    await openHelpAssistant(page);
    const modal = page.getByTestId('help-assistant-modal');
    await expect(modal.getByTestId('help-assistant-mode-badge')).toContainText('IA · Gemini');

    await modal.getByTestId('help-assistant-input').fill('Como inserir citacao ABNT?');
    await modal.getByTestId('help-assistant-send').click();

    const answer = modal.getByTestId('help-assistant-answer').first();
    await expect(answer).toBeVisible();
    await expect(answer.getByTestId('help-answer-mode-tag')).toContainText('IA · Gemini');
    await expect(answer).toContainText('digite @ no editor');
    await expect(answer.getByTestId('help-source-link').first()).toBeVisible();
  });
});
