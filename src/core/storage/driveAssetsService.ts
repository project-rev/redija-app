import type { DocumentProject } from '@/types/document';

export interface DriveAssetRef {
  driveFileId: string;
  mime: string;
  byteSize: number;
}

export type DriveAssetSerializationMode = 'externalized' | 'inline';

/**
 * Decide se o projeto deve externalizar imagens para `RedijaApp/_assets/` no Drive
 * ou mantê-las inline no `.redija` v2.
 *
 * Regra de segurança (escopo `drive.file`):
 * - Projetos compartilhados (`isSharedWithMe` ou `sharedBy`), com link público ativo
 *   (`publicLink`) ou em exportação manual permanecem `inline` para evitar `403`/`404`
 *   em colaboradores/leitores.
 * - Projetos solo no Drive usam `externalized` (upload único por hash).
 */
export function resolveDriveAssetMode(
  project: Pick<
    DocumentProject,
    'isSharedWithMe' | 'sharedBy' | 'publicLink' | 'hasCollaborators'
  >,
  options?: { forceInline?: boolean },
): DriveAssetSerializationMode {
  if (options?.forceInline) return 'inline';
  if (project.isSharedWithMe) return 'inline';
  if (project.sharedBy) return 'inline';
  if (project.hasCollaborators) return 'inline';
  if (project.publicLink) return 'inline';
  return 'externalized';
}

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const ROOT_FOLDER_NAME = 'RedijaApp';
const ASSETS_FOLDER_NAME = '_assets';
const MAX_CONCURRENT_UPLOADS = 3;

const folderCacheByToken = new Map<string, string>();
const knownAssetIdsByHash = new Map<string, DriveAssetRef>();

export function clearDriveAssetsCacheForTests(): void {
  folderCacheByToken.clear();
  knownAssetIdsByHash.clear();
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function extensionFromMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('svg')) return 'svg';
  return 'png';
}

function sanitizeAssetHashForQuery(hash: string): string {
  return hash.replace(/[^a-zA-Z0-9:_-]/g, '');
}

async function ensureFolder(
  accessToken: string,
  name: string,
  parentId?: string,
): Promise<string> {
  const cacheKey = `${accessToken.slice(-12)}:${parentId ?? 'root'}:${name}`;
  const cached = folderCacheByToken.get(cacheKey);
  if (cached) return cached;

  const parentClause = parentId ? `'${escapeDriveQueryValue(parentId)}' in parents and ` : '';
  const q = encodeURIComponent(
    `${parentClause}name = '${escapeDriveQueryValue(name)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
  );

  const searchRes = await fetch(
    `${DRIVE_API_BASE}/files?q=${q}&fields=files(id,name)&pageSize=1`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!searchRes.ok) {
    throw new Error(`Falha ao localizar pasta "${name}" no Drive (${searchRes.status})`);
  }
  const searchJson = (await searchRes.json()) as { files?: Array<{ id: string }> };
  const existingId = searchJson.files?.[0]?.id;
  if (existingId) {
    folderCacheByToken.set(cacheKey, existingId);
    return existingId;
  }

  const createRes = await fetch(`${DRIVE_API_BASE}/files?fields=id`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Falha ao criar pasta "${name}" no Drive (${createRes.status})`);
  }
  const created = (await createRes.json()) as { id: string };
  folderCacheByToken.set(cacheKey, created.id);
  return created.id;
}

export async function ensureDriveAssetsFolder(accessToken: string): Promise<string> {
  const rootId = await ensureFolder(accessToken, ROOT_FOLDER_NAME);
  return ensureFolder(accessToken, ASSETS_FOLDER_NAME, rootId);
}

/**
 * Consulta em lote na pasta `RedijaApp/_assets` se os hashes já existem no Drive
 * (idempotência entre dispositivos).
 */
