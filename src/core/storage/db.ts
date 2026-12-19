// =====================================================================
// RedijaApp: Camada de Persistência Local (IndexedDB via Dexie)
// =====================================================================

import Dexie, { type Table } from 'dexie';
import { DocumentProject, RedijaBackupFile, ReferenceType } from '@/types/document';
import { validateProjectQuota } from './imageQuota';
import { normalizeProject } from './schemaNormalizer';
import { saveEmergencySnapshot } from './emergencyBackup';
import { addDriveTombstone } from './driveTrash';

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

export class RedijaDatabase extends Dexie {
  projects!: Table<DocumentProject, string>;
  universePackages!: Table<CachedUniversePackage, string>;
  customTemplates!: Table<StoredCustomTemplate, string>;
  institutionLogos!: Table<CachedInstitutionLogo, string>;
  library!: Table<StoredLibraryReference, string>;
  libraryFolders!: Table<StoredLibraryFolder, string>;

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
  }
}

export const db = new RedijaDatabase();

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
 * Obtém um projeto pelo seu ID.
 */
export async function getProject(id: string): Promise<DocumentProject | undefined> {
  const p = await db.projects.get(id);
  return p ? normalizeProject(p) : undefined;
}

/**
 * Salva (cria ou atualiza) um projeto no IndexedDB, atualizando o campo `updatedAt`.
 * Também salva um snapshot de emergência prévio no localStorage para blindagem total.
 */
export async function saveProject(
  project: DocumentProject,
  touchTimestamp = true,
): Promise<DocumentProject> {
  saveEmergencySnapshot(project);
  const updated: DocumentProject = {
    ...project,
    updatedAt: touchTimestamp ? new Date().toISOString() : project.updatedAt,
  };
  await db.projects.put(updated);
  return updated;
}

/**
 * Duplica um projeto existente com novo ID e sufixo "(Cópia)".
 */
export async function duplicateProject(id: string): Promise<DocumentProject | undefined> {
  const original = await db.projects.get(id);
  if (!original) return undefined;

  const nowIso = new Date().toISOString();
  const clone: DocumentProject = {
    ...structuredClone(original),
    id: crypto.randomUUID(),
    name: `${original.name} (Cópia)`,
    updatedAt: nowIso,
    journey: {
      createdAt: nowIso,
      baselineReferenceIds: original.references.map((r) => r.id),
      unlockedAchievements: {},
      pdfExports: [],
    },
  };
  delete clone.publicLink;

  await db.projects.put(clone);
  return clone;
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
  return restored;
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
 * Se o banco estiver vazio para esta sessão, retorna lista vazia sem criar projetos automaticamente.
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
  const activeProject = found ?? (all.length > 0 ? all[0] : null);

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
 * Serializa um projeto para o formato de arquivo de backup `.redija`.
 */
export function serializeBackup(project: DocumentProject): string {
  const payload: RedijaBackupFile = {
    version: 1,
    exportedAt: new Date().toISOString(),
    project,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Lê e valida um arquivo `.redija` (ou JSON de projeto), atribuindo um novo ID
 * para evitar colisões caso o projeto já exista localmente.
 */
export function parseBackup(jsonString: string): DocumentProject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Arquivo inválido: o conteúdo não é um JSON válido.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Estrutura de arquivo .redija inválida.');
  }

  const candidate =
    'project' in parsed && parsed.project && typeof parsed.project === 'object'
      ? (parsed.project as Partial<DocumentProject>)
      : (parsed as Partial<DocumentProject>);

  if (
    typeof candidate.name !== 'string' ||
    !candidate.metadata ||
    !Array.isArray(candidate.blocks) ||
    !Array.isArray(candidate.references)
  ) {
    throw new Error(
      'O arquivo selecionado não contém os dados obrigatórios de um projeto do RedijaApp.',
    );
  }

  const projectToImport: DocumentProject = {
    id: crypto.randomUUID(),
    name: candidate.name,
    templateType: candidate.templateType ?? 'tcc',
    metadata: {
      title: candidate.metadata.title ?? '',
      subtitle: candidate.metadata.subtitle ?? '',
      author: candidate.metadata.author ?? '',
      advisor: candidate.metadata.advisor ?? '',
      nature: candidate.metadata.nature ?? '',
      institution: candidate.metadata.institution ?? '',
      course: candidate.metadata.course ?? '',
      location: candidate.metadata.location ?? '',
      year: candidate.metadata.year ?? String(new Date().getFullYear()),
      abstract: candidate.metadata.abstract ?? '',
      keywords: Array.isArray(candidate.metadata.keywords) ? candidate.metadata.keywords : [],
      coadvisor: candidate.metadata.coadvisor,
      includeApprovalPage: candidate.metadata.includeApprovalPage,
      approvalDate: candidate.metadata.approvalDate,
      committeeMembers: candidate.metadata.committeeMembers,
      includeFiguresList: candidate.metadata.includeFiguresList,
      includeBoxesList: candidate.metadata.includeBoxesList,
      includeTablesList: candidate.metadata.includeTablesList,
      institutionLogoDataUrl: candidate.metadata.institutionLogoDataUrl,
      abbreviations: candidate.metadata.abbreviations,
      symbols: candidate.metadata.symbols,
      glossary: candidate.metadata.glossary,
      appendices: candidate.metadata.appendices,
      annexes: candidate.metadata.annexes,
    },
    templateConfig: candidate.templateConfig,
    sidebarConfig: candidate.sidebarConfig,
    sourceProjectId: candidate.sourceProjectId ?? candidate.generatedFrom?.id,
    sourceProjectName: candidate.sourceProjectName ?? candidate.generatedFrom?.name,
    generatedFrom:
      candidate.generatedFrom ??
      (candidate.sourceProjectId && candidate.sourceProjectName
        ? { id: candidate.sourceProjectId, name: candidate.sourceProjectName }
        : undefined),
    ...(candidate.journey ? { journey: candidate.journey } : {}),
    blocks: candidate.blocks,
    references: candidate.references,
    updatedAt: new Date().toISOString(),
  };

  const quotaCheck = validateProjectQuota(projectToImport);
  if (!quotaCheck.valid) {
    throw new Error(quotaCheck.error);
  }

  return projectToImport;
}
