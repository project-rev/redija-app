import React, { useMemo, useState } from 'react';
import {
  AcademicReference,
  DocumentMetadata,
  DocumentProject,
  SidebarConfig,
} from '@/types/document';
import { DocumentLintReport, runDocumentLinter } from '@/core/transpiler/linters';
import { buildReadinessReport, ReadinessReport } from '@/core/transpiler/readiness';
import {
  ContextualGuideMode,
  getPreservedHiddenFields,
  getTemplateCapabilities,
} from '@/core/templates/templateCapabilities';
import { SidebarLinterSection } from './sidebar/SidebarLinterSection';
import { SidebarPreservedFieldsSection } from './sidebar/SidebarPreservedFieldsSection';
import { SidebarFieldCustomizerModal } from './sidebar/SidebarFieldCustomizerModal';
import { SidebarIdentificationSection } from './sidebar/SidebarIdentificationSection';
import { SidebarPreTextualsSection } from './sidebar/SidebarPreTextualsSection';
import { SidebarAbstractSection } from './sidebar/SidebarAbstractSection';
import { SidebarReferencesSection } from './sidebar/SidebarReferencesSection';
import { SidebarPostTextualsSection } from './sidebar/SidebarPostTextualsSection';
import {
  Compass,
  Flame,
  PanelLeftClose,
  Sliders,
  SlidersHorizontal,
  Target,
  Trophy,
} from 'lucide-react';
import { PaneWindowControls } from '@/components/ui/PaneWindowControls';
import type { StreakStats } from '@/core/journey/streakTracker';
import type { SidebarAccordionId, SyncSectionId } from '@/core/typst/syncAnchors';

interface SidebarProps {
  widthPx?: number;
  isCompact?: boolean;
  project: DocumentProject;
  metadata: DocumentMetadata;
  onChangeMetadata: (meta: DocumentMetadata) => void;
  onChangeSidebarConfig?: (sidebarConfig?: SidebarConfig) => void;
  references: AcademicReference[];
  activeOwner?: string;
  onOpenReferenceModal: () => void;
  onOpenLibraryModal?: () => void;
  onEditReference?: (ref: AcademicReference) => void;
  onUpdateReference?: (ref: AcademicReference) => void;
  onOpenTemplateCustomizer?: () => void;
  onOpenGoalsModal?: () => void;
  onOpenAbntGuide?: () => void;
  onOpenGuide?: (mode: ContextualGuideMode) => void;
  onOpenReadinessCheck?: () => void;
  lintReport?: DocumentLintReport;
  readinessReport?: ReadinessReport;
  onRemoveReference: (id: string) => void;
  onMinimize?: () => void;
  /** Deixa só este painel visível (desktop). */
  onMaximize?: () => void;
  /** Volta a exibir todos os painéis (quando este está maximizado). */
  onRestoreLayout?: () => void;
  /** Este é o único painel visível. */
  isMaximized?: boolean;
  // Jornada & Metas de Sequência (RDJ-11)
  gamificationEnabled?: boolean;
  streakStats?: StreakStats;
  unlockedAchievementsCount?: number;
  totalAchievementsCount?: number;
  onOpenJourneyModal?: () => void;
  /** Solicitação externa (ex.: clique no PDF) para expandir uma seção colapsável. */
  openSectionRequest?: { accordion: SidebarAccordionId; nonce: number } | null;
  /** Rola a prévia do PDF para a seção correspondente. */
  onLocateInPdf?: (sectionId: SyncSectionId, fallbackSectionIds?: SyncSectionId[]) => void;
  /** Notifica foco em uma seção para o modo "Acompanhar edição" no PDF. */
  onFocusSection?: (sectionId: SyncSectionId, fallbackSectionIds?: SyncSectionId[]) => void;
  /** Modo somente leitura para convidados com permissão de leitura (`canEdit === false`). */
  readOnly?: boolean;
}

