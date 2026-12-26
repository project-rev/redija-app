// =====================================================================
// RedijaApp — Link Público de Leitura via Google Drive API v3 (RDJ-08)
// Publicação, atualização mantendo o mesmo link, revogação e leitura
// anônima com fallback automático para o visualizador direto do Drive.
// =====================================================================

import type { DocumentProject, PublicReadingLink, RedijaBackupFile } from '@/types/document';
import { hydrateProjectAssets } from './db';
import { getOrCreateProjectFolder } from './googleDriveService';

const BACKUP_VERSION = 1;
const REDIJA_MIME_TYPE = 'application/json';
const PUBLIC_PDF_SUFFIX = ' - Leitura Pública.pdf';
const PUBLIC_REDIJA_SUFFIX = ' - Publicado.redija';
const MOCK_STORAGE_KEY = 'redija:mockPublicLinks:v1';
const SAFE_DRIVE_FILE_ID_REGEX = /^[a-zA-Z0-9_-]{3,128}$/;

const FALLBACK_ERROR_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'dailyLimitExceeded',
  'dailyLimitExceededUnreg',
  'downloadQuotaExceeded',
  'cannotDownloadFile',
  'cannotDownloadAbusiveFile',
  'virusScanWarning',
  'keyInvalid',
  'keyExpired',
  'ipRefererBlocked',
  'accessNotConfigured',
]);

const UNAVAILABLE_ERROR_REASONS = new Set([
  'notFound',
  'insufficientFilePermissions',
  'forbidden',
  'domainPolicy',
]);

export class PublicLinkError extends Error {
  readonly cause?: unknown;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'PublicLinkError';
    this.cause = options?.cause;
  }
}

export interface PublicWorkMetadata {
  fileId: string;
  title: string;
  author?: string;
  institution?: string;
  publishedAt?: string;
  modifiedTime?: string;
  sizeBytes?: number;
  redijaFileId?: string;
  downloadFileName: string;
}

export type PublicReadResult =
  | {
      status: 'ok';
      metadata: PublicWorkMetadata;
      pdfBytes: Uint8Array;
    }
  | {
      status: 'fallback';
      fileId: string;
      metadata?: PublicWorkMetadata;
      embedUrl: string;
      directDownloadUrl: string;
      viewUrl: string;
      reason?: string;
    }
  | {
      status: 'unavailable';
    }
  | {
      status: 'network_error';
      message: string;
    };

interface MockPublishedEntry {
  pdfFileId: string;
  pdfBase64: string;
  metadata: PublicWorkMetadata;
  redijaJson?: string;
  redijaFileId?: string;
}

/**
 * Assinatura determinística apenas do conteúdo editorial do projeto.
 * Ignora timestamps e metadados de sincronização/publicação para detectar
 * com precisão se o autor editou o trabalho depois de publicar.
 */
export function computePublishableContentHash(project: DocumentProject): string {
  return JSON.stringify({
    name: project.name,
    templateType: project.templateType,
    metadata: project.metadata,
    blocks: project.blocks,
    references: project.references,
    templateConfig: project.templateConfig,
    sidebarConfig: project.sidebarConfig,
  });
}

/**
 * Verifica se o projeto recebeu edições após a última versão publicada.
 */
export function isPublishedVersionOutdated(project: DocumentProject): boolean {
  const link = project.publicLink;
  if (!link || !link.pdfFileId) return false;

  if (link.publishedContentSignature) {
    return computePublishableContentHash(project) !== link.publishedContentSignature;
  }

  const updatedMs = new Date(project.updatedAt).getTime();
  const publishedMs = new Date(link.publishedAt).getTime();
  if (Number.isNaN(updatedMs) || Number.isNaN(publishedMs)) return false;
  return updatedMs > publishedMs + 1000;
}

/**
 * Valida se um identificador da URL `/ler/:fileId` segue o formato seguro de IDs do Drive.
 */
export function isValidPublicFileId(fileId?: string | null): fileId is string {
  if (!fileId) return false;
  return SAFE_DRIVE_FILE_ID_REGEX.test(fileId.trim());
}

