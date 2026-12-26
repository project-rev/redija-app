// =====================================================================
// RedijaApp: Camada de Persistência Local (IndexedDB via Dexie)
// =====================================================================

import Dexie, { type Table } from 'dexie';
import { DocumentProject, ReferenceType } from '@/types/document';
import { validateProjectQuota } from './imageQuota';
import { normalizeProject } from './schemaNormalizer';
import { clearEmergencySnapshots, saveEmergencySnapshot } from './emergencyBackup';
import { addDriveTombstone } from './driveTrash';
import {
  base64ToUint8,
  collectProjectAssetReferences,
  type CollectAssetReferencesOptions,
  extractProjectBinaryAssets,
  parseRedijaPayload,
  rehydrateProjectBinaryAssets,
  serializeRedijaPayload,
  uint8ToBase64,
} from '@/core/collaboration/yjsDocument';

const ACTIVE_PROJECT_KEY = 'redija:activeProjectId';
export const TRASH_RETENTION_DAYS = 30;
const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface CachedUniversePackage {
  id: string;
  name: string;
  version: string;
  entrypoint: string;
  files: Record<string, string>;
  tarGzBytes?: Uint8Array;
  downloadedAt: string;
  thumbnail?: { bytes: Uint8Array; mime: string } | null;
}

export interface StoredCustomTemplate {
  id: string;
  ownerEmail: string;
  name: string;
  packageId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface StoredLibraryReference {
  id: string;
  ownerEmail: string;
  type?: ReferenceType;
  authors: string;
  title: string;
  subtitle?: string;
  edition?: string;
  city: string;
  publisher: string;
  year: string;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  institution?: string;
  degree?: string;
  url?: string;
  accessDate?: string;
  doi?: string;
  isbn?: string;
  folderId: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface StoredLibraryFolder {
  id: string;
  ownerEmail: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CachedInstitutionLogo {
  institutionKey: string;
  dataUrl: string;
  updatedAt: string;
}

export interface StoredProjectAsset {
  hash: string;
  blob: Blob;
  mime: string;
  byteSize: number;
  updatedAt: string;
}

const MAX_ASSET_DATA_URL_CACHE = 128;
const assetDataUrlCache = new Map<string, string>();
const MAX_ASSET_OBJECT_URL_CACHE = 128;
const assetObjectUrlCache = new Map<string, string>();

function cacheAssetDataUrl(hash: string, dataUrl: string): void {
  if (assetDataUrlCache.has(hash)) {
    assetDataUrlCache.delete(hash);
  } else if (assetDataUrlCache.size >= MAX_ASSET_DATA_URL_CACHE) {
    const oldest = assetDataUrlCache.keys().next().value;
    if (oldest !== undefined) {
      assetDataUrlCache.delete(oldest);
    }
  }
  assetDataUrlCache.set(hash, dataUrl);
}

function cacheAssetObjectUrl(hash: string, objectUrl: string): void {
  if (assetObjectUrlCache.has(hash)) {
    assetObjectUrlCache.delete(hash);
  } else if (assetObjectUrlCache.size >= MAX_ASSET_OBJECT_URL_CACHE) {
    const oldestEntry = assetObjectUrlCache.entries().next().value;
    if (oldestEntry !== undefined) {
      const [oldestKey, oldestUrl] = oldestEntry;
      assetObjectUrlCache.delete(oldestKey);
      if (
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function' &&
        oldestUrl.startsWith('blob:')
      ) {
        URL.revokeObjectURL(oldestUrl);
      }
    }
  }
  assetObjectUrlCache.set(hash, objectUrl);
}

export function clearAssetDataUrlCacheForTests(): void {
  assetDataUrlCache.clear();
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    for (const url of assetObjectUrlCache.values()) {
      if (url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
      }
    }
  }
  assetObjectUrlCache.clear();
}

export function getCachedAssetObjectUrl(hash: string): string | undefined {
  return assetObjectUrlCache.get(hash) ?? assetDataUrlCache.get(hash);
}

export async function resolveAssetObjectUrl(hash: string): Promise<string | null> {
  const cached = getCachedAssetObjectUrl(hash);
  if (cached) return cached;

  const row = await db.projectAssets.get(hash);
  if (!row) return null;

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(row.blob);
    cacheAssetObjectUrl(hash, objectUrl);
    return objectUrl;
  }

  const dataUrl = await blobToDataUrl(row.blob, row.mime);
  cacheAssetDataUrl(hash, dataUrl);
  return dataUrl;
}

export function dataUrlToBlob(dataUrl: string): { blob: Blob; mime: string; byteSize: number } {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    const encoded = new TextEncoder().encode(dataUrl);
    return {
      blob: new Blob([encoded], { type: 'application/octet-stream' }),
      mime: 'application/octet-stream',
      byteSize: encoded.byteLength,
    };
  }
  const header = dataUrl.slice(0, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mime = mimeMatch?.[1] || 'application/octet-stream';

  if (/;base64$/i.test(header)) {
    const bytes = new Uint8Array(base64ToUint8(payload));
    return {
      blob: new Blob([bytes], { type: mime }),
      mime,
      byteSize: bytes.byteLength,
    };
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(payload);
  } catch {
    decoded = payload;
  }
  const bytes = new TextEncoder().encode(decoded);
  return {
    blob: new Blob([bytes], { type: mime }),
    mime,
    byteSize: bytes.byteLength,
  };
}

export async function blobToDataUrl(blob: Blob, fallbackMime?: string): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            resolve(reader.result);
          } else {
            reject(new Error('FileReader result is not a string'));
          }
        };
        reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
        reader.readAsDataURL(blob);
      });
      if (dataUrl.startsWith('data:')) {
        return dataUrl;
      }
    } catch {
      // Fallback para ambientes sem suporte completo a FileReader
    }
  }

  const buffer =
    typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await new Response(blob).arrayBuffer();
  const mime = blob.type || fallbackMime || 'application/octet-stream';
  return `data:${mime};base64,${uint8ToBase64(new Uint8Array(buffer))}`;
}

