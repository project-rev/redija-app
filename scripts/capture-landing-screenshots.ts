/**
 * Script Playwright reprodutível para capturar as imagens reais da landing page
 * do RedijaApp com `deviceScaleFactor: 2` (Retina/HiDPI).
 *
 * Uso:
 *   node scripts/capture-landing-screenshots.ts
 *
 * O script inicia automaticamente o servidor local (`npm run dev` na porta 3000)
 * caso ainda não esteja rodando, carrega projetos acadêmicos realistas sem banners
 * ou erros visuais e atualiza os 14 PNGs em `public/images/`.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { chromium, type Page } from '@playwright/test';

const BASE_URL = 'http://localhost:3000';
const PUBLIC_IMAGES = path.resolve(process.cwd(), 'public', 'images');
const LINTERS_DIR = path.join(PUBLIC_IMAGES, 'linters');
const HIGHLIGHTS_DIR = path.join(PUBLIC_IMAGES, 'highlights');

async function isServerUp(url: string): Promise<boolean> {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureDevServer(): Promise<ChildProcess | null> {
  if (await isServerUp(BASE_URL)) {
    console.log(`[screenshots] Reutilizando servidor em ${BASE_URL}`);
    return null;
  }

  console.log(`[screenshots] Iniciando Vite dev server em ${BASE_URL}...`);
  const cmd = process.platform === 'win32' ? 'cmd.exe' : 'npm';
  const args = process.platform === 'win32' ? ['/c', 'npm', 'run', 'dev'] : ['run', 'dev'];
  const child = spawn(cmd, args, {
    cwd: process.cwd(),
    stdio: 'ignore',
    windowsHide: true,
  });

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await isServerUp(BASE_URL)) {
      console.log('[screenshots] Servidor pronto.');
      return child;
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  child.kill();
  throw new Error(`Timeout aguardando servidor em ${BASE_URL}`);
}

async function setTheme(page: Page, mode: 'light' | 'dark') {
  const isDark = mode === 'dark';
  await page.evaluate((dark) => {
    localStorage.setItem('redija:darkMode', dark ? '1' : '0');
    document.documentElement.classList.toggle('dark', dark);
  }, isDark);
  // Aguarda transição de cores / renderização estabilizar
  await page.waitForTimeout(350);
}

async function dismissBannersAndModals(page: Page) {
  // Dispensa aviso de backup se visível
  const dismissBackup = page.getByRole('button', { name: /Lembrar mais tarde/i });
  if (await dismissBackup.isVisible().catch(() => false)) {
    await dismissBackup.click();
    await page.waitForTimeout(150);
  }
  // Dispensa toast beta se visível
  const dismissBeta = page.getByRole('button', { name: /Fechar aviso beta|Entendi/i });
  if (await dismissBeta.isVisible().catch(() => false)) {
    await dismissBeta.click();
    await page.waitForTimeout(150);
  }
}

async function enterGuestModeAndDismiss(page: Page) {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  const guestBtn = page.getByRole('button', { name: /Experimentar como Convidado/i });
  if (await guestBtn.isVisible().catch(() => false)) {
    await guestBtn.click();
  }
  await page.getByRole('tablist', { name: 'Filtrar trabalhos' }).waitFor({ timeout: 20_000 });
  await dismissBannersAndModals(page);
}

async function goHomeIfInEditor(page: Page) {
  const backBtn = page.getByRole('button', { name: 'Voltar para Meus trabalhos' });
  if (await backBtn.isVisible().catch(() => false)) {
    await backBtn.click();
    await page.getByRole('tablist', { name: 'Filtrar trabalhos' }).waitFor({ timeout: 15_000 });
  }
}

async function openAllModelsPanel(page: Page) {
  await goHomeIfInEditor(page);
  const heading = page.getByRole('heading', { name: 'Todos os modelos' });
  if (!(await heading.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Ver todos os modelos' }).click();
    await heading.waitFor({ timeout: 10_000 });
  }
}

async function createTemplateProject(page: Page, name: string, templateButtonPattern: RegExp) {
  await openAllModelsPanel(page);
  const nameInput = page.getByPlaceholder(/Ex: TCC Engenharia/i);
  await nameInput.fill(name);
  const panel = page.getByRole('region', { name: 'Todos os modelos' });
  await panel.getByRole('button', { name: templateButtonPattern }).first().click();
  await page.getByRole('button', { name: 'Voltar para Meus trabalhos' }).waitFor({ timeout: 15_000 });
  await dismissBannersAndModals(page);
}

async function createUniverseProject(page: Page, name: string) {
  await goHomeIfInEditor(page);
  await page.getByRole('button', { name: 'Buscar novos modelos' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ timeout: 10_000 });

  // Clica na primeira sugestão popular do Typst Universe (ex.: charged-ieee)
  const popularGroup = dialog.getByRole('group', { name: 'Modelos populares' });
  await popularGroup.locator('button').first().click();
  await page.waitForTimeout(200);

  const addButton = dialog.getByRole('button', { name: /Adicionar modelo/i });
  await addButton.click();
  await dialog.waitFor({ state: 'hidden', timeout: 15_000 });

  // Cria o trabalho a partir do modelo recém-adicionado em "Seus modelos"
  const nameInput = page.getByPlaceholder(/Ex: TCC Engenharia/i);
  if (await nameInput.isVisible().catch(() => false)) {
    await nameInput.fill(name);
  }
  const panel = page.getByRole('region', { name: 'Todos os modelos' });
  const newBadgeButton = panel.locator('button').filter({ hasText: 'Novo' }).first();
  await newBadgeButton.click();
  await page.getByRole('button', { name: 'Voltar para Meus trabalhos' }).waitFor({ timeout: 15_000 });
  await dismissBannersAndModals(page);
}

async function waitForPdfRendered(page: Page) {
  // Aguarda pelo menos um canvas renderizado na prévia do PDF
  await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(1200);
}

/**
 * Captura um recorte focado do painel lateral (cabeçalho da estrutura + seção do Verificador)
 * preservando a largura exata (~389px → 778px @2x) usada na seção LandingLinters.
 */
