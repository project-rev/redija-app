import { gzipSync } from 'node:zlib';
import type { BrowserContext, Request, Route } from '@playwright/test';

/**
 * Google Drive falso, compartilhado entre vários contextos do navegador (cada contexto é um
 * "aparelho"). Atende ao que o RedijaApp usa: listar, criar (multipart texto e binário), atualizar
 * metadados e conteúdo, permissões públicas (`anyoneWithLink`) e por usuário, baixar e excluir arquivos.
 */
interface DrivePermission {
  id: string;
  type: 'user' | 'anyone';
  role: 'owner' | 'writer' | 'reader';
  emailAddress?: string;
  displayName?: string;
}

interface DriveFile {
  id: string;
  name: string;
  mimeType?: string;
  description?: string;
  content: string;
  rawBuffer: Buffer;
  appProperties: Record<string, string>;
  properties: Record<string, string>;
  parents: string[];
  trashed: boolean;
  permissions: DrivePermission[];
  createdTime: string;
  modifiedTime: string;
}

export interface CustomTemplateOnDrive {
  id: string;
  name: string;
  packageId: string;
  deletedAt: string | null;
}

export class FakeDrive {
  private files = new Map<string, DriveFile>();
  private seq = 0;
  /** Quando `true`, chamadas anônimas (sem Bearer) simulam estouro de cota da Drive API (Plano B). */
  simulateAnonymousQuotaExceeded = false;
  /** Requisições recebidas (método + URL), por contexto. */
  readonly requests: { context: string; method: string; url: string }[] = [];

  private add(partial: Partial<DriveFile>): DriveFile {
    const now = new Date(Date.now() + this.seq).toISOString();
    const content = partial.content ?? '';
    const rawBuffer = partial.rawBuffer ?? Buffer.from(content, 'utf8');
    const file: DriveFile = {
      id: `file_${++this.seq}`,
      name: 'arquivo',
      content,
      rawBuffer,
      appProperties: {},
      properties: {},
      parents: [],
      trashed: false,
      permissions: [
        {
          id: 'perm_owner',
          type: 'user',
          role: 'owner',
          emailAddress: 'aluno.e2e@gmail.com',
          displayName: 'Aluno E2E',
        },
      ],
      createdTime: now,
      modifiedTime: now,
      ...partial,
    };
    this.files.set(file.id, file);
    return file;
  }

  /** Modelos gravados em `redija-modelos.json` (inclusive os marcados como removidos). */
  customTemplates(): CustomTemplateOnDrive[] {
    const file = [...this.files.values()].find(
      (f) => f.appProperties.isRedijaCustomTemplates === 'true',
    );
    if (!file?.content) return [];
    return (JSON.parse(file.content).templates ?? []) as CustomTemplateOnDrive[];
  }

  customTemplateFiles(): { name: string; parentName?: string }[] {
    return [...this.files.values()]
      .filter((f) => f.appProperties.isRedijaCustomTemplates === 'true')
      .map((f) => ({ name: f.name, parentName: this.files.get(f.parents[0])?.name }));
  }

  isFilePublic(fileId: string): boolean {
    const file = this.files.get(fileId);
    return Boolean(file && !file.trashed && file.permissions.some((p) => p.type === 'anyone'));
  }

  /** Dados de jornada gravados em `redija-jornada.json`. */
  journeyState(): Record<string, unknown> | null {
    const file = [...this.files.values()].find((f) => f.appProperties.isRedijaJourney === 'true');
    if (!file?.content) return null;
    return JSON.parse(file.content) as Record<string, unknown>;
  }