/**
 * Lê os `Blob`s da tabela `projectAssets` para os hashes informados (usado pelo Drive Asset Store).
 */
export async function getProjectAssetBlobs(hashes: string[]): Promise<Record<string, Blob>> {
  if (hashes.length === 0) return {};
  const rows = await db.projectAssets.bulkGet(hashes);
  const result: Record<string, Blob> = {};
  for (let i = 0; i < hashes.length; i++) {
    const row = rows[i];
    if (row?.blob) {
      result[hashes[i]] = row.blob;
    }
  }
  return result;
}

/**
 * Lê apenas o tamanho em bytes (`byteSize`) dos assets salvos na tabela `projectAssets`,
 * sem converter Blobs em Base64 nem alocar ObjectURLs.
 */
export async function getProjectAssetByteSizes(
  hashes: string[],
): Promise<Record<string, number>> {
  if (hashes.length === 0) return {};
  const rows = await db.projectAssets.bulkGet(hashes);
  const result: Record<string, number> = {};
  for (let i = 0; i < hashes.length; i++) {
    const row = rows[i];
    if (row && typeof row.byteSize === 'number') {
      result[hashes[i]] = row.byteSize;
    }
  }
  return result;
}

/**
 * Persiste `Blob`s baixados do Drive diretamente na tabela `projectAssets` (cache-first).
 */
export async function saveProjectAssetBlobs(
  entries: Array<{ hash: string; blob: Blob; mime?: string }>,
): Promise<void> {
  if (entries.length === 0) return;
  const nowIso = new Date().toISOString();
  const rows: StoredProjectAsset[] = entries.map(({ hash, blob, mime }) => ({
    hash,
    blob,
    mime: mime || blob.type || 'application/octet-stream',
    byteSize: blob.size,
    updatedAt: nowIso,
  }));
  await db.projectAssets.bulkPut(rows);
}

export class RedijaDatabase extends Dexie {
  projects!: Table<DocumentProject, string>;
  universePackages!: Table<CachedUniversePackage, string>;
  customTemplates!: Table<StoredCustomTemplate, string>;
  institutionLogos!: Table<CachedInstitutionLogo, string>;
  library!: Table<StoredLibraryReference, string>;
  libraryFolders!: Table<StoredLibraryFolder, string>;
  projectAssets!: Table<StoredProjectAsset, string>;