/**
 * Monta o endereço público compartilhável `/ler/<pdfFileId>`.
 */
export function buildPublicReadingUrl(pdfFileId: string, origin?: string): string {
  const base =
    origin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://app.redija.com.br');
  return `${base.replace(/\/+$/, '')}/ler/${encodeURIComponent(pdfFileId)}`;
}

export function getDriveEmbedPreviewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
}

export function getDriveDirectDownloadUrl(fileId: string): string {
  return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
}

export function getDriveViewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

/**
 * Limita strings em UTF-8 para respeitar o teto estrito de 124 bytes (chave + valor)
 * exigido pela Google Drive API v3 em `properties`.
 */
export function truncateUtf8Bytes(input: string, maxBytes = 88): string {
  const trimmed = input.replace(/[\r\n\t]+/g, ' ').trim();
  if (!trimmed) return '';
  const encoder = new TextEncoder();
  if (encoder.encode(trimmed).byteLength <= maxBytes) {
    return trimmed;
  }
  let out = '';
  for (const ch of trimmed) {
    const candidate = `${out}${ch}`;
    if (encoder.encode(`${candidate}…`).byteLength > maxBytes) {
      return `${out}…`;
    }
    out = candidate;
  }
  return out;
}

/**
 * Extrai um título limpo a partir dos metadados públicos do arquivo no Drive.
 */
export function cleanPublishedTitle(
  rawName?: string,
  propTitle?: string,
  description?: string,
): string {
  if (description) {
    // Formato estruturado na primeira linha: "Título — Autor · Feito com RedijaApp"
    const brandIdx = description.lastIndexOf(' · Feito com RedijaApp');
    if (brandIdx > 0) {
      const prefix = description.slice(0, brandIdx).trim();
      const dashIdx = prefix.indexOf(' — ');
      const candidate = (dashIdx > 0 ? prefix.slice(0, dashIdx) : prefix).trim();
      if (candidate) return candidate;
    }
  }
  if (propTitle && propTitle.trim() && !propTitle.endsWith('…')) {
    return propTitle.trim();
  }
  const cleaned = (rawName || '')
    .replace(/\s*-\s*Leitura Pública\.pdf$/i, '')
    .replace(/\s*\(Publicado\)\.pdf$/i, '')
    .replace(/\.pdf$/i, '')
    .replace(/\.redija$/i, '')
    .trim();
  return cleaned || propTitle?.trim() || 'Trabalho Acadêmico';
}

function sanitizeFilenameStem(title: string): string {
  let out = '';
  for (const ch of title) {
    const code = ch.charCodeAt(0);
    if (code < 32 || '<>:"/\\|?*'.includes(ch)) continue;
    out += ch;
  }
  return out.replace(/\s+/g, ' ').trim() || 'trabalho_academico';
}

export function toSafePdfDownloadName(title: string): string {
  return `${sanitizeFilenameStem(title)}.pdf`;
}

export function toSafeRedijaDownloadName(title: string): string {
  return `${sanitizeFilenameStem(title)}.redija`;
}

/**
 * Classifica falhas da Google Drive API v3 em indisponibilidade real (404 / revogado)
 * versus estouro de cota / ausência de API key / limite de varredura (Plano B).
 */
export function classifyPublicDriveError(
  status: number,
  body?: unknown,
): { kind: 'unavailable' | 'fallback'; reason?: string } {
  const apiError = (
    body as {
      error?: {
        message?: string;
        errors?: { reason?: string }[];
      };
    }
  )?.error;
  const reason = apiError?.errors?.[0]?.reason;
  const message = (apiError?.message || '').toLowerCase();

  if (status === 404) {
    return { kind: 'unavailable', reason: reason || 'notFound' };
  }

  if (status === 429 || status >= 500) {
    return { kind: 'fallback', reason: reason || `http_${status}` };
  }

  if (reason && FALLBACK_ERROR_REASONS.has(reason)) {
    return { kind: 'fallback', reason };
  }

  if (
    status === 403 &&
    (message.includes('quota') ||
      message.includes('rate limit') ||
      message.includes('daily limit') ||
      message.includes('unauthenticated') ||
      message.includes('api key') ||
      message.includes('virus'))
  ) {
    return { kind: 'fallback', reason: reason || 'quotaOrKeyLimit' };
  }

  if (status === 401 || (reason && UNAVAILABLE_ERROR_REASONS.has(reason)) || status === 403) {
    return { kind: 'unavailable', reason: reason || 'forbidden' };
  }

  return { kind: 'fallback', reason: reason || `http_${status}` };
}

