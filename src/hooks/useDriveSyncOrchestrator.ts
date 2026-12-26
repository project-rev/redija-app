import React, { useState, useEffect, useRef, useCallback } from 'react';
import { DocumentProject } from '@/types/document';
import { GoogleUserProfile } from '@/core/auth/GoogleAuthContext';
import { compileProjectToPdf } from '@/core/typst/projectCompiler';
import {
  collectProjectAssetReferences,
  extractProjectBinaryAssets,
  mergeCollaborativeProjects,
  parseRedijaPayload,
  rehydrateProjectBinaryAssets,
} from '@/core/collaboration/yjsDocument';
import {
  blobToDataUrl,
  deleteProject,
  getProject,
  getProjectAssetBlobs,
  hydrateProjectAssets,
  listAllProjectsForOwner,
  listProjects,
  moveProjectToTrash,
  restoreProjectFromTrash,
  saveProject,
  saveProjectAssetBlobs,
  setProjectDriveTrashSync,
} from '@/core/storage/db';
import { createAdaptiveSyncScheduler } from '@/core/storage/driveSyncScheduler';
import {
  downloadDriveAssetBlob,
  ensureDriveAssetsUploaded,
  resolveDriveAssetMode,
  type DriveAssetRef,
} from '@/core/storage/driveAssetsService';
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
  loadProjectWithAssetsFromDrive,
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

function syncCustomTemplatesInBackground(ownerEmail: string, token: string): void {
  syncCustomTemplatesWithDrive(ownerEmail, token).catch((err) => {
    console.warn('Não foi possível sincronizar os modelos personalizados com o Drive:', err);
  });
}

function syncJourneyInBackground(ownerEmail: string, token: string): void {
  syncJourneyWithDrive(ownerEmail, token).catch((err) => {
    console.warn('Não foi possível sincronizar a jornada com o Drive:', err);
  });
}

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

/**
 * Baixa sob demanda os `externalAssets` ausentes no IndexedDB para `projectAssets`
 * e rehidrata o projeto na memória para uso entre dispositivos.
 */
