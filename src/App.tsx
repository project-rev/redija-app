import React, { Suspense, lazy, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { FileEdit, Loader2, PanelLeftOpen, PanelRightOpen } from 'lucide-react';
import { Header } from '@/components/Header';
import { Sidebar } from '@/components/Sidebar';
import { Editor } from '@/components/Editor';
import { PdfPreview } from '@/components/PdfPreview';
import { ReferenceModal, type ReferenceModalTab } from '@/components/ReferenceModal';
import { WritingGoalsModal } from '@/components/goals/WritingGoalsModal';
import { HomePage } from '@/components/home/HomePage';
import {
  DeleteForeverDialog,
  RenameProjectDialog,
  StorageInfoDialog,
  TrashWithActiveLinkDialog,
} from '@/components/home/ProjectDialogs';
import { toast } from '@/components/ui/toastStore';
import { WelcomeModal } from '@/components/WelcomeModal';
import { TemplateCustomizerModal } from '@/components/TemplateCustomizerModal';
import { ReadinessCheckModal } from '@/components/ReadinessCheckModal';
import { BugReportModal } from '@/components/BugReportModal';
import { BetaNoticeModal, BetaNoticeToast } from '@/components/BetaNoticeModal';
import { ShareModal } from '@/components/ShareModal';
import { AccountSettingsModal } from '@/components/AccountSettingsModal';
import { JourneyModal } from '@/components/journey/JourneyModal';
import { ShareAchievementCardModal } from '@/components/journey/ShareAchievementCardModal';
import { BackupNoticeBanner } from '@/components/BackupNoticeBanner';
import { LoginScreen } from '@/components/LoginScreen';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ImportProgressModal } from '@/components/import/ImportProgressModal';
import { HelpAssistantModal } from '@/components/help/HelpAssistantModal';

const DocsPage = lazy(() =>
  import('@/components/docs/DocsPage').then((m) => ({ default: m.DocsPage })),
);
const PublicReadPage = lazy(() =>
  import('@/components/public/PublicReadPage').then((m) => ({ default: m.PublicReadPage })),
);
const ModelsPublicPages = lazy(() =>
  import('@/components/modelos/ModelsPublicPages').then((m) => ({ default: m.ModelsPublicPages })),
);
const OpenSharedProjectScreen = lazy(() =>
  import('@/components/collaboration/OpenSharedProjectScreen').then((m) => ({
    default: m.OpenSharedProjectScreen,
  })),
);
import { IMPORT_ACCEPT } from '@/core/storage/documentImporter';
import { PaneRestoreRail } from '@/components/ui/PaneRestoreRail';
import { useGoogleAuth } from '@/core/auth/GoogleAuthContext';
import { isBetaNoticeDismissed } from '@/core/version';
import { dismissBackupNotice, isBackupNoticeDismissed } from '@/core/backupNotice';
import {
  AcademicReference,
  DEFAULT_TEMPLATE_CONFIG,
  DocumentProject,
  PresentationAspectRatio,
  PresentationTheme,
  ProjectTemplateType,
} from '@/types/document';
import {
  getTemplateCapabilities,
  type ContextualGuideMode,
} from '@/core/templates/templateCapabilities';
import {
  getActiveFormat,
  getEffectiveProject,
  getExportProjectForFormat,
  hasFormatVariant,
  supportsUnifiedFormats,
} from '@/core/formats/projectFormats';
import { runDocumentLinter } from '@/core/transpiler/linters';
import {
  buildReadinessReport,
  type ChecklistNavigationTarget,
} from '@/core/transpiler/readiness';
import type { CustomizerTabId } from '@/components/customizer/presets';
import type {
  PdfJumpTarget,
  SidebarAccordionId,
  SyncNavigationTarget,
  SyncSectionId,
} from '@/core/typst/syncAnchors';
import { scrollBehavior } from '@/core/motion';
import { useAppRoute } from '@/hooks/useAppRoute';
import { MIN_PREVIEW_WIDTH, MIN_SIDEBAR_WIDTH, usePaneLayout } from '@/hooks/usePaneLayout';
import { useCollaborativeHistory } from '@/hooks/useCollaborativeHistory';
import { useCollabSession } from '@/hooks/useCollabSession';
import { listProjects, saveProject } from '@/core/storage/db';
import { FALLBACK_INITIAL_PROJECT, useProjectWorkspace } from '@/hooks/useProjectWorkspace';
import { useDriveSyncOrchestrator } from '@/hooks/useDriveSyncOrchestrator';
import { downloadProjectPdf, useDocumentExport } from '@/hooks/useDocumentExport';
import { useCustomTemplates } from '@/hooks/useCustomTemplates';
import { useJourney } from '@/hooks/useJourney';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useWritingGoalReminder } from '@/hooks/useWritingGoalReminder';
import {
  countProjectWords,
  estimateTextualPages,
  evaluateWritingGoalStatus,
} from '@/core/goals/writingGoals';
import { uniqueProjectName } from '@/components/home/homeUtils';
import { readInitialGuestMode, useAuthSession } from '@/hooks/useAuthSession';