function formatPublishErrorMessage(err: unknown): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Sem conexão com a internet. Conecte-se e tente publicar novamente.';
  }
  if (err instanceof TypeError) {
    return 'Falha de conexão com o Google Drive. Verifique sua internet e tente novamente.';
  }
  if (err instanceof Error && err.message) {
    const lower = err.message.toLowerCase();
    if (lower.includes('storagequotaexceeded') || lower.includes('storage quota')) {
      return 'Seu armazenamento do Google Drive está cheio. Libere espaço e tente novamente.';
    }
    if (lower.includes('ratelimit') || lower.includes('quota')) {
      return 'Limite temporário do Google Drive atingido. Aguarde alguns instantes e tente novamente.';
    }
    if (
      lower.includes('insufficient') ||
      lower.includes('permission') ||
      lower.includes('forbidden')
    ) {
      return 'Sem permissão no Google Drive para publicar este arquivo. Reconecte sua conta Google.';
    }
    return err.message;
  }
  return 'Não foi possível publicar o link de leitura. Tente novamente.';
}

/* -------------------------------------------------------------------------- */
/* Armazenamento local simulado para o Modo Demonstração (`mock_dev_token`)   */
/* -------------------------------------------------------------------------- */

let fallbackMemoryMockStore: Record<string, MockPublishedEntry> = {};

function hasUsableLocalStorage(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      typeof localStorage.getItem === 'function' &&
      typeof localStorage.setItem === 'function'
    );
  } catch {
    return false;
  }
}

function readMockStore(): Record<string, MockPublishedEntry> {
  if (!hasUsableLocalStorage()) return { ...fallbackMemoryMockStore };
  try {
    const raw = localStorage.getItem(MOCK_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, MockPublishedEntry>) : {};
  } catch {
    return { ...fallbackMemoryMockStore };
  }
}

function writeMockStore(store: Record<string, MockPublishedEntry>): void {
  fallbackMemoryMockStore = { ...store };
  if (!hasUsableLocalStorage()) return;
  try {
    localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignora estouro de localStorage em modo demo; mantém fallback em memória
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/* -------------------------------------------------------------------------- */
/* Helpers internos da Google Drive API v3 (escopo autenticado `drive.file`)  */
/* -------------------------------------------------------------------------- */

async function findExistingTaggedFileId(
  projectId: string,
  tagKey: 'isRedijaPublicPdf' | 'isRedijaPublicSnapshot',
  accessToken: string,
): Promise<string | null> {
  const q = encodeURIComponent(
    `appProperties has { key='redijaProjectId' and value='${projectId}' } and appProperties has { key='${tagKey}' and value='true' } and trashed = false`,
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&orderBy=modifiedTime desc&pageSize=1`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { files?: { id: string }[] };
  return data.files?.[0]?.id ?? null;
}

interface UpsertDriveFileOptions {
  existingFileId?: string | null;
  name: string;
  mimeType: string;
  description: string;
  appProperties: Record<string, string>;
  properties?: Record<string, string>;
  parentFolderId?: string | null;
  contentBlob: Blob;
  accessToken: string;
}

async function upsertDrivePublishedFile({
  existingFileId,
  name,
  mimeType,
  description,
  appProperties,
  properties,
  parentFolderId,
  contentBlob,
  accessToken,
}: UpsertDriveFileOptions): Promise<{ fileId: string; createdNew: boolean }> {
  if (existingFileId) {
    const patchUrl = parentFolderId
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingFileId)}?addParents=${encodeURIComponent(parentFolderId)}`
      : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingFileId)}`;

    const metaRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        description,
        trashed: false,
        appProperties,
        ...(properties ? { properties } : {}),
      }),
    });

    if (metaRes.ok) {
      const uploadRes = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=media`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': mimeType,
          },
          body: contentBlob,
        },
      );
      if (!uploadRes.ok) {
        const errBody = await uploadRes.json().catch(() => ({}));
        const reason = errBody?.error?.errors?.[0]?.reason || '';
        throw new Error(
          errBody?.error?.message ||
            `Falha ao enviar arquivo publicado (${reason || uploadRes.status}).`,
        );
      }
      return { fileId: existingFileId, createdNew: false };
    }

    if (metaRes.status !== 404) {
      const errBody = await metaRes.json().catch(() => ({}));
      const reason = errBody?.error?.errors?.[0]?.reason || '';
      throw new Error(
        errBody?.error?.message ||
          `Falha ao atualizar metadados de publicação (${reason || metaRes.status}).`,
      );
    }
  }

  const metadata: Record<string, unknown> = {
    name,
    mimeType,
    description,
    appProperties,
    ...(properties ? { properties } : {}),
    ...(parentFolderId ? { parents: [parentFolderId] } : {}),
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', contentBlob);

  const createRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    },
  );

  if (!createRes.ok) {
    const errBody = await createRes.json().catch(() => ({}));
    const reason = errBody?.error?.errors?.[0]?.reason || '';
    throw new Error(
      errBody?.error?.message ||
        `Falha ao criar arquivo público no Google Drive (${reason || createRes.status}).`,
    );
  }

  const created = (await createRes.json()) as { id: string };
  return { fileId: created.id, createdNew: true };
}

