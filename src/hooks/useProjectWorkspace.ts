import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  AcademicReference,
  Block,
  DocumentMetadata,
  DocumentProject,
  ProjectFormat,
  ProjectTemplateType,
  PublicReadingLink,
  SidebarConfig,
  TemplateConfig,
  WritingGoals,
} from '@/types/document';
import {
  countProjectWords,
  createEmptyWritingGoals,
  DEFAULT_REMINDER_TIME,
  initializeImportedProjectGoals,
  recordDailyWritingSnapshot,
} from '@/core/goals/writingGoals';
import { type TemplateCustomizerApplyPayload } from '@/components/TemplateCustomizerModal';
import { POPULAR_UNIVERSE_TEMPLATES } from '@/core/universe/universeResolver';
import { createProjectFromTemplate } from '@/core/storage/projectTemplates';
import {
  buildBlankDefenseVariant,
  buildBlankPosterVariant,
  buildDefenseVariantFromWork,
  buildPosterVariantFromWork,
  getActiveFormat,
  getEffectiveProject,
  supportsUnifiedFormats,
  updateProjectBlocksForActiveFormat,
  updateProjectTemplateConfigForActiveFormat,
} from '@/core/formats/projectFormats';
import {
  createProjectFromInstitutionalTemplate,
  getInstitutionalTemplateBySlug,
} from '@/core/templates/institutions';
import { getCachedInstitutionLogo } from '@/core/storage/institutionLogoCache';
import {
  importDocumentFile,
  ImportCancelledError,
  ImportFailure,
  type ImportProgress,
} from '@/core/storage/documentImporter';
import {
  describeImportError,
  formatImportWarnings,
  progressKey,
  type ImportState,
} from '@/components/import/importProgress';
import { triggerBlobDownload } from '@/core/typst/projectCompiler';
import {
  loadInitialActiveProject,
  getProject,
  saveProject,
  listProjects,
  listTrashedProjects,
  duplicateProject,
  moveProjectToTrash,
  restoreProjectFromTrash,
  deleteProject,
  setActiveProjectId,
  serializeBackup,
  resolveProjectAssetDataUrls,
} from '@/core/storage/db';
import {
  collectProjectAssetReferences,
  rehydrateProjectBinaryAssets,
} from '@/core/collaboration/yjsDocument';
import { resolveRestoredProjectName } from '@/core/storage/driveTrash';
import { pushTrashStateToDrive, purgeProjectFromDrive } from '@/core/storage/driveTrashSync';
import { revokeProjectReadingLink } from '@/core/storage/publicReadingLink';
import { toast } from '@/components/ui/toastStore';

export const FALLBACK_INITIAL_PROJECT = createProjectFromTemplate('tcc');

/**
 * Resolve depois que o navegador pintar o próximo quadro (com teto de 200 ms: em aba oculta o
 * requestAnimationFrame não dispara).
 */
function waitForNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const fallback = setTimeout(resolve, 200);
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(fallback);
        resolve();
      }, 0),
    );
  });
}

const DEFAULT_PROJECT_NAME_BY_TEMPLATE: Record<ProjectTemplateType, string> = {
  tcc: 'Trabalho de Conclusão de Curso',
  artigo: 'Novo Artigo Científico',
  sbc: 'Novo Artigo SBC',
  ieee: 'Novo Artigo IEEE',
  poster: 'Novo Pôster Científico A0',
  presentation: 'Apresentação de Defesa',
  universe_custom: 'Novo Projeto Typst Universe',
  relatorio: 'Novo Relatório Técnico',
  projeto_pesquisa: 'Novo Projeto de Pesquisa',
  em_branco: 'Novo Documento',
};

const COMPACT_ARTICLE_OR_POSTER_TYPES = new Set<ProjectTemplateType | undefined>([
  'artigo',
  'sbc',
  'ieee',
  'poster',
  'presentation',
  'universe_custom',
]);

export function resolveTemplateTypeOnCustomizerApply(
  prevTemplateType: ProjectTemplateType | undefined,
  templateConfig: TemplateConfig,
  selectedTemplateType?: ProjectTemplateType,
): ProjectTemplateType | undefined {
  const preset = templateConfig.preset;
  if (
    preset === 'sbc' ||
    preset === 'ieee' ||
    preset === 'poster' ||
    preset === 'presentation' ||
    preset === 'universe_custom'
  ) {
    return preset;
  }
  if (preset === 'article_1col' || preset === 'article_2col') {
    return 'artigo';
  }
  if (
    (preset === 'abnt_classic' || preset === 'abnt_2023' || preset === 'apa_7') &&
    COMPACT_ARTICLE_OR_POSTER_TYPES.has(prevTemplateType)
  ) {
    return selectedTemplateType && !COMPACT_ARTICLE_OR_POSTER_TYPES.has(selectedTemplateType)
      ? selectedTemplateType
      : 'tcc';
  }
  return selectedTemplateType ?? prevTemplateType;
}

