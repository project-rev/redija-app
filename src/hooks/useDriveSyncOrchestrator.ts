import React, { useState, useEffect, useRef, useCallback } from 'react';
import { DocumentProject } from '@/types/document';
import { GoogleUserProfile } from '@/core/auth/GoogleAuthContext';
import { compileProjectToPdf } from '@/core/typst/projectCompiler';
import {
  collectProjectAssetReferences,
  extractProjectBinaryAssets,
  mergeCollaborativeProjects,
} from '@/core/collaboration/yjsDocument';
import {
  deleteProject,
  getProject,
  listAllProjectsForOwner,
  listProjects,
  moveProjectToTrash,
  restoreProjectFromTrash,
  saveProject,
  setProjectDriveTrashSync,
} from '@/core/storage/db';
import {
  planDriveTrashReconciliation,
  readDriveTombstones,
  removeDriveTombstone,
  resolveRestoredProjectName,
} from '@/core/storage/driveTrash';
import { pushTrashStateToDrive } from '@/core/storage/driveTrashSync';
import { subscribeCustomTemplateMutations } from '@/core/storage/customTemplates';
import {
  CUSTOM_TEMPLATES_SYNC_DEBOUNCE_MS,
  syncCustomTemplatesWithDrive,
} from '@/core/storage/customTemplatesSync';
import { subscribeReferenceLibraryMutations } from '@/core/storage/referenceLibrary';
import {
  REFERENCE_LIBRARY_SYNC_DEBOUNCE_MS,
  syncReferenceLibraryWithDrive,
} from '@/core/storage/referenceLibrarySync';
import {
  normalizeJourneyOwner,
  subscribeAccountJourneyMutations,
} from '@/core/journey/journeyStorage';
import { JOURNEY_SYNC_DEBOUNCE_MS, syncJourneyWithDrive } from '@/core/journey/journeySync';
import {
  deleteDriveProject,
  DriveRequestError,
  getDriveFileAccessInfo,
  listDriveProjects,
  listTrashedDriveProjectIds,
  loadProjectFromDrive,
  saveProjectPdfToDrive,
  saveProjectToDrive,
} from '@/core/storage/googleDriveService';

/** Atraso de inatividade (ms) antes de recompilar e enviar a cópia PDF para o Google Drive. */
export const PDF_DRIVE_SYNC_IDLE_MS = 90_000;

export function getProjectContentSignature(p: DocumentProject): string {
  const { strippedProject } = extractProjectBinaryAssets(p);
  return JSON.stringify({
    name: strippedProject.name,
    templateType: strippedProject.templateType,
    metadata: strippedProject.metadata,
    blocks: strippedProject.blocks,
    references: strippedProject.references,
    activeFormat: strippedProject.activeFormat ?? null,
    formats: strippedProject.formats ?? null,
    templateConfig: strippedProject.templateConfig,
    sidebarConfig: strippedProject.sidebarConfig,
    publicLink: strippedProject.publicLink ?? null,
    journey: strippedProject.journey,
  });
}

/** Modelos personalizados da conta ↔ `redija-modelos.json` no Drive (nunca o perfil local). */
function syncCustomTemplatesInBackground(ownerEmail: string, token: string): void {
  syncCustomTemplatesWithDrive(ownerEmail, token).catch((err) => {
    console.warn('Não foi possível sincronizar os modelos personalizados com o Drive:', err);
  });
}

/** Jornada e sequência de dias da conta ↔ `redija-jornada.json` no Drive (nunca o perfil local). */
function syncJourneyInBackground(ownerEmail: string, token: string): void {
  syncJourneyWithDrive(ownerEmail, token).catch((err) => {
    console.warn('Não foi possível sincronizar a jornada com o Drive:', err);
  });
}

/** Biblioteca de referências da conta ↔ `redija-biblioteca.json` no Drive (RDJ-07.4). */
function syncReferenceLibraryInBackground(ownerEmail: string, token: string): void {
  syncReferenceLibraryWithDrive(ownerEmail, token).catch((err) => {
    console.warn('Não foi possível sincronizar a biblioteca de referências com o Drive:', err);
  });
}

