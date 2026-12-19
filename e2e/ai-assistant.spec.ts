import { expect, test } from '@playwright/test';
import { createProject } from './helpers';

async function enterGuestTccProject(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    localStorage.setItem('redija:beta_notice_dismissed', 'true');
  });
  await page.goto('/');
  const guestBtn = page.getByRole('button', { name: /Experimentar como Convidado/i }).first();
  if (await guestBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
    await guestBtn.click();
  }
  await createProject(page, 'TCC Assistente IA E2E', /Trabalho de Conclusão de Curso/i);
  await expect(page.getByRole('region', { name: 'Editor de texto' })).toBeVisible({
    timeout: 10_000,
  });
}

test.describe('Épico 10 — Assistente de Escrita Acadêmica com IA (BYOK & Modo Local)', () => {
  test('configura chave Gemini, testa conexão, reescreve trecho com comparação lado a lado e gera resumo/abstract', async ({
    page,
  }) => {
    // Mock das chamadas para a API do Google Gemini
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      const body = route.request().postDataJSON() as {
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
      };
      const prompt = body.contents?.[0]?.parts?.[0]?.text ?? '';

      let reply = 'OK';
      if (prompt.includes('Reescreva o trecho')) {
        reply = 'Observa-se que a abordagem proposta apresentou resultados consistentes.';
      } else if (prompt.includes('redija um resumo informativo')) {
        reply = 'Este trabalho apresenta uma análise detalhada sobre editoração acadêmica moderna.';
      } else if (prompt.includes('Sugira de 3 a 5 palavras-chave')) {
        reply = '["ABNT", "Editoração", "Typst", "Automação"]';
      } else if (prompt.includes('Translate the following Portuguese academic abstract')) {
        reply = JSON.stringify({
          abstract: 'This work presents a detailed analysis of modern academic typesetting.',
          keywords: ['ABNT', 'Typesetting', 'Typst'],
        });
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [{ content: { parts: [{ text: reply }] } }],
        }),
      });
    });

    await enterGuestTccProject(page);

    // 1. Abre Configurações via menu do Perfil Local e configura Gemini
    await page.getByRole('button', { name: 'Menu do perfil local' }).click();
    await page.getByRole('button', { name: /Configurações da Conta|Configurações e Assistente de IA/i }).click();

    const aiSection = page.getByTestId('ai-settings-section');
    await expect(aiSection).toBeVisible();

    await aiSection.getByRole('checkbox').check();
    await aiSection.getByLabel(/Chave de API/i).fill('AIzaSyMockGeminiKey12345');
    await aiSection.getByRole('button', { name: 'Salvar chave' }).click();
    await aiSection.getByRole('button', { name: 'Testar conexão' }).click();
    await expect(aiSection.getByText('Conexão funcionando')).toBeVisible();

    await page.getByRole('button', { name: /Fechar/i }).first().click();

    // 2. Seleciona texto no editor e usa IA -> Deixar mais acadêmico
    const editable = page.locator('[contenteditable="true"]').first();
    await editable.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('A gente testou e deu muito certo.');
    await page.keyboard.press('Control+A');

    await page.getByRole('button', { name: 'Assistente de IA' }).click();
    await page.getByRole('menuitem', { name: 'Deixar mais acadêmico' }).click();

    const compareModal = page.getByTestId('ai-rewrite-modal');
    await expect(compareModal).toBeVisible();
    await expect(
      compareModal.getByText('Observa-se que a abordagem proposta apresentou resultados consistentes.'),
    ).toBeVisible();
    await compareModal.getByRole('button', { name: 'Aceitar' }).click();
    await expect(editable).toContainText('abordagem proposta apresentou resultados consistentes');

    // 3. Abre Resumo & Abstract na Sidebar: Sugerir palavras-chave e Gerar abstract
    await page.getByRole('button', { name: /Resumo & Abstract/i }).click();
    await page.getByRole('button', { name: 'Sugerir palavras-chave' }).click();
    await expect(page.getByRole('button', { name: 'Automação' })).toBeVisible();
    await page.getByRole('button', { name: 'Automação' }).click();

    await page.getByRole('button', { name: 'Gerar abstract' }).click();
    const enModal = page.getByTestId('ai-rewrite-modal');
    await expect(enModal).toBeVisible();
    await expect(
      enModal.getByText('This work presents a detailed analysis of modern academic typesetting.'),
    ).toBeVisible();
    await enModal.getByRole('button', { name: 'Aceitar' }).click();
    await expect(page.getByLabel(/Abstract \(Língua Estrangeira/i)).toHaveValue(
      /modern academic typesetting/,
    );
  });

  test('modo local (experimental) baixa modelo com confirmação e remove do cache', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
    });

    await enterGuestTccProject(page);

    await page.getByRole('button', { name: 'Menu do perfil local' }).click();
    await page.getByRole('button', { name: /Configurações da Conta|Configurações e Assistente de IA/i }).click();

    const aiSection = page.getByTestId('ai-settings-section');
    await aiSection.getByRole('checkbox').check();
    await aiSection.getByRole('button', { name: /Modo local \(experimental\)/i }).click();
    await aiSection.getByRole('button', { name: /Baixar modelo local/i }).click();
    await aiSection.getByRole('button', { name: /Confirmar download/i }).click();

    await expect(aiSection.getByText('Pronto offline')).toBeVisible({ timeout: 10_000 });
    await aiSection.getByRole('button', { name: 'Remover modelo local' }).click();
    await expect(aiSection.getByRole('button', { name: /Baixar modelo local/i })).toBeVisible();
  });
});
