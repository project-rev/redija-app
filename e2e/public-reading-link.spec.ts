import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createProject, goHome } from './helpers';
import { FakeDrive } from './fakeDrive';

const AUTHOR_ACCOUNT = {
  id: 'e2e_author',
  email: 'estudante.tcc@gmail.com',
  name: 'Estudante Autora',
  picture: '',
};

async function openAuthorDevice(
  browser: Browser,
  drive: FakeDrive,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  await drive.attach(context, 'author');
  await context.route('**/api/auth/google/refresh', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        accessToken: 'e2e_author_token',
        expiresIn: 3600,
        user: AUTHOR_ACCOUNT,
      }),
    }),
  );
  await context.addInitScript((profile) => {
    localStorage.setItem('redija:beta_notice_dismissed', 'true');
    localStorage.setItem('redija:userProfile', JSON.stringify(profile));
  }, AUTHOR_ACCOUNT);

  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Ver todos os modelos' })).toBeVisible();
  return { context, page };
}

async function openAnonymousReaderDevice(
  browser: Browser,
  drive: FakeDrive,
): Promise<{ context: BrowserContext; page: Page }> {
  // Contexto limpo (janela anônima real): sem cookies, sem localStorage, sem conta Google
  const context = await browser.newContext();
  await drive.attach(context, 'anonymous_reader');
  await context.route('**/api/auth/google/refresh', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'session_missing' }),
    }),
  );
  // Intercepta o preview embarcado do Drive para validar o Plano B sem rede externa
  await context.route('https://drive.google.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body>Drive Embedded Preview</body></html>',
    }),
  );
  const page = await context.newPage();
  return { context, page };
}