export const Sidebar = React.memo<SidebarProps>(({
  widthPx,
  isCompact = false,
  project,
  metadata,
  onChangeMetadata,
  onChangeSidebarConfig,
  references,
  activeOwner,
  onOpenReferenceModal,
  onOpenLibraryModal,
  onEditReference,
  onUpdateReference,
  onOpenTemplateCustomizer,
  onOpenGoalsModal,
  onOpenAbntGuide,
  onOpenGuide,
  onOpenReadinessCheck,
  lintReport: externalLintReport,
  readinessReport: externalReadinessReport,
  onRemoveReference,
  onMinimize,
  onMaximize,
  onRestoreLayout,
  isMaximized = false,
  gamificationEnabled = true,
  streakStats,
  unlockedAchievementsCount = 0,
  totalAchievementsCount = 0,
  onOpenJourneyModal,
  openSectionRequest,
  onLocateInPdf,
  onFocusSection,
  readOnly = false,
}) => {
  const isFullBleed = isCompact || widthPx == null;
  const [isFieldCustomizerOpen, setIsFieldCustomizerOpen] = useState(false);

  const updateField = <K extends keyof DocumentMetadata>(field: K, value: DocumentMetadata[K]) => {
    onChangeMetadata({ ...metadata, [field]: value });
  };

  const capabilities = useMemo(() => getTemplateCapabilities(project), [project]);
  const preservedHiddenFields = useMemo(
    () => getPreservedHiddenFields(project, capabilities),
    [project, capabilities],
  );
  const lintReport = useMemo(
    () => externalLintReport ?? runDocumentLinter(project, capabilities),
    [externalLintReport, project, capabilities],
  );
  const readinessReport = useMemo(
    () =>
      externalReadinessReport ?? buildReadinessReport(project, capabilities, lintReport),
    [externalReadinessReport, project, capabilities, lintReport],
  );

  return (
    <>
      <aside
        aria-label="Estrutura do documento"
        style={isFullBleed ? undefined : { width: `${widthPx}px` }}
        className={`relative border-r border-slate-200 bg-white flex flex-col h-full overflow-y-auto min-w-0 ${
          isFullBleed ? 'flex-1 w-full' : 'shrink-0'
        }`}
      >
        <div className="p-3.5 border-b border-slate-100 flex items-start justify-between gap-2 sticky top-0 bg-white z-10">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {capabilities.headerTitle}
              </h2>
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-semibold border ${
                  capabilities.isModified
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : capabilities.isAbntFamily
                      ? 'bg-brand-50 text-brand-700 border-brand-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {capabilities.badgeLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{capabilities.headerSubtitle}</p>
            {(onOpenTemplateCustomizer || onChangeSidebarConfig || onOpenGoalsModal) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {onOpenTemplateCustomizer && (
                  <button
                    type="button"
                    onClick={onOpenTemplateCustomizer}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-brand-50 hover:border-brand-300 text-xs font-medium text-slate-600 hover:text-brand-800 transition-colors"
                    title="Escolher padrão de layout e configurar norma, tipografia, página e citações"
                  >
                    <Sliders className="w-3 h-3 text-brand-700" />
                    <span>Norma &amp; Layout</span>
                  </button>
                )}
                {onChangeSidebarConfig && (
                  <button
                    type="button"
                    onClick={() => setIsFieldCustomizerOpen(true)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-brand-50 hover:border-brand-300 text-xs font-medium text-slate-600 hover:text-brand-800 transition-colors"
                    title="Escolher quais campos de metadados ficam visíveis nesta barra lateral"
                  >
                    <SlidersHorizontal className="w-3 h-3 text-brand-700" />
                    <span>Personalizar Campos</span>
                  </button>
                )}
                {onOpenGoalsModal && (
                  <button
                    type="button"
                    onClick={onOpenGoalsModal}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-brand-50 hover:border-brand-300 text-xs font-medium text-slate-600 hover:text-brand-800 transition-colors"
                    title="Definir prazo de entrega, meta de palavras ou páginas e marcos por capítulo"
                  >
                    <Target className="w-3 h-3 text-brand-700" />
                    <span>Prazos &amp; Metas</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <PaneWindowControls
            label="Estrutura"
            isMaximized={isMaximized}
            onMaximize={onMaximize}
            onRestore={onRestoreLayout}
            onMinimize={onMinimize}
            minimizeIcon={<PanelLeftClose className="w-4 h-4" />}
          />
        </div>

        <div className="divide-y divide-slate-100 flex-1 pb-12">
          {readOnly && (
            <div className="px-3.5 py-2 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs font-medium">
              Modo somente leitura — metadados e referências estão bloqueados para edição.
            </div>
          )}
          <fieldset disabled={readOnly} className={readOnly ? 'contents opacity-80' : 'contents'}>
          {gamificationEnabled && streakStats && onOpenJourneyModal && (
            <section
              aria-label="Painel de metas e sequência"
              data-testid="sidebar-goals-streak-panel"
              className="p-3.5 bg-gradient-to-br from-brand-50/50 to-amber-50/40 dark:from-brand-950/35 dark:to-slate-900/90 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Metas &amp; Jornada</span>
                </span>
                <button
                  type="button"
                  onClick={onOpenJourneyModal}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:text-brand-800 transition-colors"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>Minha Jornada</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                  <span className="text-[11px] text-slate-500 block">Sequência atual</span>
                  <span data-testid="sidebar-current-streak" className="font-bold text-slate-900">
                    {streakStats.currentStreak} {streakStats.currentStreak === 1 ? 'dia' : 'dias'}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                  <span className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Trophy className="w-3 h-3 text-brand-700" />
                    <span>Recorde</span>
                  </span>
                  <span data-testid="sidebar-longest-streak" className="font-bold text-slate-900">
                    {streakStats.longestStreak} {streakStats.longestStreak === 1 ? 'dia' : 'dias'}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 flex items-center justify-between">
                <span>
                  {streakStats.todayIsActive
                    ? 'Meta mínima de hoje concluída!'
                    : `Hoje: ${Math.max(0, streakStats.todayNetWords)}/50 palavras`}
                </span>
                <span className="font-medium text-brand-700">
                  {unlockedAchievementsCount}/{totalAchievementsCount} conquistas
                </span>
              </p>
            </section>
          )}

          <SidebarIdentificationSection
            project={project}
            metadata={metadata}
            templateConfig={project.templateConfig}
            capabilities={capabilities}
            onUpdateField={updateField}
            onOpenTemplateCustomizer={onOpenTemplateCustomizer}
            forceOpenNonce={
              openSectionRequest?.accordion === 'identification'
                ? openSectionRequest.nonce
                : undefined
            }
            onLocateInPdf={
              onLocateInPdf ? () => onLocateInPdf('cover', ['title_page']) : undefined
            }
            onFocusSection={
              onFocusSection ? () => onFocusSection('cover', ['title_page']) : undefined
            }
          />

          <SidebarPreTextualsSection
            metadata={metadata}
            capabilities={capabilities}
            onUpdateField={updateField}
            forceOpenNonce={
              openSectionRequest?.accordion === 'pretextuals'
                ? openSectionRequest.nonce
                : undefined
            }
            onLocateInPdf={
              onLocateInPdf
                ? () =>
                    onLocateInPdf('approval_sheet', [
                      'dedicatory',
                      'acknowledgments',
                      'epigraph',
                      'list_figures',
                      'list_boxes',
                      'list_tables',
                      'abbreviations',
                      'symbols',
                      'title_page',
                      'cover',
                    ])
                : undefined
            }
            onFocusSection={onFocusSection}
          />

          <SidebarAbstractSection
            project={project}
            metadata={metadata}
            capabilities={capabilities}
            onUpdateField={updateField}
            onUpdateFields={(patch) => onChangeMetadata({ ...metadata, ...patch })}
            forceOpenNonce={
              openSectionRequest?.accordion === 'abstract' ? openSectionRequest.nonce : undefined
            }
            onLocateInPdf={
              onLocateInPdf ? () => onLocateInPdf('abstract', ['abstract_foreign']) : undefined
            }
            onFocusSection={
              onFocusSection ? () => onFocusSection('abstract', ['abstract_foreign']) : undefined
            }
          />

          <SidebarReferencesSection
            project={project}
            references={references}
            activeOwner={activeOwner}
            onOpenReferenceModal={onOpenReferenceModal}
            onOpenLibraryModal={onOpenLibraryModal}
            onEditReference={onEditReference}
            onUpdateReference={onUpdateReference}
            onOpenTemplateCustomizer={onOpenTemplateCustomizer}
            onRemoveReference={onRemoveReference}
            onLocateInPdf={onLocateInPdf ? () => onLocateInPdf('references') : undefined}
          />

          <SidebarPostTextualsSection
            metadata={metadata}
            capabilities={capabilities}
            onUpdateField={updateField}
            forceOpenNonce={
              openSectionRequest?.accordion === 'posttextuals'
                ? openSectionRequest.nonce
                : undefined
            }
            onLocateInPdf={
              onLocateInPdf
                ? () => onLocateInPdf('glossary', ['appendices', 'annexes'])
                : undefined
            }
            onFocusSection={onFocusSection}
          />

          <SidebarPreservedFieldsSection
            fields={preservedHiddenFields}
            templateBadgeLabel={capabilities.badgeLabel}
          />

          <SidebarLinterSection
            capabilities={capabilities}
            lintReport={lintReport}
            readinessReport={readinessReport}
            onOpenReadinessCheck={onOpenReadinessCheck}
            onOpenGuide={
              onOpenGuide ?? (onOpenAbntGuide ? () => onOpenAbntGuide() : undefined)
            }
          />
          </fieldset>
        </div>
      </aside>

      {onChangeSidebarConfig && (
        <SidebarFieldCustomizerModal
          isOpen={isFieldCustomizerOpen}
          onClose={() => setIsFieldCustomizerOpen(false)}
          capabilities={capabilities}
          onSave={onChangeSidebarConfig}
        />
      )}
    </>
  );
});
Sidebar.displayName = 'Sidebar';