  constructor() {
    super('RedijaAppDB');
    this.version(1).stores({
      projects: 'id, updatedAt, name, templateType',
    });
    this.version(2).stores({
      projects: 'id, updatedAt, name, templateType, deletedAt',
    });
    this.version(3).stores({
      projects: 'id, updatedAt, name, templateType, deletedAt, driveFileId, ownerEmail',
    });
    this.version(4).stores({
      projects: 'id, updatedAt, name, templateType, deletedAt, driveFileId, ownerEmail',
      universePackages: 'id, name, version, downloadedAt',
    });
    this.version(5).stores({
      projects: 'id, updatedAt, name, templateType, deletedAt, driveFileId, ownerEmail',
      universePackages: 'id, name, version, downloadedAt',
      customTemplates: 'id, ownerEmail, packageId',
    });
    this.version(6).stores({
      projects: 'id, updatedAt, name, templateType, deletedAt, driveFileId, ownerEmail',
      universePackages: 'id, name, version, downloadedAt',
      customTemplates: 'id, ownerEmail, packageId',
      institutionLogos: 'institutionKey, updatedAt',
    });
    this.version(7).stores({
      projects: 'id, updatedAt, name, templateType, deletedAt, driveFileId, ownerEmail',
      universePackages: 'id, name, version, downloadedAt',
      customTemplates: 'id, ownerEmail, packageId',
      institutionLogos: 'institutionKey, updatedAt',
      library: 'id, ownerEmail, folderId, updatedAt',
      libraryFolders: 'id, ownerEmail, updatedAt',
    });
    this.version(8).stores({
      projects: 'id, updatedAt, name, templateType, deletedAt, driveFileId, ownerEmail',
      universePackages: 'id, name, version, downloadedAt',
      customTemplates: 'id, ownerEmail, packageId',
      institutionLogos: 'institutionKey, updatedAt',
      library: 'id, ownerEmail, folderId, updatedAt',
      libraryFolders: 'id, ownerEmail, updatedAt',
      projectAssets: 'hash, updatedAt',
    });
  }
}

export const db = new RedijaDatabase();

async function persistProjectAssets(project: DocumentProject): Promise<DocumentProject> {
  const { strippedProject, assets } = extractProjectBinaryAssets(project);
  const entries = Object.entries(assets);
  if (entries.length === 0) {
    return strippedProject;
  }

  for (const [hash, dataUrl] of entries) {
    cacheAssetDataUrl(hash, dataUrl);
  }

  const keys = entries.map(([hash]) => hash);
  const existing = await db.projectAssets.bulkGet(keys);
  const nowIso = new Date().toISOString();
  const toInsert: StoredProjectAsset[] = [];

  for (let i = 0; i < entries.length; i++) {
    if (existing[i]) continue;
    const [hash, dataUrl] = entries[i];
    const { blob, mime, byteSize } = dataUrlToBlob(dataUrl);
    toInsert.push({
      hash,
      blob,
      mime,
      byteSize,
      updatedAt: nowIso,
    });
  }

  if (toInsert.length > 0) {
    await db.projectAssets.bulkPut(toInsert);
  }

  return strippedProject;
}

export async function resolveProjectAssetDataUrls(
  refs: string[],
): Promise<Record<string, string>> {
  if (refs.length === 0) {
    return {};
  }

  const resolvedAssets: Record<string, string> = {};
  const missingRefs: string[] = [];

  for (const ref of refs) {
    const cached = assetDataUrlCache.get(ref);
    if (cached) {
      resolvedAssets[ref] = cached;
    } else {
      missingRefs.push(ref);
    }
  }

  if (missingRefs.length > 0) {
    const rows = await db.projectAssets.bulkGet(missingRefs);
    await Promise.all(
      rows.map(async (row, idx) => {
        if (!row) return;
        const hash = missingRefs[idx];
        const dataUrl = await blobToDataUrl(row.blob, row.mime);
        cacheAssetDataUrl(hash, dataUrl);
        resolvedAssets[hash] = dataUrl;
      }),
    );
  }

  return resolvedAssets;
}

export async function hydrateProjectAssets(
  project: DocumentProject,
  options?: CollectAssetReferencesOptions,
): Promise<DocumentProject> {
  const refs = collectProjectAssetReferences(project, options);
  if (refs.length === 0) {
    return project;
  }

  const resolvedAssets = await resolveProjectAssetDataUrls(refs);
  if (Object.keys(resolvedAssets).length === 0) {
    return project;
  }

  return rehydrateProjectBinaryAssets(project, resolvedAssets);
}

export async function requestStoragePersistence(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

export async function checkStoragePersistence(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persisted) {
    try {
      return await navigator.storage.persisted();
    } catch {
      return false;
    }
  }
  return false;
}

