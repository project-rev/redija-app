// =====================================================================
// RedijaApp: Sistema de Backup Local de Emergência (Runtime Shield)
// Salva snapshots instantâneos leves no navegador antes de
// operações de risco (sincronização com nuvem, importação, migração).
// =====================================================================

import { DocumentProject } from '@/types/document';

const EMERGENCY_PREFIX = 'redija:emergency_backup:';
const EMERGENCY_INDEX_KEY = 'redija:emergency_backups_index';
const MAX_SNAPSHOTS_PER_PROJECT = 1;
const MAX_TOTAL_SNAPSHOTS = 3;
/** Limite máximo por snapshot (~200 KB) para nunca esgotar a cota de ~5 MB do localStorage. */
const MAX_SNAPSHOT_CHARS = 200_000;

export interface EmergencySnapshot {
  id: string;
  projectId: string;
  projectName: string;
  timestamp: string;
  project: DocumentProject;
}

/**
 * Remove TODAS as chaves de backup de emergência do localStorage (inclusive órfãs fora do índice).
 * Usado para recuperar espaço caso o localStorage esteja próximo do limite (ex.: antes de salvar sessão).
 */
export function purgeAllEmergencySnapshots(): number {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 0;
  }

  let removed = 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(EMERGENCY_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
      removed++;
    }
    localStorage.removeItem(EMERGENCY_INDEX_KEY);
  } catch {
    // Fallback para mocks de localStorage que não implementam .length/.key()
    try {
      const rawIndex = localStorage.getItem(EMERGENCY_INDEX_KEY);
      if (rawIndex) {
        const index: unknown = JSON.parse(rawIndex);
        if (Array.isArray(index)) {
          for (const key of index) {
            if (typeof key === 'string') {
              localStorage.removeItem(key);
              removed++;
            }
          }
        }
      }
      localStorage.removeItem(EMERGENCY_INDEX_KEY);
    } catch {
      // Ignora erros ao limpar
    }
  }
  return removed;
}

/**
 * Estima rapidamente o tamanho em caracteres do projeto sem alocar strings nem clonar objetos,
 * interrompendo assim que ultrapassa `limit`. Evita `structuredClone` e `JSON.stringify`
 * na Main Thread quando o projeto possui imagens embutidas (até 250 MB).
 */
export function estimateProjectChars(project: DocumentProject, limit = MAX_SNAPSHOT_CHARS): number {
  let total = 256;
  const add = (val?: string | null): boolean => {
    if (val) total += val.length;
    return total > limit;
  };

  if (
    add(project.name) ||
    add(project.metadata.institutionLogoDataUrl) ||
    add(project.metadata.coverBackgroundImageDataUrl)
  ) {
    return total;
  }
  if (
    add(project.metadata.title) ||
    add(project.metadata.abstract) ||
    add(project.metadata.foreignAbstract) ||
    add(project.metadata.glossary) ||
    add(project.metadata.appendices) ||
    add(project.metadata.annexes)
  ) {
    return total;
  }

  const scanBlocks = (blocks?: DocumentProject['blocks']): boolean => {
    if (!blocks) return false;
    for (const block of blocks) {
      if (add(block.content)) return true;
      const meta = block.meta;
      if (!meta) continue;
      if (add(meta.imageDataUrl) || add(meta.caption) || add(meta.source)) return true;
      if (meta.subImages) {
        for (const sub of meta.subImages) {
          if (add(sub.dataUrl) || add(sub.label)) return true;
        }
      }
      if (meta.rows) {
        for (const row of meta.rows) {
          for (const cell of row) {
            if (add(cell)) return true;
          }
        }
      }
    }
    return false;
  };

  if (scanBlocks(project.blocks)) return total;
  if (scanBlocks(project.formats?.defense?.blocks)) return total;
  if (scanBlocks(project.formats?.poster?.blocks)) return total;

  for (const ref of project.references) {
    if (add(ref.authors) || add(ref.title) || add(ref.subtitle) || add(ref.url)) return total;
  }

  return total;
}

/**
 * Cria um snapshot de emergência leve do projeto no localStorage.
 * Ignora snapshots grandes (> 200 KB) antes de clonar ou serializar para nunca bloquear a UI
 * nem comprometer credenciais/preferências no localStorage.
 */