  private matches(file: DriveFile, q: string): boolean {
    if (/trashed = true/.test(q) && !file.trashed) return false;
    if (/trashed = false/.test(q) && file.trashed) return false;

    const propMatches = [
      ...q.matchAll(/appProperties has \{ key='([^']+)' and value='([^']+)' \}/g),
    ];
    if (propMatches.length > 0) {
      // Se a query usa `or` (ex.: listProjectAuxiliaryIds), basta casar redijaProjectId + uma das flags
      if (/\bor\b/.test(q)) {
        const projectIdMatch = propMatches.find((m) => m[1] === 'redijaProjectId');
        const otherMatches = propMatches.filter((m) => m[1] !== 'redijaProjectId');
        const okProject =
          !projectIdMatch || file.appProperties.redijaProjectId === projectIdMatch[2];
        const okAnyFlag =
          otherMatches.length === 0 || otherMatches.some((m) => file.appProperties[m[1]] === m[2]);
        return okProject && okAnyFlag;
      }
      return propMatches.every((m) => file.appProperties[m[1]] === m[2]);
    }

    const name = q.match(/name = '([^']+)'/);
    if (name) return file.name === name[1];
    if (/name contains '\.redija'/.test(q)) return file.name.endsWith('.redija');
    return false;
  }

  private parseMultipart(request: Request): {
    metadata: Partial<DriveFile>;
    content: string;
    rawBuffer: Buffer;
  } {
    const type = request.headers()['content-type'] ?? '';
    const boundary = type.match(/boundary=(.+)$/)?.[1] ?? '';
    const rawBody = request.postDataBuffer() ?? Buffer.alloc(0);
    const delim = Buffer.from(`--${boundary}`, 'utf8');
    const headerSep = Buffer.from('\r\n\r\n', 'utf8');

    let metadata: Partial<DriveFile> = {};
    let content = '';
    let fileBuffer: Buffer = Buffer.alloc(0);

    let pos = 0;
    while (pos < rawBody.length) {
      const start = rawBody.indexOf(delim, pos);
      if (start === -1) break;
      const partStart = start + delim.length;
      if (rawBody.subarray(partStart, partStart + 2).toString('utf8') === '--') break;

      const nextBoundary = rawBody.indexOf(delim, partStart);
      if (nextBoundary === -1) break;

      let partSlice = rawBody.subarray(partStart, nextBoundary);
      if (partSlice.subarray(0, 2).toString('utf8') === '\r\n') {
        partSlice = partSlice.subarray(2);
      }
      if (partSlice.subarray(partSlice.length - 2).toString('utf8') === '\r\n') {
        partSlice = partSlice.subarray(0, partSlice.length - 2);
      }

      const sepIdx = partSlice.indexOf(headerSep);
      if (sepIdx !== -1) {
        const head = partSlice.subarray(0, sepIdx).toString('utf8');
        const bodyBuf = Buffer.from(partSlice.subarray(sepIdx + headerSep.length));
        if (/name="metadata"/.test(head)) {
          metadata = JSON.parse(bodyBuf.toString('utf8'));
        } else if (/name="file"/.test(head)) {
          fileBuffer = bodyBuf;
          content = bodyBuf.toString('utf8');
        }
      }
      pos = nextBoundary;
    }

    return { metadata, content, rawBuffer: fileBuffer };
  }

  private async handle(route: Route, contextName: string) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const authHeader = request.headers()['authorization'] ?? '';
    const isAuthenticated = authHeader.startsWith('Bearer ');
    this.requests.push({ context: contextName, method, url: url.toString() });

    const isUpload = url.pathname.startsWith('/upload/drive/v3/files');
    const permItemMatch = url.pathname.match(/\/files\/([^/]+)\/permissions\/([^/]+)$/);
    const permCollMatch = url.pathname.match(/\/files\/([^/]+)\/permissions$/);
    const fileId = url.pathname.match(/\/files\/([^/]+)$/)?.[1];

    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (!url.pathname.includes('/drive/v3/files')) return json({}, 404);

    // Endpoints de permissões (/files/:id/permissions[/:permId])
    if (permCollMatch) {
      const targetFile = this.files.get(permCollMatch[1]);
      if (!targetFile) return json({ error: { message: 'not found' } }, 404);

      if (method === 'GET') {
        return json({ permissions: targetFile.permissions });
      }
      if (method === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as {
          type?: 'user' | 'anyone';
          role?: 'owner' | 'writer' | 'reader';
          emailAddress?: string;
        };
        if (body.type === 'anyone') {
          const existing = targetFile.permissions.find((p) => p.type === 'anyone');
          if (!existing) {
            targetFile.permissions.push({
              id: 'anyoneWithLink',
              type: 'anyone',
              role: body.role ?? 'reader',
            });
          }
          return json({ id: 'anyoneWithLink' });
        }
        const permId = `perm_${++this.seq}`;
        targetFile.permissions.push({
          id: permId,
          type: 'user',
          role: body.role ?? 'writer',
          emailAddress: body.emailAddress,
          displayName: body.emailAddress,
        });
        return json({ id: permId });
      }
    }

    if (permItemMatch && method === 'DELETE') {
      const targetFile = this.files.get(permItemMatch[1]);
      if (!targetFile) return json({ error: { message: 'not found' } }, 404);
      const permId = decodeURIComponent(permItemMatch[2]);
      const before = targetFile.permissions.length;
      targetFile.permissions = targetFile.permissions.filter(
        (p) => p.id !== permId && !(permId === 'anyoneWithLink' && p.type === 'anyone'),
      );
      if (targetFile.permissions.length === before) {
        return json({ error: { message: 'Permission not found' } }, 404);
      }
      return route.fulfill({ status: 204, body: '' });
    }

    if (method === 'GET' && !fileId) {
      const q = url.searchParams.get('q') ?? '';
      const files = [...this.files.values()]
        .filter((f) => this.matches(f, q))
        .map(({ id, name, createdTime, modifiedTime, appProperties, properties, description }) => ({
          id,
          name,
          createdTime,
          modifiedTime,
          appProperties,
          properties,
          description,
        }));
      return json({ files });
    }

    if (method === 'GET' && fileId) {
      const file = this.files.get(fileId);
      const isPublic = Boolean(
        file && !file.trashed && file.permissions.some((p) => p.type === 'anyone'),
      );

      if (!file || (!isAuthenticated && !isPublic)) {
        return json(
          { error: { message: 'File not found', errors: [{ reason: 'notFound' }] } },
          404,
        );
      }

      if (!isAuthenticated && this.simulateAnonymousQuotaExceeded) {
        return json(
          {
            error: {
              message: 'The download quota for this file has been exceeded.',
              errors: [{ reason: 'downloadQuotaExceeded' }],
            },
          },
          403,
        );
      }

      if (url.searchParams.get('alt') === 'media') {
        return route.fulfill({
          status: 200,
          contentType: file.mimeType || 'application/json',
          body: file.rawBuffer,
        });
      }

      // Compatibilidade: chamadas autenticadas sem `fields` que esperavam o conteúdo JSON direto
      if (isAuthenticated && !url.searchParams.has('fields')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: file.content });
      }

      return json({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        size: String(file.rawBuffer.byteLength),
        modifiedTime: file.modifiedTime,
        description: file.description,
        properties: file.properties,
        ...(isAuthenticated ? { appProperties: file.appProperties } : {}),
      });
    }

    if (method === 'POST' && !isUpload) {
      const file = this.add(JSON.parse(request.postData() ?? '{}'));
      return json({ id: file.id });
    }

    if (method === 'POST' && isUpload) {
      const { metadata, content, rawBuffer } = this.parseMultipart(request);
      const file = this.add({ ...metadata, content, rawBuffer });
      return json({ id: file.id, modifiedTime: file.modifiedTime });
    }

    if (method === 'PATCH' && !isUpload && fileId) {
      const file = this.files.get(fileId);
      if (!file) return json({ error: { message: 'not found' } }, 404);
      const patch = JSON.parse(request.postData() ?? '{}') as Partial<DriveFile>;
      if (typeof patch.name === 'string') file.name = patch.name;
      if (typeof patch.description === 'string') file.description = patch.description;
      if (typeof patch.trashed === 'boolean') file.trashed = patch.trashed;
      if (patch.appProperties) {
        file.appProperties = { ...file.appProperties, ...patch.appProperties };
      }
      if (patch.properties) {
        file.properties = { ...file.properties, ...patch.properties };
      }
      const addParents = url.searchParams.get('addParents');
      if (addParents && !file.parents.includes(addParents)) {
        file.parents.push(addParents);
      }
      file.modifiedTime = new Date().toISOString();
      return json({ id: file.id, modifiedTime: file.modifiedTime });
    }

    if (method === 'PATCH' && isUpload && fileId) {
      const file = this.files.get(fileId);
      if (!file) return json({ error: { message: 'not found' } }, 404);
      const buf = request.postDataBuffer() ?? Buffer.alloc(0);
      file.rawBuffer = buf;
      file.content = buf.toString('utf8');
      file.modifiedTime = new Date().toISOString();
      return json({ id: file.id, modifiedTime: file.modifiedTime });
    }

    if (method === 'DELETE' && fileId) {
      this.files.delete(fileId);
      return route.fulfill({ status: 204, body: '' });
    }

    return json({ error: { message: `não simulado: ${method} ${url}` } }, 500);
  }

  async attach(context: BrowserContext, contextName: string) {
    await context.route('https://www.googleapis.com/**', (route) =>
      this.handle(route, contextName),
    );
  }
}

