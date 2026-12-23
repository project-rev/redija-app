// =====================================================================
// RedijaApp — Serviço Google Drive API v3 (CRUD de Projetos e Colaboração)
// =====================================================================

import { DocumentProject } from '@/types/document';
import {
  mergeCollaborativeProjects,
  parseRedijaPayload,
  serializeRedijaPayload,
} from '@/core/collaboration/yjsDocument';

const REDIJA_MIME_TYPE = 'application/json';

export interface DriveProjectSummary {
  id: string; // Google Drive fileId
  name: string;
  modifiedTime: string;
  headRevisionId?: string;
  isSharedWithMe: boolean;
  ownedByMe?: boolean;
  canEdit?: boolean;
  /** ID do projeto RedijaApp gravado em `appProperties` (ausente em arquivos legados). */
  redijaProjectId?: string;
  sharedBy?: {
    name?: string;
    email?: string;
    photoLink?: string;
  };
}

export interface DriveFileAccessInfo {
  id: string;
  name: string;
  modifiedTime: string;
  headRevisionId?: string;
  ownedByMe: boolean;
  isSharedWithMe: boolean;
  canEdit: boolean;
  sharedBy?: {
    name?: string;
    email?: string;
    photoLink?: string;
  };
}

export function buildSharedOpenUrl(fileId: string): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://app.redija.com.br';
  return `${origin}/abrir?file=${encodeURIComponent(fileId)}`;
}

/**
 * Erro de chamada à API do Drive que preserva o status HTTP e o motivo informado pelo Google
 * (ex.: 403 + `insufficientFilePermissions` vs. 403 + `userRateLimitExceeded`).
 */
export class DriveRequestError extends Error {
  readonly status: number;
  readonly reason?: string;
  constructor(fallbackMessage: string, status: number, body?: unknown) {
    const apiError = (body as { error?: { message?: string; errors?: { reason?: string }[] } })
      ?.error;
    super(apiError?.message || fallbackMessage);
    this.name = 'DriveRequestError';
    this.status = status;
    this.reason = apiError?.errors?.[0]?.reason;
  }

  /** O usuário não tem permissão para alterar o arquivo (ex.: compartilhado por outra pessoa). */
  get isPermissionDenied(): boolean {
    return (
      this.status === 403 &&
      (this.reason === 'insufficientFilePermissions' || this.reason === 'forbidden')
    );
  }
}

export interface Collaborator {
  id: string; // Permission ID do Google
  displayName: string;
  emailAddress: string;
  role: 'owner' | 'writer' | 'reader';
  photoLink?: string;
}

interface GoogleDriveApiFile {
  id: string;
  name: string;
  modifiedTime: string;
  headRevisionId?: string;
  ownedByMe?: boolean;
  capabilities?: { canEdit?: boolean };
  sharedWithMeTime?: string;
  sharingUser?: { displayName?: string; emailAddress?: string; photoLink?: string };
  owners?: { displayName?: string; emailAddress?: string; photoLink?: string }[];
  appProperties?: Record<string, string>;
}

/**
 * Consulta metadados, revisão atual (`headRevisionId`), propriedade (`ownedByMe`)
 * e permissão efetiva (`capabilities.canEdit`) de um arquivo no Google Drive.
 */
export async function getDriveFileAccessInfo(
  fileId: string,
  accessToken: string,
): Promise<DriveFileAccessInfo> {
  if (accessToken.startsWith('mock_dev_token')) {
    return {
      id: fileId,
      name: 'Trabalho Compartilhado',
      modifiedTime: new Date().toISOString(),
      headRevisionId: 'mock_rev_1',
      ownedByMe: true,
      isSharedWithMe: false,
      canEdit: true,
    };
  }

  const fields = encodeURIComponent(
    'id, name, modifiedTime, headRevisionId, ownedByMe, capabilities(canEdit), sharedWithMeTime, sharingUser, owners',
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new DriveRequestError(
      res.status === 404 || res.status === 403
        ? 'Você não tem permissão para acessar este trabalho. Autorize o acesso ou peça permissão ao proprietário.'
        : 'Não foi possível consultar o arquivo no Google Drive.',
      res.status,
      err,
    );
  }

  const f = (await res.json()) as GoogleDriveApiFile;
  const ownedByMe = f.ownedByMe !== false && !f.sharedWithMeTime;
  const isSharedWithMe = Boolean(f.sharedWithMeTime) || f.ownedByMe === false;
  const owner = f.owners?.[0];
  const sharing = f.sharingUser;

  return {
    id: f.id,
    name: (f.name || 'Trabalho Compartilhado').replace(/\.redija$/i, ''),
    modifiedTime: f.modifiedTime || new Date().toISOString(),
    headRevisionId: f.headRevisionId,
    ownedByMe,
    isSharedWithMe,
    canEdit: f.capabilities?.canEdit !== false,
    sharedBy: isSharedWithMe
      ? {
          name: owner?.displayName || sharing?.displayName || 'Outro usuário',
          email: owner?.emailAddress || sharing?.emailAddress || '',
          photoLink: owner?.photoLink || sharing?.photoLink || '',
        }
      : undefined,
  };
}

