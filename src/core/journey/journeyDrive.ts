// =====================================================================
// RedijaApp — Arquivo de Jornada e Sequência no Google Drive (RDJ-11)
// =====================================================================
//
// O histórico diário de palavras, recorde de sequência, conquistas da conta
// e preferência de gamificação ficam em `RedijaApp/redija-jornada.json`, marcado com
// `appProperties: { isRedijaJourney: 'true' }`.

import {
  parseAccountJourneyPayload,
  serializeAccountJourneyPayload,
  type AccountJourneyState,
} from './streakTracker';
import { isMockDriveToken } from '@/core/storage/customTemplatesDrive';
import {
  DriveRequestError,
  getOrCreateRedijaAppRootFolder,
} from '@/core/storage/googleDriveService';

export const JOURNEY_DRIVE_FILE_NAME = 'redija-jornada.json';
export const JOURNEY_DRIVE_APP_PROPERTY = 'isRedijaJourney';

const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const JSON_MIME_TYPE = 'application/json';

export interface JourneyDriveFile {
  id: string;
  modifiedTime?: string;
  createdTime?: string;
}

async function readError(res: Response, fallback: string): Promise<DriveRequestError> {
  const body = await res.json().catch(() => ({}));
  return new DriveRequestError(fallback, res.status, body);
}

export async function listJourneyDriveFiles(accessToken: string): Promise<JourneyDriveFile[]> {
  const q = encodeURIComponent(
    `appProperties has { key='${JOURNEY_DRIVE_APP_PROPERTY}' and value='true' } and trashed = false`,
  );
  const fields = encodeURIComponent('files(id, modifiedTime, createdTime)');
  const res = await fetch(
    `${DRIVE_FILES_URL}?q=${q}&fields=${fields}&orderBy=createdTime&pageSize=20`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) throw await readError(res, 'Erro ao consultar dados da jornada no Google Drive.');
  const data = (await res.json().catch(() => ({}))) as { files?: JourneyDriveFile[] };
  return [...(data.files ?? [])].sort(
    (a, b) => (a.createdTime ?? '').localeCompare(b.createdTime ?? '') || a.id.localeCompare(b.id),
  );
}

export async function loadJourneyFromDrive(
  fileId: string,
  accessToken: string,
): Promise<AccountJourneyState | null> {
  const res = await fetch(`${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw await readError(res, 'Erro ao baixar dados da jornada no Google Drive.');
  return parseAccountJourneyPayload(await res.text());
}

async function createJourneyDriveFile(content: string, accessToken: string): Promise<string> {
  const rootFolderId = await getOrCreateRedijaAppRootFolder(accessToken);
  const metadata: Record<string, unknown> = {
    name: JOURNEY_DRIVE_FILE_NAME,
    mimeType: JSON_MIME_TYPE,
    description: 'Sequência de dias, conquistas e preferências de jornada do RedijaApp',
    appProperties: { [JOURNEY_DRIVE_APP_PROPERTY]: 'true' },
  };
  if (rootFolderId) metadata.parents = [rootFolderId];

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: JSON_MIME_TYPE }));
  form.append('file', new Blob([content], { type: JSON_MIME_TYPE }));

  const res = await fetch(`${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!res.ok) throw await readError(res, 'Erro ao criar arquivo de jornada no Google Drive.');
  const data = (await res.json()) as { id: string };
  return data.id;
}

export async function saveJourneyToDrive(
  state: AccountJourneyState,
  accessToken: string,
  fileId?: string,
): Promise<string> {
  const content = serializeAccountJourneyPayload(state);
  if (fileId) {
    const res = await fetch(
      `${DRIVE_UPLOAD_URL}/${encodeURIComponent(fileId)}?uploadType=media&fields=id`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': JSON_MIME_TYPE },
        body: content,
      },
    );
    if (res.ok) return fileId;
    if (res.status !== 404) {
      throw await readError(res, 'Erro ao atualizar arquivo de jornada no Google Drive.');
    }
  }
  return createJourneyDriveFile(content, accessToken);
}

export async function deleteJourneyDriveFile(fileId: string, accessToken: string): Promise<void> {
  const res = await fetch(`${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 404) {
    throw await readError(res, 'Erro ao excluir arquivo de jornada no Google Drive.');
  }
}

export async function deleteAllJourneyDriveFiles(accessToken: string): Promise<void> {
  if (isMockDriveToken(accessToken)) return;
  const files = await listJourneyDriveFiles(accessToken);
  for (const file of files) {
    await deleteJourneyDriveFile(file.id, accessToken);
  }
}