// ---------------------------------------------------------------------
// Pacote falso do Typst Universe com capa (thumbnail)
// ---------------------------------------------------------------------

/** PNG 1×1 válido. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function tarHeader(name: string, size: number): Buffer {
  const block = Buffer.alloc(512);
  block.write(name, 0, 100, 'utf8');
  block.write('0000644\0', 100);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write('0', 156);
  block.write('ustar\0', 257);
  block.write('00', 263);
  block.fill(0x20, 148, 156);
  let sum = 0;
  for (const b of block) sum += b;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}

/** `.tar.gz` mínimo de um pacote-modelo com `[template] thumbnail`. */
export function templatePackageTarGz(name: string, version: string): Buffer {
  const entries: [string, Buffer][] = [
    [
      'typst.toml',
      Buffer.from(
        `[package]\nname = "${name}"\nversion = "${version}"\nentrypoint = "lib.typ"\n\n[template]\npath = "template"\nentrypoint = "main.typ"\nthumbnail = "thumbnail.png"\n`,
      ),
    ],
    ['lib.typ', Buffer.from('#let ieee(..args, body) = body\n')],
    ['thumbnail.png', PNG_1X1],
  ];
  const parts: Buffer[] = [];
  for (const [entryName, data] of entries) {
    parts.push(
      tarHeader(entryName, data.length),
      data,
      Buffer.alloc((512 - (data.length % 512)) % 512),
    );
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

/** Atende o Typst Universe sem rede: HEAD/GET do pacote com capa. */
export async function routeUniversePackages(context: BrowserContext) {
  await context.route('https://packages.typst.org/**', async (route) => {
    const match = new URL(route.request().url()).pathname.match(
      /\/preview\/(.+)-([0-9.]+)\.tar\.gz$/,
    );
    if (!match) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({
      status: 200,
      contentType: 'application/gzip',
      body: templatePackageTarGz(match[1], match[2]),
    });
  });
}
