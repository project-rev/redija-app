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
  id: string; // Ex: "@preview/charged-ieee:0.1.4"
  name: string;
  version: string;
  entrypoint: string;
  files: Record<string, string>;
  tarGzBytes?: Uint8Array;
  downloadedAt: string;
  /**
   * Capa do modelo (`[template] thumbnail` do `typst.toml`), extraída do `.tar.gz`.
   * `undefined`: ainda não verificada; `null`: o pacote não traz capa.
   */
  thumbnail?: { bytes: Uint8Array; mime: string } | null;
}

/**
 * Modelo personalizado do usuário (pacote do Typst Universe com nome próprio), por perfil.
 * `ownerEmail` é o e-mail da conta Google ou `'local'` no perfil local.
 */
export interface StoredCustomTemplate {
  id: string;
  ownerEmail: string;
  name: string;
  packageId: string;
  createdAt: string;
  updatedAt: string;
  /** Marca de exclusão: o modelo some da lista, mas a remoção chega aos outros aparelhos. */
  deletedAt: string | null;
}

/**
 * Referência bibliográfica do acervo pessoal do usuário ("Minha Biblioteca", RDJ-07), por perfil.
 * `ownerEmail` é o e-mail da conta Google ou `'local'` no perfil local.
 */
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
  /** Tombstone para sincronização não destrutiva entre dispositivos (RDJ-07.4). */
  deletedAt: string | null;
}

/**
 * Pasta de organização da biblioteca de referências (RDJ-07.5), por perfil.
 */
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

/**
 * Binário de imagem endereçado por hash (`redija-asset:<hash>`), armazenado como `Blob`
 * nativo no IndexedDB (Dexie v8) para evitar reescrever dezenas de MB de Base64 a cada auto-save.
 */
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

/**
 * Consulta síncrona de URL pronta para exibição (`blob:` ou `data:`) de um `redija-asset:<hash>`.
 */
export function getCachedAssetObjectUrl(hash: string): string | undefined {
  return assetObjectUrlCache.get(hash) ?? assetDataUrlCache.get(hash);
}

/**
 * Resolve um ponteiro `redija-asset:<hash>` para uma URL de exibição instantânea (`ObjectURL` do `Blob`)
 * sem converter megabytes para Base64 na Main Thread.
 */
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