interface GoogleDrivePermissionApi {
  id: string;
  displayName?: string;
  emailAddress?: string;
  role?: 'owner' | 'writer' | 'reader';
  photoLink?: string;
}

/**
 * Busca no Google Drive se já existe um arquivo .redija correspondente a este projeto.
 * Prioriza a busca pela propriedade appProperties (redijaProjectId) e, em seguida,
 * pelo nome exato do arquivo (.redija), evitando a criação de arquivos duplicados.
 */
export async function findDriveFileForProject(
  project: DocumentProject,
  accessToken: string,
): Promise<{ id: string; modifiedTime: string } | null> {
  if (accessToken.startsWith('mock_dev_token')) {
    return null;
  }

  const cleanName = project.name.replace(/\.redija$/i, '').trim() || 'Sem Titulo';
  const fileName = `${cleanName}.redija`;

  // 1. Tenta buscar por appProperties (vínculo unívoco pelo ID do projeto)
  try {
    const propQuery = encodeURIComponent(
      `appProperties has { key='redijaProjectId' and value='${project.id}' } and trashed = false`,
    );
    const propRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${propQuery}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (propRes.ok) {
      const data = await propRes.json();
      if (data.files && data.files.length > 0) {
        return {
          id: data.files[0].id,
          modifiedTime: data.files[0].modifiedTime || new Date().toISOString(),
        };
      }
    }
  } catch (err) {
    console.warn('Erro ao consultar Drive por appProperties:', err);
  }

  // 2. Se não encontrou por appProperties, busca pelo nome exato do arquivo.
  // Só reaproveita arquivos legados (sem `redijaProjectId`): um arquivo homônimo que já pertence
  // a OUTRO projeto nunca pode ser sobrescrito só porque os nomes coincidem.
  try {
    const safeName = fileName.replace(/'/g, "\\'");
    const nameQuery = encodeURIComponent(`name = '${safeName}' and trashed = false`);
    const nameRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${nameQuery}&fields=files(id,modifiedTime,appProperties)&orderBy=modifiedTime desc`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (nameRes.ok) {
      const data = await nameRes.json();
      const legacyMatch = ((data.files || []) as GoogleDriveApiFile[]).find((f) => {
        const ownerProjectId = f.appProperties?.redijaProjectId;
        return !ownerProjectId || ownerProjectId === project.id;
      });
      if (legacyMatch) {
        return {
          id: legacyMatch.id,
          modifiedTime: legacyMatch.modifiedTime || new Date().toISOString(),
        };
      }
    }
  } catch (err) {
    console.warn('Erro ao consultar Drive por nome de arquivo:', err);
  }

  return null;
}

/**
 * Garante que a pasta principal "RedijaApp" exista no Google Drive do usuário.
 * Retorna o ID da pasta raiz "RedijaApp".
 */
export async function getOrCreateRedijaAppRootFolder(accessToken: string): Promise<string | null> {
  if (accessToken.startsWith('mock_dev_token')) {
    return 'mock_root_folder_redija';
  }

  try {
    const q = encodeURIComponent(
      "name = 'RedijaApp' and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
    );
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (searchRes.ok) {
      const data = await searchRes.json();
      if (data.files && data.files.length > 0) {
        return data.files[0].id;
      }
    }

    // Se não encontrou, cria a pasta "RedijaApp" na raiz
    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'RedijaApp',
        mimeType: 'application/vnd.google-apps.folder',
        description: 'Pasta de trabalhos acadêmicos gerenciada pelo RedijaApp',
      }),
    });

    if (createRes.ok) {
      const created = await createRes.json();
      return created.id;
    }
  } catch (err) {
    console.warn('Erro ao obter ou criar pasta RedijaApp no Drive:', err);
  }
  return null;
}

/**
 * Garante que exista uma subpasta dedicada para o projeto dentro de "RedijaApp".
 * Ex: "RedijaApp / Meu TCC /"
 * Retorna o ID da pasta do projeto.
 */
export async function getOrCreateProjectFolder(
  project: DocumentProject,
  accessToken: string,
): Promise<string | null> {
  if (accessToken.startsWith('mock_dev_token')) {
    return `mock_project_folder_${project.id}`;
  }

  const rootFolderId = await getOrCreateRedijaAppRootFolder(accessToken);
  const cleanName = project.name.replace(/\.redija$/i, '').trim() || 'Sem Titulo';

  try {
    // 1. Busca se já existe uma pasta vinculada a este projeto por appProperties
    const propQuery = encodeURIComponent(
      `appProperties has { key='redijaProjectId' and value='${project.id}' } and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    );
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${propQuery}&fields=files(id,name)&pageSize=1`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );

    let existingFolderId: string | null = null;
    let existingFolderName: string | null = null;

    if (searchRes.ok) {
      const data = await searchRes.json();
      if (data.files && data.files.length > 0) {
        existingFolderId = data.files[0].id;
        existingFolderName = data.files[0].name;
      }
    }

    // Se não encontrou por appProperties, busca dentro da pasta RedijaApp pelo nome do projeto
    if (!existingFolderId && rootFolderId) {
      const safeName = cleanName.replace(/'/g, "\\'");
      const nameQuery = encodeURIComponent(
        `'${rootFolderId}' in parents and name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      );
      const nameSearch = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${nameQuery}&fields=files(id,name)&pageSize=1`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (nameSearch.ok) {
        const nameData = await nameSearch.json();
        if (nameData.files && nameData.files.length > 0) {
          existingFolderId = nameData.files[0].id;
          existingFolderName = nameData.files[0].name;
        }
      }
    }

    if (existingFolderId) {
      // Se o projeto foi renomeado, atualiza o nome da pasta também
      if (existingFolderName !== cleanName) {
        await fetch(`https://www.googleapis.com/drive/v3/files/${existingFolderId}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: cleanName,
            appProperties: {
              redijaProjectId: project.id,
              isProjectFolder: 'true',
            },
          }),
        }).catch(() => null);
      }
      return existingFolderId;
    }

    // 2. Se a pasta não existe, cria a pasta do projeto dentro de RedijaApp
    const metadata: Record<string, unknown> = {
      name: cleanName,
      mimeType: 'application/vnd.google-apps.folder',
      description: `Pasta de arquivos do trabalho ${cleanName}`,
      appProperties: {
        redijaProjectId: project.id,
        isProjectFolder: 'true',
      },
    };
    if (rootFolderId) {
      metadata.parents = [rootFolderId];
    }

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metadata),
    });

    if (createRes.ok) {
      const created = await createRes.json();
      return created.id;
    }
  } catch (err) {
    console.warn('Erro ao obter ou criar pasta do projeto no Drive:', err);
  }

  return rootFolderId;
}

