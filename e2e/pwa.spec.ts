import { expect, test } from '@playwright/test';
import { createProject } from './helpers';

async function enterGuestEditor(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    localStorage.setItem('redija:beta_notice_dismissed', 'true');
  });
  await page.goto('/');
  const guestBtn = page.getByRole('button', { name: /Experimentar como Convidado/i }).first();
  if (await guestBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
    await guestBtn.click();
  }
  await createProject(page, 'Projeto PWA E2E', /Em branco|Documento em Branco/i);
  await expect(page.getByRole('region', { name: 'Editor de texto' })).toBeVisible({
    timeout: 10_000,
  });
}

test.describe('Épico 4 — App Instalável e Offline (PWA)', () => {
  test('serve manifest.webmanifest e offline.html válidos', async ({ request }) => {
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.ok()).toBe(true);
    const manifest = (await manifestRes.json()) as { short_name: string; display: string };
    expect(manifest.short_name).toBe('Redija');
    expect(manifest.display).toBe('standalone');

    const offlineRes = await request.get('/offline.html');
    expect(offlineRes.ok()).toBe(true);
    const offlineHtml = await offlineRes.text();
    expect(offlineHtml).toContain('Conecte-se à internet para o primeiro acesso');
  });

  test('exibe banner "Instalar o Redija", dispensa por 30 dias e exibe aviso de "Nova versão disponível"', async ({
    page,
  }) => {
    await enterGuestEditor(page);

    // Simula evento beforeinstallprompt do navegador (RDJ-04.1)
    await page.evaluate(() => {
      const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
      };
      ev.prompt = async () => {};
      ev.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
      window.dispatchEvent(ev);
    });

    const installBanner = page.getByTestId('pwa-install-banner');
    await expect(installBanner).toBeVisible();
    await installBanner.getByRole('button', { name: 'Agora não' }).click();
    await expect(installBanner).not.toBeVisible();

    const dismissedUntil = await page.evaluate(() =>
      Number(localStorage.getItem('redija:pwa_install_dismissed_until') || '0'),
    );
    expect(dismissedUntil).toBeGreaterThan(Date.now() + 25 * 24 * 60 * 60 * 1000);

    // Simula aviso de nova versão do Service Worker (RDJ-04.3)
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('redija:sw-update-available', { detail: {} }));
    });
    const updateBanner = page.getByTestId('pwa-update-banner');
    await expect(updateBanner).toBeVisible();
    await expect(updateBanner.getByText('Nova versão disponível')).toBeVisible();
    await expect(updateBanner.getByRole('button', { name: 'Recarregar' })).toBeVisible();
    await updateBanner.getByRole('button', { name: 'Depois' }).click();
    await expect(updateBanner).not.toBeVisible();
  });

  test('exibe indicador "Offline", desabilita ações online-only e restaura ao reconectar (RDJ-04.4)', async ({
    page,
    context,
  }) => {
    await enterGuestEditor(page);

    // Simula queda de conexão
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    await expect(page.getByTestId('header-offline-badge')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Compartilhar trabalho/i }),
    ).toBeDisabled();

    // Reconecta e verifica que o indicador some e as ações voltam
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect(page.getByTestId('header-offline-badge')).not.toBeVisible();
    await expect(
      page.getByRole('button', { name: /Compartilhar trabalho/i }),
    ).toBeEnabled();
  });
});
