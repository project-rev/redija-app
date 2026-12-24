import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  clearDriveAssetsCacheForTests,
  downloadDriveAssetBlob,
  ensureDriveAssetsUploaded,
  resolveDriveAssetMode,
} from '../driveAssetsService';
import type { PublicReadingLink } from '@/types/document';

describe('driveAssetsService (Marco 6B)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearDriveAssetsCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('resolveDriveAssetMode mantém inline para compartilhado, link público ou exportação', () => {
    expect(resolveDriveAssetMode({})).toBe('externalized');
    expect(resolveDriveAssetMode({}, { forceInline: true })).toBe('inline');
    expect(resolveDriveAssetMode({ isSharedWithMe: true })).toBe('inline');
    expect(resolveDriveAssetMode({ sharedBy: { email: 'colega@usp.br' } })).toBe('inline');
    const mockPublicLink: PublicReadingLink = {
      slug: 'slug-1',
      viewUrl: 'https://dev.redija.com.br/p/slug-1',
      driveFileId: 'f1',
      pdfFileId: 'pdf-1',
      allowRedijaDownload: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      publishedAt: '2026-01-01T00:00:00.000Z',
    };
    expect(
      resolveDriveAssetMode({
        publicLink: mockPublicLink,
      }),
    ).toBe('inline');
  });

  it('reutiliza referência existente sem chamar fetch e faz upload idempotente de novos hashes', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/files?q=') && url.includes('RedijaApp')) {
        return new Response(JSON.stringify({ files: [{ id: 'root-folder' }] }), { status: 200 });
      }
      if (url.includes('/files?q=') && url.includes('_assets')) {
        return new Response(JSON.stringify({ files: [{ id: 'assets-folder' }] }), { status: 200 });
      }
      if (url.includes('/files?q=') && url.includes('appProperties')) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.includes('/upload/drive/v3/files') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ id: 'uploaded-blob-id', mimeType: 'image/png', size: '12' }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const existingRef = { driveFileId: 'already-id', mime: 'image/png', byteSize: 50 };
    const newBlob = new Blob(['fake-png'], { type: 'image/png' });

    const refs = await ensureDriveAssetsUploaded(
      'token-xyz',
      {
        'redija-asset:existing': new Blob(['old'], { type: 'image/png' }),
        'redija-asset:new1': newBlob,
      },
      { 'redija-asset:existing': existingRef },
    );

    expect(refs['redija-asset:existing']).toEqual(existingRef);
    expect(refs['redija-asset:new1']).toEqual({
      driveFileId: 'uploaded-blob-id',
      mime: 'image/png',
      byteSize: 12,
    });
  });

  it('downloadDriveAssetBlob baixa o Blob autenticado', async () => {
    const expected = new Blob(['bytes'], { type: 'image/jpeg' });
    globalThis.fetch = vi.fn(async () => new Response(expected, { status: 200 })) as typeof fetch;

    const blob = await downloadDriveAssetBlob('token-xyz', 'asset-123');
    expect(blob.size).toBe(expected.size);
  });
});