function syncPdfCopyToDriveInBackground(projectToSync: DocumentProject, token: string): void {
  compileProjectToPdf(projectToSync)
    .then((pdfResult) => {
      if (pdfResult.pdf) {
        return saveProjectPdfToDrive(projectToSync, new Uint8Array(pdfResult.pdf), token);
      }
      return undefined;
    })
    .catch((pdfErr) => {
      console.warn('Erro ao atualizar cópia PDF no Drive:', pdfErr);
    });
}

interface UseDriveSyncOrchestratorOptions {
  project: DocumentProject;
  setProject: React.Dispatch<React.SetStateAction<DocumentProject>>;
  projectsCount: number;
  setProjects: React.Dispatch<React.SetStateAction<DocumentProject[]>>;
  isStorageReady: boolean;
  isAuthenticated: boolean;
  user: GoogleUserProfile | null;
  login: (promptConsent?: boolean) => Promise<string | null>;
  getValidAccessToken: (interactive?: boolean) => Promise<string | null>;
  /** Chamado quando a sincronização move projetos para dentro/fora da lixeira local. */
  onTrashStateChanged?: () => void | Promise<void>;
  /** Chamado quando o acesso a um ou mais trabalhos compartilhados foi revogado no Drive. */
  onSharedAccessRevoked?: (revokedProjects: Array<{ id: string; name: string }>) => void;
}