/**
 * Cria ou atualiza o arquivo `.redija` no Google Drive dentro da pasta estruturada do projeto.
 * Se o projeto já tem `driveFileId` ou já possui um arquivo com o mesmo ID/nome no Drive,
 * executa PATCH no mesmo arquivo. Caso contrário, executa POST (multipart).
 */
export async function saveProjectToDrive(
  project: DocumentProject,
  accessToken: string,
): Promise<{
  fileId: string;
  modifiedTime: string;
  headRevisionId?: string;
  mergedProject?: DocumentProject;
}> {
  if (project.canEdit === false) {
    throw new DriveRequestError(
      'Este trabalho está em modo somente leitura e não pode ser gravado no Drive.',
      403,
      { error: { message: 'Read-only file', errors: [{ reason: 'insufficientFilePermissions' }] } },
    );
  }

  // Simulação para testes de desenvolvimento local sem credencial configurada
  if (accessToken.startsWith('mock_dev_token')) {
    await new Promise((r) => setTimeout(r, 400));
    return {
      fileId: project.driveFileId || `mock_drive_file_${Date.now()}`,
      modifiedTime: new Date().toISOString(),
      headRevisionId: `mock_rev_${Date.now()}`,
    };
  }

  const cleanName = project.name.replace(/\.redija$/i, '').trim() || 'Sem Titulo';
  const fileName = `${cleanName}.redija`;

  let targetFileId = project.driveFileId;
  let effectiveProject = project;
  let mergedProject: DocumentProject | undefined;

  // Se o projeto local não possui driveFileId registrado, verifica antes no Drive
  // se já existe um arquivo com esse nome ou ID para reaproveitá-lo e não gerar duplicata
  if (!targetFileId && !project.isSharedWithMe) {
    const existing = await findDriveFileForProject(project, accessToken);
    if (existing) {
      targetFileId = existing.id;
    }
  }

  // CENÁRIO A: ATUALIZAR ARQUIVO EXISTENTE NO DRIVE
  if (targetFileId) {
    // 1. Consulta revisão e propriedade atuais no Drive (RDJ-03.5 / RDJ-03.10 / RDJ-03.11)
    let remoteInfo: DriveFileAccessInfo | null = null;
    try {
      remoteInfo = await getDriveFileAccessInfo(targetFileId, accessToken);
    } catch (err) {
      if (err instanceof DriveRequestError && err.status === 404) {
        if (project.isSharedWithMe) throw err;
        targetFileId = undefined;
      } else if (err instanceof DriveRequestError && err.status === 403) {
        throw err;
      }
    }

    if (targetFileId && remoteInfo) {
      if (!remoteInfo.canEdit) {
        throw new DriveRequestError(
          'Você tem apenas permissão de leitura neste trabalho.',
          403,
          { error: { message: 'Read-only', errors: [{ reason: 'insufficientFilePermissions' }] } },
        );
      }

      // Se a revisão no Drive mudou desde a última sincronização, baixa e junta via Yjs CRDT antes de gravar
      if (
        remoteInfo.headRevisionId &&
        project.driveHeadRevisionId &&
        remoteInfo.headRevisionId !== project.driveHeadRevisionId
      ) {
        try {
          const remoteProject = await loadProjectFromDrive(targetFileId, accessToken);
          const merged = mergeCollaborativeProjects(project, remoteProject);
          effectiveProject = merged.mergedProject;
          mergedProject = merged.mergedProject;
        } catch (mergeErr) {
          console.warn('Não foi possível baixar revisão concorrente antes de gravar:', mergeErr);
        }
      }
    }

    if (targetFileId) {
      const fileContent = serializeRedijaPayload(effectiveProject);
      const isOwnedByMe =
        remoteInfo !== null ? remoteInfo.ownedByMe : !effectiveProject.isSharedWithMe;

      // RDJ-03.10: Só move pasta (`addParents`) e altera metadados quando `ownedByMe === true`.
      // Em arquivos compartilhados de outra pessoa, grava o conteúdo diretamente sem alterar a pasta do dono!
      if (isOwnedByMe) {
        const projectFolderId = await getOrCreateProjectFolder(effectiveProject, accessToken);
        const patchUrl = projectFolderId
          ? `https://www.googleapis.com/drive/v3/files/${targetFileId}?addParents=${projectFolderId}`
          : `https://www.googleapis.com/drive/v3/files/${targetFileId}`;

        const patchMetaRes = await fetch(patchUrl, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: fileName,
            writersCanShare: false,
            appProperties: {
              redijaProjectId: effectiveProject.id,
            },
          }),
        });

        if (!patchMetaRes.ok && patchMetaRes.status !== 404) {
          const err = await patchMetaRes.json().catch(() => ({}));
          throw new Error(err.error?.message || 'Falha ao sincronizar alterações no Google Drive.');
        }

        if (patchMetaRes.status === 404) {
          targetFileId = undefined;
        }
      }

      if (targetFileId) {
        const updateRes = await fetch(
          `https://www.googleapis.com/upload/drive/v3/files/${targetFileId}?uploadType=media&fields=id,modifiedTime,headRevisionId`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': REDIJA_MIME_TYPE,
            },
            body: fileContent,
          },
        );

        if (updateRes.ok) {
          const data = (await updateRes.json().catch(() => ({}))) as {
            id?: string;
            modifiedTime?: string;
            headRevisionId?: string;
          };
          return {
            fileId: data.id || targetFileId,
            modifiedTime: data.modifiedTime || new Date().toISOString(),
            headRevisionId: data.headRevisionId,
            ...(mergedProject ? { mergedProject } : {}),
          };
        }

        if (updateRes.status !== 404 || !isOwnedByMe) {
          const err = await updateRes.json().catch(() => ({}));
          throw new DriveRequestError(
            'Falha ao gravar alterações no Google Drive.',
            updateRes.status,
            err,
          );
        }
      }
    }
  }

  // CENÁRIO B: CRIAR NOVO ARQUIVO NO DRIVE (Multipart com appProperties e pasta pai)
  const fileContent = serializeRedijaPayload(effectiveProject);
  const projectFolderId = await getOrCreateProjectFolder(effectiveProject, accessToken);
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: REDIJA_MIME_TYPE,
    description: 'Documento científico criado com RedijaApp',
    writersCanShare: false,
    appProperties: {
      redijaProjectId: effectiveProject.id,
    },
  };
  if (projectFolderId) {
    metadata.parents = [projectFolderId];
  }

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', new Blob([fileContent], { type: REDIJA_MIME_TYPE }));

  const createRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime,headRevisionId',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    },
  );

  if (!createRes.ok) {
    const err = await createRes.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Falha ao criar arquivo no Google Drive.');
  }

  const data = (await createRes.json()) as {
    id: string;
    modifiedTime?: string;
    headRevisionId?: string;
  };
  return {
    fileId: data.id,
    modifiedTime: data.modifiedTime || new Date().toISOString(),
    headRevisionId: data.headRevisionId,
  };
}