async function grantAnyoneReaderPermission(fileId: string, accessToken: string): Promise<string> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=id`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
        allowFileDiscovery: false,
      }),
    },
  );

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const reason = errBody?.error?.errors?.[0]?.reason || '';
    throw new Error(
      errBody?.error?.message ||
        `Não foi possível ativar a permissão pública de leitura (${reason || res.status}).`,
    );
  }

  const data = (await res.json().catch(() => ({}))) as { id?: string };
  return data.id || 'anyoneWithLink';
}

async function revokeAnyonePermissionOnFile(
  fileId: string,
  accessToken: string,
  knownPermissionId?: string,
): Promise<void> {
  const candidateIds = new Set<string>(['anyoneWithLink']);
  if (knownPermissionId) candidateIds.add(knownPermissionId);

  // Consulta permissões atuais para capturar qualquer ID de permissão pública `anyone`
  try {
    const listRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id,type)`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (listRes.ok) {
      const data = (await listRes.json().catch(() => ({}))) as {
        permissions?: { id: string; type?: string }[];
      };
      for (const perm of data.permissions ?? []) {
        if (perm.type === 'anyone' && perm.id) {
          candidateIds.add(perm.id);
        }
      }
    }
  } catch {
    // Segue com os IDs conhecidos (`anyoneWithLink`)
  }

  let anyFailed = false;
  let lastErrorMessage = '';

  for (const permId of candidateIds) {
    const delRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (!delRes.ok && delRes.status !== 404) {
      anyFailed = true;
      const errBody = await delRes.json().catch(() => ({}));
      lastErrorMessage = errBody?.error?.message || 'Não foi possível remover a permissão pública.';
    } else {
      anyFailed = false;
    }
  }

  if (anyFailed) {
    throw new Error(lastErrorMessage || 'Não foi possível revogar o link público no Google Drive.');
  }
}

function buildPortableRedijaSnapshotJson(project: DocumentProject, exportedAt: string): string {
  // Remove estados locais/nuvem exclusivos do autor para entregar um .redija limpo ao leitor
  const cleanProject: DocumentProject = {
    ...project,
    deletedAt: null,
    driveTrashSync: null,
    driveFileId: undefined,
    driveSyncedAt: undefined,
    ownerEmail: undefined,
    isSharedWithMe: false,
    sharedBy: undefined,
    publicLink: null,
  };
  const payload: RedijaBackupFile = {
    version: BACKUP_VERSION,
    exportedAt,
    project: cleanProject,
  };
  return JSON.stringify(payload, null, 2);
}