export function useDriveSyncOrchestrator({
  project,
  setProject,
  projectsCount,
  setProjects,
  isStorageReady,
  isAuthenticated,
  user,
  login,
  getValidAccessToken,
  onTrashStateChanged,
  onSharedAccessRevoked,
}: UseDriveSyncOrchestratorOptions) {
  const [rawDriveSyncStatus, setRawDriveSyncStatus] = useState<'synced' | 'syncing' | 'error'>(
    'synced',
  );
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);

  const driveSyncStatus: 'local' | 'synced' | 'syncing' | 'error' =
    !isAuthenticated || !user ? 'local' : rawDriveSyncStatus;

  const isDriveSyncingRef = useRef(false);
  const isListingDriveRef = useRef(false);
  const driveFileIdByProjectIdRef = useRef<Record<string, string>>({});
  const driveHeadRevisionByProjectIdRef = useRef<Record<string, string>>({});
  const lastSyncedSignatureRef = useRef<Record<string, string>>({});
  const lastPdfSyncedSignatureRef = useRef<Record<string, string>>({});
  const pdfSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeProjectRef = useRef(project);
  const onTrashStateChangedRef = useRef(onTrashStateChanged);
  const onSharedAccessRevokedRef = useRef(onSharedAccessRevoked);

  useEffect(() => {
    activeProjectRef.current = project;
  }, [project]);

  useEffect(() => {
    onTrashStateChangedRef.current = onTrashStateChanged;
  }, [onTrashStateChanged]);

  useEffect(() => {
    onSharedAccessRevokedRef.current = onSharedAccessRevoked;
  }, [onSharedAccessRevoked]);

  // Cancela timer pendente de envio de PDF ao deslogar ou desmontar
  useEffect(() => {
    if (!isAuthenticated || !user) {
      if (pdfSyncTimerRef.current) {
        clearTimeout(pdfSyncTimerRef.current);
        pdfSyncTimerRef.current = null;
      }
    }
    return () => {
      if (pdfSyncTimerRef.current) {
        clearTimeout(pdfSyncTimerRef.current);
        pdfSyncTimerRef.current = null;
      }
    };
  }, [isAuthenticated, user]);

  const schedulePdfCopySyncOnIdle = useCallback(
    (projectId: string, signature: string) => {
      if (pdfSyncTimerRef.current) {
        clearTimeout(pdfSyncTimerRef.current);
      }
      pdfSyncTimerRef.current = setTimeout(async () => {
        pdfSyncTimerRef.current = null;
        if (lastPdfSyncedSignatureRef.current[projectId] === signature) return;
        const latest =
          activeProjectRef.current.id === projectId
            ? activeProjectRef.current
            : await getProject(projectId);
        if (!latest || latest.deletedAt || latest.isSharedWithMe || latest.canEdit === false) return;
        const token = await getValidAccessToken();
        if (!token) return;
        lastPdfSyncedSignatureRef.current[projectId] = signature;
        syncPdfCopyToDriveInBackground(
          {
            ...latest,
            driveFileId: latest.driveFileId || driveFileIdByProjectIdRef.current[projectId],
          },
          token,
        );
      }, PDF_DRIVE_SYNC_IDLE_MS);
    },
    [getValidAccessToken],
  );

  // Sincronização em segundo plano com o Google Drive (Debounce de 3.5 segundos)
  useEffect(() => {
    if (!isStorageReady || !isAuthenticated || !user || projectsCount === 0) {
      return;
    }

    // Blindagem de segurança: nunca envia para o Google Drive arquivos somente leitura (RDJ-03.11)
    // ou que pertençam ao Perfil Local de outra conta
    if (project.canEdit === false) {
      return;
    }
    if (!project.isSharedWithMe && project.ownerEmail && project.ownerEmail !== user.email) {
      return;
    }

    const driveTimer = setTimeout(async () => {
      if (isDriveSyncingRef.current) {
        return;
      }

      const knownFileId = project.driveFileId || driveFileIdByProjectIdRef.current[project.id];
      const signature = getProjectContentSignature(project);

      if (knownFileId && lastSyncedSignatureRef.current[project.id] === signature) {
        return;
      }

      // Projeto que acabou de ir para a lixeira não deve ser reenviado (nem recriado) no Drive.
      const stored = await getProject(project.id);
      if (stored?.deletedAt || stored?.canEdit === false) {
        return;
      }

      isDriveSyncingRef.current = true;
      setRawDriveSyncStatus('syncing');

      try {
        const token = await getValidAccessToken();
        if (!token) {
          setRawDriveSyncStatus('error');
          return;
        }

        const knownHeadRevisionId =
          project.driveHeadRevisionId || driveHeadRevisionByProjectIdRef.current[project.id];
        const projectToSync: DocumentProject = {
          ...project,
          driveFileId: knownFileId,
          ...(knownHeadRevisionId ? { driveHeadRevisionId: knownHeadRevisionId } : {}),
          // Preserva o dono real quando é compartilhado comigo (RDJ-03.9 / RDJ-03.10)
          ownerEmail: project.isSharedWithMe ? project.ownerEmail || user.email : user.email,
        };

        const { fileId, modifiedTime, headRevisionId, mergedProject } = await saveProjectToDrive(
          projectToSync,
          token,
        );
        const finalProject = mergedProject ?? projectToSync;
        const finalSignature = getProjectContentSignature(finalProject);
        const fileIdChanged = project.driveFileId !== fileId;
        driveFileIdByProjectIdRef.current[project.id] = fileId;
        if (headRevisionId) {
          driveHeadRevisionByProjectIdRef.current[project.id] = headRevisionId;
        }
        lastSyncedSignatureRef.current[project.id] = finalSignature;
        setRawDriveSyncStatus('synced');

        // Só dispara re-render do estado raiz quando houve merge remoto real ou vínculo inédito de driveFileId.
        if (mergedProject || fileIdChanged) {
          setProject((prev) => {
            if (prev.id !== project.id) return prev;
            return {
              ...(mergedProject ?? prev),
              driveFileId: fileId,
              driveSyncedAt: modifiedTime,
              ...(headRevisionId ? { driveHeadRevisionId: headRevisionId } : {}),
              ownerEmail: prev.isSharedWithMe ? prev.ownerEmail || user.email : user.email,
            };
          });
        }

        const currentInDb = await getProject(project.id);
        if (currentInDb) {
          const nextOwnerEmail = currentInDb.isSharedWithMe
            ? currentInDb.ownerEmail || user.email
            : user.email;
          await saveProject(
            {
              ...(mergedProject ?? currentInDb),
              driveFileId: fileId,
              driveSyncedAt: modifiedTime,
              ...(headRevisionId ? { driveHeadRevisionId: headRevisionId } : {}),
              ownerEmail: nextOwnerEmail,
            },
            false,
            { skipEmergencySnapshot: true },
          );
          if (mergedProject || fileIdChanged) {
            const all = await listProjects(user.email);
            setProjects(all);
          }
        }

        if (!finalProject.isSharedWithMe) {
          schedulePdfCopySyncOnIdle(project.id, finalSignature);
        }
      } catch (err) {
        console.warn('Erro ao sincronizar com Google Drive:', err);
        setRawDriveSyncStatus('error');
      } finally {
        isDriveSyncingRef.current = false;
      }
    }, 3500);

    return () => clearTimeout(driveTimer);
  }, [
    project,
    isStorageReady,
    isAuthenticated,
    user,
    projectsCount,
    getValidAccessToken,
    setProject,
    setProjects,
    schedulePdfCopySyncOnIdle,
  ]);

  /**
   * Garante que o projeto (ativo ou escolhido na Home) esteja gravado no Google Drive antes de compartilhar.
   */
  const handleEnsureProjectSavedToDrive = useCallback(
    async (targetProject: DocumentProject = project): Promise<string | null> => {
      try {
        let token = await getValidAccessToken(true);
        if (!token) {
          token = await login(false);
        }
        if (!token) return null;

        const hydratedTarget =
          collectProjectAssetReferences(targetProject).length > 0
            ? ((await getProject(targetProject.id)) ?? targetProject)
            : targetProject;
        const knownFileId =
          hydratedTarget.driveFileId || driveFileIdByProjectIdRef.current[hydratedTarget.id];
        const projectToSync: DocumentProject = {
          ...hydratedTarget,
          driveFileId: knownFileId,
        };

        setRawDriveSyncStatus('syncing');
        const { fileId, modifiedTime } = await saveProjectToDrive(projectToSync, token);
        const syncedSignature = getProjectContentSignature(projectToSync);
        driveFileIdByProjectIdRef.current[hydratedTarget.id] = fileId;
        lastSyncedSignatureRef.current[hydratedTarget.id] = syncedSignature;
        lastPdfSyncedSignatureRef.current[hydratedTarget.id] = syncedSignature;

        setProject((prev) =>
          prev.id === targetProject.id
            ? {
                ...prev,
                driveFileId: fileId,
                driveSyncedAt: modifiedTime,
                ownerEmail: prev.ownerEmail || user?.email,
              }
            : prev,
        );

        const currentInDb = await getProject(targetProject.id);
        if (currentInDb) {
          await saveProject(
            {
              ...currentInDb,
              driveFileId: fileId,
              driveSyncedAt: modifiedTime,
              ownerEmail: currentInDb.ownerEmail || user?.email,
            },
            false,
          );
          const all = await listProjects(user?.email);
          setProjects(all);
        }

        syncPdfCopyToDriveInBackground(projectToSync, token);

        setRawDriveSyncStatus('synced');
      return fileId;
    } catch (err) {
      console.error('Falha ao garantir salvamento no Drive:', err);
      return null;
    }
  }, [project, user, login, getValidAccessToken, setProject, setProjects]);

  /**
   * Sincroniza a lista de projetos trazendo arquivos existentes do Google Drive para o Dexie.
   */
  const handleSyncFromDrive = useCallback(
    async (interactive = false) => {
      if (!isAuthenticated || !user) return;
      if (isListingDriveRef.current) return;
      isListingDriveRef.current = true;
      setIsSyncingDrive(true);
      try {
        const token = await getValidAccessToken(interactive);
        if (!token) return;

        // Modelos personalizados, biblioteca de referências e dados da jornada seguem em paralelo.
        syncCustomTemplatesInBackground(user.email, token);
        syncReferenceLibraryInBackground(user.email, token);
        syncJourneyInBackground(user.email, token);

        const [driveSummaries, trashedDriveIds] = await Promise.all([
          listDriveProjects(token),
          listTrashedDriveProjectIds(token).catch((err) => {
            console.warn('Não foi possível consultar a lixeira do Drive:', err);
            return null;
          }),
        ]);
        const activeDriveIds = new Set(driveSummaries.map((s) => s.id));
        let hasNewOrUpdated = false;
        let hasTrashChanges = false;

        // 1. Exclusões definitivas pendentes / arquivos compartilhados escondidos pelo usuário
        const tombstones = readDriveTombstones(user.email);
        for (const [fileId, tomb] of Object.entries(tombstones)) {
          const isStillOnDrive =
            activeDriveIds.has(fileId) || Boolean(trashedDriveIds?.has(fileId));
          if (!isStillOnDrive) {
            if (trashedDriveIds) removeDriveTombstone(user.email, fileId);
            continue;
          }
          if (tomb.mode === 'delete') {
            try {
              await deleteDriveProject(fileId, token, tomb.projectId);
              removeDriveTombstone(user.email, fileId);
            } catch (err) {
              console.warn('Exclusão definitiva no Drive ainda pendente:', err);
            }
          }
        }
        const tombstonedFileIds = new Set(Object.keys(tombstones));

        // 2. Lixeira local × lixeira do Drive (pendências, exclusões/restaurações de outro dispositivo)
        const localBeforeTrashSync = await listAllProjectsForOwner(user.email);
        const trashPlan = planDriveTrashReconciliation(
          localBeforeTrashSync,
          activeDriveIds,
          trashedDriveIds ?? new Set<string>(),
        );
        for (const action of trashPlan.actions) {
          // Sem a lista da lixeira do Drive só é seguro reenviar exclusões pendentes.
          if (!trashedDriveIds && action.kind !== 'retry-drive-trash') continue;
          const target = action.project;
          switch (action.kind) {
            case 'retry-drive-trash':
              await pushTrashStateToDrive(target, true, token);
              break;
            case 'retry-drive-restore':
              await pushTrashStateToDrive(target, false, token);
              break;
            case 'mark-synced':
              await setProjectDriveTrashSync(target.id, target.deletedAt ? 'synced' : null);
              break;
            case 'trash-locally':
              await moveProjectToTrash(target.id, 'synced');
              hasTrashChanges = true;
              break;
            case 'restore-locally': {
              const activeNames = (await listProjects(user.email)).map((p) => p.name);
              const freeName = resolveRestoredProjectName(target.name, activeNames);
              await restoreProjectFromTrash(target.id, {
                name: freeName !== target.name ? freeName : undefined,
              });
              hasTrashChanges = true;
              break;
            }
          }
        }

        // 3. Importa/mescla os arquivos ativos do Drive, ignorando tudo que o usuário excluiu
        const allLocal = await listAllProjectsForOwner(user.email);
        const currentProjects = allLocal.filter((p) => !p.deletedAt);
        const trashedLocal = allLocal.filter((p) => Boolean(p.deletedAt));
        const seenKeys = new Set<string>();

        for (const summary of driveSummaries) {
          if (tombstonedFileIds.has(summary.id) || trashPlan.skipFileIds.has(summary.id)) {
            continue;
          }
          if (
            trashedLocal.some(
              (p) => p.driveFileId === summary.id || p.id === summary.redijaProjectId,
            )
          ) {
            continue;
          }

          const normName = summary.name.trim().toLowerCase();
          // Arquivos com o mesmo `redijaProjectId` são o mesmo projeto (fica o mais recente).
          // Só arquivos legados, sem esse vínculo, são deduplicados pelo nome.
          const dedupeKey = summary.redijaProjectId
            ? `id:${summary.redijaProjectId}`
            : `name:${normName}`;
          if (seenKeys.has(dedupeKey)) {
            continue;
          }
          seenKeys.add(dedupeKey);

          const existsLocally =
            currentProjects.find((p) => p.driveFileId === summary.id) ??
            (summary.redijaProjectId
              ? currentProjects.find((p) => p.id === summary.redijaProjectId)
              : undefined);
          if (existsLocally) {
            driveFileIdByProjectIdRef.current[existsLocally.id] = summary.id;
            const remoteTime = new Date(summary.modifiedTime).getTime();
            const localTime = new Date(
              existsLocally.driveSyncedAt || existsLocally.updatedAt,
            ).getTime();
            const revisionChanged =
              Boolean(summary.headRevisionId) &&
              Boolean(existsLocally.driveHeadRevisionId) &&
              summary.headRevisionId !== existsLocally.driveHeadRevisionId;
            const permChanged =
              typeof summary.canEdit === 'boolean' &&
              summary.canEdit !== (existsLocally.canEdit ?? true);
            if (remoteTime > localTime + 2000 || revisionChanged || permChanged) {
              try {
                const remoteLoaded = await loadProjectFromDrive(summary.id, token);
                remoteLoaded.ownerEmail = user.email;
                remoteLoaded.isSharedWithMe = summary.isSharedWithMe;
                if (summary.sharedBy) remoteLoaded.sharedBy = summary.sharedBy;
                if (typeof summary.canEdit === 'boolean') remoteLoaded.canEdit = summary.canEdit;
                if (summary.headRevisionId) {
                  remoteLoaded.driveHeadRevisionId = summary.headRevisionId;
                }
                // RDJ-03.5: junção idempotente via Yjs CRDT (`Y.applyUpdate`)
                const hydratedLocal = (await getProject(existsLocally.id)) ?? existsLocally;
                const { mergedProject } = mergeCollaborativeProjects(hydratedLocal, remoteLoaded);
                await saveProject(mergedProject, false);
                hasNewOrUpdated = true;
              } catch (err) {
                console.warn(`Erro ao mesclar alterações do Drive para ${summary.name}:`, err);
              }
            }
          } else {
            // Vínculo por nome só para arquivos legados: um arquivo que já pertence a outro
            // projeto (`redijaProjectId`) nunca é "adotado" por um homônimo local.
            const matchByName = summary.redijaProjectId
              ? undefined
              : currentProjects.find(
                  (p) => !p.driveFileId && p.name.trim().toLowerCase() === normName,
                );
            if (matchByName) {
              matchByName.driveFileId = summary.id;
              matchByName.driveSyncedAt = summary.modifiedTime;
              matchByName.ownerEmail = user.email;
              await saveProject(matchByName, false);
              driveFileIdByProjectIdRef.current[matchByName.id] = summary.id;
              hasNewOrUpdated = true;
            } else {
              try {
                const loaded = await loadProjectFromDrive(summary.id, token);
                const existingRecord = await getProject(loaded.id);
                if (existingRecord?.deletedAt) {
                  // Mesmo projeto já está na lixeira local: nunca reimportar.
                  continue;
                }
                loaded.ownerEmail = user.email;
                loaded.deletedAt = null;
                loaded.driveTrashSync = null;
                loaded.isSharedWithMe = summary.isSharedWithMe;
                loaded.canEdit = summary.canEdit ?? true;
                if (summary.headRevisionId) loaded.driveHeadRevisionId = summary.headRevisionId;
                if (summary.sharedBy) loaded.sharedBy = summary.sharedBy;
                await saveProject(loaded, false);
                driveFileIdByProjectIdRef.current[loaded.id] = summary.id;
                hasNewOrUpdated = true;
              } catch (err) {
                console.warn(`Não foi possível carregar projeto ${summary.name}:`, err);
              }
            }
          }
        }

        // Limpa automaticamente do cache local trabalhos compartilhados (`isSharedWithMe: true`)
        // cujo acesso foi revogado pelo proprietário no Google Drive (confirmado via 403/404).
        const revokedProjects: Array<{ id: string; name: string }> = [];
        for (const localProj of currentProjects) {
          if (!localProj.isSharedWithMe || !localProj.driveFileId) continue;
          if (
            activeDriveIds.has(localProj.driveFileId) ||
            trashedDriveIds?.has(localProj.driveFileId)
          ) {
            continue;
          }
          try {
            await getDriveFileAccessInfo(localProj.driveFileId, token);
          } catch (accessErr) {
            if (
              accessErr instanceof DriveRequestError &&
              (accessErr.status === 403 || accessErr.status === 404)
            ) {
              await deleteProject(localProj.id);
              delete driveFileIdByProjectIdRef.current[localProj.id];
              delete lastSyncedSignatureRef.current[localProj.id];
              revokedProjects.push({ id: localProj.id, name: localProj.name });
              hasNewOrUpdated = true;
            }
          }
        }

        if (hasNewOrUpdated) {
          const all = await listProjects(user.email);
          setProjects(all);
          const currentActive = activeProjectRef.current;
          const activeUpdated = all.find((p) => p.id === currentActive.id);
          if (activeUpdated && activeUpdated.driveFileId !== currentActive.driveFileId) {
            const hydratedActive = (await getProject(activeUpdated.id)) ?? activeUpdated;
            setProject(hydratedActive);
          }
        }
        if (revokedProjects.length > 0) {
          onSharedAccessRevokedRef.current?.(revokedProjects);
        }
        if (hasTrashChanges) {
          await onTrashStateChangedRef.current?.();
        }
      } catch (err) {
        console.error('Erro ao listar projetos do Drive:', err);
      } finally {
        isListingDriveRef.current = false;
        setIsSyncingDrive(false);
      }
    },
    [
      isAuthenticated,
      getValidAccessToken,
      user,
      setProjects,
      setProject,
    ],
  );

  // Envia ao Drive os modelos personalizados adicionados, removidos ou restaurados (com debounce).
  // Só reage ao dono logado: alterações no perfil local nunca saem deste navegador.
  useEffect(() => {
    if (!isAuthenticated || !user || !isStorageReady) return;
    const ownerEmail = user.email;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const unsubscribe = subscribeCustomTemplateMutations((changedOwner) => {
      if (changedOwner !== ownerEmail) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        timer = null;
        const token = await getValidAccessToken();
        if (token) syncCustomTemplatesInBackground(ownerEmail, token);
      }, CUSTOM_TEMPLATES_SYNC_DEBOUNCE_MS);
    });

    return () => {
      unsubscribe();
      if (timer) {
        // Alteração ainda não enviada: envia já (se ainda houver sessão) em vez de descartar.
        clearTimeout(timer);
        void getValidAccessToken().then((token) => {
          if (token) syncCustomTemplatesInBackground(ownerEmail, token);
        });
      }
    };
  }, [isAuthenticated, user, isStorageReady, getValidAccessToken]);

  // Envia ao Drive a sequência diária, conquistas da conta e preferência de gamificação (com debounce).
  useEffect(() => {
    if (!isAuthenticated || !user || !isStorageReady) return;
    const ownerEmail = user.email;
    const normOwner = normalizeJourneyOwner(ownerEmail);
    let timer: ReturnType<typeof setTimeout> | null = null;

    const unsubscribe = subscribeAccountJourneyMutations((changedOwner) => {
      if (changedOwner !== normOwner) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        timer = null;
        const token = await getValidAccessToken();
        if (token) syncJourneyInBackground(ownerEmail, token);
      }, JOURNEY_SYNC_DEBOUNCE_MS);
    });

    return () => {
      unsubscribe();
      if (timer) {
        clearTimeout(timer);
        void getValidAccessToken().then((token) => {
          if (token) syncJourneyInBackground(ownerEmail, token);
        });
      }
    };
  }, [isAuthenticated, user, isStorageReady, getValidAccessToken]);

  // Envia ao Drive as alterações na biblioteca de referências (RDJ-07.4).
  useEffect(() => {
    if (!isAuthenticated || !user || !isStorageReady) return;
    const ownerEmail = user.email;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const unsubscribe = subscribeReferenceLibraryMutations((changedOwner) => {
      if (changedOwner !== ownerEmail) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        timer = null;
        const token = await getValidAccessToken();
        if (token) syncReferenceLibraryInBackground(ownerEmail, token);
      }, REFERENCE_LIBRARY_SYNC_DEBOUNCE_MS);
    });

    return () => {
      unsubscribe();
      if (timer) {
        clearTimeout(timer);
        void getValidAccessToken().then((token) => {
          if (token) syncReferenceLibraryInBackground(ownerEmail, token);
        });
      }
    };
  }, [isAuthenticated, user, isStorageReady, getValidAccessToken]);

  // Sincroniza projetos do Google Drive automaticamente em segundo plano ao logar
  useEffect(() => {
    if (!isAuthenticated || !isStorageReady) return;

    let isMounted = true;
    (async () => {
      await Promise.resolve();
      if (isMounted) {
        await handleSyncFromDrive();
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [isAuthenticated, isStorageReady, handleSyncFromDrive]);

  // Sincronização inteligente ao voltar para a aba do navegador
  useEffect(() => {
    if (!isAuthenticated) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void handleSyncFromDrive();
      }
    };
    const handleOnline = () => {
      void handleSyncFromDrive();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [isAuthenticated, handleSyncFromDrive]);

  return {
    driveSyncStatus,
    isSyncingDrive,
    handleSyncFromDrive,
    handleEnsureProjectSavedToDrive,
  };
}