export function generateDefaultProjectName(
  templateType: ProjectTemplateType,
  existingProjects: Pick<DocumentProject, 'name'>[],
): string {
  const defaultBase = DEFAULT_PROJECT_NAME_BY_TEMPLATE[templateType] ?? 'Novo Documento';
  let candidate = defaultBase;
  let counter = 2;
  while (existingProjects.some((p) => p.name.trim().toLowerCase() === candidate.toLowerCase())) {
    candidate = `${defaultBase} (${counter})`;
    counter++;
  }
  return candidate;
}

export function generateUniqueCopyName(
  originalName: string,
  existingProjects: Pick<DocumentProject, 'name'>[],
): string {
  let uniqueName = `${originalName} (Cópia)`;
  let counter = 2;
  while (existingProjects.some((p) => p.name.trim().toLowerCase() === uniqueName.toLowerCase())) {
    uniqueName = `${originalName} (Cópia ${counter})`;
    counter++;
  }
  return uniqueName;
}

export type BlocksChangeClassification =
  | { kind: 'none' }
  | { kind: 'structural' }
  | { kind: 'content'; modifiedBlock: Block | null };

export function classifyBlocksChange(
  prevBlocks: Block[],
  nextBlocks: Block[],
): BlocksChangeClassification {
  if (prevBlocks === nextBlocks) {
    return { kind: 'none' };
  }

  const isLengthDifferent = prevBlocks.length !== nextBlocks.length;
  let hasOrderChanged = false;
  let modifiedBlock: Block | null = null;
  let isIdentical = !isLengthDifferent;

  if (!isLengthDifferent) {
    for (let i = 0; i < nextBlocks.length; i++) {
      const pb = prevBlocks[i];
      const nb = nextBlocks[i];
      if (pb === nb) {
        continue;
      }
      if (pb.id !== nb.id) {
        hasOrderChanged = true;
        isIdentical = false;
        break;
      }
      const metaChanged =
        pb.meta !== nb.meta && JSON.stringify(pb.meta) !== JSON.stringify(nb.meta);
      if (pb.type !== nb.type || pb.content !== nb.content || metaChanged) {
        isIdentical = false;
        modifiedBlock = nb;
      }
    }
  }

  if (isIdentical) {
    return { kind: 'none' };
  }

  if (isLengthDifferent || hasOrderChanged) {
    return { kind: 'structural' };
  }

  return { kind: 'content', modifiedBlock };
}

interface UseProjectWorkspaceOptions {
  project: DocumentProject;
  setProject: React.Dispatch<React.SetStateAction<DocumentProject>>;
  activeOwner: string;
  isSessionActive: boolean;
  recordHistorySnapshot: (currentProj: DocumentProject, forceNewEntry?: boolean) => void;
  clearHistory: () => void;
  onBroadcastBlocksSync?: (blocks: Block[]) => void;
  onBroadcastBlockUpdate?: (blockId: string, content: string, meta?: Block['meta']) => void;
  onEmptyWorkspace: () => void;
  /** Chamado com o trabalho recém-importado (já salvo e definido como ativo). */
  onProjectImported: (project: DocumentProject) => void;
  onReferenceUpdated: () => void;
  /**
   * Fornece um token do Google Drive quando o usuário está logado com Google.
   * `null`/ausente no Perfil Local: a lixeira fica só no IndexedDB.
   */
  getDriveAccessToken?: (() => Promise<string | null>) | null;
}