export async function listProjects(ownerEmail?: string | null): Promise<DocumentProject[]> {
  const all = await db.projects.orderBy('updatedAt').reverse().toArray();
  const active = all.filter((p) => !p.deletedAt).map(normalizeProject);
  if (ownerEmail === undefined) {
    return active;
  }
  if (!ownerEmail || ownerEmail === 'local') {
    return active.filter((p) => !p.ownerEmail || p.ownerEmail === 'local');
  }
  return active.filter((p) => p.ownerEmail === ownerEmail);
}

export async function listTrashedProjects(ownerEmail?: string | null): Promise<DocumentProject[]> {
  const all = await db.projects.toArray();
  const trashed = all
    .filter((p) => Boolean(p.deletedAt))
    .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''))
    .map(normalizeProject);
  if (ownerEmail === undefined) {
    return trashed;
  }
  if (!ownerEmail || ownerEmail === 'local') {
    return trashed.filter((p) => !p.ownerEmail || p.ownerEmail === 'local');
  }
  return trashed.filter((p) => p.ownerEmail === ownerEmail);
}

export function getRemainingTrashDays(deletedAt?: string | null): number {
  if (!deletedAt) return TRASH_RETENTION_DAYS;
  const deletedTime = new Date(deletedAt).getTime();
  if (Number.isNaN(deletedTime)) return TRASH_RETENTION_DAYS;
  const elapsedMs = Date.now() - deletedTime;
  const remainingMs = TRASH_RETENTION_MS - elapsedMs;
  return Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
}

export async function purgeExpiredTrash(): Promise<number> {
  const trashed = await listTrashedProjects();
  const now = Date.now();
  let purgedCount = 0;

  for (const proj of trashed) {
    const deletedTime = new Date(proj.deletedAt!).getTime();
    if (!Number.isNaN(deletedTime) && now - deletedTime >= TRASH_RETENTION_MS) {
      if (proj.driveFileId && proj.ownerEmail && proj.driveTrashSync !== 'synced') {
        addDriveTombstone(
          proj.ownerEmail,
          proj.driveFileId,
          proj.driveTrashSync === 'local-only' || proj.isSharedWithMe ? 'hide' : 'delete',
          proj.id,
        );
      }
      await db.projects.delete(proj.id);
      purgedCount++;
    }
  }
  return purgedCount;
}

export async function getProject(id: string): Promise<DocumentProject | undefined> {
  const p = await db.projects.get(id);
  return p ? hydrateProjectAssets(normalizeProject(p)) : undefined;
}

export async function saveProject(
  project: DocumentProject,
  touchTimestamp = true,
  options?: { skipEmergencySnapshot?: boolean },
): Promise<DocumentProject> {
  const useEmergencySnapshot = !options?.skipEmergencySnapshot;
  if (useEmergencySnapshot) {
    saveEmergencySnapshot(project);
  }
  const updated: DocumentProject = {
    ...project,
    updatedAt: touchTimestamp ? new Date().toISOString() : project.updatedAt,
  };
  const strippedForDb = await persistProjectAssets(updated);
  await db.projects.put(strippedForDb);
  if (useEmergencySnapshot) {
    clearEmergencySnapshots(project.id);
  }
  return updated;
}

export async function duplicateProject(id: string): Promise<DocumentProject | undefined> {
  const original = await db.projects.get(id);
  if (!original) return undefined;

  const strippedOriginal = await persistProjectAssets(normalizeProject(original));
  const nowIso = new Date().toISOString();
  const clone: DocumentProject = {
    ...structuredClone(strippedOriginal),
    id: crypto.randomUUID(),
    name: `${strippedOriginal.name} (Cópia)`,
    updatedAt: nowIso,
    journey: {
      createdAt: nowIso,
      baselineReferenceIds: strippedOriginal.references.map((r) => r.id),
      unlockedAchievements: {},
      pdfExports: [],
    },
  };
  delete clone.publicLink;

  await db.projects.put(clone);
  return hydrateProjectAssets(clone);
}

export async function listAllProjectsForOwner(ownerEmail: string): Promise<DocumentProject[]> {
  const all = await db.projects.toArray();
  return all.filter((p) => p.ownerEmail === ownerEmail).map(normalizeProject);
}