async function captureLinterPanel(page: Page, outputPath: string) {
  const aside = page.locator('aside[aria-label="Estrutura do documento"]');
  await aside.waitFor({ state: 'visible', timeout: 15_000 });

  // Oculta temporariamente as seções intermediárias (Capa, Resumo, Referências, Pós-textuais)
  // dentro do fieldset da sidebar para exibir o cabeçalho da norma diretamente acima do Verificador,
  // exatamente como nos recortes da seção LandingLinters.
  const clipRect = await page.evaluate(() => {
    const asideEl = document.querySelector<HTMLElement>('aside[aria-label="Estrutura do documento"]');
    if (!asideEl) return null;
    asideEl.style.width = '389px';
    asideEl.scrollTop = 0;

    const fieldset = asideEl.querySelector<HTMLElement>('fieldset');
    const hiddenNodes: HTMLElement[] = [];
    if (fieldset) {
      const children = Array.from(fieldset.children) as HTMLElement[];
      // O último filho do fieldset é o SidebarLinterSection
      for (let i = 0; i < children.length - 1; i++) {
        const el = children[i];
        if (el.style.display !== 'none') {
          el.dataset.prevDisplay = el.style.display;
          el.style.display = 'none';
          hiddenNodes.push(el);
        }
      }
    }

    // Força layout e mede a altura combinada do cabeçalho sticky + linter section
    const asideRect = asideEl.getBoundingClientRect();
    const linterEl = fieldset?.lastElementChild as HTMLElement | null;
    const linterRect = linterEl?.getBoundingClientRect();
    if (!linterRect) return null;

    const height = Math.ceil(linterRect.bottom - asideRect.top + 8);
    return {
      x: Math.floor(asideRect.left),
      y: Math.floor(asideRect.top),
      width: Math.floor(asideRect.width),
      height: Math.min(height, 560),
    };
  });

  await page.waitForTimeout(200);

  if (!clipRect) {
    throw new Error(`Não foi possível medir o painel lateral para ${outputPath}`);
  }

  await page.screenshot({
    path: outputPath,
    clip: clipRect,
  });

  // Restaura seções ocultas
  await page.evaluate(() => {
    const asideEl = document.querySelector<HTMLElement>('aside[aria-label="Estrutura do documento"]');
    if (!asideEl) return;
    const fieldset = asideEl.querySelector<HTMLElement>('fieldset');
    if (fieldset) {
      for (const el of Array.from(fieldset.children) as HTMLElement[]) {
        if ('prevDisplay' in el.dataset) {
          el.style.display = el.dataset.prevDisplay ?? '';
          delete el.dataset.prevDisplay;
        }
      }
    }
  });
}

