import { test, expect } from '@playwright/test';

test.describe('Colaboração e Compartilhamento (RDJ-03)', () => {
  test('exibe tela de abertura compartilhada (/abrir) solicitando login quando desautenticado', async ({
    page,
  }) => {
    await page.goto('/abrir?file=drive_file_demo_123');
    await expect(page.getByRole('heading', { name: /Abrir trabalho compartilhado/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Entrar com Google/i })).toBeVisible();
  });

  test('exibe aviso claro quando /abrir é acessado sem parâmetro ?file=', async ({ page }) => {
    await page.goto('/abrir');
    await expect(page.getByRole('heading', { name: /Link de compartilhamento incompleto/i })).toBeVisible();
  });
});