export async function moveProjectToTrash(
  id: string,
  driveTrashSync: DocumentProject['driveTrashSync'] = null,
): Promise<DocumentProject | undefined> {
  const target = await db.projects.get(id);
  if (!target) return undefined;
  const trashed: DocumentProject = {
    ...target,
    deletedAt: new Date().toISOString(),
    driveTrashSync,
  };
  await db.projects.put(trashed);
  return trashed;
}

export async function restoreProjectFromTrash(
  id: string,
  options: { name?: string; driveTrashSync?: DocumentProject['driveTrashSync'] } = {},
): Promise<DocumentProject | undefined> {
  const target = await db.projects.get(id);
  if (!target) return undefined;
  const restored: DocumentProject = {
    ...target,
    ...(options.name ? { name: options.name } : {}),
    deletedAt: null,
    driveTrashSync: options.driveTrashSync ?? null,
    updatedAt: new Date().toISOString(),
  };
  await db.projects.put(restored);
  return hydrateProjectAssets(normalizeProject(restored));
}

export async function setProjectDriveTrashSync(
  id: string,
  driveTrashSync: DocumentProject['driveTrashSync'],
): Promise<void> {
  const target = await db.projects.get(id);
  if (!target) return;
  await db.projects.put({ ...target, driveTrashSync });
}

/**
 * Remove blobs órfãos de `db.projectAssets` que não são mais referenciados
 * por nenhum projeto (ativo ou na lixeira), evitando crescimento indefinido do IndexedDB.
 */
export async function gcOrphanProjectAssets(): Promise<number> {
  const allProjects = await db.projects.toArray();
  const referenced = new Set<string>();
  for (const proj of allProjects) {
    for (const ref of collectProjectAssetReferences(proj, { scope: 'all' })) {
      referenced.add(ref);
    }
  }

  const allAssetKeys = await db.projectAssets.toCollection().primaryKeys();
  const orphanKeys = (allAssetKeys as string[]).filter((key) => !referenced.has(key));
  if (orphanKeys.length > 0) {
    await db.projectAssets.bulkDelete(orphanKeys);
    for (const key of orphanKeys) {
      assetDataUrlCache.delete(key);
    }
  }
  return orphanKeys.length;
}

export async function deleteProject(id: string): Promise<void> {
  await db.projects.delete(id);
  await gcOrphanProjectAssets().catch(() => 0);
}

export async function loadInitialActiveProject(ownerEmail?: string | null): Promise<{
  activeProject: DocumentProject | null;
  allProjects: DocumentProject[];
  trashedProjects: DocumentProject[];
}> {
  await purgeExpiredTrash();
  const all = await listProjects(ownerEmail);
  const trashedProjects = await listTrashedProjects(ownerEmail);

  const scopeKey =
    ownerEmail && ownerEmail !== 'local'
      ? `${ACTIVE_PROJECT_KEY}:${ownerEmail}`
      : `${ACTIVE_PROJECT_KEY}:local`;

  let activeId: string | null = null;
  try {
    activeId = localStorage.getItem(scopeKey) || localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    activeId = null;
  }

  const found = activeId ? all.find((p) => p.id === activeId) : undefined;
  const activeCandidate = found ?? (all.length > 0 ? all[0] : null);
  const activeProject = activeCandidate
    ? await hydrateProjectAssets(activeCandidate, { scope: 'active' })
    : null;

  if (activeProject) {
    setActiveProjectId(activeProject.id, ownerEmail);
  }

  return { activeProject, allProjects: all, trashedProjects };
}

export function setActiveProjectId(id: string, ownerEmail?: string | null): void {
  try {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    const scopeKey =
      ownerEmail && ownerEmail !== 'local'
        ? `${ACTIVE_PROJECT_KEY}:${ownerEmail}`
        : `${ACTIVE_PROJECT_KEY}:local`;
    localStorage.setItem(scopeKey, id);
  } catch {
    // Ignorar se localStorage estiver indisponível
  }
}

export function serializeBackup(project: DocumentProject): string {
  return serializeRedijaPayload(project, { assetMode: 'inline' });
}

export function parseBackup(jsonString: string): DocumentProject {
  const { project: projectToImport } = parseRedijaPayload(jsonString, { assignNewId: true });

  const quotaCheck = validateProjectQuota(projectToImport);
  if (!quotaCheck.valid) {
    throw new Error(quotaCheck.error);
  }

  return projectToImport;
}