/**
 * Salva ou atualiza a cópia em PDF do projeto no Google Drive como backup legível.
 * O RedijaApp não depende desse arquivo para funcionar (usa o .redija para edição),
 * mas ele permite que o usuário e seus orientadores visualizem, imprimam e compartilhem
 * o documento diagramado nativamente dentro do Google Drive (inclusive no celular).
 */
export async function saveProjectPdfToDrive(
  project: DocumentProject,
  pdfBytes: Uint8Array,
  accessToken: string,
): Promise<{ fileId: string; modifiedTime: string } | null> {
  // RDJ-03.10 Cenário 3 / RDJ-03.11: Nunca cria pasta nem move PDF quando o trabalho pertence a outra pessoa ou é somente leitura
  if (project.canEdit === false || project.isSharedWithMe) {
    return null;
  }

  // Simulação para testes de desenvolvimento local
  if (accessToken.startsWith('mock_dev_token')) {
    return {
      fileId: `mock_pdf_${Date.now()}`,
      modifiedTime: new Date().toISOString(),
    };
  }

  const cleanName = project.name.replace(/\.redija$/i, '').trim() || 'Sem Titulo';
  const fileName = `${cleanName}.pdf`;

  // 1. Procura se já existe um PDF deste projeto no Drive
  let existingFileId: string | null = null;
  try {
    const propQuery = encodeURIComponent(
      `appProperties has { key='redijaProjectId' and value='${project.id}' } and appProperties has { key='isRedijaPdf' and value='true' } and trashed = false`,
    );
    const propRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${propQuery}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (propRes.ok) {
      const data = await propRes.json();
      if (data.files && data.files.length > 0) {
        existingFileId = data.files[0].id;
      }
    }
  } catch (err) {
    console.warn('Erro ao buscar PDF por appProperties no Drive:', err);
  }

  // Se não encontrou por appProperties, busca pelo nome exato do arquivo .pdf
  if (!existingFileId) {
    try {
      const safeName = fileName.replace(/'/g, "\\'");
      const nameQuery = encodeURIComponent(
        `name = '${safeName}' and mimeType = 'application/pdf' and trashed = false`,
      );
      const nameRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${nameQuery}&fields=files(id,modifiedTime,appProperties)&orderBy=modifiedTime desc`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (nameRes.ok) {
        const data = await nameRes.json();
        const privateMatch = ((data.files || []) as GoogleDriveApiFile[]).find(
          (f) => f.appProperties?.isRedijaPublicPdf !== 'true',
        );
        if (privateMatch) {
          existingFileId = privateMatch.id;
        }
      }
    } catch (err) {
      console.warn('Erro ao buscar PDF por nome no Drive:', err);
    }
  }

  // Garante a existência da pasta dedicada do projeto dentro de RedijaApp/
  const projectFolderId = await getOrCreateProjectFolder(project, accessToken);

  // CENÁRIO A: ATUALIZAR ARQUIVO PDF EXISTENTE
  if (existingFileId) {
    // Atualiza metadados / nome caso o projeto tenha sido renomeado e garante pasta pai
    const patchUrl = projectFolderId
      ? `https://www.googleapis.com/drive/v3/files/${existingFileId}?addParents=${projectFolderId}`
      : `https://www.googleapis.com/drive/v3/files/${existingFileId}`;

    await fetch(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: fileName,
        appProperties: {
          redijaProjectId: project.id,
          isRedijaPdf: 'true',
        },
      }),
    }).catch(() => null);

    // Atualiza os bytes do PDF
    const updateRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/pdf',
        },
        body: new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' }),
      },
    );

    if (updateRes.ok) {
      const data = await updateRes.json().catch(() => ({}));
      return { fileId: data.id || existingFileId, modifiedTime: new Date().toISOString() };
    }
  }

  // CENÁRIO B: CRIAR NOVO ARQUIVO PDF NO DRIVE (Multipart com pasta pai)
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/pdf',
    description: 'Documento acadêmico ABNT gerado pelo RedijaApp (visualizável no Google Drive)',
    appProperties: {
      redijaProjectId: project.id,
      isRedijaPdf: 'true',
    },
  };
  if (projectFolderId) {
    metadata.parents = [projectFolderId];
  }

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' }));

  const createRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    },
  );

  if (!createRes.ok) {
    const err = await createRes.json().catch(() => ({}));
    console.warn('Não foi possível salvar a cópia PDF no Drive:', err);
    return null;
  }

  const data = await createRes.json();
  return { fileId: data.id, modifiedTime: data.modifiedTime || new Date().toISOString() };
}