export const App: React.FC = () => {
  const [project, setProject] = useState<DocumentProject>(FALLBACK_INITIAL_PROJECT);

  // Estado de modais e interface local
  const [showCode, setShowCode] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [referenceModalTab, setReferenceModalTab] = useState<ReferenceModalTab>('form');
  const [editingReference, setEditingReference] = useState<AcademicReference | null>(null);
  // Home (lista de trabalhos) e seus diálogos
  const [renameTarget, setRenameTarget] = useState<DocumentProject | null>(null);
  const [storageTarget, setStorageTarget] = useState<DocumentProject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentProject | null>(null);
  const [trashActiveLinkTarget, setTrashActiveLinkTarget] = useState<DocumentProject | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [isWelcomeModalOpen, setIsWelcomeModalOpen] = useState(false);
  const [welcomeInitialTab, setWelcomeInitialTab] = useState<'overview' | ContextualGuideMode>(
    'overview',
  );
  const [isCustomizerOpen, setIsCustomizerOpen] = useState(false);
  const [customizerInitialTab, setCustomizerInitialTab] = useState<CustomizerTabId>('presets');
  const [pdfJumpTarget, setPdfJumpTarget] = useState<PdfJumpTarget | null>(null);
  const pdfJumpNonceRef = useRef(0);
  const [autoSyncPreview, setAutoSyncPreview] = useState(false);
  const [sidebarOpenSectionRequest, setSidebarOpenSectionRequest] = useState<{
    accordion: SidebarAccordionId;
    nonce: number;
  } | null>(null);
  const sidebarAccordionNonceRef = useRef(0);
  const [isReadinessCheckOpen, setIsReadinessCheckOpen] = useState(false);
  const [isBugReportOpen, setIsBugReportOpen] = useState(false);
  const [isHelpAssistantOpen, setIsHelpAssistantOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);
  const [isBetaNoticeOpen, setIsBetaNoticeOpen] = useState(false);
  const [isBetaToastVisible, setIsBetaToastVisible] = useState(false);
  const [isBackupNoticeVisible, setIsBackupNoticeVisible] = useState<boolean>(
    () => !isBackupNoticeDismissed(),
  );
  const [shareTargetId, setShareTargetId] = useState<string | null>(null);
  const [isGoalsModalOpen, setIsGoalsModalOpen] = useState(false);
  const [isAccountSettingsOpen, setIsAccountSettingsOpen] = useState(false);

  // Autenticação Google e perfil convidado local
  const {
    user,
    isAuthenticated,
    isLoading: isAuthLoading,
    error: authError,
    isConfigured: isAuthConfigured,
    login,
    loginDevMock,
    logout,
    revokeAccess,
    getValidAccessToken,
  } = useGoogleAuth();
  const [isGuestMode, setIsGuestMode] = useState<boolean>(readInitialGuestMode);

  const activeOwner = isAuthenticated && user ? user.email : 'local';
  const isSessionActive = isAuthenticated || isGuestMode;
  const {
    route,
    sectionId,
    projectId,
    readFileId,
    modelSlug,
    pendingModelSlug,
    sharedFileId,
    navigateTo,
    openProjectRoute,
    goHomeRoute,
    navigateToModels,
    useModelRoute,
  } = useAppRoute();
  const consumedPendingModelRef = useRef<string | null>(null);
  const handleOpenFullDocs = useCallback(
    (targetSectionId?: string) => navigateTo('/docs', targetSectionId),
    [navigateTo],
  );

  // Hooks de domínio & orquestração
  const {
    isCompact,
    sidebarWidth,
    previewWidth,
    sidebarMax,
    previewMax,
    resizingPane,
    setResizingPane,
    nudgePane,
    showSidebar,
    showEditor,
    showPreview,
    selectPane,
    toggleSidebar,
    toggleEditor,
    togglePreview,
    focusPane,
    restoreAllPanes,
    darkMode,
    toggleDarkMode,
  } = usePaneLayout();

  const isReadOnly = project.canEdit === false;
  const isSharedDocument = Boolean(project.isSharedWithMe || project.hasCollaborators);
  const broadcastYjsStateRef = useRef<
    ((update: Uint8Array, assets?: Record<string, string>) => void) | null
  >(null);

  const {
    activeYDoc,
    canUndo,
    canRedo,
    recordHistorySnapshot,
    handleUndo,
    handleRedo,
    clearHistory,
    applyRemoteYjsUpdate,
    getEncodedYjsState,
  } = useCollaborativeHistory(project, setProject, (update, assets) => {
    broadcastYjsStateRef.current?.(update, assets);
  });

  const { activeCollaborators, broadcastCursor, broadcastYjsState } = useCollabSession({
    isAuthenticated,
    user,
    driveFileId: project.driveFileId,
    isSharedDocument,
    canEdit: !isReadOnly,
    getValidAccessToken,
    getLocalState: getEncodedYjsState,
    onRemoteUpdate: applyRemoteYjsUpdate,
  });

  useEffect(() => {
    broadcastYjsStateRef.current = broadcastYjsState;
  }, [broadcastYjsState]);

  // Sem trabalhos, a própria Home mostra o estado vazio (não há modal para abrir)
  const handleEmptyWorkspace = useCallback(() => { }, []);
  const handleProjectImported = useCallback(
    (imported: DocumentProject) => {
      openProjectRoute(imported.id);
    },
    [openProjectRoute],
  );
  const clearEditingReference = useCallback(() => setEditingReference(null), []);

  const {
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
  } = useProjectWorkspace({
    project,
    setProject,
    activeOwner,
    isSessionActive,
    recordHistorySnapshot,
    clearHistory,
    onEmptyWorkspace: handleEmptyWorkspace,
    onProjectImported: handleProjectImported,
    onReferenceUpdated: clearEditingReference,
    getDriveAccessToken: isAuthenticated && user ? getValidAccessToken : null,
  });

  const unifiedFormatsEnabled = useMemo(() => supportsUnifiedFormats(project), [project]);
  const activeFormat = useMemo(() => getActiveFormat(project), [project]);
  const hasDefenseVariant = useMemo(() => hasFormatVariant(project, 'defense'), [project]);
  const hasPosterVariant = useMemo(() => hasFormatVariant(project, 'poster'), [project]);
  const effectiveProject = useMemo(() => getEffectiveProject(project), [project]);
  const exportProject = useMemo(() => getExportProjectForFormat(project), [project]);
  const debounceResetKey = `${project.id}:${activeFormat}:${project.references.length}:${project.journey?.pdfExports?.length ?? 0}`;
  const debouncedProject = useDebouncedValue(project, 400, debounceResetKey);
  const debouncedEffectiveProject = useDebouncedValue(effectiveProject, 400, debounceResetKey);

  const { lintReport: debouncedLintReport, readinessReport } = useMemo(() => {
    const caps = getTemplateCapabilities(debouncedEffectiveProject);
    const lint = runDocumentLinter(debouncedEffectiveProject, caps);
    return {
      lintReport: lint,
      readinessReport: buildReadinessReport(debouncedEffectiveProject, caps, lint),
    };
  }, [debouncedEffectiveProject]);

  const { driveSyncStatus, isSyncingDrive, handleSyncFromDrive, handleEnsureProjectSavedToDrive } =
    useDriveSyncOrchestrator({
      project,
      setProject,
      projectsCount: projects.length,
      setProjects,
      isStorageReady,
      isAuthenticated,
      user,
      login,
      getValidAccessToken,
      onTrashStateChanged: reloadProjectLists,
      onSharedAccessRevoked: (revoked) => {
        for (const item of revoked) {
          toast.info(`Seu acesso a "${item.name}" foi revogado pelo proprietário.`);
        }
        if (revoked.some((item) => item.id === project.id)) {
          goHomeRoute({ replace: true });
        }
      },
    });

  const {
    gamificationEnabled,
    streakStats,
    achievements,
    timeline,
    isJourneyModalOpen,
    setIsJourneyModalOpen,
    shareCardTarget,
    setShareCardTarget,
    handleToggleGamification,
    handleRecordPdfExport,
    openShareCardForAchievement,
    openShareCardForTimelineEvent,
  } = useJourney({
    project: debouncedProject,
    setProject,
    setProjects,
    activeOwner,
    isStorageReady,
    isSessionActive,
    lintWarningsCount: debouncedLintReport.warnings.length,
  });

  const {
    isExportingPdf,
    isExportingDocx,
    isExportingProject,
    handleDownloadPdf,
    handleDownloadDocx,
    handleExportProjectZip,
    handleExportTypst,
  } = useDocumentExport({
    project: exportProject,
    isAuthenticated,
    getValidAccessToken,
    onPdfExported: () => void handleRecordPdfExport(project),
  });

  // Prazos e metas de escrita (RDJ-06)
  const currentWordCount = useMemo(
    () => countProjectWords(debouncedProject.blocks),
    [debouncedProject.blocks],
  );
  const goalStatus = useMemo(
    () =>
      evaluateWritingGoalStatus(
        project.writingGoals,
        currentWordCount,
        project.writingGoals?.lastCompiledTextualPages,
      ),
    [project.writingGoals, currentWordCount],
  );

  const handleCompiledPagesChange = useCallback(
    (totalCompiledPages: number) => {
      if (activeFormat !== 'work') return;
      const textualPages = estimateTextualPages(totalCompiledPages, project);
      if (textualPages !== undefined) {
        handleUpdateCompiledTextualPages(textualPages);
      }
    },
    [activeFormat, project, handleUpdateCompiledTextualPages],
  );

  useWritingGoalReminder({
    projectName: project.name,
    reminder: project.writingGoals?.reminder,
    goalStatus,
    onMarkReminderNotified: handleMarkReminderNotified,
  });

  const handleResetSessionWorkspace = useCallback(() => {
    resetWorkspaceState();
    clearHistory();
  }, [resetWorkspaceState, clearHistory]);

  const {
    handleEnterGuestMode,
    handleLoginClick,
    handleLogout,
    handleExitGuestMode,
    handleRevokeAccess,
    handleDeleteAccountAndData,
  } = useAuthSession({
    user,
    isConfigured: isAuthConfigured,
    login,
    loginDevMock,
    logout,
    revokeAccess,
    getValidAccessToken,
    setIsGuestMode,
    onResetWorkspace: handleResetSessionWorkspace,
  });

  // Aviso do Beta no primeiro acesso: não modal, para não interromper a entrada.
  useEffect(() => {
    if (route !== 'docs' && route !== 'read' && isSessionActive && !isBetaNoticeDismissed()) {
      const timer = setTimeout(() => {
        if (!isBetaNoticeDismissed()) {
          setIsBetaToastVisible(true);
        }
      }, 700);
      return () => clearTimeout(timer);
    }
  }, [isSessionActive, route]);

  const showBackupNotice = !isAuthenticated && isBackupNoticeVisible;

  // Editor = URL com ?p=<id>; sem ele, a Home é a tela inicial
  const isEditorView = route === 'app' && Boolean(projectId);
  const isEditorReady = isEditorView && project.id === projectId;

  // Sincroniza o trabalho aberto com a URL (links diretos, voltar/avançar do navegador)
  useEffect(() => {
    if (!isSessionActive || !isStorageReady || !projectId || project.id === projectId) return;
    const target = projects.find((p) => p.id === projectId);
    if (target) {
      handleSelectProject(target);
    } else {
      goHomeRoute({ replace: true });
      toast.info('Esse trabalho não está mais disponível.');
    }
  }, [
    isSessionActive,
    isStorageReady,
    projectId,
    project.id,
    projects,
    handleSelectProject,
    goHomeRoute,
  ]);

  const openProject = useCallback(
    (target: DocumentProject) => {
      handleSelectProject(target);
      openProjectRoute(target.id);
    },
    [handleSelectProject, openProjectRoute],
  );

  const goHome = useCallback(() => goHomeRoute(), [goHomeRoute]);

  const createAndOpenProject = useCallback(
    async (templateType: ProjectTemplateType, name?: string, universePackage?: string) => {
      const created = await handleCreateProject(templateType, name, universePackage);
      if (created) openProjectRoute(created.id);
    },
    [handleCreateProject, openProjectRoute],
  );

  const createAndOpenInstitutionalProject = useCallback(
    async (slug: string, name?: string) => {
      const created = await handleCreateInstitutionalProject(slug, name);
      if (created) openProjectRoute(created.id);
    },
    [handleCreateInstitutionalProject, openProjectRoute],
  );

  // Consome `/?modelo=<slug>` (vindo de `/modelos/<slug>` -> "Usar este modelo") após login/guest
  useEffect(() => {
    if (!isSessionActive || !isStorageReady || !pendingModelSlug) return;
    if (consumedPendingModelRef.current === pendingModelSlug) return;
    consumedPendingModelRef.current = pendingModelSlug;
    void handleCreateInstitutionalProject(pendingModelSlug).then((created) => {
      if (created) {
        openProjectRoute(created.id, { replace: true });
      } else {
        goHomeRoute({ replace: true });
      }
    });
  }, [
    isSessionActive,
    isStorageReady,
    pendingModelSlug,
    handleCreateInstitutionalProject,
    openProjectRoute,
    goHomeRoute,
  ]);

  const customTemplates = useCustomTemplates(activeOwner);

  const createFromCustomTemplate = useCallback(
    (template: { name: string; packageId: string }, name?: string) =>
      void createAndOpenProject(
        'universe_custom',
        name ||
          uniqueProjectName(
            template.name,
            projects.map((p) => p.name),
          ),
        template.packageId,
      ),
    [projects, createAndOpenProject],
  );

  const openImportPicker = useCallback(() => importInputRef.current?.click(), []);

  const handleDownloadFromHome = useCallback(
    async (target: DocumentProject) => {
      if (downloadingId) return;
      setDownloadingId(target.id);
      try {
        await downloadProjectPdf(target, {
          isAuthenticated,
          getValidAccessToken,
          onPdfExported: (exportedProj) => void handleRecordPdfExport(exportedProj),
        });
      } finally {
        setDownloadingId(null);
      }
    },
    [downloadingId, isAuthenticated, getValidAccessToken, handleRecordPdfExport],
  );

  const handleDuplicateFromHome = useCallback(
    async (target: DocumentProject) => {
      const copy = await handleDuplicateProject(target.id, { activate: false });
      if (copy) toast.success(`Cópia criada: "${copy.name}".`);
    },
    [handleDuplicateProject],
  );

  const handleGenerateSlidesAndOpen = useCallback(
    async (sourceProj: DocumentProject = project) => {
      const hadDefense = hasFormatVariant(sourceProj, 'defense');
      const updated = await handleGenerateDefenseSlides(sourceProj);
      openProjectRoute(updated.id);
      toast.success(
        hadDefense
          ? `Slides de defesa abertos em "${updated.name}".`
          : `Slides de defesa gerados em "${updated.name}".`,
      );
    },
    [project, handleGenerateDefenseSlides, openProjectRoute],
  );

  const handleGeneratePosterAndOpen = useCallback(
    async (sourceProj: DocumentProject = project) => {
      const hadPoster = hasFormatVariant(sourceProj, 'poster');
      const updated = await handleGeneratePosterFromWork(sourceProj);
      openProjectRoute(updated.id);
      toast.success(
        hadPoster
          ? `Pôster A0 aberto em "${updated.name}".`
          : `Pôster A0 gerado em "${updated.name}".`,
      );
    },
    [project, handleGeneratePosterFromWork, openProjectRoute],
  );

  const handleGenerateFormatVariantFromEditor = useCallback(
    async (
      format: 'defense' | 'poster',
      mode: 'from_work' | 'blank',
      options?: { overwrite?: boolean },
    ) => {
      await handleEnsureFormatVariant(format, mode, project, options);
      const label = format === 'defense' ? 'Slides de defesa' : 'Pôster A0';
      if (options?.overwrite) {
        toast.success(`${label} atualizados a partir do Trabalho.`);
      } else if (mode === 'blank') {
        toast.success(`${label} em branco criados neste projeto.`);
      } else {
        toast.success(`${label} gerados a partir do Trabalho.`);
      }
    },
    [project, handleEnsureFormatVariant],
  );

  const handleChangePresentationSettings = useCallback(
    (settings: {
      presentationTheme?: PresentationTheme;
      presentationAspectRatio?: PresentationAspectRatio;
    }) => {
      const nextConfig = {
        ...(effectiveProject.templateConfig ?? DEFAULT_TEMPLATE_CONFIG),
        ...settings,
      };
      handleApplyTemplateCustomizer({
        config: nextConfig,
        metadata: project.metadata,
        selectedTemplateType: 'presentation',
      });
    },
    [effectiveProject.templateConfig, project.metadata, handleApplyTemplateCustomizer],
  );

  const sourceProjectId =
    project.sourceProjectId ||
    project.generatedFrom?.id ||
    project.generatedFrom?.sourceProjectId;
  const sourceProject = sourceProjectId
    ? projects.find((p) => p.id === sourceProjectId) ?? null
    : null;
  const sourceProjectName =
    project.sourceProjectName ||
    project.generatedFrom?.name ||
    project.generatedFrom?.sourceProjectName ||
    sourceProject?.name;

  const executeMoveToTrashWithToast = useCallback(
    async (target: DocumentProject, revokePublicLink = false) => {
      await handleMoveToTrash(target.id, { revokePublicLink });
      toast.info(
        revokePublicLink
          ? `"${target.name}" foi movido para a Lixeira e o link de leitura foi revogado.`
          : `"${target.name}" foi movido para a Lixeira.`,
        {
          action: {
            label: 'Desfazer',
            onClick: () => void handleRestoreFromTrash(target.id, { activate: false }),
          },
        },
      );
    },
    [handleMoveToTrash, handleRestoreFromTrash],
  );

  const handleMoveToTrashFromHome = useCallback(
    async (target: DocumentProject) => {
      if (target.publicLink?.pdfFileId) {
        setTrashActiveLinkTarget(target);
        return;
      }
      await executeMoveToTrashWithToast(target, false);
    },
    [executeMoveToTrashWithToast],
  );

  const handleRestoreFromHome = useCallback(
    async (target: DocumentProject) => {
      await handleRestoreFromTrash(target.id, { activate: false });
      toast.success(`"${target.name}" voltou para Meus trabalhos.`);
    },
    [handleRestoreFromTrash],
  );

  const handleNavigateToChecklistTarget = useCallback(
    (target: ChecklistNavigationTarget) => {
      if (target.kind === 'customizer') {
        setIsCustomizerOpen(true);
        return;
      }

      if (target.kind === 'block') {
        if (isCompact) selectPane('editor');
        else if (!showEditor) toggleEditor();
      } else {
        if (isCompact) selectPane('sidebar');
        else if (!showSidebar) toggleSidebar();
        if (target.kind === 'sidebar-field') {
          const accordion = target.elementId.startsWith('sb-pre-')
            ? 'pretextuals'
            : target.elementId.startsWith('sb-abs-')
              ? 'abstract'
              : target.elementId.startsWith('sb-pos-')
                ? 'posttextuals'
                : target.elementId.startsWith('sb-id-')
                  ? 'identification'
                  : null;
          if (accordion) {
            setSidebarOpenSectionRequest({ accordion, nonce: Date.now() });
          }
        }
      }

      const highlightAndFocus = (el: HTMLElement | null) => {
        if (!el) return;
        el.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
        el.classList.add('ring-2', 'ring-brand-600', 'ring-offset-2');
        if (typeof el.focus === 'function') {
          el.focus({ preventScroll: true });
        }
        window.setTimeout(() => {
          el.classList.remove('ring-2', 'ring-brand-600', 'ring-offset-2');
        }, 2200);
      };

      const focusTarget = () => {
        if (target.kind === 'block') {
          const el = document.querySelector<HTMLElement>(`[data-block-id="${target.blockId}"]`);
          highlightAndFocus(el);
        } else if (target.kind === 'sidebar-field') {
          const el = document.getElementById(target.elementId);
          highlightAndFocus(el);
        } else if (target.kind === 'references') {
          const el = target.referenceId
            ? document.querySelector<HTMLElement>(`[data-ref-id="${target.referenceId}"]`)
            : document.getElementById('sidebar-references');
          highlightAndFocus(el ?? document.getElementById('sidebar-references'));
        }
      };

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          focusTarget();
          // Segunda tentativa após abertura do accordion da Sidebar
          window.setTimeout(focusTarget, 80);
        });
      });
    },
    [isCompact, selectPane, showEditor, toggleEditor, showSidebar, toggleSidebar],
  );

  const handleOpenTemplateCustomizer = useCallback(() => {
    setCustomizerInitialTab('presets');
    setIsCustomizerOpen(true);
  }, []);

  const handleLocateBlockInPdf = useCallback(
    (blockId: string) => {
      if (isCompact) selectPane('preview');
      else if (!showPreview) togglePreview();
      if (showCode) setShowCode(false);
      setPdfJumpTarget({
        kind: 'block',
        id: blockId,
        nonce: ++pdfJumpNonceRef.current,
      });
    },
    [isCompact, selectPane, showPreview, togglePreview, showCode],
  );

  const handleLocateSectionInPdf = useCallback(
    (sectionId: SyncSectionId, fallbackSectionIds?: SyncSectionId[]) => {
      if (isCompact) selectPane('preview');
      else if (!showPreview) togglePreview();
      if (showCode) setShowCode(false);
      setPdfJumpTarget({
        kind: 'section',
        id: sectionId,
        fallbackSectionIds,
        nonce: ++pdfJumpNonceRef.current,
      });
    },
    [isCompact, selectPane, showPreview, togglePreview, showCode],
  );

  const handleFocusBlockWithSync = useCallback(
    (blockId: string) => {
      broadcastCursor(blockId);
      if (autoSyncPreview && showPreview && !showCode && !isCompact) {
        setPdfJumpTarget({
          kind: 'block',
          id: blockId,
          nonce: ++pdfJumpNonceRef.current,
        });
      }
    },
    [broadcastCursor, autoSyncPreview, showPreview, showCode, isCompact],
  );

  const handleFocusSidebarSectionWithSync = useCallback(
    (sectionId: SyncSectionId, fallbackSectionIds?: SyncSectionId[]) => {
      if (autoSyncPreview && showPreview && !showCode && !isCompact) {
        setPdfJumpTarget({
          kind: 'section',
          id: sectionId,
          fallbackSectionIds,
          nonce: ++pdfJumpNonceRef.current,
        });
      }
    },
    [autoSyncPreview, showPreview, showCode, isCompact],
  );

  const handleNavigateFromPdf = useCallback(
    (target: SyncNavigationTarget) => {
      if (target.kind === 'customizer') {
        setCustomizerInitialTab(target.tab);
        setIsCustomizerOpen(true);
        return;
      }

      if (target.kind === 'block') {
        if (isCompact) selectPane('editor');
        else if (!showEditor) toggleEditor();
      } else {
        if (isCompact) selectPane('sidebar');
        else if (!showSidebar) toggleSidebar();
        if (target.kind === 'sidebar-field') {
          setSidebarOpenSectionRequest({
            accordion: target.accordion,
            nonce: ++sidebarAccordionNonceRef.current,
          });
        }
      }

      const highlightAndFocus = (el: HTMLElement | null) => {
        if (!el) return;
        el.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
        el.classList.add('ring-2', 'ring-brand-600', 'ring-offset-2', 'rounded-md');
        const focusable =
          el.matches('input, textarea, select, button, [contenteditable="true"]')
            ? el
            : el.querySelector<HTMLElement>(
                '[contenteditable="true"], textarea, input, select, button',
              );
        if (focusable && typeof focusable.focus === 'function') {
          focusable.focus({ preventScroll: true });
        } else if (typeof el.focus === 'function') {
          el.focus({ preventScroll: true });
        }
        window.setTimeout(() => {
          el.classList.remove('ring-2', 'ring-brand-600', 'ring-offset-2', 'rounded-md');
        }, 2200);
      };

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (target.kind === 'block') {
            const el = document.querySelector<HTMLElement>(`[data-block-id="${target.blockId}"]`);
            highlightAndFocus(el);
          } else if (target.kind === 'sidebar-field') {
            const el = document.getElementById(target.elementId);
            highlightAndFocus(el);
          } else if (target.kind === 'references') {
            highlightAndFocus(document.getElementById('sidebar-references'));
          }
        });
      });
    },
    [isCompact, selectPane, showEditor, toggleEditor, showSidebar, toggleSidebar],
  );
  const handleOpenReadinessCheck = useCallback(() => setIsReadinessCheckOpen(true), []);
  const handleOpenBugReportModal = useCallback(() => setIsBugReportOpen(true), []);
  const handleOpenBetaNoticeModal = useCallback(() => setIsBetaNoticeOpen(true), []);
  const handleOpenWelcomeOverview = useCallback(() => {
    setWelcomeInitialTab('overview');
    setIsWelcomeModalOpen(true);
  }, []);
  const handleOpenAbntGuide = useCallback(() => {
    setWelcomeInitialTab('abnt');
    setIsWelcomeModalOpen(true);
  }, []);
  const handleOpenGuide = useCallback((mode: ContextualGuideMode) => {
    setWelcomeInitialTab(mode);
    setIsWelcomeModalOpen(true);
  }, []);
  const handleOpenHelpAssistant = useCallback(() => setIsHelpAssistantOpen(true), []);
  const handleOpenGoalsModal = useCallback(() => setIsGoalsModalOpen(true), []);
  const handleOpenAccountSettings = useCallback(() => setIsAccountSettingsOpen(true), []);
  const handleOpenJourneyModal = useCallback(() => setIsJourneyModalOpen(true), [setIsJourneyModalOpen]);
  const handleOpenShareCurrentProject = useCallback(() => setShareTargetId(project.id), [project.id]);
  const handleOpenReferenceFormModal = useCallback(() => {
    setEditingReference(null);
    setReferenceModalTab('form');
    setIsModalOpen(true);
  }, []);
  const handleOpenReferenceLibraryModal = useCallback(() => {
    setEditingReference(null);
    setReferenceModalTab('library');
    setIsModalOpen(true);
  }, []);
  const handleEditReference = useCallback((ref: AcademicReference) => {
    setEditingReference(ref);
    setReferenceModalTab('form');
    setIsModalOpen(true);
  }, []);
  const handleFocusSidebarPane = useCallback(() => focusPane('sidebar'), [focusPane]);
  const handleFocusEditorPane = useCallback(() => focusPane('editor'), [focusPane]);
  const handleFocusPreviewPane = useCallback(() => focusPane('preview'), [focusPane]);
  const handleToggleShowCode = useCallback(() => setShowCode((prev) => !prev), []);
  const handleMakeEditableCopy = useCallback(() => {
    void handleDuplicateProject(project.id).then((duplicated) => {
      if (duplicated) {
        openProjectRoute(duplicated.id);
        toast.success(`Cópia editável "${duplicated.name}" criada.`);
      }
    });
  }, [handleDuplicateProject, project.id, openProjectRoute]);
  const handleGenerateVariantFromEditor = useCallback(
    (format: 'defense' | 'poster', mode: 'from_work' | 'blank', options?: { overwrite?: boolean }) => {
      void handleGenerateFormatVariantFromEditor(format, mode, options);
    },
    [handleGenerateFormatVariantFromEditor],
  );
  const unlockedAchievementsCount = useMemo(
    () => achievements.filter((a) => a.unlocked).length,
    [achievements],
  );

  const handleResizerKeyDown = (pane: 'sidebar' | 'preview') => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16;
    // Divisor da sidebar: seta para a direita alarga; divisor do PDF: seta para a esquerda alarga.
    const grow = pane === 'sidebar' ? 'ArrowRight' : 'ArrowLeft';
    const shrink = pane === 'sidebar' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key === grow) nudgePane(pane, step);
    else if (e.key === shrink) nudgePane(pane, -step);
    else if (e.key === 'Home') nudgePane(pane, -10000);
    else if (e.key === 'End') nudgePane(pane, 10000);
    else return;
    e.preventDefault();
  };

  const routeFallback = (
    <div className="min-h-screen flex items-center justify-center bg-surface text-fg-muted">
      <Loader2 className="w-6 h-6 animate-spin text-brand-700" aria-label="Carregando página" />
    </div>
  );

  if (route === 'open-shared') {
    return (
      <Suspense fallback={routeFallback}>
        <OpenSharedProjectScreen
          fileId={sharedFileId}
          isAuthenticated={isAuthenticated}
          isAuthLoading={isAuthLoading}
          userEmail={user?.email}
          onLogin={() => login(false)}
          getValidAccessToken={getValidAccessToken}
          onProjectLoaded={async (loaded) => {
            const ownerToSave = user?.email ?? activeOwner;
            const projectToSave: DocumentProject = {
              ...loaded,
              ownerEmail: loaded.ownerEmail || ownerToSave,
            };
            await saveProject(projectToSave, false);
            const refreshed = await listProjects(ownerToSave);
            setProjects(refreshed);
            setProject(projectToSave);
            openProjectRoute(projectToSave.id, { replace: true });
            toast.success(
              projectToSave.canEdit === false
                ? `"${projectToSave.name}" aberto em modo somente leitura.`
                : `"${projectToSave.name}" aberto para colaboração.`,
            );
          }}
          onGoHome={() => goHomeRoute()}
        />
      </Suspense>
    );
  }

  if (route === 'read') {
    return (
      <Suspense fallback={routeFallback}>
        <PublicReadPage
          fileId={readFileId}
          isDark={darkMode}
          onToggleDarkMode={toggleDarkMode}
          onNavigateHome={() => navigateTo('/')}
        />
      </Suspense>
    );
  }

  if (route === 'docs') {
    return (
      <Suspense fallback={routeFallback}>
        <DocsPage
          isDark={darkMode}
          onToggleDarkMode={toggleDarkMode}
          isSessionActive={isSessionActive}
          initialSectionId={sectionId}
          onNavigateApp={() => navigateTo('/')}
        />
      </Suspense>
    );
  }

  if (route === 'modelos') {
    return (
      <Suspense fallback={routeFallback}>
        <ModelsPublicPages
          modelSlug={modelSlug}
          darkMode={darkMode}
          onToggleDarkMode={toggleDarkMode}
          onNavigateHome={() => navigateTo('/')}
          onNavigateDocs={() => navigateTo('/docs')}
          onNavigateToModels={navigateToModels}
          onUseModel={useModelRoute}
        />
      </Suspense>
    );
  }

  if (!isSessionActive) {
    return (
      <LoginScreen
        onLogin={() => login(false)}
        onLoginDevMock={loginDevMock}
        onContinueAsGuest={handleEnterGuestMode}
        onOpenFullDocs={handleOpenFullDocs}
        isLoading={isAuthLoading}
        error={authError}
        isConfigured={isAuthConfigured}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
      />
    );
  }

  return (
    <div
      data-theme-compat
      className={`relative h-dvh flex flex-col bg-surface-sunken overflow-hidden ${resizingPane ? 'select-none cursor-col-resize' : ''
        }`}
    >
      {/* Alerta de Recomendação de Backup para Usuários sem Login */}
      {showBackupNotice && (
        <BackupNoticeBanner
          onLogin={handleLoginClick}
          onLoginDevMock={loginDevMock}
          isConfigured={isAuthConfigured}
          isLoading={isAuthLoading}
          onDismiss={() => {
            dismissBackupNotice();
            setIsBackupNoticeVisible(false);
          }}
        />
      )}

      <Header
        projectName={project.name}
        projectsCount={projects.length}
        saveStatus={saveStatus}
        driveSyncStatus={driveSyncStatus}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        isCompact={isCompact}
        showSidebar={showSidebar}
        showEditor={showEditor}
        showPreview={showPreview}
        onSelectPane={selectPane}
        hasProject={projects.length > 0}
        view={isEditorView ? 'editor' : 'home'}
        onGoHome={goHome}
        onOpenTemplateCustomizer={handleOpenTemplateCustomizer}
        onOpenReadinessCheck={handleOpenReadinessCheck}
        readinessScore={readinessReport.scoreResult}
        onOpenBugReportModal={handleOpenBugReportModal}
        onOpenBetaNoticeModal={handleOpenBetaNoticeModal}
        onOpenWelcomeModal={handleOpenWelcomeOverview}
        onOpenFullDocs={handleOpenFullDocs}
        onOpenHelpAssistant={handleOpenHelpAssistant}
        onDownloadPdf={handleDownloadPdf}
        isExportingPdf={isExportingPdf}
        onDownloadDocx={handleDownloadDocx}
        isExportingDocx={isExportingDocx}
        onExportTypst={handleExportTypst}
        onExportProjectZip={handleExportProjectZip}
        isExportingProject={isExportingProject}
        showCode={showCode}
        setShowCode={setShowCode}
        user={user}
        isAuthenticated={isAuthenticated}
        isAuthLoading={isAuthLoading}
        activeCollaborators={activeCollaborators}
        onLogin={handleLoginClick}
        onLogout={handleLogout}
        isGuestMode={isGuestMode}
        onExitGuestMode={handleExitGuestMode}
        onOpenShareModal={handleOpenShareCurrentProject}
        onOpenGoalsModal={handleOpenGoalsModal}
        goalStatus={goalStatus}
        onOpenAccountSettings={handleOpenAccountSettings}
        showLoginButton={!showBackupNotice}
        gamificationEnabled={gamificationEnabled}
        currentStreak={streakStats.currentStreak}
        onOpenJourneyModal={handleOpenJourneyModal}
      />

      {!isEditorView ? (
        <HomePage
          projects={projects}
          trashedProjects={trashedProjects}
          lastOpenedProjectId={project.id}
          isStorageReady={isStorageReady}
          isAuthenticated={isAuthenticated}
          downloadingId={downloadingId}
          isSyncingDrive={isSyncingDrive}
          onSyncFromDrive={() => void handleSyncFromDrive(true)}
          onQuickCreate={(type, name) => void createAndOpenProject(type, name)}
          onCreateFromInstitutional={(slug, name) =>
            void createAndOpenInstitutionalProject(slug, name)
          }
          customTemplates={customTemplates.templates}
          onAddCustomTemplate={customTemplates.add}
          onRemoveCustomTemplate={(template) => {
            customTemplates.remove(template.id);
            toast.info(`Modelo "${template.name}" removido.`, {
              action: { label: 'Desfazer', onClick: () => customTemplates.restore(template) },
            });
          }}
          onCreateFromCustom={createFromCustomTemplate}
          onImport={openImportPicker}
          onOpen={openProject}
          onShare={(p) => setShareTargetId(p.id)}
          onDownloadPdf={(p) => void handleDownloadFromHome(p)}
          onDuplicate={(p) => void handleDuplicateFromHome(p)}
          onGenerateDefenseSlides={(p) => void handleGenerateSlidesAndOpen(p)}
          onGeneratePosterFromWork={(p) => void handleGeneratePosterAndOpen(p)}
          onRename={setRenameTarget}
          onShowStorage={setStorageTarget}
          onMoveToTrash={(p) => void handleMoveToTrashFromHome(p)}
          onRestore={(p) => void handleRestoreFromHome(p)}
          onDeleteForever={setDeleteTarget}
          onConnectGoogle={handleLoginClick}
        />
      ) : !isEditorReady ? (
        <main
          className="flex-1 flex items-center justify-center gap-2 text-sm text-fg-muted"
          aria-busy="true"
        >
          <Loader2 className="w-4 h-4 animate-spin" />
          Abrindo trabalho…
        </main>
      ) : (
        <main className="flex-1 flex overflow-hidden min-h-0" aria-label="Área de trabalho">
          {/* Painel minimizado no desktop: barra fina para restaurar */}
          {!isCompact && !showSidebar && (
            <PaneRestoreRail
              side="left"
              label="Estrutura"
              icon={<PanelLeftOpen className="w-4 h-4" />}
              onRestore={toggleSidebar}
            />
          )}

          {/* Painel Esquerdo: Metadados ABNT e Referências */}
          {showSidebar && (
            <ErrorBoundary
              fallbackTitle="Instabilidade na Barra de Estrutura"
              fallbackMessage="Ocorreu um erro ao renderizar os metadados ou referências. Seus dados continuam salvos no navegador."
            >
              <Sidebar
                project={debouncedEffectiveProject}
                metadata={project.metadata}
                onChangeMetadata={handleMetadataChange}
                onChangeSidebarConfig={handleChangeSidebarConfig}
                references={project.references}
                activeOwner={activeOwner}
                onOpenReferenceModal={handleOpenReferenceFormModal}
                onOpenLibraryModal={handleOpenReferenceLibraryModal}
                onEditReference={handleEditReference}
                onUpdateReference={handleUpdateReference}
                onRemoveReference={handleRemoveReference}
                onOpenTemplateCustomizer={handleOpenTemplateCustomizer}
                onOpenGoalsModal={handleOpenGoalsModal}
                onOpenReadinessCheck={handleOpenReadinessCheck}
                lintReport={debouncedLintReport}
                readinessReport={readinessReport}
                onOpenAbntGuide={handleOpenAbntGuide}
                onOpenGuide={handleOpenGuide}
                onMinimize={isCompact || (!showEditor && !showPreview) ? undefined : toggleSidebar}
                onMaximize={isCompact ? undefined : handleFocusSidebarPane}
                onRestoreLayout={restoreAllPanes}
                isMaximized={!isCompact && !showEditor && !showPreview}
                isCompact={isCompact}
                widthPx={isCompact || (!showEditor && !showPreview) ? undefined : sidebarWidth}
                gamificationEnabled={gamificationEnabled}
                streakStats={streakStats}
                unlockedAchievementsCount={unlockedAchievementsCount}
                totalAchievementsCount={achievements.length}
                onOpenJourneyModal={handleOpenJourneyModal}
                openSectionRequest={sidebarOpenSectionRequest}
                onLocateInPdf={handleLocateSectionInPdf}
                onFocusSection={handleFocusSidebarSectionWithSync}
                readOnly={isReadOnly}
              />
            </ErrorBoundary>
          )}

          {/* Divisor Redimensionável: Sidebar <-> Editor */}
          {!isCompact && showSidebar && (showEditor || showPreview) && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Redimensionar barra lateral"
              aria-valuenow={sidebarWidth}
              aria-valuemin={MIN_SIDEBAR_WIDTH}
              aria-valuemax={sidebarMax}
              tabIndex={0}
              onKeyDown={handleResizerKeyDown('sidebar')}
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                setResizingPane('sidebar');
              }}
              title="Arraste ou use as setas para redimensionar a barra lateral"
              className={`relative w-1.5 cursor-col-resize shrink-0 touch-none flex items-center justify-center transition-colors group before:absolute before:inset-y-0 before:-inset-x-1.5 before:content-[''] focus-visible:bg-brand-500 ${resizingPane === 'sidebar'
                ? 'bg-brand-500'
                : 'bg-slate-200/60 dark:bg-slate-700/60 hover:bg-brand-500/60'
                }`}
            >
              <div className="w-0.5 h-8 rounded-full bg-slate-400/60 group-hover:bg-white" />
            </div>
          )}

          {!isCompact && !showEditor && (
            <PaneRestoreRail
              side="center"
              label="Texto"
              icon={<FileEdit className="w-4 h-4" />}
              onRestore={toggleEditor}
            />
          )}

          {/* Centro: Editor Visual Estilo Notion */}
          {showEditor && (
            <ErrorBoundary
              fallbackTitle="Instabilidade no Editor de Texto"
              fallbackMessage="O editor visual encontrou uma falha temporária. Seus parágrafos e citações continuam preservados com segurança."
            >
              <Editor
                projectId={project.id}
                blocks={effectiveProject.blocks}
                metadata={project.metadata}
                references={project.references}
                templateType={effectiveProject.templateType}
                presentationTheme={effectiveProject.templateConfig?.presentationTheme}
                presentationAspectRatio={effectiveProject.templateConfig?.presentationAspectRatio}
                sourceProject={activeFormat !== 'work' ? project : sourceProject}
                sourceProjectName={activeFormat !== 'work' ? project.name : sourceProjectName}
                supportsUnifiedFormats={unifiedFormatsEnabled}
                activeFormat={activeFormat}
                hasDefenseVariant={hasDefenseVariant}
                hasPosterVariant={hasPosterVariant}
                onSwitchFormat={handleSwitchFormat}
                onGenerateFormatVariant={handleGenerateVariantFromEditor}
                citationStyle={
                  effectiveProject.templateConfig?.citationStyle ??
                  DEFAULT_TEMPLATE_CONFIG.citationStyle
                }
                citationFormat={effectiveProject.templateConfig?.citationFormat}
                referenceOrdering={effectiveProject.templateConfig?.referenceOrdering}
                isFullWidth={isCompact || (!showSidebar && !showPreview)}
                isCompact={isCompact}
                activeCollaborators={activeCollaborators}
                collabYDoc={isSharedDocument && activeFormat === 'work' ? activeYDoc : null}
                readOnly={isReadOnly}
                onMakeCopy={handleMakeEditableCopy}
                onOpenReferenceModal={handleOpenReferenceFormModal}
                onChangeBlocks={handleBlocksChange}
                onChangePresentationSettings={handleChangePresentationSettings}
                onOpenSourceProject={openProject}
                onFocusBlock={handleFocusBlockWithSync}
                onLocateBlockInPdf={handleLocateBlockInPdf}
                onMinimize={isCompact || (!showSidebar && !showPreview) ? undefined : toggleEditor}
                onMaximize={isCompact ? undefined : handleFocusEditorPane}
                onRestoreLayout={restoreAllPanes}
                isMaximized={!isCompact && !showSidebar && !showPreview}
              />
            </ErrorBoundary>
          )}

          {/* Divisor Redimensionável: Editor <-> Preview PDF */}
          {!isCompact && showEditor && showPreview && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Redimensionar painel do PDF"
              aria-valuenow={previewWidth}
              aria-valuemin={MIN_PREVIEW_WIDTH}
              aria-valuemax={previewMax}
              tabIndex={0}
              onKeyDown={handleResizerKeyDown('preview')}
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                setResizingPane('preview');
              }}
              title="Arraste ou use as setas para redimensionar o painel do PDF"
              className={`relative w-1.5 cursor-col-resize shrink-0 touch-none flex items-center justify-center transition-colors group before:absolute before:inset-y-0 before:-inset-x-1.5 before:content-[''] focus-visible:bg-brand-500 ${resizingPane === 'preview'
                ? 'bg-brand-500'
                : 'bg-slate-200/60 dark:bg-slate-700/60 hover:bg-brand-500/60'
                }`}
            >
              <div className="w-0.5 h-8 rounded-full bg-slate-400/60 group-hover:bg-white" />
            </div>
          )}

          {/* Painel Direito: Preview A4 ABNT ou Código Typst */}
          {showPreview && (
            <ErrorBoundary
              fallbackTitle="Instabilidade na Visualização do PDF"
              fallbackMessage="Ocorreu um erro no módulo de pré-visualização. O documento continua são e salvo e pode ser baixado normalmente."
            >
              <PdfPreview
                project={effectiveProject}
                showCode={showCode}
                onToggleCode={handleToggleShowCode}
                onDownloadPdf={handleDownloadPdf}
                isExportingPdf={isExportingPdf}
                onDownloadDocx={handleDownloadDocx}
                isExportingDocx={isExportingDocx}
                onExportProjectZip={handleExportProjectZip}
                onExportTypst={handleExportTypst}
                isExportingProject={isExportingProject}
                onCompiledPagesChange={handleCompiledPagesChange}
                jumpTarget={pdfJumpTarget}
                autoSyncEnabled={autoSyncPreview}
                onToggleAutoSync={() => setAutoSyncPreview((prev) => !prev)}
                onNavigateToEditor={handleNavigateFromPdf}
                widthPx={previewWidth}
                isFullWidth={isCompact || !showEditor}
                isCompact={isCompact}
                onMinimize={isCompact || (!showSidebar && !showEditor) ? undefined : togglePreview}
                onMaximize={isCompact ? undefined : handleFocusPreviewPane}
                onRestoreLayout={restoreAllPanes}
                isMaximized={!isCompact && !showSidebar && !showEditor}
              />
            </ErrorBoundary>
          )}

          {!isCompact && !showPreview && (
            <PaneRestoreRail
              side="right"
              label="PDF"
              icon={<PanelRightOpen className="w-4 h-4" />}
              onRestore={togglePreview}
            />
          )}
        </main>
      )}

      <ReferenceModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingReference(null);
        }}
        initialTab={referenceModalTab}
        editingReference={editingReference}
        projectReferences={project.references}
        activeOwner={activeOwner}
        isAuthenticated={isAuthenticated}
        onAddReference={handleAddReference}
        onUpdateReference={handleUpdateReference}
        onAddMultipleReferences={handleAddMultipleReferences}
      />

      {/* Importação (Home e diálogo de novo trabalho) */}
      <input
        ref={importInputRef}
        type="file"
        accept={IMPORT_ACCEPT}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportBackup(file);
          e.target.value = '';
        }}
      />
      {importState && <ImportProgressModal state={importState} onCancel={cancelImport} />}

      <RenameProjectDialog
        project={renameTarget}
        existingNames={projects.map((p) => p.name)}
        onClose={() => setRenameTarget(null)}
        onRename={(target, newName) => {
          void handleRenameProject(target.id, newName);
          setRenameTarget(null);
        }}
      />

      <StorageInfoDialog
        project={storageTarget}
        ownerLabel={isAuthenticated && user ? `conta ${user.email}` : 'perfil local'}
        isAuthenticated={isAuthenticated}
        onClose={() => setStorageTarget(null)}
        onExportBackup={handleExportBackup}
      />

      <TrashWithActiveLinkDialog
        project={trashActiveLinkTarget}
        onClose={() => setTrashActiveLinkTarget(null)}
        onConfirm={(target, options) => {
          setTrashActiveLinkTarget(null);
          void executeMoveToTrashWithToast(target, options.revokePublicLink);
        }}
      />

      <DeleteForeverDialog
        project={deleteTarget}
        removesFromDrive={Boolean(
          isAuthenticated && deleteTarget?.driveFileId && !deleteTarget?.isSharedWithMe,
        )}
        onClose={() => setDeleteTarget(null)}
        onConfirm={(target, options) => {
          void handlePermanentDelete(target.id, options);
          setDeleteTarget(null);
          toast.info(`"${target.name}" foi excluído permanentemente.`);
        }}
      />

      <ShareModal
        isOpen={Boolean(shareTargetId)}
        onClose={() => setShareTargetId(null)}
        project={
          (shareTargetId
            ? (projects.find((p) => p.id === shareTargetId) ??
              (project.id === shareTargetId ? project : null))
            : null) ?? project
        }
        getAccessToken={getValidAccessToken}
        currentUserName={user?.name}
        currentUserEmail={user?.email}
        onEnsureProjectSavedToDrive={() => {
          const target =
            (shareTargetId
              ? (projects.find((p) => p.id === shareTargetId) ??
                (project.id === shareTargetId ? project : null))
              : null) ?? project;
          return handleEnsureProjectSavedToDrive(target);
        }}
        onPublicLinkChanged={(nextLink) =>
          handleUpdatePublicLink(shareTargetId ?? project.id, nextLink)
        }
        onHasCollaboratorsChanged={(hasCollaborators) => {
          const targetId = shareTargetId ?? project.id;
          setProjects((prevList) =>
            prevList.map((item) => {
              if (item.id !== targetId || item.hasCollaborators === hasCollaborators) return item;
              const next = { ...item, hasCollaborators };
              void saveProject(next, false);
              return next;
            }),
          );
          setProject((prev) => {
            if (prev.id !== targetId || prev.hasCollaborators === hasCollaborators) return prev;
            const next = { ...prev, hasCollaborators };
            void saveProject(next, false);
            return next;
          });
        }}
      />

      <WritingGoalsModal
        isOpen={isGoalsModalOpen}
        onClose={() => setIsGoalsModalOpen(false)}
        project={project}
        goalStatus={goalStatus}
        onSaveGoals={handleUpdateWritingGoals}
      />

      <AccountSettingsModal
        isOpen={isAccountSettingsOpen}
        onClose={() => setIsAccountSettingsOpen(false)}
        user={user}
        onLogout={handleLogout}
        onRevokeAccess={handleRevokeAccess}
        onDeleteAccountAndData={handleDeleteAccountAndData}
        getAccessToken={getValidAccessToken}
        projectsCount={projects.length}
        syncedProjectsCount={projects.filter((p) => Boolean(p.driveFileId)).length}
        gamificationEnabled={gamificationEnabled}
        onToggleGamification={handleToggleGamification}
      />

      {gamificationEnabled && (
        <>
          <JourneyModal
            isOpen={isJourneyModalOpen}
            onClose={() => setIsJourneyModalOpen(false)}
            projectName={project.name}
            streakStats={streakStats}
            achievements={achievements}
            timeline={timeline}
            onShareAchievement={openShareCardForAchievement}
            onShareTimelineEvent={openShareCardForTimelineEvent}
          />
          <ShareAchievementCardModal
            card={shareCardTarget}
            onClose={() => setShareCardTarget(null)}
          />
        </>
      )}

      <WelcomeModal
        isOpen={isWelcomeModalOpen}
        onClose={() => setIsWelcomeModalOpen(false)}
        initialTab={welcomeInitialTab}
        onOpenFullDocs={() => handleOpenFullDocs()}
      />

      <TemplateCustomizerModal
        isOpen={isCustomizerOpen}
        onClose={() => setIsCustomizerOpen(false)}
        initialTab={customizerInitialTab}
        config={effectiveProject.templateConfig ?? DEFAULT_TEMPLATE_CONFIG}
        metadata={project.metadata}
        templateType={effectiveProject.templateType}
        blocks={effectiveProject.blocks}
        onApply={handleApplyTemplateCustomizer}
      />

      <ReadinessCheckModal
        isOpen={isReadinessCheckOpen}
        projectName={project.name}
        report={readinessReport}
        isExportingPdf={isExportingPdf}
        onClose={() => setIsReadinessCheckOpen(false)}
        onDownloadPdf={() => void handleDownloadPdf()}
        onNavigateToTarget={handleNavigateToChecklistTarget}
      />

      <BugReportModal
        isOpen={isBugReportOpen}
        onClose={() => setIsBugReportOpen(false)}
        projectName={project.name}
      />

      <HelpAssistantModal
        isOpen={isHelpAssistantOpen}
        onClose={() => setIsHelpAssistantOpen(false)}
        view={isEditorView ? 'editor' : 'home'}
        isOnline={isOnline}
        onOpenDocsSection={(targetSectionId) => handleOpenFullDocs(targetSectionId)}
        onOpenAiSettings={() => {
          setIsHelpAssistantOpen(false);
          setIsAccountSettingsOpen(true);
        }}
        onOpenBugReport={() => {
          setIsHelpAssistantOpen(false);
          setIsBugReportOpen(true);
        }}
      />

      <BetaNoticeModal
        isOpen={isBetaNoticeOpen}
        onClose={() => setIsBetaNoticeOpen(false)}
        onOpenBugReport={() => setIsBugReportOpen(true)}
      />

      {isBetaToastVisible && !isBetaNoticeOpen && (
        <BetaNoticeToast
          onLearnMore={() => setIsBetaNoticeOpen(true)}
          onDismiss={() => setIsBetaToastVisible(false)}
        />
      )}
    </div>
  );
};
