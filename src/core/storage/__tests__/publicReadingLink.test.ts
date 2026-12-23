import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createProjectFromTemplate } from '../projectTemplates';
import { normalizeProject } from '../schemaNormalizer';
import { duplicateProject, saveProject } from '../db';
import {
  buildPublicReadingUrl,
  classifyPublicDriveError,
  cleanPublishedTitle,
  computePublishableContentHash,
  fetchPublicReadingWork,
  fetchPublicRedijaBlob,
  isPublishedVersionOutdated,
  isValidPublicFileId,
  publishProjectReadingLink,
  revokeProjectReadingLink,
  truncateUtf8Bytes,
} from '../publicReadingLink';

describe('Épico 8 (RDJ-08) — Serviço de Link Público de Leitura', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('valida IDs públicos e monta a URL /ler/<id>', () => {
    expect(isValidPublicFileId('1AbCdEfGhIjKlMnOpQr_123-456')).toBe(true);
    expect(isValidPublicFileId('')).toBe(false);
    expect(isValidPublicFileId('../etc/passwd')).toBe(false);
    expect(buildPublicReadingUrl('file_123', 'https://app.redija.com.br/')).toBe(
      'https://app.redija.com.br/ler/file_123',
    );
  });

  it('respeita o limite de bytes UTF-8 para properties da Google Drive API', () => {
    const longPortugueseTitle =
      'Análise Comparativa de Algoritmos Distribuídos em Sistemas Críticos de Missão Espacial Acadêmica';
    const truncated = truncateUtf8Bytes(longPortugueseTitle, 64);
    expect(new TextEncoder().encode(truncated).byteLength).toBeLessThanOrEqual(64);
    expect(truncated.endsWith('…')).toBe(true);
  });

  it('detecta quando a versão publicada fica desatualizada após edições (RDJ-08.4)', () => {
    const project = createProjectFromTemplate('tcc', 'Meu TCC');
    project.driveFileId = 'drive_main_1';

    expect(isPublishedVersionOutdated(project)).toBe(false);

    project.publicLink = {
      pdfFileId: 'pub_pdf_1',
      allowRedijaDownload: false,
      publishedAt: new Date().toISOString(),
      publishedContentSignature: computePublishableContentHash(project),
    };

    expect(isPublishedVersionOutdated(project)).toBe(false);

    // Editar título ou blocos torna a versão publicada desatualizada
    project.metadata = { ...project.metadata, title: 'Novo Título Revisado pela Banca' };
    expect(isPublishedVersionOutdated(project)).toBe(true);
  });

  it('preserva publicLink na normalização, mas remove ao duplicar um projeto', async () => {
    const project = createProjectFromTemplate('artigo', 'Artigo Original');
    project.publicLink = {
      pdfFileId: 'pub_pdf_artigo',
      permissionId: 'anyoneWithLink',
      allowRedijaDownload: true,
      redijaFileId: 'pub_redija_artigo',
      publishedAt: '2026-11-30T20:00:00.000Z',
      publishedContentSignature: computePublishableContentHash(project),
    };

    const normalized = normalizeProject(project);
    expect(normalized.publicLink).toEqual(project.publicLink);

    await saveProject(project, false);
    const copy = await duplicateProject(project.id);
    expect(copy).toBeDefined();
    expect(copy?.publicLink).toBeUndefined();
  });

  it('publica o PDF com permissão anyone:reader e atualiza mantendo exatamente o mesmo link', async () => {
    const project = createProjectFromTemplate('tcc', 'TCC Engenharia');
    project.driveFileId = 'drive_main_tcc';
    project.metadata.title = 'Automação Tipográfica Científica';
    project.metadata.author = 'Maria Silva';

    const calls: { method: string; url: string }[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      calls.push({ method, url });

      // Busca de pastas / arquivos existentes
      if (method === 'GET' && url.includes('/drive/v3/files?')) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      // Criação de pasta
      if (method === 'POST' && url.includes('/drive/v3/files?fields=id')) {
        return new Response(JSON.stringify({ id: 'folder_1' }), { status: 200 });
      }
      // Criação multipart do PDF publicado
      if (method === 'POST' && url.includes('/upload/drive/v3/files')) {
        return new Response(JSON.stringify({ id: 'pub_pdf_fixed_id' }), { status: 200 });
      }
      // Atualização de metadados ou mídia do PDF existente
      if (method === 'PATCH' && url.includes('pub_pdf_fixed_id')) {
        return new Response(JSON.stringify({ id: 'pub_pdf_fixed_id' }), { status: 200 });
      }
      // Criação de permissão pública anyone:reader
      if (method === 'POST' && url.includes('/permissions')) {
        return new Response(JSON.stringify({ id: 'anyoneWithLink' }), { status: 200 });
      }

      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const firstLink = await publishProjectReadingLink({
      project,
      pdfBytes: new Uint8Array([37, 80, 68, 70]),
      allowRedijaDownload: false,
      accessToken: 'oauth_real_token',
    });

    expect(firstLink.pdfFileId).toBe('pub_pdf_fixed_id');
    expect(firstLink.allowRedijaDownload).toBe(false);
    expect(firstLink.redijaFileId).toBeUndefined();

    // Edita o trabalho e atualiza a versão publicada: o ID do link não pode mudar!
    project.publicLink = firstLink;
    project.blocks = [
      ...project.blocks,
      { id: 'b_novo', type: 'paragraph', content: '<p>Parágrafo novo</p>' },
    ];
    expect(isPublishedVersionOutdated(project)).toBe(true);

    const updatedLink = await publishProjectReadingLink({
      project,
      pdfBytes: new Uint8Array([37, 80, 68, 70, 45, 50]),
      allowRedijaDownload: false,
      accessToken: 'oauth_real_token',
    });

    expect(updatedLink.pdfFileId).toBe('pub_pdf_fixed_id');
    project.publicLink = updatedLink;
    expect(isPublishedVersionOutdated(project)).toBe(false);
    expect(
      calls.some(
        (c) => c.method === 'PATCH' && c.url.includes('/upload/drive/v3/files/pub_pdf_fixed_id'),
      ),
    ).toBe(true);
  });

  it('publica também o .redija quando solicitado e faz rollback completo se a permissão falhar (Cenário 4 e 5)', async () => {
    const project = createProjectFromTemplate('tcc', 'TCC com Redija');
    project.driveFileId = 'drive_main_2';

    const deletedFiles: string[] = [];
    let uploadSeq = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';

      if (method === 'GET' && url.includes('/drive/v3/files?')) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (method === 'POST' && url.includes('/drive/v3/files?fields=id')) {
        return new Response(JSON.stringify({ id: 'folder_2' }), { status: 200 });
      }
      if (method === 'POST' && url.includes('/upload/drive/v3/files')) {
        const nextId = `created_file_${++uploadSeq}`;
        return new Response(JSON.stringify({ id: nextId }), { status: 200 });
      }
      if (method === 'POST' && url.includes('created_file_1/permissions')) {
        return new Response(JSON.stringify({ id: 'anyoneWithLink' }), { status: 200 });
      }
      // Simula falha de permissão na etapa final do PDF!
      if (method === 'POST' && url.includes('created_file_2/permissions')) {
        return new Response(
          JSON.stringify({
            error: {
              message: 'Insufficient permissions',
              errors: [{ reason: 'insufficientFilePermissions' }],
            },
          }),
          { status: 403 },
        );
      }
      if (method === 'DELETE' && url.includes('/permissions/')) {
        return new Response(null, { status: 204 });
      }
      if (method === 'DELETE' && url.includes('/drive/v3/files/created_file_')) {
        deletedFiles.push(url.split('/').pop()!);
        return new Response(null, { status: 204 });
      }

      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    await expect(
      publishProjectReadingLink({
        project,
        pdfBytes: new Uint8Array([37, 80, 68, 70]),
        allowRedijaDownload: true,
        accessToken: 'oauth_real_token',
      }),
    ).rejects.toThrow(/Sem permissão no Google Drive/i);

    // Nenhum arquivo publicado pela metade pode sobrar ativo
    expect(deletedFiles).toContain('created_file_1');
    expect(deletedFiles).toContain('created_file_2');
  });

  it('revoga permissões públicas do PDF e do .redija no Google Drive (RDJ-08.4)', async () => {
    const deletedUrls: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      if (method === 'GET' && url.includes('/permissions')) {
        return new Response(
          JSON.stringify({ permissions: [{ id: 'anyoneWithLink', type: 'anyone' }] }),
          { status: 200 },
        );
      }
      if (method === 'DELETE') {
        deletedUrls.push(url);
        return new Response(null, { status: 204 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    await revokeProjectReadingLink(
      {
        pdfFileId: 'pdf_pub_99',
        permissionId: 'anyoneWithLink',
        allowRedijaDownload: true,
        redijaFileId: 'redija_pub_99',
        redijaPermissionId: 'anyoneWithLink',
        publishedAt: '2026-11-30T20:00:00.000Z',
      },
      'oauth_real_token',
    );

    expect(deletedUrls.some((u) => u.includes('pdf_pub_99/permissions/anyoneWithLink'))).toBe(true);
    expect(deletedUrls.some((u) => u.includes('redija_pub_99/permissions/anyoneWithLink'))).toBe(
      true,
    );
  });

  it('lê anonimamente via Drive API (ok), trata link revogado (unavailable) e aciona fallback na cota (RDJ-08.3)', async () => {
    // 1. Leitura anônima bem-sucedida
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('alt=media')) {
        return new Response(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          id: 'pub_ok_1',
          name: 'TCC Final - Leitura Pública.pdf',
          description: 'Redes Neurais Aplicadas — João Souza · Feito com RedijaApp',
          modifiedTime: '2026-11-30T21:00:00.000Z',
          size: '8',
          properties: {
            redijaPublic: '1',
            publishedAt: '2026-11-30T21:00:00.000Z',
            redijaFileId: 'redija_ok_1',
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const okRes = await fetchPublicReadingWork('pub_ok_1', 'AIzaFakeTestKey');
    expect(okRes.status).toBe('ok');
    if (okRes.status === 'ok') {
      expect(okRes.metadata.title).toBe('Redes Neurais Aplicadas');
      expect(okRes.metadata.author).toBe('João Souza');
      expect(okRes.metadata.redijaFileId).toBe('redija_ok_1');
      expect(okRes.pdfBytes.byteLength).toBe(8);
    }

    // 2. Link revogado ou inexistente -> 404 -> unavailable
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { message: 'File not found', errors: [{ reason: 'notFound' }] } }),
        { status: 404 },
      );
    }) as typeof fetch;

    const revokedRes = await fetchPublicReadingWork('pub_revoked_1', 'AIzaFakeTestKey');
    expect(revokedRes).toEqual({ status: 'unavailable' });

    // 3. Cota esgotada -> 403 downloadQuotaExceeded -> fallback (Plano B)
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.includes('alt=media')) {
        return new Response(
          JSON.stringify({
            id: 'pub_quota_1',
            name: 'Dissertação Mestrado - Leitura Pública.pdf',
            description: 'Dissertação Mestrado — Ana Costa · Feito com RedijaApp',
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          error: {
            message: 'The download quota for this file has been exceeded.',
            errors: [{ reason: 'downloadQuotaExceeded' }],
          },
        }),
        { status: 403 },
      );
    }) as typeof fetch;

    const fallbackRes = await fetchPublicReadingWork('pub_quota_1', 'AIzaFakeTestKey');
    expect(fallbackRes.status).toBe('fallback');
    if (fallbackRes.status === 'fallback') {
      expect(fallbackRes.embedUrl).toBe('https://drive.google.com/file/d/pub_quota_1/preview');
      expect(fallbackRes.directDownloadUrl).toBe(
        'https://drive.google.com/uc?export=download&id=pub_quota_1',
      );
      expect(fallbackRes.metadata?.title).toBe('Dissertação Mestrado');
    }
  });

  it('funciona ponta a ponta também no Modo Demonstração local (mock_dev_token)', async () => {
    const project = createProjectFromTemplate('artigo', 'Artigo Demo');
    project.driveFileId = 'mock_drive_1';
    project.metadata.title = 'Artigo em Modo Demonstração';

    const link = await publishProjectReadingLink({
      project,
      pdfBytes: new Uint8Array([37, 80, 68, 70]),
      allowRedijaDownload: true,
      accessToken: 'mock_dev_token_123',
    });

    const read = await fetchPublicReadingWork(link.pdfFileId);
    expect(read.status).toBe('ok');
    if (read.status === 'ok') {
      expect(read.metadata.title).toBe('Artigo em Modo Demonstração');
      expect(read.metadata.redijaFileId).toBeDefined();
      const redija = await fetchPublicRedijaBlob(read.metadata.redijaFileId!, link.pdfFileId);
      expect('blob' in redija).toBe(true);
    }

    await revokeProjectReadingLink(link, 'mock_dev_token_123');
    const afterRevoke = await fetchPublicReadingWork(link.pdfFileId);
    expect(afterRevoke.status).toBe('unavailable');
  });

  it('classifica erros da Drive API e limpa sufixos de nome corretamente', () => {
    expect(classifyPublicDriveError(429, {}).kind).toBe('fallback');
    expect(
      classifyPublicDriveError(403, { error: { errors: [{ reason: 'rateLimitExceeded' }] } }).kind,
    ).toBe('fallback');
    expect(
      classifyPublicDriveError(403, {
        error: { errors: [{ reason: 'insufficientFilePermissions' }] },
      }).kind,
    ).toBe('unavailable');
    expect(cleanPublishedTitle('Meu TCC - Leitura Pública.pdf')).toBe('Meu TCC');
  });
});