async function hydrateExternalDriveAssets(
  project: DocumentProject,
  externalAssets: Record<string, DriveAssetRef> | undefined,
  token: string,
): Promise<DocumentProject> {
  if (!externalAssets || Object.keys(externalAssets).length === 0) {
    return project;
  }

  const refs = collectProjectAssetReferences(project);
  const targetHashes = refs.length > 0 ? refs : Object.keys(externalAssets);
  const existingBlobs = await getProjectAssetBlobs(targetHashes);

  const fetchedEntries: Array<{ hash: string; blob: Blob; mime: string }> = [];
  const resolvedDataUrls: Record<string, string> = {};

  for (const hash of targetHashes) {
    const meta = externalAssets[hash];
    if (!meta?.driveFileId) continue;

    let blob = existingBlobs[hash];
    if (!blob) {
      try {
        blob = await downloadDriveAssetBlob(token, meta.driveFileId);
        fetchedEntries.push({ hash, blob, mime: meta.mime });
      } catch (err) {
        console.warn(`Falha ao baixar asset externo "${hash}" do Drive:`, err);
        continue;
      }
    }
    resolvedDataUrls[hash] = await blobToDataUrl(blob, meta.mime);
  }

  if (fetchedEntries.length > 0) {
    await saveProjectAssetBlobs(fetchedEntries);
  }

  if (Object.keys(resolvedDataUrls).length === 0) {
    return project;
  }

  return rehydrateProjectBinaryAssets(project, resolvedDataUrls);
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
  onTrashStateChanged?: () => void | Promise<void>;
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
  const driveExternalAssetsByProjectIdRef = useRef<Record<string, Record<string, DriveAssetRef>>>(
    {},
  );
  const lastSyncedSignatureRef = useRef<Record<string, string>>({});
  const lastPdfSyncedSignatureRef = useRef<Record<string, string>>({});
  const pdfSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeProjectRef = useRef(project);
  const onTrashStateChangedRef = useRef(onTrashStateChanged);
  const onSharedAccessRevokedRef = useRef(onSharedAccessRevoked);
  const performProjectDriveSyncRef = useRef<
    (target: DocumentProject, options?: { force?: boolean }) => Promise<void>
  >(async () => {});

  useEffect(() => {
    activeProjectRef.current = project;
  }, [project]);

  useEffect(() => {
    onTrashStateChangedRef.current = onTrashStateChanged;
  }, [onTrashStateChanged]);

  useEffect(() => {
    onSharedAccessRevokedRef.current = onSharedAccessRevoked;
  }, [onSharedAccessRevoked]);

  const schedulerRef = useRef<ReturnType<typeof createAdaptiveSyncScheduler> | null>(null);

  useEffect(() => {
    const scheduler = createAdaptiveSyncScheduler({
      onFlush: async () => {
        await performProjectDriveSyncRef.current(activeProjectRef.current);
      },
    });
    schedulerRef.current = scheduler;
    return () => {
      scheduler.dispose();
      if (schedulerRef.current === scheduler) {
        schedulerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !user) {
      if (pdfSyncTimerRef.current) {
        clearTimeout(pdfSyncTimerRef.current);
        pdfSyncTimerRef.current = null;
      }
      schedulerRef.current?.cancel();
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

  const performProjectDriveSync = useCallback(
    async (target: DocumentProject, options?: { force?: boolean }) => {
      if (!isStorageReady || !isAuthenticated || !user || projectsCount === 0) return;
      if (target.canEdit === false) return;
      if (!target.isSharedWithMe && target.ownerEmail && target.ownerEmail !== user.email) return;
      if (isDriveSyncingRef.current) return;

      const knownFileId = target.driveFileId || driveFileIdByProjectIdRef.current[target.id];
      const signature = getProjectContentSignature(target);

      if (
        !options?.force &&
        knownFileId &&
        lastSyncedSignatureRef.current[target.id] === signature
      ) {
        return;
      }

      const stored = await getProject(target.id);
      if (stored?.deletedAt || stored?.canEdit === false) return;

      isDriveSyncingRef.current = true;
      setRawDriveSyncStatus('syncing');

      try {
        const token = await getValidAccessToken();
        if (!token) {
          setRawDriveSyncStatus('error');
          return;
        }

        const knownHeadRevisionId =
          target.driveHeadRevisionId || driveHeadRevisionByProjectIdRef.current[target.id];
        const projectToSync: DocumentProject = {
          ...target,
          driveFileId: knownFileId,
          ...(knownHeadRevisionId ? { driveHeadRevisionId: knownHeadRevisionId } : {}),
          ownerEmail: target.isSharedWithMe ? target.ownerEmail || user.email : user.email,
        };

        const assetMode = resolveDriveAssetMode(projectToSync);
        let serializeOptions: {
          assetMode: 'inline' | 'externalized';
          externalAssets?: Record<string, DriveAssetRef>;
        } = { assetMode: 'inline' };
        let payloadProject = projectToSync;

        if (assetMode === 'externalized' && !token.startsWith('mock_dev_token')) {
          const refs = collectProjectAssetReferences(projectToSync);
          if (refs.length > 0) {
            const blobsByHash = await getProjectAssetBlobs(refs);
            const existingRefs = driveExternalAssetsByProjectIdRef.current[target.id] ?? {};
            const uploadedRefs = await ensureDriveAssetsUploaded(token, blobsByHash, existingRefs);
            driveExternalAssetsByProjectIdRef.current[target.id] = uploadedRefs;
            serializeOptions = {
              assetMode: 'externalized',
              externalAssets: uploadedRefs,
            };
          }
        } else {
          payloadProject = await hydrateProjectAssets(projectToSync, { scope: 'all' });
        }

        const { fileId, modifiedTime, headRevisionId, mergedProject } = await saveProjectToDrive(
          payloadProject,
          token,
          serializeOptions,
        );
        const finalProject = mergedProject ?? projectToSync;
        const finalSignature = getProjectContentSignature(finalProject);
        const fileIdChanged = target.driveFileId !== fileId;
        driveFileIdByProjectIdRef.current[target.id] = fileId;
        if (headRevisionId) {
          driveHeadRevisionByProjectIdRef.current[target.id] = headRevisionId;
        }
        lastSyncedSignatureRef.current[target.id] = finalSignature;
        setRawDriveSyncStatus('synced');

        if (mergedProject || fileIdChanged) {
          setProject((prev) => {
            if (prev.id !== target.id) return prev;
            return {
              ...(mergedProject ?? prev),
              driveFileId: fileId,
              driveSyncedAt: modifiedTime,
              ...(headRevisionId ? { driveHeadRevisionId: headRevisionId } : {}),
              ownerEmail: prev.isSharedWithMe ? prev.ownerEmail || user.email : user.email,
            };
          });
        }

        const currentInDb = await getProject(target.id);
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
          schedulePdfCopySyncOnIdle(target.id, finalSignature);
        }
      } catch (err) {
        console.warn('Erro ao sincronizar com Google Drive:', err);
        setRawDriveSyncStatus('error');
      } finally {
        isDriveSyncingRef.current = false;
      }
    },
    [
      isStorageReady,
      isAuthenticated,
      user,
      projectsCount,
      getValidAccessToken,
      setProject,
      setProjects,
      schedulePdfCopySyncOnIdle,
    ],
  );

  useEffect(() => {
    performProjectDriveSyncRef.current = performProjectDriveSync;
  }, [performProjectDriveSync]);

  // Agenda sincronização adaptativa (8s leve / 15s pesado, maxWait 60s) ao alterar o projeto em O(1),
  // adiando o cálculo de assinatura completa para o momento do flush em `performProjectDriveSync`.
  const lastScheduledProjectRef = useRef<DocumentProject | null>(null);
  useEffect(() => {
    if (!isStorageReady || !isAuthenticated || !user || projectsCount === 0) return;
    if (project.canEdit === false) return;
    if (!project.isSharedWithMe && project.ownerEmail && project.ownerEmail !== user.email) return;

    const prev = lastScheduledProjectRef.current;
    lastScheduledProjectRef.current = project;
    if (prev === project) return;
    // Ignora atualizações apenas de estado de sync sem alteração de conteúdo
    if (
      prev &&
      prev.id === project.id &&
      prev.blocks === project.blocks &&
      prev.metadata === project.metadata &&
      prev.references === project.references &&
      prev.templateConfig === project.templateConfig &&
      prev.formats === project.formats &&
      prev.writingGoals === project.writingGoals &&
      prev.journey === project.journey &&
      prev.name === project.name
    ) {
      return;
    }

    // Estimativa O(1) do porte do documento para escolher debounce leve (8s) vs pesado (15s)
    const estimatedPayloadBytes = project.blocks.length * 1024 + project.references.length * 512;
    schedulerRef.current?.markDirty(estimatedPayloadBytes);
  }, [project, isStorageReady, isAuthenticated, user, projectsCount]);

  // Flush imediato em visibilitychange (hidden), pagehide e Ctrl+S / Cmd+S
  useEffect(() => {
    if (!isAuthenticated || !user) return;

    const handleVisibilityHidden = () => {
      if (document.visibilityState === 'hidden') {
        void schedulerRef.current?.flushNow();
      }
    };
    const handlePageHide = () => {
      void schedulerRef.current?.flushNow();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void schedulerRef.current?.flushNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityHidden);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityHidden);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isAuthenticated, user]);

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
        const assetMode = resolveDriveAssetMode(projectToSync);
        let serializeOptions: {
          assetMode: 'inline' | 'externalized';
          externalAssets?: Record<string, DriveAssetRef>;
        } = { assetMode: 'inline' };

        if (assetMode === 'externalized' && !token.startsWith('mock_dev_token')) {
          const refs = collectProjectAssetReferences(projectToSync);
          if (refs.length > 0) {
            const blobsByHash = await getProjectAssetBlobs(refs);
            const existingRefs = driveExternalAssetsByProjectIdRef.current[hydratedTarget.id] ?? {};
            const uploadedRefs = await ensureDriveAssetsUploaded(token, blobsByHash, existingRefs);
            driveExternalAssetsByProjectIdRef.current[hydratedTarget.id] = uploadedRefs;
            serializeOptions = {
              assetMode: 'externalized',
              externalAssets: uploadedRefs,
            };
          }
        }

        const { fileId, modifiedTime } = await saveProjectToDrive(
          projectToSync,
          token,
          serializeOptions,
        );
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
        setRawDriveSyncStatus('error');
        return null;
      }
    },
    [project, user, login, getValidAccessToken, setProject, setProjects],
  );

  const handleSyncFromDrive = useCallback(
    async (interactive = false) => {
      if (!isAuthenticated || !user) return;
      if (isListingDriveRef.current) return;
      isListingDriveRef.current = true;
      setIsSyncingDrive(true);
      try {
        const token = await getValidAccessToken(interactive);
        if (!token) return;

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

        const localBeforeTrashSync = await listAllProjectsForOwner(user.email);
        const trashPlan = planDriveTrashReconciliation(
          localBeforeTrashSync,
          activeDriveIds,
          trashedDriveIds ?? new Set<string>(),
        );
        for (const action of trashPlan.actions) {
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

        const allLocal = await listAllProjectsForOwner(user.email);
        const currentProjects = allLocal.filter((p) => !p.deletedAt);
        const trashedLocal = allLocal.filter((p) => Boolean(p.deletedAt));
        const seenKeys = new Set<string>();
        const mergedProjectIds = new Set<string>();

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
                const { project: rawRemoteLoaded, externalAssets } =
                  await loadProjectWithAssetsFromDrive(summary.id, token);
                const remoteLoaded = await hydrateExternalDriveAssets(
                  rawRemoteLoaded,
                  externalAssets,
                  token,
                );
                if (externalAssets) {
                  driveExternalAssetsByProjectIdRef.current[remoteLoaded.id] = externalAssets;
                }
                remoteLoaded.ownerEmail = user.email;
                remoteLoaded.isSharedWithMe = summary.isSharedWithMe;
                if (summary.sharedBy) remoteLoaded.sharedBy = summary.sharedBy;
                if (typeof summary.canEdit === 'boolean') remoteLoaded.canEdit = summary.canEdit;
                if (summary.headRevisionId) {
                  remoteLoaded.driveHeadRevisionId = summary.headRevisionId;
                }
                const hydratedLocal = (await getProject(existsLocally.id)) ?? existsLocally;
                const { mergedProject } = mergeCollaborativeProjects(hydratedLocal, remoteLoaded);
                await saveProject(mergedProject, false);
                mergedProjectIds.add(mergedProject.id);
                hasNewOrUpdated = true;
              } catch (err) {
                console.warn(`Erro ao mesclar alterações do Drive para ${summary.name}:`, err);
              }
            }
          } else {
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
                const res = await fetch(
                  `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(summary.id)}?alt=media`,
                  { headers: { Authorization: `Bearer ${token}` } },
                );
                if (!res.ok) {
                  throw new DriveRequestError('Erro ao carregar arquivo do Drive.', res.status);
                }
                const rawText =
                  typeof res.text === 'function'
                    ? await res.text()
                    : JSON.stringify(await res.json());
                const parsed = parseRedijaPayload(rawText, { assignNewId: false });
                const loaded = parsed.project;
                loaded.driveFileId = summary.id;
                loaded.driveSyncedAt = new Date().toISOString();

                const existingRecord = await getProject(loaded.id);
                if (existingRecord?.deletedAt) {
                  continue;
                }
                loaded.ownerEmail = user.email;
                loaded.deletedAt = null;
                loaded.driveTrashSync = null;
                loaded.isSharedWithMe = summary.isSharedWithMe;
                loaded.canEdit = summary.canEdit ?? true;
                if (summary.headRevisionId) loaded.driveHeadRevisionId = summary.headRevisionId;
                if (summary.sharedBy) loaded.sharedBy = summary.sharedBy;

                const hydratedLoaded = await hydrateExternalDriveAssets(
                  loaded,
                  parsed.externalAssets,
                  token,
                );
                if (parsed.externalAssets) {
                  driveExternalAssetsByProjectIdRef.current[hydratedLoaded.id] =
                    parsed.externalAssets;
                }
                await saveProject(hydratedLoaded, false);
                driveFileIdByProjectIdRef.current[hydratedLoaded.id] = summary.id;
                hasNewOrUpdated = true;
              } catch (err) {
                console.warn(`Não foi possível carregar projeto ${summary.name}:`, err);
              }
            }
          }
        }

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
          if (
            activeUpdated &&
            (activeUpdated.driveFileId !== currentActive.driveFileId ||
              mergedProjectIds.has(currentActive.id))
          ) {
            const hydratedActive = (await getProject(activeUpdated.id)) ?? activeUpdated;
            lastSyncedSignatureRef.current[hydratedActive.id] =
              getProjectContentSignature(hydratedActive);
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
    [isAuthenticated, getValidAccessToken, user, setProjects, setProject],
  );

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
        clearTimeout(timer);
        void getValidAccessToken().then((token) => {
          if (token) syncCustomTemplatesInBackground(ownerEmail, token);
        });
      }
    };
  }, [isAuthenticated, user, isStorageReady, getValidAccessToken]);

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