function dataUrlToBlob(dataUrl: string): { blob: Blob; mime: string; byteSize: number } {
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

async function blobToDataUrl(blob: Blob, fallbackMime?: string): Promise<string> {
  // No navegador, FileReader.readAsDataURL codifica Base64 fora da Main Thread JS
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

/**
 * Extrai imagens `data:...` do projeto para a tabela dedicada `projectAssets` (`Blob`)
 * gravando apenas novos hashes e devolvendo um projeto enxuto com ponteiros `redija-asset:<hash>`.
 */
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

/**
 * Resolve uma lista de ponteiros `redija-asset:<hash>` em Data URLs a partir do cache em memória
 * ou da tabela `projectAssets` (`Blob`) no IndexedDB.
 */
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

/**
 * Rehidrata ponteiros `redija-asset:<hash>` de um projeto a partir do cache em memória
 * ou da tabela `projectAssets` (`Blob`) no IndexedDB.
 * Com `{ scope: 'active' }`, hidrata somente o brasão e o formato ativo (`work`, `defense` ou `poster`).
 */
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

/**
 * Solicita persistência permanente de dados ao navegador (blindagem contra despejo automático por falta de disco).
 */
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

/**
 * Verifica se o armazenamento local do navegador já possui persistência concedida.
 */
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

/**
 * Lista projetos ATIVOS (não excluídos), filtrando por proprietário quando especificado.
 * - Se `ownerEmail` for omitido/undefined: retorna todos os projetos (compatibilidade com testes e rotinas globais).
 * - Se `ownerEmail` for 'local' ou vazio: retorna apenas projetos locais (sem ownerEmail ou marcado como 'local').
 * - Se `ownerEmail` for um e-mail específico (ex: 'aluno@gmail.com'): retorna apenas projetos daquele usuário.
 */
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

/**
 * Lista os projetos que estão na Lixeira (`deletedAt` preenchido), mais recentes primeiro,
 * filtrando por proprietário quando especificado.
 */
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

/**
 * Calcula quantos dias restam na lixeira antes da exclusão definitiva (30 dias).
 */
export function getRemainingTrashDays(deletedAt?: string | null): number {
  if (!deletedAt) return TRASH_RETENTION_DAYS;
  const deletedTime = new Date(deletedAt).getTime();
  if (Number.isNaN(deletedTime)) return TRASH_RETENTION_DAYS;
  const elapsedMs = Date.now() - deletedTime;
  const remainingMs = TRASH_RETENTION_MS - elapsedMs;
  return Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
}

/**
 * Remove definitivamente os projetos cuja permanência na lixeira ultrapassou 30 dias.
 */
export async function purgeExpiredTrash(): Promise<number> {
  const trashed = await listTrashedProjects();
  const now = Date.now();
  let purgedCount = 0;

  for (const proj of trashed) {
    const deletedTime = new Date(proj.deletedAt!).getTime();
    if (!Number.isNaN(deletedTime) && now - deletedTime >= TRASH_RETENTION_MS) {
      // Se o Drive nunca confirmou a lixeira, deixa uma marca para o arquivo não voltar.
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

/**
 * Obtém um projeto pelo seu ID, já rehidratado com os binários da tabela `projectAssets`.
 */
export async function getProject(id: string): Promise<DocumentProject | undefined> {
  const p = await db.projects.get(id);
  return p ? hydrateProjectAssets(normalizeProject(p)) : undefined;
}

/**
 * Salva (cria ou atualiza) um projeto no IndexedDB, atualizando o campo `updatedAt`.
 * Imagens em Base64 são gravadas uma única vez na tabela `projectAssets` (`Blob`),
 * mantendo o registro em `db.projects` leve durante a digitação.
 * Também salva um snapshot de emergência prévio no localStorage para blindagem total
 * (pode ser omitido no auto-save contínuo de digitação via `skipEmergencySnapshot`).
 */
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

/**
 * Duplica um projeto existente com novo ID e sufixo "(Cópia)".
 */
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

/**
 * Lista TODOS os projetos de um proprietário (ativos e na lixeira). Usado pela sincronização
 * com o Drive, que precisa saber o que o usuário excluiu para nunca reimportar.
 */
export async function listAllProjectsForOwner(ownerEmail: string): Promise<DocumentProject[]> {
  const all = await db.projects.toArray();
  return all.filter((p) => p.ownerEmail === ownerEmail).map(normalizeProject);
}

/**
 * Move um projeto para a Lixeira (retenção de 30 dias).
 */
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

/**
 * Restaura um projeto da Lixeira para a lista principal.
 * `name` permite renomear na restauração (ex.: para evitar conflito com outro projeto ativo).
 */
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

/**
 * Atualiza apenas a marcação de sincronização da lixeira com o Drive (sem tocar em `updatedAt`).
 */
export async function setProjectDriveTrashSync(
  id: string,
  driveTrashSync: DocumentProject['driveTrashSync'],
): Promise<void> {
  const target = await db.projects.get(id);
  if (!target) return;
  await db.projects.put({ ...target, driveTrashSync });
}

/**
 * Exclui permanentemente um projeto do IndexedDB.
 */
export async function deleteProject(id: string): Promise<void> {
  await db.projects.delete(id);
}

/**
 * Carrega a lista de projetos do banco IndexedDB e o projeto ativo da sessão atual (se houver).
 * Isola projetos locais de projetos de contas Google.
 * Hidrata apenas os assets do formato ativo para boot mais rápido.
 */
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

/**
 * Serializa um projeto para o formato de arquivo de backup `.redija` (v2 colaborativo com Yjs + snapshot).
 */
export function serializeBackup(project: DocumentProject): string {
  return serializeRedijaPayload(project);
}

/**
 * Lê e valida um arquivo `.redija` (v1 ou v2 colaborativo), atribuindo um novo ID
 * para evitar colisões caso o projeto já exista localmente.
 */
export function parseBackup(jsonString: string): DocumentProject {
  const { project: projectToImport } = parseRedijaPayload(jsonString, { assignNewId: true });

  const quotaCheck = validateProjectQuota(projectToImport);
  if (!quotaCheck.valid) {
    throw new Error(quotaCheck.error);
  }

  return projectToImport;
}