test.describe('Épico 8 (RDJ-08) — Link público de leitura compartilhável', () => {
  test('fluxo ponta a ponta: publicar com confirmação, ler em janela anônima sem login, atualizar mantendo o mesmo link, fallback de cota e revogar', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const drive = new FakeDrive();

    const author = await openAuthorDevice(browser, drive);
    const reader = await openAnonymousReaderDevice(browser, drive);

    // 1. Cria um novo trabalho (ainda antes do debounce de 3.5s do Drive)
    await createProject(author.page, 'TCC Link Compartilhavel');

    // Abre o modal de compartilhamento imediatamente: se ainda não salvou no Drive, mostra a explicação
    await author.page.getByRole('button', { name: 'Compartilhar trabalho' }).click();
    const shareDialog = author.page.getByRole('dialog', { name: 'Compartilhar Trabalho' });
    await expect(shareDialog).toBeVisible();

    const saveNowBtn = shareDialog.getByRole('button', { name: 'Salvar no Drive agora' });
    if (await saveNowBtn.isVisible().catch(() => false)) {
      await expect(
        shareDialog.getByRole('button', { name: 'Gerar link de leitura' }),
      ).toBeDisabled();
      await saveNowBtn.click();
    }

    // 2. Cenário RDJ-08.2: opção de baixar .redija vem desmarcada por padrão
    const allowRedijaCheckbox = shareDialog.getByRole('checkbox', {
      name: 'Permitir baixar o projeto (.redija)',
    });
    await expect(allowRedijaCheckbox).not.toBeChecked();
    await allowRedijaCheckbox.check();

    // Clica em "Gerar link de leitura" -> exige confirmação explícita
    await shareDialog.getByRole('button', { name: 'Gerar link de leitura' }).click();
    await expect(
      shareDialog.getByText('Qualquer pessoa com o link poderá ler este trabalho'),
    ).toBeVisible();

    await shareDialog.getByRole('button', { name: 'Confirmar e publicar' }).click();

    const linkInput = shareDialog.getByRole('textbox', {
      name: 'Endereço do link público de leitura',
    });
    await expect(linkInput).toBeVisible({ timeout: 45_000 });
    const publishedUrl = await linkInput.inputValue();
    expect(publishedUrl).toMatch(/\/ler\/file_\d+$/);
    const publishedFileId = publishedUrl.split('/ler/')[1];
    expect(drive.isFilePublic(publishedFileId)).toBe(true);

    // Exibe data/hora da versão publicada
    await expect(shareDialog.getByText(/Versão publicada em/i)).toBeVisible();

    // 3. Cenário RDJ-08.3: janela anônima abre o link e lê o PDF sem login + baixa PDF e .redija + vê CTA
    await reader.page.goto(publishedUrl);
    await expect(reader.page.getByTestId('public-pdf-viewer')).toBeVisible({ timeout: 15_000 });
    await expect(reader.page.getByRole('button', { name: 'Baixar PDF' })).toBeVisible();
    await expect(
      reader.page.getByRole('button', { name: 'Baixar projeto (.redija)' }),
    ).toBeVisible();
    await expect(
      reader.page.getByText(/Feito com\s*Redija\s*·\s*Crie o seu trabalho grátis/i),
    ).toBeVisible();

    const pdfDownloadPromise = reader.page.waitForEvent('download');
    await reader.page.getByRole('button', { name: 'Baixar PDF' }).click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/i);

    // 4. Cenário RDJ-08.3 (Cenário 6): quando a cota estoura, usa automaticamente o Plano B (fallback)
    drive.simulateAnonymousQuotaExceeded = true;
    await reader.page.reload();
    await expect(reader.page.getByTestId('public-drive-fallback-viewer')).toBeVisible({
      timeout: 15_000,
    });
    drive.simulateAnonymousQuotaExceeded = false;

    // 5. Cenário RDJ-08.4 (Cenários 2 e 3): editar o trabalho mostra "A versão publicada está desatualizada"
    // e atualizar mantém exatamente o mesmo link!
    await shareDialog.getByRole('button', { name: 'Fechar' }).click();

    // Altera o título do trabalho na barra lateral (Estrutura)
    const titleField = author.page.getByPlaceholder(/Ex: Desenvolvimento de/i).first();
    if (await titleField.isVisible().catch(() => false)) {
      await titleField.fill('TCC Revisado pela Banca Examinadora');
    } else {
      await author.page.locator('[contenteditable="true"]').first().click();
      await author.page.keyboard.type(' Texto adicional após publicar.');
    }

    await author.page.getByRole('button', { name: 'Compartilhar trabalho' }).click();
    await expect(shareDialog.getByText('A versão publicada está desatualizada')).toBeVisible({
      timeout: 10_000,
    });

    await shareDialog.getByRole('button', { name: 'Atualizar versão publicada' }).click();
    await expect(
      shareDialog.getByText(/Versão publicada atualizada! O link continua o mesmo/i),
    ).toBeVisible({ timeout: 45_000 });
    expect(await linkInput.inputValue()).toBe(publishedUrl);

    // 6. Cenário RDJ-08.4 (Cenário 4): excluir trabalho com link ativo pergunta se quer revogar também
    await shareDialog.getByRole('button', { name: 'Fechar' }).click();
    await goHome(author.page);

    const card = author.page
      .getByRole('listitem')
      .filter({ hasText: 'TCC Link Compartilhavel' })
      .first();
    await card.hover();
    await card.getByRole('button', { name: /Configurações de TCC Link Compartilhavel/i }).click();
    await author.page.getByRole('button', { name: 'Mover para a Lixeira' }).click();

    const revokeOnTrashDialog = author.page.getByRole('dialog', {
      name: 'Revogar o link de leitura também?',
    });
    await expect(revokeOnTrashDialog).toBeVisible();
    await revokeOnTrashDialog.getByRole('button', { name: 'Cancelar' }).click();

    // 7. Cenário RDJ-08.4 (Cenário 1) e RDJ-08.3 (Cenário 5): revogar link desativa leitura anônima
    await card.click();
    await author.page.getByRole('button', { name: 'Compartilhar trabalho' }).click();
    await shareDialog.getByRole('button', { name: 'Revogar link' }).click();
    await shareDialog.getByRole('button', { name: 'Confirmar revogação' }).click();
    await expect(shareDialog.getByText(/Link de leitura revogado/i)).toBeVisible();
    expect(drive.isFilePublic(publishedFileId)).toBe(false);

    await reader.page.goto(publishedUrl);
    await expect(
      reader.page.getByRole('heading', { name: 'Este trabalho não está mais disponível' }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(reader.page.getByRole('link', { name: /Conhecer o Redija/i })).toBeVisible();

    await author.context.close();
    await reader.context.close();
  });
});