/* -------------------------------------------------------------------------- */
/* API Pública — Publicar / Atualizar / Revogar (Autor Autenticado)           */
/* -------------------------------------------------------------------------- */

export interface PublishReadingLinkParams {
  project: DocumentProject;
  pdfBytes: Uint8Array;
  allowRedijaDownload: boolean;
  accessToken: string;
}

/**
 * Publica (ou atualiza mantendo exatamente o mesmo ID/link) a versão de leitura do projeto.
 * Garante atomicidade: se qualquer etapa falhar, desfaz permissões/arquivos parciais criados
 * nesta chamada para que nenhum link pela metade fique ativo (RDJ-08.2 Cenário 5).
 */
export async function publishProjectReadingLink({
  project,
  pdfBytes,
  allowRedijaDownload,
  accessToken,
}: PublishReadingLinkParams): Promise<PublicReadingLink> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Sem conexão com a internet. Conecte-se e tente publicar novamente.');
  }
  if (!accessToken) {
    throw new Error(
      'Sessão do Google Drive indisponível. Conecte sua conta Google e tente novamente.',
    );
  }
  if (!project.driveFileId) {
    throw new Error('Salve este trabalho no Google Drive primeiro para gerar um link de leitura.');
  }

  const hydratedProject = await hydrateProjectAssets(project, { scope: 'all' });
  const publishedAt = new Date().toISOString();
  const contentSignature = computePublishableContentHash(hydratedProject);
  const cleanName = hydratedProject.name.replace(/\.redija$/i, '').trim() || 'Sem Título';
  const displayTitle = hydratedProject.metadata.title?.trim() || cleanName;
  const displayAuthor = hydratedProject.metadata.author?.trim() || '';
  const displayInstitution = hydratedProject.metadata.institution?.trim() || '';

  // Simulação local para o Modo Demonstração (`mock_dev_token`)
  if (accessToken.startsWith('mock_dev_token')) {
    const store = readMockStore();
    const pdfFileId =
      hydratedProject.publicLink?.pdfFileId ||
      `mock_pub_pdf_${hydratedProject.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const redijaFileId = allowRedijaDownload
      ? hydratedProject.publicLink?.redijaFileId ||
        `mock_pub_redija_${hydratedProject.id.replace(/[^a-zA-Z0-9_-]/g, '')}`
      : undefined;

    store[pdfFileId] = {
      pdfFileId,
      pdfBase64: uint8ToBase64(pdfBytes),
      metadata: {
        fileId: pdfFileId,
        title: displayTitle,
        author: displayAuthor || undefined,
        institution: displayInstitution || undefined,
        publishedAt,
        modifiedTime: publishedAt,
        sizeBytes: pdfBytes.byteLength,
        redijaFileId,
        downloadFileName: toSafePdfDownloadName(displayTitle),
      },
      redijaFileId,
      redijaJson: allowRedijaDownload
        ? buildPortableRedijaSnapshotJson(hydratedProject, publishedAt)
        : undefined,
    };
    writeMockStore(store);

    return {
      pdfFileId,
      permissionId: 'anyoneWithLink',
      allowRedijaDownload,
      ...(redijaFileId ? { redijaFileId, redijaPermissionId: 'anyoneWithLink' } : {}),
      publishedAt,
      publishedContentSignature: contentSignature,
    };
  }

  const wasAlreadyActive = Boolean(hydratedProject.publicLink?.pdfFileId);
  let createdPdfFileId: string | null = null;
  let createdRedijaFileId: string | null = null;
  let grantedPdfPermissionOn: string | null = null;
  let grantedRedijaPermissionOn: string | null = null;

  try {
    const projectFolderId = await getOrCreateProjectFolder(hydratedProject, accessToken);

    // 1. Se permitir download do .redija, cria/atualiza e publica o snapshot .redija primeiro
    let redijaFileId: string | undefined;
    let redijaPermissionId: string | undefined;

    if (allowRedijaDownload) {
      const existingRedijaId =
        hydratedProject.publicLink?.redijaFileId ||
        (await findExistingTaggedFileId(hydratedProject.id, 'isRedijaPublicSnapshot', accessToken));

      const snapshotJson = buildPortableRedijaSnapshotJson(hydratedProject, publishedAt);
      const upsertedRedija = await upsertDrivePublishedFile({
        existingFileId: existingRedijaId,
        name: `${cleanName}${PUBLIC_REDIJA_SUFFIX}`,
        mimeType: REDIJA_MIME_TYPE,
        description: `${displayTitle}${displayAuthor ? ` — ${displayAuthor}` : ''} · Projeto RedijaApp`,
        appProperties: {
          redijaProjectId: project.id,
          isRedijaPublicSnapshot: 'true',
        },
        properties: {
          redijaPublic: '1',
          publishedAt,
        },
        parentFolderId: projectFolderId,
        contentBlob: new Blob([snapshotJson], { type: REDIJA_MIME_TYPE }),
        accessToken,
      });

      redijaFileId = upsertedRedija.fileId;
      if (upsertedRedija.createdNew) {
        createdRedijaFileId = upsertedRedija.fileId;
      }

      redijaPermissionId = await grantAnyoneReaderPermission(redijaFileId, accessToken);
      if (!project.publicLink?.allowRedijaDownload) {
        grantedRedijaPermissionOn = redijaFileId;
      }
    } else if (project.publicLink?.redijaFileId) {
      // Se antes permitia baixar .redija e o autor desmarcou na atualização, revoga o .redija público
      await revokeAnyonePermissionOnFile(
        project.publicLink.redijaFileId,
        accessToken,
        project.publicLink.redijaPermissionId,
      ).catch(() => undefined);
    }

    // 2. Cria ou atualiza o PDF publicado mantendo sempre o mesmo ID quando já existir
    const existingPdfId =
      project.publicLink?.pdfFileId ||
      (await findExistingTaggedFileId(project.id, 'isRedijaPublicPdf', accessToken));

    const description = `${displayTitle}${displayAuthor ? ` — ${displayAuthor}` : ''} · Feito com RedijaApp`;
    const publicProperties: Record<string, string> = {
      redijaPublic: '1',
      publishedAt,
      redijaFileId: redijaFileId || '',
      title: truncateUtf8Bytes(displayTitle, 88),
      author: truncateUtf8Bytes(displayAuthor, 88),
      inst: truncateUtf8Bytes(displayInstitution, 88),
    };

    const upsertedPdf = await upsertDrivePublishedFile({
      existingFileId: existingPdfId,
      name: `${cleanName}${PUBLIC_PDF_SUFFIX}`,
      mimeType: 'application/pdf',
      description,
      appProperties: {
        redijaProjectId: project.id,
        isRedijaPublicPdf: 'true',
      },
      properties: publicProperties,
      parentFolderId: projectFolderId,
      contentBlob: new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' }),
      accessToken,
    });

    if (upsertedPdf.createdNew) {
      createdPdfFileId = upsertedPdf.fileId;
    }

    // 3. Aplica permissão pública `anyone: reader` no PDF
    const pdfPermissionId = await grantAnyoneReaderPermission(upsertedPdf.fileId, accessToken);
    if (!wasAlreadyActive) {
      grantedPdfPermissionOn = upsertedPdf.fileId;
    }

    return {
      pdfFileId: upsertedPdf.fileId,
      permissionId: pdfPermissionId,
      allowRedijaDownload,
      ...(redijaFileId ? { redijaFileId, redijaPermissionId } : {}),
      publishedAt,
      publishedContentSignature: contentSignature,
    };
  } catch (err) {
    // Rollback de segurança: evita deixar permissão ou arquivo pela metade ativo no Drive
    if (grantedPdfPermissionOn) {
      await revokeAnyonePermissionOnFile(grantedPdfPermissionOn, accessToken).catch(
        () => undefined,
      );
    }
    if (grantedRedijaPermissionOn) {
      await revokeAnyonePermissionOnFile(grantedRedijaPermissionOn, accessToken).catch(
        () => undefined,
      );
    }
    if (createdPdfFileId) {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(createdPdfFileId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      ).catch(() => undefined);
    }
    if (createdRedijaFileId) {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(createdRedijaFileId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      ).catch(() => undefined);
    }

    throw new PublicLinkError(formatPublishErrorMessage(err), { cause: err });
  }
}

/**
 * Revoga o link público de leitura removendo a permissão `anyone` do PDF (e do `.redija` se houver).
 * O arquivo é mantido privado para que uma eventual republicação futura possa reutilizar ou substituir sem perda.
 */
export async function revokeProjectReadingLink(
  publicLink: PublicReadingLink,
  accessToken: string,
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Sem conexão com a internet. Conecte-se para revogar o link no Google Drive.');
  }
  if (!accessToken) {
    throw new Error(
      'Sessão do Google Drive indisponível. Conecte sua conta Google para revogar o link.',
    );
  }

  if (accessToken.startsWith('mock_dev_token')) {
    const store = readMockStore();
    delete store[publicLink.pdfFileId];
    writeMockStore(store);
    return;
  }

  await revokeAnyonePermissionOnFile(publicLink.pdfFileId, accessToken, publicLink.permissionId);

  if (publicLink.redijaFileId) {
    await revokeAnyonePermissionOnFile(
      publicLink.redijaFileId,
      accessToken,
      publicLink.redijaPermissionId,
    ).catch(() => undefined);
  }
}

/* -------------------------------------------------------------------------- */
/* API Pública — Leitura Anônima em `/ler/:fileId` (Sem Login / Sem OAuth)    */
/* -------------------------------------------------------------------------- */

interface DrivePublicMetadataResponse {
  id: string;
  name?: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  description?: string;
  properties?: Record<string, string>;
}

function parsePublicMetadata(
  fileId: string,
  meta: DrivePublicMetadataResponse,
): PublicWorkMetadata {
  const props = meta.properties ?? {};
  const title = cleanPublishedTitle(meta.name, props.title, meta.description);
  const authorFromDesc = (() => {
    if (!meta.description) return undefined;
    const brandIdx = meta.description.lastIndexOf(' · Feito com RedijaApp');
    if (brandIdx <= 0) return undefined;
    const prefix = meta.description.slice(0, brandIdx).trim();
    const dashIdx = prefix.indexOf(' — ');
    return dashIdx > 0 ? prefix.slice(dashIdx + 3).trim() || undefined : undefined;
  })();

  const author = authorFromDesc || (props.author?.trim() ? props.author.trim() : undefined);
  const institution = props.inst?.trim() ? props.inst.trim() : undefined;
  const redijaFileId =
    props.redijaFileId && isValidPublicFileId(props.redijaFileId)
      ? props.redijaFileId.trim()
      : undefined;
  const parsedSize = meta.size ? Number(meta.size) : NaN;

  return {
    fileId,
    title,
    author,
    institution,
    publishedAt: props.publishedAt || meta.modifiedTime,
    modifiedTime: meta.modifiedTime,
    sizeBytes: Number.isFinite(parsedSize) ? parsedSize : undefined,
    redijaFileId,
    downloadFileName: toSafePdfDownloadName(title),
  };
}

/**
 * Baixa os metadados e o binário PDF de um trabalho compartilhado via Drive API v3 sem login.
 * Caso a cota da API seja atingida (ou a chave não esteja configurada), retorna o estado `fallback`
 * com as URLs diretas do Google Drive (Plano B do ADR-008).
 */
export async function fetchPublicReadingWork(
  rawFileId: string,
  explicitApiKey?: string,
): Promise<PublicReadResult> {
  const fileId = rawFileId.trim();
  if (!isValidPublicFileId(fileId)) {
    return { status: 'unavailable' };
  }

  // Suporte ao Modo Demonstração local (`mock_pub_*`)
  if (fileId.startsWith('mock_pub_')) {
    const entry = readMockStore()[fileId];
    if (!entry) {
      return { status: 'unavailable' };
    }
    return {
      status: 'ok',
      metadata: entry.metadata,
      pdfBytes: base64ToUint8(entry.pdfBase64),
    };
  }

  const apiKey = (
    explicitApiKey ??
    ((import.meta.env?.VITE_GOOGLE_API_KEY as string | undefined) || '')
  ).trim();
  const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';
  const fields = encodeURIComponent('id,name,mimeType,size,modifiedTime,description,properties');

  let metadata: PublicWorkMetadata | undefined;

  try {
    // 1. Consulta metadados públicos do arquivo
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}${keyParam}`,
    );

    if (!metaRes.ok) {
      const errBody = await metaRes.json().catch(() => ({}));
      const classification = classifyPublicDriveError(metaRes.status, errBody);
      if (classification.kind === 'unavailable') {
        return { status: 'unavailable' };
      }
      return {
        status: 'fallback',
        fileId,
        embedUrl: getDriveEmbedPreviewUrl(fileId),
        directDownloadUrl: getDriveDirectDownloadUrl(fileId),
        viewUrl: getDriveViewUrl(fileId),
        reason: classification.reason,
      };
    }

    const metaJson = (await metaRes.json()) as DrivePublicMetadataResponse;
    metadata = parsePublicMetadata(fileId, metaJson);

    // 2. Baixa os bytes do PDF diretamente do Google Drive para o navegador do leitor
    const mediaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media${keyParam}`,
    );

    if (!mediaRes.ok) {
      const errBody = await mediaRes.json().catch(() => ({}));
      const classification = classifyPublicDriveError(mediaRes.status, errBody);
      if (classification.kind === 'unavailable') {
        return { status: 'unavailable' };
      }
      return {
        status: 'fallback',
        fileId,
        metadata,
        embedUrl: getDriveEmbedPreviewUrl(fileId),
        directDownloadUrl: getDriveDirectDownloadUrl(fileId),
        viewUrl: getDriveViewUrl(fileId),
        reason: classification.reason,
      };
    }

    const buffer = await mediaRes.arrayBuffer();
    return {
      status: 'ok',
      metadata,
      pdfBytes: new Uint8Array(buffer),
    };
  } catch {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        status: 'network_error',
        message: 'Você está sem conexão com a internet. Conecte-se para abrir o trabalho.',
      };
    }
    return {
      status: 'fallback',
      fileId,
      metadata,
      embedUrl: getDriveEmbedPreviewUrl(fileId),
      directDownloadUrl: getDriveDirectDownloadUrl(fileId),
      viewUrl: getDriveViewUrl(fileId),
      reason: 'networkOrCorsFallback',
    };
  }
}

/**
 * Baixa o arquivo `.redija` publicado (quando o autor marcou "Permitir baixar o projeto (.redija)").
 */
export async function fetchPublicRedijaBlob(
  redijaFileId: string,
  pdfFileIdForMock?: string,
  explicitApiKey?: string,
): Promise<{ blob: Blob } | { directUrl: string }> {
  if (redijaFileId.startsWith('mock_pub_')) {
    const store = readMockStore();
    const entry =
      (pdfFileIdForMock ? store[pdfFileIdForMock] : undefined) ||
      Object.values(store).find((item) => item.redijaFileId === redijaFileId);
    if (!entry?.redijaJson) {
      throw new Error('O arquivo .redija publicado não está mais disponível.');
    }
    return { blob: new Blob([entry.redijaJson], { type: REDIJA_MIME_TYPE }) };
  }

  const apiKey = (
    explicitApiKey ??
    ((import.meta.env?.VITE_GOOGLE_API_KEY as string | undefined) || '')
  ).trim();
  const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(redijaFileId)}?alt=media${keyParam}`,
  );

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const classification = classifyPublicDriveError(res.status, errBody);
    if (classification.kind === 'unavailable') {
      throw new Error('O arquivo .redija não está mais disponível.');
    }
    return { directUrl: getDriveDirectDownloadUrl(redijaFileId) };
  }

  const buffer = await res.arrayBuffer();
  return { blob: new Blob([buffer], { type: REDIJA_MIME_TYPE }) };
}
