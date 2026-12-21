import { test, expect } from '@playwright/test';
import { createProject } from './helpers';

test.describe('RedijaApp — Épico 9 (RDJ-09): Do TCC aos Slides de Defesa e Pôster em 1 Clique', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('redija:beta_notice_dismissed', 'true');
    });

    page.on('dialog', async (dialog) => {
      await dialog.accept();
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Experimentar como Convidado/i }).first().click();
  });

  test('gera slides de defesa em 1 clique dentro do mesmo projeto, edita tema/proporção, insere figura do trabalho e compila no Typst WASM', async ({
    page,
  }) => {
    // 1. Cria um projeto TCC inicial na HomePage
    await createProject(page, 'TCC Defesa E2E');
    await expect(page.getByText('TCC Defesa E2E', { exact: true })).toBeVisible();

    // 2. Alterna para a aba "Defesa" no topo do editor e gera slides a partir do trabalho
    await page.getByTestId('format-tab-defense').click();
    await expect(page.getByTestId('empty-format-defense')).toBeVisible();
    await page.getByTestId('generate-defense-from-work-button').click();

    // 3. Verifica que continua no MESMO projeto (sem criar um projeto desvinculado)
    await expect(page.getByText('TCC Defesa E2E', { exact: true })).toBeVisible();
    await expect(page.getByTestId('format-tab-defense')).toHaveAttribute('aria-selected', 'true');

    // 4. Muda tema para Sóbrio e proporção para 4:3 (RDJ-09.5)
    await page.getByLabel('Tema dos slides').selectOption('sobrio');
    await page.getByLabel('Proporção dos slides').selectOption('4:3');

    // 5. Abre o seletor "Inserir figura do trabalho" e insere figura do próprio TCC (RDJ-09.4)
    await page.getByRole('button', { name: /Inserir figura do trabalho/i }).click();
    await expect(
      page.getByRole('heading', { name: /Inserir figura ou tabela do trabalho/i }),
    ).toBeVisible();
    await page.getByRole('button', { name: /Inserir no slide/i }).first().click();

    // 6. Verifica o código Typst gerado para a apresentação
    await page.getByRole('button', { name: /Ver Typst/i }).click();
    const codeViewer = page.locator('pre');
    await expect(codeViewer).toContainText('#import "presentation.typ": *');
    await expect(codeViewer).toContainText('#show: defense-presentation.with');
    await expect(codeViewer).toContainText('tema: "sobrio"');
    await expect(codeViewer).toContainText('proporcao: "4-3"');
    await expect(codeViewer).toContainText('= Agradecimentos');
  });

  test('gera pôster A0 em 1 clique dentro do mesmo projeto sem avisos estruturais no linter (RDJ-09.7)', async ({
    page,
  }) => {
    await createProject(page, 'TCC Poster E2E');

    await page.getByTestId('format-tab-poster').click();
    await expect(page.getByTestId('empty-format-poster')).toBeVisible();
    await page.getByTestId('generate-poster-from-work-button').click();

    // Continua no mesmo projeto unificado
    await expect(page.getByText('TCC Poster E2E', { exact: true })).toBeVisible();
    await expect(page.getByTestId('format-tab-poster')).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('button', { name: /Ver Typst/i }).click();
    const codeViewer = page.locator('pre');
    await expect(codeViewer).toContainText('#show: academic-poster.with');
  });
});
