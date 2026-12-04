import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  dismissInstallBanner,
  isAppMarkedInstalled,
  isInstallBannerDismissed,
  isIosSafari,
  markAppInstalled,
  PWA_INSTALL_DISMISS_DAYS,
} from '@/core/pwa/pwaManager';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

const ROOT = resolve(__dirname, '../../../..');

describe('RDJ-04.1 — Web App Manifest, icons, install dismissal (30d), and iOS Safari detection', () => {
  it('provides a valid installable manifest.webmanifest with 192px, 512px, and maskable icons', () => {
    const manifestPath = resolve(ROOT, 'public/manifest.webmanifest');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      name: string;
      short_name: string;
      display: string;
      start_url: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };

    expect(manifest.name).toContain('Redija');
    expect(manifest.short_name).toBe('Redija');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.theme_color).toBe('#007a55');

    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);

    for (const icon of manifest.icons) {
      const iconFile = resolve(ROOT, 'public', icon.src.replace(/^\//, ''));
      expect(existsSync(iconFile)).toBe(true);
    }

    const indexHtml = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(indexHtml).toContain('rel="manifest"');
    expect(indexHtml).toContain('/manifest.webmanifest');
    expect(indexHtml).toContain('apple-touch-icon');
  });

  it('hides install banner for 30 days after dismissal and permanently after installation', () => {
    const storage = createMemoryStorage();
    const now = Date.UTC(2026, 4, 1);

    expect(isInstallBannerDismissed(now, storage)).toBe(false);
    dismissInstallBanner(now, storage);

    const day29 = now + (PWA_INSTALL_DISMISS_DAYS - 1) * 24 * 60 * 60 * 1000;
    const day31 = now + (PWA_INSTALL_DISMISS_DAYS + 1) * 24 * 60 * 60 * 1000;
    expect(isInstallBannerDismissed(day29, storage)).toBe(true);
    expect(isInstallBannerDismissed(day31, storage)).toBe(false);

    expect(isAppMarkedInstalled(storage)).toBe(false);
    markAppInstalled(storage);
    expect(isAppMarkedInstalled(storage)).toBe(true);
  });

  it('detects iOS Safari accurately without matching Chrome or Firefox on iOS', () => {
    expect(
      isIosSafari(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(true);
    expect(
      isIosSafari(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(false);
    expect(
      isIosSafari(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
      ),
    ).toBe(false);
  });
});

describe('RDJ-04.2 & RDJ-04.3 — Service Worker caching strategies & no-cache deploy headers', () => {
  it('configures sw.js with cache-first for .wasm/fonts, network-first for /docs, offline.html, and controlled SKIP_WAITING', () => {
    const sw = readFileSync(resolve(ROOT, 'public/sw.js'), 'utf8');
    expect(sw).toContain(".endsWith('.wasm')");
    expect(sw).toContain(".startsWith('/fonts/')");
    expect(sw).toContain('cacheFirst');
    expect(sw).toContain("'/docs'");
    expect(sw).toContain('networkFirst');
    expect(sw).toContain("'/offline.html'");
    expect(sw).toContain("event.data.type === 'SKIP_WAITING'");
    expect(existsSync(resolve(ROOT, 'public/offline.html'))).toBe(true);
  });

  it('serves sw.js and manifest.webmanifest with Cache-Control: no-cache in vercel.json and netlify.toml', () => {
    const vercel = readFileSync(resolve(ROOT, 'vercel.json'), 'utf8');
    const netlify = readFileSync(resolve(ROOT, 'netlify.toml'), 'utf8');

    expect(vercel).toContain('"/sw.js"');
    expect(vercel).toContain('"/manifest.webmanifest"');
    expect(vercel).toContain('"no-cache"');

    expect(netlify).toContain('for = "/sw.js"');
    expect(netlify).toContain('for = "/manifest.webmanifest"');
    expect(netlify).toContain('Cache-Control = "no-cache"');
  });
});