export function saveEmergencySnapshot(project: DocumentProject): EmergencySnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }

  if (estimateProjectChars(project, MAX_SNAPSHOT_CHARS) > MAX_SNAPSHOT_CHARS) {
    return null;
  }

  try {
    const snapshotId = `${project.id}_${Date.now()}`;
    const clonedProject = structuredClone(project);
    // Remove o binário CRDT Yjs do snapshot de emergência (já persistido no IndexedDB)
    delete clonedProject.yjsStateBase64;

    const snapshot: EmergencySnapshot = {
      id: snapshotId,
      projectId: project.id,
      projectName: project.name,
      timestamp: new Date().toISOString(),
      project: clonedProject,
    };

    const serialized = JSON.stringify(snapshot);
    if (serialized.length > MAX_SNAPSHOT_CHARS) {
      return null;
    }

    // Lê o índice atual e remove snapshots anteriores deste projeto antes de gravar o novo
    let index: string[] = [];
    try {
      const raw = localStorage.getItem(EMERGENCY_INDEX_KEY);
      if (raw) index = JSON.parse(raw);
    } catch {
      index = [];
    }
    if (!Array.isArray(index)) index = [];

    const storageKey = `${EMERGENCY_PREFIX}${snapshotId}`;
    const existingForProject = index.filter((k) =>
      k.startsWith(`${EMERGENCY_PREFIX}${project.id}_`),
    );
    if (existingForProject.length >= MAX_SNAPSHOTS_PER_PROJECT) {
      const toRemove = existingForProject.slice(MAX_SNAPSHOTS_PER_PROJECT - 1);
      for (const key of toRemove) {
        localStorage.removeItem(key);
        index = index.filter((k) => k !== key);
      }
    }

    // Remove excedentes globais ANTES de gravar para liberar espaço no localStorage
    while (index.length >= MAX_TOTAL_SNAPSHOTS) {
      const oldestKey = index.pop();
      if (oldestKey) {
        localStorage.removeItem(oldestKey);
      }
    }

    try {
      localStorage.setItem(storageKey, serialized);
    } catch {
      // Se ainda falhou por cota cheia, limpa backups antigos e tenta uma única vez
      purgeAllEmergencySnapshots();
      index = [];
      localStorage.setItem(storageKey, serialized);
    }

    index.unshift(storageKey);
    localStorage.setItem(EMERGENCY_INDEX_KEY, JSON.stringify(index.slice(0, MAX_TOTAL_SNAPSHOTS)));
    return snapshot;
  } catch (err) {
    console.warn('Não foi possível gravar snapshot de emergência no localStorage:', err);
    return null;
  }
}

/**
 * Recupera o snapshot de emergência mais recente de um projeto.
 */
export function getLatestEmergencySnapshot(projectId: string): EmergencySnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }

  try {
    const rawIndex = localStorage.getItem(EMERGENCY_INDEX_KEY);
    if (!rawIndex) return null;
    const index: string[] = JSON.parse(rawIndex);
    if (!Array.isArray(index)) return null;

    for (const key of index) {
      if (key.startsWith(`${EMERGENCY_PREFIX}${projectId}_`)) {
        const raw = localStorage.getItem(key);
        if (raw) {
          return JSON.parse(raw) as EmergencySnapshot;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Remove todos os snapshots de emergência de um projeto após confirmação de salvamento estável.
 */
export function clearEmergencySnapshots(projectId: string): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }

  try {
    const rawIndex = localStorage.getItem(EMERGENCY_INDEX_KEY);
    if (!rawIndex) return;
    const index: string[] = JSON.parse(rawIndex);
    if (!Array.isArray(index)) return;

    const remaining: string[] = [];
    for (const key of index) {
      if (key.startsWith(`${EMERGENCY_PREFIX}${projectId}_`)) {
        localStorage.removeItem(key);
      } else {
        remaining.push(key);
      }
    }
    if (remaining.length === 0) {
      localStorage.removeItem(EMERGENCY_INDEX_KEY);
    } else {
      localStorage.setItem(EMERGENCY_INDEX_KEY, JSON.stringify(remaining));
    }
  } catch {
    // Ignora erros ao limpar
  }
}
