// =====================================================================
// RedijaApp — Armazenamento Local Isolado de Configurações de IA (RDJ-10.2)
// =====================================================================
//
// Privacidade por design:
// - Banco IndexedDB dedicado (`redija_ai_local_settings`), completamente separado
//   da tabela de projetos (`projects`).
// - NUNCA serializado em `.redija`, NUNCA sincronizado com o Google Drive e
//   NUNCA enviado a servidores do RedijaApp.

import Dexie, { type Table } from 'dexie';

export type AiProviderId = 'gemini' | 'openai' | 'local';

export interface AiSettingsRecord {
  id: 'default';
  provider: AiProviderId;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiModel: string;
  privacyAccepted: boolean;
  academicIntegrityAcknowledged: boolean;
  localModelId: string;
  localModelDownloaded: boolean;
  localModelSizeBytes: number;
  updatedAt: string;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_LOCAL_MODEL_ID = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
export const DEFAULT_LOCAL_MODEL_SIZE_BYTES = 950 * 1024 * 1024; // ~950 MB

export function createDefaultAiSettings(): AiSettingsRecord {
  return {
    id: 'default',
    provider: 'gemini',
    geminiApiKey: '',
    geminiModel: DEFAULT_GEMINI_MODEL,
    openaiApiKey: '',
    openaiModel: DEFAULT_OPENAI_MODEL,
    privacyAccepted: false,
    academicIntegrityAcknowledged: false,
    localModelId: DEFAULT_LOCAL_MODEL_ID,
    localModelDownloaded: false,
    localModelSizeBytes: DEFAULT_LOCAL_MODEL_SIZE_BYTES,
    updatedAt: new Date().toISOString(),
  };
}

class RedijaAiSettingsDB extends Dexie {
  aiSettings!: Table<AiSettingsRecord, 'default'>;

  constructor() {
    super('redija_ai_local_settings');
    this.version(1).stores({
      aiSettings: 'id',
    });
  }
}

const aiDb = new RedijaAiSettingsDB();

export async function loadAiSettings(): Promise<AiSettingsRecord> {
  try {
    const existing = await aiDb.aiSettings.get('default');
    if (!existing) return createDefaultAiSettings();
    return { ...createDefaultAiSettings(), ...existing, id: 'default' };
  } catch {
    return createDefaultAiSettings();
  }
}

export async function saveAiSettings(
  patch: Partial<Omit<AiSettingsRecord, 'id'>>,
): Promise<AiSettingsRecord> {
  const current = await loadAiSettings();
  const next: AiSettingsRecord = {
    ...current,
    ...patch,
    id: 'default',
    updatedAt: new Date().toISOString(),
  };
  await aiDb.aiSettings.put(next);
  return next;
}

export async function removeProviderApiKey(
  provider: 'gemini' | 'openai',
): Promise<AiSettingsRecord> {
  if (provider === 'gemini') {
    return saveAiSettings({ geminiApiKey: '' });
  }
  return saveAiSettings({ openaiApiKey: '' });
}

export async function clearAllAiSettings(): Promise<void> {
  await aiDb.aiSettings.clear();
}

export function getActiveApiKey(settings: AiSettingsRecord): string {
  if (settings.provider === 'gemini') return settings.geminiApiKey.trim();
  if (settings.provider === 'openai') return settings.openaiApiKey.trim();
  return '';
}

export function isAiReadyToUse(settings: AiSettingsRecord): boolean {
  if (!settings.privacyAccepted) return false;
  if (settings.provider === 'local') {
    return settings.localModelDownloaded;
  }
  return getActiveApiKey(settings).length > 0;
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}