/**
 * Lista todos os projetos .redija do usuário (próprios e compartilhados com ele).
 */
export async function listDriveProjects(accessToken: string): Promise<DriveProjectSummary[]> {
  if (accessToken.startsWith('mock_dev_token')) {
    return [
      {
        id: 'mock_drive_file_1',
        name: 'Trabalho de Conclusão de Curso (ABNT)',
        modifiedTime: new Date().toISOString(),
        isSharedWithMe: false,
      },
      {
        id: 'mock_drive_file_2',
        name: 'Artigo Científico em Grupo',
        modifiedTime: new Date(Date.now() - 3600000).toISOString(),
        isSharedWithMe: true,
        sharedBy: {
          name: 'Prof. Orientador',
          email: 'orientador@universidade.edu.br',
        },
      },
    ];
  }

  const query = encodeURIComponent("name contains '.redija' and trashed = false");
  const fields = encodeURIComponent(
    'files(id, name, modifiedTime, headRevisionId, ownedByMe, capabilities(canEdit), sharedWithMeTime, sharingUser, owners, appProperties)',
  );

  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&orderBy=modifiedTime desc`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Erro ao consultar projetos do Google Drive.');
  }

  const data = await response.json();

  // `name contains '.redija'` também pode casar com `redija-modelos.json`, `redija-biblioteca.json`
  // ou com snapshots públicos (`- Publicado.redija`).
  const projectFiles = ((data.files || []) as GoogleDriveApiFile[]).filter(
    (f) =>
      f.appProperties?.isRedijaCustomTemplates !== 'true' &&
      f.appProperties?.isRedijaReferenceLibrary !== 'true' &&
      f.appProperties?.isRedijaPublicSnapshot !== 'true',
  );

  return projectFiles.map((f: GoogleDriveApiFile) => {
    const isShared = Boolean(f.sharedWithMeTime) || f.ownedByMe === false;
    const owner = f.owners?.[0];
    const sharing = f.sharingUser;

    return {
      id: f.id,
      name: f.name.replace(/\.redija$/i, ''),
      modifiedTime: f.modifiedTime,
      ...(f.headRevisionId ? { headRevisionId: f.headRevisionId } : {}),
      isSharedWithMe: isShared,
      ownedByMe: !isShared,
      canEdit: f.capabilities?.canEdit !== false,
      ...(f.appProperties?.redijaProjectId
        ? { redijaProjectId: f.appProperties.redijaProjectId }
        : {}),
      sharedBy: isShared
        ? {
            name: owner?.displayName || sharing?.displayName || 'Outro usuário',
            email: owner?.emailAddress || sharing?.emailAddress || '',
            photoLink: owner?.photoLink || sharing?.photoLink || '',
          }
        : undefined,
    };
  });
}

/**
 * Lista os IDs dos arquivos `.redija` do usuário que estão na lixeira do Google Drive.
 * Usado para propagar exclusões feitas em outro dispositivo (ou direto no Drive).
 */
export async function listTrashedDriveProjectIds(accessToken: string): Promise<Set<string>> {
  if (accessToken.startsWith('mock_dev_token')) {
    return new Set();
  }

  const query = encodeURIComponent("name contains '.redija' and trashed = true");
  const fields = encodeURIComponent('files(id, appProperties)');
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&pageSize=1000`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new DriveRequestError(
      'Erro ao consultar a lixeira do Google Drive.',
      response.status,
      err,
    );
  }

  const data = await response.json();
  return new Set(
    ((data.files || []) as Pick<GoogleDriveApiFile, 'id' | 'appProperties'>[])
      .filter(
        (f) =>
          f.appProperties?.isRedijaCustomTemplates !== 'true' &&
          f.appProperties?.isRedijaReferenceLibrary !== 'true' &&
          f.appProperties?.isRedijaPublicSnapshot !== 'true',
      )
      .map((f) => f.id),
  );
}