export async function lookupExistingDriveAssets(
  accessToken: string,
  folderId: string,
  hashes: string[],
): Promise<Record<string, DriveAssetRef>> {
  const found: Record<string, DriveAssetRef> = {};
  const remaining: string[] = [];

  for (const h of hashes) {
    const cached = knownAssetIdsByHash.get(h);
    if (cached) {
      found[h] = cached;
    } else {
      remaining.push(h);
    }
  }

  if (remaining.length === 0) return found;

  // Divide em lotes para respeitar limites de query do Drive
  const batchSize = 20;
  for (let i = 0; i < remaining.length; i += batchSize) {
    const chunk = remaining.slice(i, i + batchSize);
    const clauses = chunk
      .map((h) => `appProperties has { key='redijaAssetHash' and value='${escapeDriveQueryValue(sanitizeAssetHashForQuery(h))}' }`)
      .join(' or ');
    const q = encodeURIComponent(
      `'${escapeDriveQueryValue(folderId)}' in parents and trashed = false and (${clauses})`,
    );

    const res = await fetch(
      `${DRIVE_API_BASE}/files?q=${q}&fields=files(id,mimeType,size,appProperties)&pageSize=100`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) continue;

    const json = (await res.json()) as {
      files?: Array<{
        id: string;
        mimeType?: string;
        size?: string;
        appProperties?: Record<string, string>;
      }>;
    };

    for (const file of json.files ?? []) {
      const hash = file.appProperties?.redijaAssetHash;
      if (!hash) continue;
      const ref: DriveAssetRef = {
        driveFileId: file.id,
        mime: file.mimeType || 'application/octet-stream',
        byteSize: Number(file.size || 0),
      };
      knownAssetIdsByHash.set(hash, ref);
      found[hash] = ref;
    }
  }

  return found;
}

async function uploadSingleAssetBlob(
  accessToken: string,
  folderId: string,
  hash: string,
  blob: Blob,
): Promise<DriveAssetRef> {
  const mime = blob.type || 'application/octet-stream';
  const safeHash = sanitizeAssetHashForQuery(hash).replace(/[^a-zA-Z0-9_-]/g, '_');
  const ext = extensionFromMime(mime);

  const metadata = {
    name: `${safeHash}.${ext}`,
    parents: [folderId],
    appProperties: { redijaAssetHash: hash },
  };

  const boundary = `redija_asset_${crypto.randomUUID().replace(/-/g, '')}`;
  const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`;
  const mediaHeader = `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`;
  const footer = `\r\n--${boundary}--\r\n`;

  const body = new Blob([metaPart, mediaHeader, blob, footer], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,mimeType,size`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body,
    },
  );
  if (!res.ok) {
    throw new Error(`Falha ao enviar asset "${hash}" para o Drive (${res.status})`);
  }
  const created = (await res.json()) as { id: string; mimeType?: string; size?: string };
  const ref: DriveAssetRef = {
    driveFileId: created.id,
    mime: created.mimeType || mime,
    byteSize: Number(created.size || blob.size || 0),
  };
  knownAssetIdsByHash.set(hash, ref);
  return ref;
}

/**
 * Garante que todos os hashes informados existam em `RedijaApp/_assets/` no Drive,
 * reutilizando arquivos já existentes e limitando uploads simultâneos.
 */
export async function ensureDriveAssetsUploaded(
  accessToken: string,
  assetsByHash: Record<string, Blob>,
  existingRefs: Record<string, DriveAssetRef> = {},
): Promise<Record<string, DriveAssetRef>> {
  const hashes = Object.keys(assetsByHash);
  if (hashes.length === 0) {
    return { ...existingRefs };
  }

  const result: Record<string, DriveAssetRef> = {};
  const missingHashes: string[] = [];

  for (const hash of hashes) {
    if (existingRefs[hash]?.driveFileId) {
      result[hash] = existingRefs[hash];
      knownAssetIdsByHash.set(hash, existingRefs[hash]);
    } else if (knownAssetIdsByHash.has(hash)) {
      result[hash] = knownAssetIdsByHash.get(hash)!;
    } else {
      missingHashes.push(hash);
    }
  }

  if (missingHashes.length === 0) {
    return result;
  }

  const folderId = await ensureDriveAssetsFolder(accessToken);
  const lookedUp = await lookupExistingDriveAssets(accessToken, folderId, missingHashes);
  const stillMissing: string[] = [];

  for (const hash of missingHashes) {
    if (lookedUp[hash]) {
      result[hash] = lookedUp[hash];
    } else {
      stillMissing.push(hash);
    }
  }

  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(MAX_CONCURRENT_UPLOADS, stillMissing.length) },
    async () => {
      while (cursor < stillMissing.length) {
        const hash = stillMissing[cursor++];
        const blob = assetsByHash[hash];
        if (!blob) continue;
        result[hash] = await uploadSingleAssetBlob(accessToken, folderId, hash, blob);
      }
    },
  );
  await Promise.all(workers);

  return result;
}

/**
 * Baixa um asset binário do Drive pelo `driveFileId` como `Blob`.
 */
export async function downloadDriveAssetBlob(
  accessToken: string,
  driveFileId: string,
): Promise<Blob> {
  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Falha ao baixar asset "${driveFileId}" do Drive (${res.status})`);
  }
  return res.blob();
}
