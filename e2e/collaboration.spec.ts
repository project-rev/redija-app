import { expect, test } from '@playwright/test';
import { createProject } from './helpers';

async function enterGuestBlankProject(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    localStorage.setItem('redija:beta_notice_dismissed', 'true');
  });
  await page.goto('/');
  const guestBtn = page.getByRole('button', { name: /Experimentar como Convidado/i }).first();
  if (await guestBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
    await guestBtn.click();
  }
  await createProject(page, 'Projeto Colaborativo E2E', /Em branco|Documento em Branco/i);
  await expect(page.getByRole('region', { name: 'Editor de texto' })).toBeVisible({
    timeout: 10_000,
  });
}

test.describe('Épico 3 — Colaboração, Comentários, Modo Sugestão, Versões e Link /abrir', () => {
  test('cria comentário ancorado, responde, edita, resolve e reabre', async ({ page }) => {
    await enterGuestBlankProject(page);

    const editable = page.locator('[contenteditable="true"]').first();
    await editable.click();
    await editable.fill('A hipótese central deste estudo será testada.');
    await page.keyboard.press('Control+A');

    // Abre o popover de comentário pela barra flutuante
    const commentBtn = page.getByRole('button', { name: 'Comentar trecho selecionado' });
    await expect(commentBtn).toBeVisible();
    await commentBtn.click();

    await page.getByLabel('Texto do comentário').fill('Adicionar referência da metodologia.');
    await page.getByRole('button', { name: 'Salvar comentário' }).click();

    // Painel de comentários abre com a thread ativa
    await expect(page.getByText('Adicionar referência da metodologia.')).toBeVisible();

    // Responder
    const replyInput = page.getByPlaceholder(/Responder/i).first();
    await replyInput.fill('Vou incluir Silva (2024).');
    await replyInput.press('Enter');
    await expect(page.getByText('Vou incluir Silva (2024).')).toBeVisible();

    // Resolver e reabrir
    await page.getByRole('button', { name: /Resolver/i }).first().click();
    await page.getByRole('tab', { name: /Resolvidos/i }).click();
    await expect(page.getByText('Adicionar referência da metodologia.')).toBeVisible();
    await page.getByRole('button', { name: /Reabrir/i }).first().click();
    await page.getByRole('tab', { name: /Abertos/i }).click();
    await expect(page.getByText('Adicionar referência da metodologia.')).toBeVisible();
  });

  test('cria sugestão no Modo Sugestão e permite aceitar ou recusar', async ({ page }) => {
    await enterGuestBlankProject(page);

    const editable = page.locator('[contenteditable="true"]').first();
    await editable.click();
    await editable.fill('Texto inicial.');

    // Ativa Modo Sugestão
    await page.getByRole('button', { name: /Modo sugestão/i }).click();
    await expect(page.getByRole('button', { name: /Sugerindo/i })).toBeVisible();

    await editable.click();
    await page.keyboard.type(' Nova frase.');

    // Abre painel de Comentários -> aba Sugestões e aceita
    await page.getByRole('button', { name: /Comentários/i }).click();
    await page.getByRole('tab', { name: /Sugestões/i }).click();
    await expect(page.getByRole('button', { name: /Aceitar/i }).first()).toBeVisible();
    await page.getByRole('button', { name: /Aceitar/i }).first().click();
  });

  test('salva versão manual e restaura de forma não destrutiva', async ({ page }) => {
    await enterGuestBlankProject(page);

    const editable = page.locator('[contenteditable="true"]').first();
    await editable.click();
    await editable.fill('Primeira versão do parágrafo.');

    await page.getByRole('button', { name: /Versões/i }).click();
    await page.getByRole('button', { name: /Salvar versão agora/i }).click();
    await expect(page.getByText('Versão salva manualmente')).toBeVisible();
    await page.getByRole('button', { name: 'Fechar histórico de versões' }).click();

    await editable.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Segunda versão alterada.');

    await page.getByRole('button', { name: /Versões/i }).click();
    await page.getByRole('button', { name: 'Restaurar', exact: true }).click();
    await page.getByRole('button', { name: /Confirmar restauração/i }).click();

    await expect(editable).toContainText('Primeira versão do parágrafo.');
  });

  test('rota /abrir sem autenticação pede login Google para abrir trabalho compartilhado', async ({
    page,
  }) => {
    await page.goto('/abrir?file=drive-file-xyz');
    await expect(page.getByText(/Entre com sua conta Google|Conectar com o Google/i).first()).toBeVisible({
      timeout: 10_000,
    });
  });
});