/**
 * Baixa e decodifica um projeto `.redija` a partir do Google Drive.
 */
export async function loadProjectFromDrive(
  fileId: string,
  accessToken: string,
  accessInfo?: DriveFileAccessInfo,
): Promise<DocumentProject> {
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new DriveRequestError(
      err.error?.message || 'Erro ao carregar o arquivo do Google Drive.',
      response.status,
      err,
    );
  }

  const rawText =
    typeof response.text === 'function'
      ? await response.text()
      : JSON.stringify(await response.json());
  const { project: loadedProject } = parseRedijaPayload(rawText, { assignNewId: false });

  loadedProject.driveFileId = fileId;
  loadedProject.driveSyncedAt = new Date().toISOString();
  if (accessInfo) {
    loadedProject.driveHeadRevisionId = accessInfo.headRevisionId;
    loadedProject.canEdit = accessInfo.canEdit;
    loadedProject.isSharedWithMe = accessInfo.isSharedWithMe;
    if (accessInfo.sharedBy) {
      loadedProject.sharedBy = accessInfo.sharedBy;
    }
  }

  return loadedProject;
}

async function setDriveFileTrashed(
  fileId: string,
  trashed: boolean,
  accessToken: string,
): Promise<void> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ trashed }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new DriveRequestError(
      trashed
        ? 'Erro ao mover arquivo para a lixeira no Drive.'
        : 'Erro ao restaurar arquivo da lixeira no Drive.',
      res.status,
      err,
    );
  }
}

