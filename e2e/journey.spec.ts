import { test, expect } from '@playwright/test';
import { createProject } from './helpers';
import { FakeDrive, routeUniversePackages } from './fakeDrive';

function generateWordsText(count: number): string {
  return Array.from({ length: count }, (_, idx) => `termo${idx + 1}`).join(' ');
}

test.describe('Épico 11 (RDJ-11) — Jornada do TCC, conquistas, sequência e privacidade', () => {
  test('exibe estado inicial em projeto novo, desbloqueia conquista sem tirar foco do editor, gera cartão 1:1/9:16 e permite desligar/religar gamificação', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('redija:beta_notice_dismissed', 'true');
      localStorage.setItem('redija:backup_notice_dismissed', 'true');
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: /Experimentar como Convidado/i })
      .first()
      .click();

    // 1. Cria um documento em branco novo e confere estado inicial de "Minha Jornada" (RDJ-11.4 Cenário 2)
    await createProject(page, 'TCC Jornada Privada', /Criar Em branco/i);
    await page.getByRole('button', { name: 'Menu do perfil local' }).click();
    await page.getByTestId('header-journey-button').click();

    const journeyDialog = page.getByRole('dialog', { name: 'Minha Jornada' });
    await expect(journeyDialog).toBeVisible();
    await expect(journeyDialog.getByTestId('journey-initial-empty-state')).toBeVisible();

    // Confere aba de conquistas: conquistas futuras (nota 100 checklist / defesa pronta) não aparecem (RDJ-11.1 Cenário 4)
    await journeyDialog.getByRole('tab', { name: /Conquistas/i }).click();
    await expect(journeyDialog.getByText('Mil palavras', { exact: true })).toBeVisible();
    await expect(journeyDialog.getByText('Nota 100 no checklist')).toHaveCount(0);
    await expect(journeyDialog.getByText('Defesa pronta')).toHaveCount(0);
    await journeyDialog.getByRole('button', { name: 'Fechar Minha Jornada' }).click();

    // 2. Escreve > 1.000 palavras no editor: desbloqueia "Mil palavras" sem roubar o foco e ativa sequência de 1 dia
    const firstParagraph = page.locator('.ProseMirror').first();
    await firstParagraph.click();
    await firstParagraph.fill(generateWordsText(1005));

    await expect(page.getByText('Conquista desbloqueada: Mil palavras')).toBeVisible();
    // Foco continua no editor
    await expect(firstParagraph).toBeFocused();

    // 3. Abre Minha Jornada pelo menu do perfil -> confere contador de sequência 1d e compartilha cartão (RDJ-11.3)
    await page.getByRole('button', { name: 'Menu do perfil local' }).click();
    await expect(page.getByTestId('header-streak-counter')).toHaveText('1d');
    await page.getByTestId('header-journey-button').click();
    await expect(journeyDialog.getByTestId('journey-initial-empty-state')).toHaveCount(0);
    await expect(journeyDialog.getByTestId('journey-current-streak')).toContainText('1 dia');

    await journeyDialog.getByRole('tab', { name: /Conquistas/i }).click();
    await journeyDialog
      .getByTestId('achievement-unlocked-words_1k')
      .getByRole('button', { name: /Compartilhar conquista Mil palavras/i })
      .click();

    const cardDialog = page.getByRole('dialog', { name: 'Compartilhar conquista' });
    await expect(cardDialog).toBeVisible();
    await expect(cardDialog.getByTestId('achievement-card-preview')).toHaveAttribute(
      'data-format',
      '1080x1080',
    );
    // Título do trabalho NÃO aparece enquanto "Mostrar o título do trabalho" estiver desmarcado
    const summary = cardDialog.getByTestId('achievement-card-accessible-summary');
    await expect(summary).not.toContainText('TCC Jornada Privada');
    await expect(summary).toContainText('Feito com Redija');

    // Marca "Mostrar o título do trabalho" e alterna para 9:16
    await cardDialog.getByRole('checkbox', { name: /Mostrar o título do trabalho/i }).check();
    await expect(summary).toContainText('TCC Jornada Privada');
    await cardDialog.getByRole('button', { name: '9:16 (1080×1920)' }).click();
    await expect(cardDialog.getByTestId('achievement-card-preview')).toHaveAttribute(
      'data-format',
      '1080x1920',
    );

    // Confirma download PNG quando Web Share não está disponível (Cenário 3)
    const downloadPromise = page.waitForEvent('download');
    await cardDialog.getByRole('button', { name: /Baixar imagem PNG/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('redija-mil-palavras-stories-9x16.png');

    await cardDialog.getByRole('button', { name: 'Fechar prévia do cartão' }).click();
    await journeyDialog.getByRole('button', { name: 'Fechar Minha Jornada' }).click();

    // 4. Desliga gamificação em Configurações da Conta e valida que indicadores somem;
    //    desbloqueia nova conquista silenciosamente e religa sem enxurrada de notificações (RDJ-11.5)
    await page.getByRole('button', { name: 'Menu do perfil local' }).click();
    await page.getByRole('button', { name: 'Configurações da Conta' }).click();

    const settingsDialog = page.getByRole('dialog', { name: 'Configurações da Conta' });
    const toggle = settingsDialog.getByRole('switch', {
      name: 'Mostrar conquistas e sequência',
    });
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await settingsDialog.getByRole('button', { name: 'Fechar', exact: true }).click();

    await expect(page.getByTestId('header-journey-button')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-goals-streak-panel')).toHaveCount(0);

    // Cadastra 1ª referência com gamificação desligada -> não exibe toast de conquista
    await page.locator('button[title*="Adicionar Referência"]').click();
    const refModal = page.getByRole('dialog');
    await refModal.getByPlaceholder('SOBRENOME, Nome').fill('PEREIRA, Ana');
    await refModal
      .getByPlaceholder('Título principal da publicação')
      .fill('Escrita Científica Consistente');
    await refModal.getByRole('button', { name: /Salvar Referência/i }).click();
    await expect(page.getByText('Conquista desbloqueada: Primeira referência')).toHaveCount(0);

    // Religa gamificação -> conquista "Primeira referência" está registrada sem disparar toast atrasado
    await page.getByRole('button', { name: 'Menu do perfil local' }).click();
    await page.getByRole('button', { name: 'Configurações da Conta' }).click();
    await settingsDialog.getByRole('switch', { name: 'Mostrar conquistas e sequência' }).check();
    await settingsDialog.getByRole('button', { name: 'Fechar', exact: true }).click();

    await expect(page.getByText('Conquista desbloqueada: Primeira referência')).toHaveCount(0);
    await page.getByRole('button', { name: 'Menu do perfil local' }).click();
    await page.getByTestId('header-journey-button').click();
    await journeyDialog.getByRole('tab', { name: /Conquistas/i }).click();
    await expect(journeyDialog.getByTestId('achievement-unlocked-first_reference')).toBeVisible();
  });

  test('sincroniza a sequência de dias escrevendo entre dois aparelhos pelo Google Drive', async ({
    browser,
  }) => {
    const drive = new FakeDrive();
    const profile = {
      id: 'e2e_journey_user',
      email: 'estudante.jornada@gmail.com',
      name: 'Estudante Jornada',
      picture: '',
    };

    const ctxA = await browser.newContext();
    await drive.attach(ctxA, 'A');
    await routeUniversePackages(ctxA);
    await ctxA.route('**/api/auth/google/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: 'e2e_access_token',
          expiresIn: 3600,
          user: profile,
        }),
      }),
    );
    await ctxA.addInitScript(
      ({ acc }) => {
        localStorage.setItem('redija:beta_notice_dismissed', 'true');
        localStorage.setItem('redija:userProfile', JSON.stringify(acc));
      },
      { acc: profile },
    );

    const pageA = await ctxA.newPage();
    await pageA.goto('/');
    await createProject(pageA, 'Projeto Aparelho A', /Criar Em branco/i);
    const editorA = pageA.locator('.ProseMirror').first();
    await editorA.click();
    await editorA.fill(generateWordsText(60));

    await pageA.getByRole('button', { name: 'Menu da conta de Estudante Jornada' }).click();
    await expect(pageA.getByTestId('header-streak-counter')).toHaveText('1d');
    await expect.poll(() => drive.journeyState() !== null, { timeout: 15_000 }).toBe(true);

    // Aparelho B conecta na mesma conta e recebe a mesma sequência ativa (1d)
    const ctxB = await browser.newContext();
    await drive.attach(ctxB, 'B');
    await routeUniversePackages(ctxB);
    await ctxB.route('**/api/auth/google/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: 'e2e_access_token',
          expiresIn: 3600,
          user: profile,
        }),
      }),
    );
    await ctxB.addInitScript(
      ({ acc }) => {
        localStorage.setItem('redija:beta_notice_dismissed', 'true');
        localStorage.setItem('redija:userProfile', JSON.stringify(acc));
      },
      { acc: profile },
    );

    const pageB = await ctxB.newPage();
    await pageB.goto('/');
    await pageB.getByRole('button', { name: 'Menu da conta de Estudante Jornada' }).click();
    await expect(pageB.getByTestId('header-streak-counter')).toHaveText('1d', {
      timeout: 15_000,
    });

    await ctxA.close();
    await ctxB.close();
  });
});