async function main() {
  await fs.mkdir(LINTERS_DIR, { recursive: true });
  await fs.mkdir(HIGHLIGHTS_DIR, { recursive: true });
  const devServer = await ensureDevServer();

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 780 },
      deviceScaleFactor: 2,
      locale: 'pt-BR',
    });
    const page = await context.newPage();

    // 1. Entra em modo convidado e dispensa banners
    await enterGuestModeAndDismiss(page);

    // 2. Cria projeto TCC ABNT realista e captura Workspace Real (Light + Dark)
    console.log('[screenshots] Capturando workspace-real (light & dark)...');
    await createTemplateProject(
      page,
      'Monografia TCC — NBR 14724',
      /Trabalho de Conclusão de Curso|TCC/i,
    );
    // Preenche nomes acadêmicos realistas (sem placeholders genéricos na capa do PDF)
    const authorInput = page.getByLabel('Nome do Autor');
    if (await authorInput.isVisible().catch(() => false)) {
      await authorInput.fill('Mariana Almeida Costa');
    }
    const advisorInput = page.getByLabel(/Orientador/i).first();
    if (await advisorInput.isVisible().catch(() => false)) {
      await advisorInput.fill('Prof. Dr. Roberto Mendes');
      await advisorInput.blur();
    }
    await waitForPdfRendered(page);

    await setTheme(page, 'light');
    await page.screenshot({ path: path.join(PUBLIC_IMAGES, 'workspace-real-light.png') });

    await setTheme(page, 'dark');
    await page.screenshot({ path: path.join(PUBLIC_IMAGES, 'workspace-real-dark.png') });

    // 2.1. Highlight: Modal "Verificar antes de entregar" (Light + Dark)
    console.log('[screenshots] Capturando highlight readiness-modal...');
    await setTheme(page, 'light');
    await page.getByRole('button', { name: 'Verificar antes de entregar' }).first().click();
    const readinessDialog = page.getByRole('dialog', { name: /Verificar antes de entregar/i });
    await readinessDialog.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(300);
    const readinessCard = readinessDialog.locator('> div').first();
    await readinessCard.screenshot({ path: path.join(HIGHLIGHTS_DIR, 'readiness-modal-light.png') });
    await setTheme(page, 'dark');
    await readinessCard.screenshot({ path: path.join(HIGHLIGHTS_DIR, 'readiness-modal-dark.png') });
    await page.keyboard.press('Escape');
    await readinessDialog.waitFor({ state: 'hidden', timeout: 10_000 });

    // 2.2. Highlight: Slides de Defesa gerados em 1 clique a partir do TCC (Light + Dark)
    console.log('[screenshots] Capturando highlight defense-slides...');
    await setTheme(page, 'light');
    await page.getByRole('tab', { name: /Defesa/i }).first().click();
    const generateSlidesBtn = page.getByRole('button', { name: /Gerar slides a partir do trabalho/i });
    if (await generateSlidesBtn.isVisible().catch(() => false)) {
      await generateSlidesBtn.click();
      await page.waitForTimeout(800);
    }
    await waitForPdfRendered(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(HIGHLIGHTS_DIR, 'defense-slides-light.png') });
    await setTheme(page, 'dark');
    await page.screenshot({ path: path.join(HIGHLIGHTS_DIR, 'defense-slides-dark.png') });

    // Volta para a aba Trabalho antes dos recortes de linter
    await setTheme(page, 'light');
    await page.getByRole('tab', { name: /Trabalho/i }).first().click();
    await page.waitForTimeout(300);

    // 3. Linter ABNT (Light + Dark)
    console.log('[screenshots] Capturando linter-abnt...');
    await setTheme(page, 'light');
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-abnt-light.png'));
    await setTheme(page, 'dark');
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-abnt-dark.png'));

    // 4. Linter ABNT Modificado (personaliza campos na barra lateral para ativar ABNT Modificado)
    console.log('[screenshots] Capturando linter-abnt-modified...');
    await setTheme(page, 'light');
    await page.getByRole('button', { name: /Personalizar Campos/i }).click();
    const fieldsDialog = page.getByRole('dialog');
    await fieldsDialog.waitFor({ timeout: 10_000 });
    await fieldsDialog.locator('input[type="checkbox"]').first().click();
    await fieldsDialog.getByRole('button', { name: /Salvar/i }).click();
    await fieldsDialog.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.waitForTimeout(400);

    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-abnt-modified-light.png'));
    await setTheme(page, 'dark');
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-abnt-modified-dark.png'));

    // 5. Linter SBC (Light + Dark)
    console.log('[screenshots] Capturando linter-sbc...');
    await setTheme(page, 'light');
    await createTemplateProject(page, 'Artigo SBC — Sistemas Distribuídos', /Artigo SBC/i);
    await page.waitForTimeout(500);
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-sbc-light.png'));
    await setTheme(page, 'dark');
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-sbc-dark.png'));

    // 6. Linter IEEE (Light + Dark)
    console.log('[screenshots] Capturando linter-ieee...');
    await setTheme(page, 'light');
    await createTemplateProject(page, 'IEEE Conference Paper', /IEEE/i);
    await page.waitForTimeout(500);
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-ieee-light.png'));
    await setTheme(page, 'dark');
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-ieee-dark.png'));

    // 7. Linter Pôster A0/A1 (Light + Dark)
    console.log('[screenshots] Capturando linter-poster...');
    await setTheme(page, 'light');
    await createTemplateProject(page, 'Pôster Científico A0', /Pôster/i);
    await page.waitForTimeout(500);
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-poster-light.png'));
    await setTheme(page, 'dark');
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-poster-dark.png'));

    // 8. Linter Typst Universe (Light + Dark)
    console.log('[screenshots] Capturando linter-universe...');
    await setTheme(page, 'light');
    await createUniverseProject(page, 'Artigo Typst Universe');
    await page.waitForTimeout(500);
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-universe-light.png'));
    await setTheme(page, 'dark');
    await captureLinterPanel(page, path.join(LINTERS_DIR, 'linter-universe-dark.png'));

    console.log('[screenshots] Todas as 18 imagens foram geradas com sucesso!');
  } finally {
    await browser.close();
    if (devServer) {
      devServer.kill();
    }
  }
}

main().catch((err) => {
  console.error('[screenshots] Erro:', err);
  process.exit(1);
});