/**
 * Lista os IDs das cópias em PDF geradas para um projeto (identificadas por `appProperties`).
 */
async function listProjectPdfCopyIds(
  projectId: string,
  trashed: boolean,
  accessToken: string,
): Promise<string[]> {
  const q = encodeURIComponent(
    `appProperties has { key='redijaProjectId' and value='${projectId}' } and appProperties has { key='isRedijaPdf' and value='true' } and trashed = ${trashed}`,
  );
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return ((data.files || []) as { id: string }[]).map((f) => f.id);
}

/**
 * Move (ou restaura) um projeto na lixeira nativa do Google Drive.
 * O arquivo `.redija` é obrigatório (lança `DriveRequestError` em caso de falha);
 * a cópia em PDF acompanha o projeto em regime de melhor esforço.
 */
export async function setDriveProjectTrashed(
  target: { projectId: string; fileId: string },
  trashed: boolean,
  accessToken: string,
): Promise<void> {
  if (accessToken.startsWith('mock_dev_token')) {
    await new Promise((r) => setTimeout(r, 150));
    return;
  }

  await setDriveFileTrashed(target.fileId, trashed, accessToken);

  try {
    const pdfIds = await listProjectPdfCopyIds(target.projectId, !trashed, accessToken);
    await Promise.all(
      pdfIds.map((id) => setDriveFileTrashed(id, trashed, accessToken).catch(() => undefined)),
    );
  } catch (err) {
    console.warn('Não foi possível atualizar a cópia PDF na lixeira do Drive:', err);
  }
}

/**
 * Move um arquivo para a lixeira do Google Drive.
 */
export async function trashDriveProject(fileId: string, accessToken: string): Promise<void> {
  await setDriveFileTrashed(fileId, true, accessToken);
}

/**
 * Restaura um arquivo da lixeira do Google Drive.
 */
export async function restoreDriveProject(fileId: string, accessToken: string): Promise<void> {
  await setDriveFileTrashed(fileId, false, accessToken);
}

async function listProjectAuxiliaryIds(projectId: string, accessToken: string): Promise<string[]> {
  const q = encodeURIComponent(
    `appProperties has { key='redijaProjectId' and value='${projectId}' } and (appProperties has { key='isRedijaPdf' and value='true' } or appProperties has { key='isRedijaPublicPdf' and value='true' } or appProperties has { key='isRedijaPublicSnapshot' and value='true' })`,
  );
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return ((data.files || []) as { id: string }[]).map((f) => f.id);
}

/**
 * Exclui permanentemente um arquivo .redija do Google Drive.
 * Quando `projectId` é informado, também remove (melhor esforço) as cópias em PDF e publicações do projeto.
 */