export function useProjectWorkspace({
  project,
  setProject,
  activeOwner,
  isSessionActive,
  recordHistorySnapshot,
  clearHistory,
  onBroadcastBlocksSync,
  onBroadcastBlockUpdate,
  onEmptyWorkspace,
  onProjectImported,
  onReferenceUpdated,
  getDriveAccessToken = null,
}: UseProjectWorkspaceOptions) {
  const [projects, setProjects] = useState<DocumentProject[]>([FALLBACK_INITIAL_PROJECT]);
  const [trashedProjects, setTrashedProjects] = useState<DocumentProject[]>([]);
  const [isStorageReady, setIsStorageReady] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');

  const skipNextAutoSaveRef = useRef(true);
  /** Importação em andamento (exibida pelo ImportProgressModal); `null` quando não há nenhuma. */
  const [importState, setImportState] = useState<ImportState | null>(null);
  const importControllerRef = useRef<AbortController | null>(null);
  const retryImportRef = useRef<(file: File) => void>(() => {});

  const resetWorkspaceState = useCallback(() => {
    skipNextAutoSaveRef.current = true;
    setProjects([]);
    setTrashedProjects([]);
    setIsStorageReady(false);
    setProject(FALLBACK_INITIAL_PROJECT);
  }, [setProject]);

  // Carrega os projetos do IndexedDB isolados pelo perfil atual (Google ou Perfil Local)
  useEffect(() => {
    if (!isSessionActive) {
      return;
    }

    let mounted = true;
    skipNextAutoSaveRef.current = true;

    loadInitialActiveProject(activeOwner)
      .then(({ activeProject, allProjects, trashedProjects: initialTrash }) => {
        if (!mounted) return;
        skipNextAutoSaveRef.current = true;
        setProject(activeProject ?? FALLBACK_INITIAL_PROJECT);
        setProjects(allProjects);
        setTrashedProjects(initialTrash);
        setIsStorageReady(true);
        if (allProjects.length === 0) {
          onEmptyWorkspace();
        }
      })
      .catch((err) => {
        console.error('Erro ao inicializar IndexedDB para sessão:', err);
        if (mounted) setIsStorageReady(true);
      });

    return () => {
      mounted = false;
    };
  }, [activeOwner, isSessionActive, setProject, onEmptyWorkspace]);

  // Auto-save com debounce sempre que o projeto ativo sofrer alterações
  useEffect(() => {
    if (!isStorageReady || projects.length === 0) return;
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }

    setSaveStatus('saving');
    const timer = setTimeout(async () => {
      try {
        // Nunca ressuscita um projeto que foi para a lixeira enquanto estava aberto
        // (ex.: excluído em outro dispositivo e propagado pela sincronização do Drive).
        const stored = await getProject(project.id);
        if (stored?.deletedAt) {
          setSaveStatus('saved');
          return;
        }
        const totalWords = countProjectWords(project.blocks);
        const updatedGoals = recordDailyWritingSnapshot(project.writingGoals, totalWords);
        const toSave: DocumentProject = {
          ...project,
          writingGoals: updatedGoals,
          ownerEmail: project.ownerEmail || activeOwner,
        };
        const saved = await saveProject(toSave, true, { skipEmergencySnapshot: true });
        setProjects((prevList) => {
          const idx = prevList.findIndex((item) => item.id === saved.id);
          if (idx === -1) return [saved, ...prevList];
          if (idx === 0) {
            const next = prevList.slice();
            next[0] = saved;
            return next;
          }
          return [saved, ...prevList.filter((item) => item.id !== saved.id)];
        });
        setSaveStatus('saved');

        // Só atualiza o estado raiz se houve mudança semântica em writingGoals ou ownerEmail;
        // evita disparar re-render global e 2ª compilação Typst apenas por mudança de `updatedAt`.
        const prevHistory = project.writingGoals?.dailyHistory ?? [];
        const nextHistory = saved.writingGoals?.dailyHistory ?? [];
        const prevLast = prevHistory[prevHistory.length - 1];
        const nextLast = nextHistory[nextHistory.length - 1];
        const goalsSemanticallyChanged =
          prevHistory.length !== nextHistory.length ||
          prevLast?.date !== nextLast?.date ||
          prevLast?.totalWords !== nextLast?.totalWords ||
          prevLast?.netWords !== nextLast?.netWords ||
          project.writingGoals?.baselineWords !== saved.writingGoals?.baselineWords ||
          project.writingGoals?.dailyTargetLock?.target !==
            saved.writingGoals?.dailyTargetLock?.target ||
          project.writingGoals?.dailyTargetLock?.date !== saved.writingGoals?.dailyTargetLock?.date;
        const ownerChanged = saved.ownerEmail !== project.ownerEmail;

        if (goalsSemanticallyChanged || ownerChanged) {
          skipNextAutoSaveRef.current = true;
          setProject((prev) => {
            if (prev.id !== saved.id) return prev;
            return {
              ...prev,
              updatedAt: saved.updatedAt,
              ownerEmail: saved.ownerEmail,
              ...(saved.writingGoals ? { writingGoals: saved.writingGoals } : {}),
            };
          });
        }
      } catch (err) {
        console.error('Erro ao salvar no IndexedDB:', err);
        setSaveStatus('saved');
      }
    }, 900);

    return () => clearTimeout(timer);
  }, [project, isStorageReady, projects.length, activeOwner, setProject]);

  const handleMetadataChange = useCallback(
    (metadata: DocumentMetadata) => {
      setProject((prev) => {
        if (JSON.stringify(prev.metadata) === JSON.stringify(metadata)) {
          return prev;
        }
        recordHistorySnapshot(prev);
        return { ...prev, metadata };
      });
    },
    [setProject, recordHistorySnapshot],
  );

  const handleChangeSidebarConfig = useCallback(
    (sidebarConfig?: SidebarConfig) => {
      setProject((prev) => {
        if (JSON.stringify(prev.sidebarConfig) === JSON.stringify(sidebarConfig)) {
          return prev;
        }
        recordHistorySnapshot(prev, true);
        const next = { ...prev };
        if (sidebarConfig) {
          next.sidebarConfig = sidebarConfig;
        } else {
          delete next.sidebarConfig;
        }
        return next;
      });
    },
    [setProject, recordHistorySnapshot],
  );

  const handleUpdateWritingGoals = useCallback(
    (writingGoals: WritingGoals) => {
      setProject((prev) => {
        if (JSON.stringify(prev.writingGoals) === JSON.stringify(writingGoals)) {
          return prev;
        }
        return { ...prev, writingGoals };
      });
    },
    [setProject],
  );

  const handleUpdateCompiledTextualPages = useCallback(
    (textualPages: number) => {
      setProject((prev) => {
        if (prev.writingGoals?.lastCompiledTextualPages === textualPages) {
          return prev;
        }
        const currentGoals = prev.writingGoals ?? createEmptyWritingGoals();
        return {
          ...prev,
          writingGoals: {
            ...currentGoals,
            lastCompiledTextualPages: textualPages,
          },
        };
      });
    },
    [setProject],
  );

  const handleMarkReminderNotified = useCallback(
    (dateKey: string) => {
      setProject((prev) => {
        const currentGoals = prev.writingGoals ?? createEmptyWritingGoals();
        if (currentGoals.reminder?.lastNotifiedDate === dateKey) {
          return prev;
        }
        return {
          ...prev,
          writingGoals: {
            ...currentGoals,
            reminder: {
              enabled: currentGoals.reminder?.enabled ?? true,
              time: currentGoals.reminder?.time ?? DEFAULT_REMINDER_TIME,
              lastNotifiedDate: dateKey,
            },
          },
        };
      });
    },
    [setProject],
  );

  const handleApplyTemplateCustomizer = useCallback(
    ({
      config: templateConfig,
      metadata: nextMetadata,
      selectedTemplateType,
    }: TemplateCustomizerApplyPayload) => {
      setProject((prev) => {
        const activeFormat = getActiveFormat(prev);
        const currentEffective = getEffectiveProject(prev);
        const configChanged =
          JSON.stringify(currentEffective.templateConfig) !== JSON.stringify(templateConfig);
        const metadataChanged = JSON.stringify(prev.metadata) !== JSON.stringify(nextMetadata);

        if (activeFormat !== 'work') {
          if (!configChanged && !metadataChanged) {
            return prev;
          }
          recordHistorySnapshot(prev, true);
          const withConfig = updateProjectTemplateConfigForActiveFormat(prev, templateConfig);
          return {
            ...withConfig,
            metadata: nextMetadata,
          };
        }

        const nextTemplateType = resolveTemplateTypeOnCustomizerApply(
          prev.templateType,
          templateConfig,
          selectedTemplateType,
        );
        const typeChanged = prev.templateType !== nextTemplateType;

        if (!configChanged && !metadataChanged && !typeChanged) {
          return prev;
        }

        recordHistorySnapshot(prev, true);
        return {
          ...prev,
          templateType: nextTemplateType,
          templateConfig,
          metadata: nextMetadata,
        };
      });
    },
    [setProject, recordHistorySnapshot],
  );

  const handleBlocksChange = useCallback(
    (blocks: Block[]) => {
      setProject((prev) => {
        const activeFormat = getActiveFormat(prev);
        const currentBlocks =
          activeFormat === 'work' ? prev.blocks : (prev.formats?.[activeFormat]?.blocks ?? []);
        const classification = classifyBlocksChange(currentBlocks, blocks);
        if (classification.kind === 'none') {
          return prev;
        }

        const now = Date.now();
        if (classification.kind === 'structural') {
          const updatedBlocks = blocks.map((b) => (b.updatedAt ? b : { ...b, updatedAt: now }));
          recordHistorySnapshot(prev, true);
          if (activeFormat === 'work') {
            onBroadcastBlocksSync?.(updatedBlocks);
          }
          return updateProjectBlocksForActiveFormat(prev, updatedBlocks);
        }

        const modifiedBlock = classification.modifiedBlock;
        const updatedBlocks = blocks.map((b) =>
          b.id === modifiedBlock?.id ? { ...b, updatedAt: now } : b,
        );
        recordHistorySnapshot(prev, false);
        if (activeFormat === 'work' && modifiedBlock) {
          onBroadcastBlockUpdate?.(modifiedBlock.id, modifiedBlock.content, modifiedBlock.meta);
        }
        return updateProjectBlocksForActiveFormat(prev, updatedBlocks);
      });
    },
    [setProject, recordHistorySnapshot, onBroadcastBlocksSync, onBroadcastBlockUpdate],
  );

  const handleAddReference = useCallback(
    (ref: AcademicReference) => {
      setProject((prev) => {
        recordHistorySnapshot(prev, true);
        return {
          ...prev,
          references: [...prev.references, ref],
        };
      });
    },
    [setProject, recordHistorySnapshot],
  );

  const handleUpdateReference = useCallback(
    (updatedRef: AcademicReference) => {
      setProject((prev) => {
        recordHistorySnapshot(prev, true);
        return {
          ...prev,
          references: prev.references.map((r) => (r.id === updatedRef.id ? updatedRef : r)),
        };
      });
      onReferenceUpdated();
    },
    [setProject, recordHistorySnapshot, onReferenceUpdated],
  );

  const handleAddMultipleReferences = useCallback(
    (refs: AcademicReference[]) => {
      setProject((prev) => {
        recordHistorySnapshot(prev, true);
        return {
          ...prev,
          references: [...prev.references, ...refs],
        };
      });
    },
    [setProject, recordHistorySnapshot],
  );

  const handleRemoveReference = useCallback(
    (id: string) => {
      setProject((prev) => {
        recordHistorySnapshot(prev, true);
        return {
          ...prev,
          references: prev.references.filter((r) => r.id !== id),
        };
      });
    },
    [setProject, recordHistorySnapshot],
  );

  const hydrationRequestIdRef = useRef(0);

  /**
   * Hidrata em segundo plano apenas os ponteiros `redija-asset:<hash>` do formato ativo,
   * preservando eventuais edições feitas pelo usuário enquanto o IndexedDB responde.
   */
  const hydrateFormatAssetsInBackground = useCallback(
    (targetProject: DocumentProject, format: ProjectFormat) => {
      const refs = collectProjectAssetReferences(targetProject, { scope: 'active', format });
      if (refs.length === 0) return;

      const projectId = targetProject.id;
      const requestId = ++hydrationRequestIdRef.current;
      void resolveProjectAssetDataUrls(refs).then((resolvedAssets) => {
        if (hydrationRequestIdRef.current !== requestId) return;
        if (Object.keys(resolvedAssets).length === 0) return;
        setProject((prev) => {
          if (prev.id !== projectId) return prev;
          const hydrated = rehydrateProjectBinaryAssets(prev, resolvedAssets);
          if (hydrated === prev) return prev;
          skipNextAutoSaveRef.current = true;
          return hydrated;
        });
      });
    },
    [setProject],
  );

  const handleSelectProject = useCallback(
    (selected: DocumentProject) => {
      skipNextAutoSaveRef.current = true;
      clearHistory();
      setActiveProjectId(selected.id, activeOwner);
      // Abertura instantânea: libera o editor imediatamente sem bloquear na hidratação de imagens
      setProject(selected);
      hydrateFormatAssetsInBackground(selected, getActiveFormat(selected));
    },
    [clearHistory, setProject, activeOwner, hydrateFormatAssetsInBackground],
  );

  const handleCreateProject = useCallback(
    async (
      templateType: ProjectTemplateType,
      customName?: string,
      universePackage?: string,
    ): Promise<DocumentProject | null> => {
      let finalName = (customName || '').trim();
      if (finalName) {
        const alreadyExists = projects.some(
          (p) => p.name.trim().toLowerCase() === finalName.toLowerCase(),
        );
        if (alreadyExists) {
          toast.error(
            `Já existe um trabalho ativo com o nome "${finalName}". Escolha um nome diferente para evitar substituição.`,
          );
          return null;
        }
      } else {
        finalName = generateDefaultProjectName(templateType, projects);
      }

      const newProj = createProjectFromTemplate(templateType, finalName);
      if (universePackage && newProj.templateConfig) {
        const trimmedPkg = universePackage.trim();
        const knownPkg = POPULAR_UNIVERSE_TEMPLATES.find(
          (t) => t.id.toLowerCase() === trimmedPkg.toLowerCase(),
        );
        const pkgMatch = trimmedPkg.match(/^@?[a-zA-Z0-9_-]+\/([a-zA-Z0-9_-]+):[0-9.]+$/);
        newProj.templateConfig.universePackage = trimmedPkg;
        newProj.templateConfig.universeEntrypoint =
          knownPkg?.entrypoint || pkgMatch?.[1] || newProj.templateConfig.universeEntrypoint;
      }
      newProj.ownerEmail = activeOwner;
      await saveProject(newProj, false);
      const all = await listProjects(activeOwner);
      setProjects(all);
      skipNextAutoSaveRef.current = true;
      clearHistory();
      setProject(newProj);
      setActiveProjectId(newProj.id, activeOwner);
      return newProj;
    },
    [projects, activeOwner, clearHistory, setProject],
  );

  const handleCreateInstitutionalProject = useCallback(
    async (slug: string, customName?: string): Promise<DocumentProject | null> => {
      const model = getInstitutionalTemplateBySlug(slug);
      if (!model) {
        toast.error('Modelo institucional não encontrado.');
        return null;
      }

      let finalName = (customName || '').trim();
      if (finalName) {
        const alreadyExists = projects.some(
          (p) => p.name.trim().toLowerCase() === finalName.toLowerCase(),
        );
        if (alreadyExists) {
          toast.error(
            `Já existe um trabalho ativo com o nome "${finalName}". Escolha um nome diferente para evitar substituição.`,
          );
          return null;
        }
      } else {
        const base = model.displayTitle;
        const lowerNames = new Set(projects.map((p) => p.name.trim().toLowerCase()));
        if (!lowerNames.has(base.toLowerCase())) {
          finalName = base;
        } else {
          let counter = 2;
          while (lowerNames.has(`${base} (${counter})`.toLowerCase())) {
            counter += 1;
          }
          finalName = `${base} (${counter})`;
        }
      }

      const cachedLogo =
        (await getCachedInstitutionLogo(model.institutionAcronym)) ??
        (await getCachedInstitutionLogo(model.institutionName));

      const newProj = createProjectFromInstitutionalTemplate(model, {
        customName: finalName,
        institutionLogoDataUrl: cachedLogo,
      });
      newProj.ownerEmail = activeOwner;
      await saveProject(newProj, false);
      const all = await listProjects(activeOwner);
      setProjects(all);
      skipNextAutoSaveRef.current = true;
      clearHistory();
      setProject(newProj);
      setActiveProjectId(newProj.id, activeOwner);
      return newProj;
    },
    [projects, activeOwner, clearHistory, setProject],
  );

  const handleRenameProject = useCallback(
    async (id: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      const target = projects.find((p) => p.id === id);
      if (!target) return;
      if (target.name.trim().toLowerCase() === trimmed.toLowerCase()) return;

      const alreadyExists = projects.some(
        (p) => p.id !== id && p.name.trim().toLowerCase() === trimmed.toLowerCase(),
      );
      if (alreadyExists) {
        toast.error(
          `Já existe outro trabalho com o nome "${trimmed}". Escolha um nome diferente para evitar substituição.`,
        );
        return;
      }

      const updated = await saveProject({ ...target, name: trimmed });
      const all = await listProjects(activeOwner);
      setProjects(all);
      if (id === project.id) {
        skipNextAutoSaveRef.current = true;
        setProject(updated);
      }
    },
    [projects, activeOwner, project.id, setProject],
  );

  const handleDuplicateProject = useCallback(
    async (id: string, options?: { activate?: boolean }) => {
      const original = projects.find((p) => p.id === id);
      if (!original) return;
      const cloned = await duplicateProject(id);
      if (!cloned) return;

      cloned.name = generateUniqueCopyName(original.name, projects);
      cloned.ownerEmail = activeOwner;
      await saveProject(cloned, false);
      const all = await listProjects(activeOwner);
      setProjects(all);
      // Na Home, a cópia só aparece na lista; no editor, ela passa a ser o trabalho aberto
      if (options?.activate !== false) {
        skipNextAutoSaveRef.current = true;
        setProject(cloned);
        setActiveProjectId(cloned.id, activeOwner);
      }
      return cloned;
    },
    [projects, activeOwner, setProject],
  );

  const handleSwitchFormat = useCallback(
    (format: ProjectFormat) => {
      if (!supportsUnifiedFormats(project)) return;
      if (getActiveFormat(project) === format) return;
      setProject((prev) => {
        if (!supportsUnifiedFormats(prev)) return prev;
        if (getActiveFormat(prev) === format) return prev;
        return {
          ...prev,
          activeFormat: format,
        };
      });
      hydrateFormatAssetsInBackground(project, format);
    },
    [project, setProject, hydrateFormatAssetsInBackground],
  );

  const handleEnsureFormatVariant = useCallback(
    async (
      format: 'defense' | 'poster',
      mode: 'from_work' | 'blank' = 'from_work',
      targetProject: DocumentProject = project,
      options?: { overwrite?: boolean },
    ): Promise<DocumentProject> => {
      if (!supportsUnifiedFormats(targetProject)) {
        return targetProject;
      }

      const existingVariant = targetProject.formats?.[format];
      const shouldGenerate = !existingVariant || options?.overwrite;
      const variant = shouldGenerate
        ? format === 'defense'
          ? mode === 'blank'
            ? buildBlankDefenseVariant()
            : buildDefenseVariantFromWork(targetProject)
          : mode === 'blank'
            ? buildBlankPosterVariant()
            : buildPosterVariantFromWork(targetProject)
        : existingVariant;

      const updated: DocumentProject = {
        ...targetProject,
        activeFormat: format,
        formats: {
          ...targetProject.formats,
          [format]: variant,
        },
        updatedAt: new Date().toISOString(),
      };

      if (targetProject.id === project.id && shouldGenerate) {
        recordHistorySnapshot(targetProject, true);
      }

      await saveProject(updated, false);
      const all = await listProjects(activeOwner);
      setProjects(all);
      skipNextAutoSaveRef.current = true;
      setProject(updated);
      setActiveProjectId(updated.id, activeOwner);
      hydrateFormatAssetsInBackground(updated, format);
      return updated;
    },
    [project, activeOwner, recordHistorySnapshot, setProject, hydrateFormatAssetsInBackground],
  );

  const handleGenerateDefenseSlides = useCallback(
    async (sourceProject: DocumentProject = project): Promise<DocumentProject> =>
      handleEnsureFormatVariant('defense', 'from_work', sourceProject, { overwrite: false }),
    [project, handleEnsureFormatVariant],
  );

  const handleGeneratePosterFromWork = useCallback(
    async (sourceProject: DocumentProject = project): Promise<DocumentProject> =>
      handleEnsureFormatVariant('poster', 'from_work', sourceProject, { overwrite: false }),
    [project, handleEnsureFormatVariant],
  );

  const isDriveLinked = Boolean(getDriveAccessToken) && activeOwner !== 'local';

  /**
   * Recarrega as listas (ativos/lixeira) a partir do IndexedDB. Se o projeto aberto foi para a
   * lixeira (ex.: excluído em outro dispositivo), abre outro projeto no lugar.
   */
  const reloadProjectLists = useCallback(async () => {
    const all = await listProjects(activeOwner);
    const trashed = await listTrashedProjects(activeOwner);
    setProjects(all);
    setTrashedProjects(trashed);
    if (trashed.some((p) => p.id === project.id)) {
      if (all.length > 0) {
        const nextActive = (await getProject(all[0].id)) ?? all[0];
        skipNextAutoSaveRef.current = true;
        setProject(nextActive);
        setActiveProjectId(nextActive.id, activeOwner);
      } else {
        onEmptyWorkspace();
      }
    }
  }, [activeOwner, project.id, setProject, onEmptyWorkspace]);

  const handleUpdatePublicLink = useCallback(
    async (id: string, nextPublicLink: PublicReadingLink | null) => {
      const target = (await getProject(id)) ?? (id === project.id ? project : undefined);
      if (!target) return;

      const updated: DocumentProject = {
        ...target,
        publicLink: nextPublicLink,
      };
      await saveProject(updated, false);
      const all = await listProjects(activeOwner);
      setProjects(all);
      if (id === project.id) {
        skipNextAutoSaveRef.current = true;
        setProject((prev) => ({
          ...prev,
          publicLink: nextPublicLink,
        }));
      }
    },
    [activeOwner, project, setProject],
  );

  const handleMoveToTrash = useCallback(
    async (id: string, options?: { revokePublicLink?: boolean }) => {
      const target = await getProject(id);
      if (!target) return;

      const activeLinkToRevoke =
        options?.revokePublicLink && target.publicLink ? target.publicLink : null;

      if (activeLinkToRevoke) {
        await saveProject({ ...target, publicLink: null }, false);
      }

      // A lixeira local vale na hora; o Drive é atualizado em seguida (e re-tentado no sync).
      const usesDrive = isDriveLinked && Boolean(target.driveFileId);
      const initialState = !usesDrive
        ? null
        : target.isSharedWithMe
          ? 'local-only'
          : 'pending-trash';
      await moveProjectToTrash(id, initialState);

      const all = await listProjects(activeOwner);
      const trashed = await listTrashedProjects(activeOwner);
      setProjects(all);
      setTrashedProjects(trashed);
      if (all.length > 0) {
        if (id === project.id) {
          const nextActive = (await getProject(all[0].id)) ?? all[0];
          skipNextAutoSaveRef.current = true;
          setProject(nextActive);
          setActiveProjectId(nextActive.id, activeOwner);
        }
      } else {
        onEmptyWorkspace();
      }

      if (getDriveAccessToken && (initialState === 'pending-trash' || activeLinkToRevoke)) {
        const token = await getDriveAccessToken().catch(() => null);
        if (activeLinkToRevoke && token) {
          await revokeProjectReadingLink(activeLinkToRevoke, token).catch((err) => {
            console.warn('Não foi possível revogar o link público ao mover para a lixeira:', err);
          });
        }
        if (initialState === 'pending-trash') {
          await pushTrashStateToDrive(target, true, token);
        }
      }
    },
    [activeOwner, project.id, setProject, onEmptyWorkspace, isDriveLinked, getDriveAccessToken],
  );

  const handleRestoreFromTrash = useCallback(
    async (id: string, options?: { activate?: boolean }) => {
      const target = await getProject(id);
      if (!target) return;

      // Evita dois projetos ativos com o mesmo nome (e, no Drive, dois arquivos homônimos).
      const activeNames = (await listProjects(activeOwner)).map((p) => p.name);
      const freeName = resolveRestoredProjectName(target.name, activeNames);
      const needsDrive =
        isDriveLinked && Boolean(target.driveFileId) && target.driveTrashSync !== 'local-only';

      const restored = await restoreProjectFromTrash(id, {
        name: freeName !== target.name ? freeName : undefined,
        driveTrashSync: needsDrive ? 'pending-restore' : null,
      });
      if (!restored) return;
      const all = await listProjects(activeOwner);
      const trashed = await listTrashedProjects(activeOwner);
      setProjects(all);
      setTrashedProjects(trashed);
      if (options?.activate !== false) {
        skipNextAutoSaveRef.current = true;
        setProject(restored);
        setActiveProjectId(restored.id, activeOwner);
      }

      if (needsDrive && getDriveAccessToken) {
        const token = await getDriveAccessToken().catch(() => null);
        await pushTrashStateToDrive(restored, false, token);
      }
    },
    [activeOwner, setProject, isDriveLinked, getDriveAccessToken],
  );

  const handlePermanentDelete = useCallback(
    async (id: string, options?: { revokePublicLink?: boolean }) => {
      const target = await getProject(id);
      await deleteProject(id);
      const all = await listProjects(activeOwner);
      const trashed = await listTrashedProjects(activeOwner);
      setProjects(all);
      setTrashedProjects(trashed);

      if (isDriveLinked && getDriveAccessToken && (target?.driveFileId || target?.publicLink)) {
        const token = await getDriveAccessToken().catch(() => null);
        if (options?.revokePublicLink !== false && target?.publicLink && token) {
          await revokeProjectReadingLink(target.publicLink, token).catch((err) => {
            console.warn('Não foi possível revogar o link público na exclusão definitiva:', err);
          });
        }
        if (target?.driveFileId) {
          await purgeProjectFromDrive(
            activeOwner,
            options?.revokePublicLink === false ? { ...target, id: '' } : target,
            token,
          );
        }
      }
    },
    [activeOwner, isDriveLinked, getDriveAccessToken],
  );

  const handleExportBackup = useCallback(async (targetProject: DocumentProject) => {
    const hydrated =
      collectProjectAssetReferences(targetProject).length > 0
        ? ((await getProject(targetProject.id)) ?? targetProject)
        : targetProject;
    const json = serializeBackup(hydrated);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    triggerBlobDownload(blob, `${hydrated.name.toLowerCase().replace(/\s+/g, '_')}.redija`);
  }, []);

  const handleImportBackup = useCallback(
    async (file: File) => {
      if (importControllerRef.current) {
        toast.info('Aguarde: já existe uma importação em andamento.');
        return;
      }
      const controller = new AbortController();
      importControllerRef.current = controller;
      let lastProgressKey = '';
      const reportProgress = (progress: ImportProgress) => {
        const key = progressKey(progress);
        if (key === lastProgressKey) return;
        lastProgressKey = key;
        setImportState({ fileName: file.name, progress });
      };

      reportProgress({ stage: 'reading' });
      try {
        const { project: imported, warnings } = await importDocumentFile(file, {
          signal: controller.signal,
          onProgress: reportProgress,
        });
        if (controller.signal.aborted) throw new ImportCancelledError();

        reportProgress({ stage: 'saving' });
        const preparedImport = initializeImportedProjectGoals(imported);
        preparedImport.ownerEmail = activeOwner;
        await saveProject(preparedImport, false);
        const all = await listProjects(activeOwner);
        // Montar o editor de um trabalho longo ocupa a página por alguns segundos: a etapa
        // precisa estar na tela antes disso, senão o usuário vê "Salvando" congelado
        reportProgress({ stage: 'opening' });
        await waitForNextPaint();
        setProjects(all);
        skipNextAutoSaveRef.current = true;
        clearHistory();
        setProject(preparedImport);
        setActiveProjectId(preparedImport.id, activeOwner);
        onProjectImported(preparedImport);

        toast.success(`"${preparedImport.name}" foi importado.`);
        const warningText = formatImportWarnings(warnings);
        if (warningText) toast.info(warningText, { durationMs: 15000 });
      } catch (err) {
        const description = describeImportError(err);
        if (!description) {
          toast.info('Importação cancelada.');
          return;
        }
        if (!(err instanceof ImportFailure)) {
          console.error('Erro inesperado ao importar documento:', err);
        }
        toast.error(
          description.message,
          description.retriable
            ? { action: { label: 'Tentar novamente', onClick: () => retryImportRef.current(file) } }
            : undefined,
        );
      } finally {
        importControllerRef.current = null;
        setImportState(null);
      }
    },
    [activeOwner, clearHistory, setProject, onProjectImported],
  );

  useEffect(() => {
    retryImportRef.current = (file) => {
      void handleImportBackup(file);
    };
  }, [handleImportBackup]);

  const cancelImport = useCallback(() => importControllerRef.current?.abort(), []);

  return {
    projects,
    setProjects,
    trashedProjects,
    isStorageReady,
    saveStatus,
    resetWorkspaceState,
    handleMetadataChange,
    handleChangeSidebarConfig,
    handleUpdateWritingGoals,
    handleUpdateCompiledTextualPages,
    handleMarkReminderNotified,
    handleApplyTemplateCustomizer,
    handleBlocksChange,
    handleAddReference,
    handleUpdateReference,
    handleAddMultipleReferences,
    handleRemoveReference,
    handleSelectProject,
    handleCreateProject,
    handleCreateInstitutionalProject,
    handleRenameProject,
    handleDuplicateProject,
    handleSwitchFormat,
    handleEnsureFormatVariant,
    handleGenerateDefenseSlides,
    handleGeneratePosterFromWork,
    handleUpdatePublicLink,
    handleMoveToTrash,
    handleRestoreFromTrash,
    handlePermanentDelete,
    reloadProjectLists,
    handleExportBackup,
    handleImportBackup,
    importState,
    cancelImport,
  };
}