export async function deleteDriveProject(
  fileId: string,
  accessToken: string,
  projectId?: string,
): Promise<void> {
  if (accessToken.startsWith('mock_dev_token')) {
    await new Promise((r) => setTimeout(r, 150));
    return;
  }
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok && res.status !== 404) {
    const err = await res.json().catch(() => ({}));
    throw new DriveRequestError('Erro ao excluir arquivo no Google Drive.', res.status, err);
  }

  if (projectId) {
    const auxIds = await listProjectAuxiliaryIds(projectId, accessToken).catch(() => []);
    await Promise.all(
      auxIds.map((id) =>
        fetch(`https://www.googleapis.com/drive/v3/files/${id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }).catch(() => undefined),
      ),
    );
  }
}

/**
 * Exclui todos os arquivos .redija do usuário no Google Drive (usado na exclusão total de conta).
 */
export async function deleteAllUserDriveProjects(accessToken: string): Promise<number> {
  if (accessToken.startsWith('mock_dev_token')) {
    await new Promise((r) => setTimeout(r, 400));
    return 2;
  }
  const projects = await listDriveProjects(accessToken);
  const ownProjects = projects.filter((p) => !p.isSharedWithMe);
  let deletedCount = 0;
  for (const p of ownProjects) {
    try {
      await deleteDriveProject(p.id, accessToken);
      deletedCount++;
    } catch (err) {
      console.warn(`Erro ao excluir arquivo ${p.id} do Drive:`, err);
    }
  }
  return deletedCount;
}

// ============================================================================
// COMPARTILHAMENTO E PERMISSÕES (Google Drive Permissions API)
// ============================================================================

/**
 * Convida um usuário via e-mail para ter permissão de escrita/edição no projeto.
 */
export async function inviteCollaborator(
  fileId: string,
  emailAddress: string,
  accessToken: string,
  role: 'writer' | 'reader' = 'writer',
): Promise<{ openUrl: string }> {
  const openUrl = buildSharedOpenUrl(fileId);
  if (accessToken.startsWith('mock_dev_token')) {
    await new Promise((r) => setTimeout(r, 400));
    return { openUrl };
  }

  // Concede a permissão silenciosamente no Google Drive (`sendNotificationEmail=false`)
  // para evitar o e-mail confuso do Drive com botão que abre o JSON cru; o convite
  // amigável é enviado pelo próprio RedijaApp via `/api/share-invite` (Resend).
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role,
        type: 'user',
        emailAddress: emailAddress.trim(),
      }),
    },
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Não foi possível convidar este usuário.');
  }
  return { openUrl };
}

/**
 * Dispara o e-mail de convite com a identidade do RedijaApp via `/api/share-invite`.
 * Retorna `true` se o e-mail foi enviado com sucesso, ou `false` se o envio não estiver
 * disponível/verificado neste ambiente (caso em que o usuário pode copiar o link direto).
 */
export async function sendRedijaShareInviteEmail(payload: {
  toEmail: string;
  projectName: string;
  openUrl: string;
  role: 'writer' | 'reader';
  inviterName?: string;
  inviterEmail?: string;
}): Promise<boolean> {
  try {
    const res = await fetch('/api/share-invite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Lista os colaboradores com acesso ao projeto.
 */
export async function listCollaborators(
  fileId: string,
  accessToken: string,
): Promise<Collaborator[]> {
  if (accessToken.startsWith('mock_dev_token')) {
    return [
      {
        id: 'perm_owner',
        displayName: 'Vinicius Candeias (Você)',
        emailAddress: 'vinicandeias@gmail.com',
        role: 'owner',
      },
      {
        id: 'perm_collab_1',
        displayName: 'Prof. Dr. Orientador',
        emailAddress: 'orientador@universidade.edu.br',
        role: 'writer',
      },
    ];
  }

  const fields = encodeURIComponent('permissions(id, displayName, emailAddress, role, photoLink)');
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}/permissions?fields=${fields}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Erro ao listar colaboradores.');
  }

  const data = await res.json();
  return (data.permissions || []).map((p: GoogleDrivePermissionApi) => ({
    id: p.id,
    displayName: p.displayName || p.emailAddress || 'Colaborador',
    emailAddress: p.emailAddress || '',
    role: p.role || 'writer',
    photoLink: p.photoLink,
  }));
}

/**
 * Remove a permissão de um colaborador.
 */
export async function removeCollaborator(
  fileId: string,
  permissionId: string,
  accessToken: string,
): Promise<void> {
  if (accessToken.startsWith('mock_dev_token')) {
    await new Promise((r) => setTimeout(r, 300));
    return;
  }
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}/permissions/${permissionId}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Erro ao remover colaborador.');
  }
}
