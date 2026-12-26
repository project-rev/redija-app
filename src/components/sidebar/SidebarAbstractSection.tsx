import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Languages,
  Loader2,
  LocateFixed,
  Sparkles,
} from 'lucide-react';
import { DocumentMetadata, DocumentProject } from '@/types/document';
import { countWords } from '@/core/transpiler/abntLinter';
import { TemplateCapabilities } from '@/core/templates/templateCapabilities';
import { getAbstractWordRange } from './sidebarHelpers';
import {
  isAiReadyToUse,
  loadAiSettings,
  saveAiSettings,
} from '@/core/ai/aiSettingsStore';
import {
  countProjectWords,
  generateEnglishAbstractFromResumo,
  MIN_WORDS_FOR_ABSTRACT,
  suggestAbstractFromProject,
  suggestKeywordsFromProject,
} from '@/core/ai/aiClient';
import { AiOnboardingModal } from '@/components/ai/AiOnboardingModal';
import { AiRewriteModal } from '@/components/ai/AiRewriteModal';

interface SidebarAbstractSectionProps {
  project: DocumentProject;
  metadata: DocumentMetadata;
  capabilities: TemplateCapabilities;
  onUpdateField: <K extends keyof DocumentMetadata>(
    field: K,
    value: DocumentMetadata[K],
  ) => void;
  onUpdateFields?: (patch: Partial<DocumentMetadata>) => void;
  forceOpenNonce?: number;
  onLocateInPdf?: () => void;
  onFocusSection?: () => void;
}

export const SidebarAbstractSection: React.FC<SidebarAbstractSectionProps> = ({
  project,
  metadata,
  capabilities,
  onUpdateField,
  onUpdateFields,
  forceOpenNonce,
  onLocateInPdf,
  onFocusSection,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [handledForceNonce, setHandledForceNonce] = useState(forceOpenNonce);
  if (forceOpenNonce !== handledForceNonce) {
    setHandledForceNonce(forceOpenNonce);
    if (forceOpenNonce) setIsOpen(true);
  }
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [isSuggestingAbstract, setIsSuggestingAbstract] = useState(false);
  const [isSuggestingKeywords, setIsSuggestingKeywords] = useState(false);
  const [isGeneratingEnglish, setIsGeneratingEnglish] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [shortDocWarning, setShortDocWarning] = useState<string | null>(null);
  const [suggestedKeywords, setSuggestedKeywords] = useState<string[]>([]);
  const [pendingComparison, setPendingComparison] = useState<{
    title: string;
    originalText: string;
    suggestedText: string;
    outOfLimitsNotice?: string | null;
    showIntegrityNotice: boolean;
    onApply: (text: string) => void;
  } | null>(null);

  const abstractWordCount = useMemo(() => countWords(metadata.abstract), [metadata.abstract]);

  if (!capabilities.showResumoSection) return null;

  const { min: abstractMin, max: abstractMax } = getAbstractWordRange(capabilities.effectiveType);
  const isAbstractCountIdeal = abstractWordCount >= abstractMin && abstractWordCount <= abstractMax;

  const handleSuggestAbstract = async () => {
    setAiError(null);
    setShortDocWarning(null);
    const settings = await loadAiSettings();
    if (!isAiReadyToUse(settings)) {
      setIsOnboardingOpen(true);
      return;
    }

    const totalWords = countProjectWords(project);
    if (totalWords < MIN_WORDS_FOR_ABSTRACT) {
      setShortDocWarning(
        `Seu trabalho tem apenas ${totalWords} palavras (recomendado: ao menos ${MIN_WORDS_FOR_ABSTRACT} palavras para um resumo completo).`,
      );
    }

    setIsSuggestingAbstract(true);
    try {
      const result = await suggestAbstractFromProject({
        project,
        minWords: abstractMin,
        maxWords: abstractMax,
        settings,
      });

      const outOfLimitsNotice = result.outOfLimits
        ? `A sugestão gerada possui ${result.wordCount} palavras, fora do limite recomendado pela norma (${result.minWords}–${result.maxWords} palavras).`
        : null;

      setPendingComparison({
        title: 'Sugestão de Resumo (IA)',
        originalText: metadata.abstract,
        suggestedText: result.abstract,
        outOfLimitsNotice,
        showIntegrityNotice: !settings.academicIntegrityAcknowledged,
        onApply: (accepted) => onUpdateField('abstract', accepted),
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Não foi possível sugerir o resumo.');
    } finally {
      setIsSuggestingAbstract(false);
    }
  };

  const handleSuggestKeywords = async () => {
    setAiError(null);
    const settings = await loadAiSettings();
    if (!isAiReadyToUse(settings)) {
      setIsOnboardingOpen(true);
      return;
    }

    setIsSuggestingKeywords(true);
    try {
      const chips = await suggestKeywordsFromProject({ project, settings });
      setSuggestedKeywords(chips);
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Não foi possível sugerir palavras-chave.',
      );
    } finally {
      setIsSuggestingKeywords(false);
    }
  };

  const toggleSuggestedKeyword = (kw: string) => {
    const clean = kw.trim();
    if (!clean) return;
    const existing = metadata.keywords.filter(Boolean);
    const exists = existing.some((item) => item.toLowerCase() === clean.toLowerCase());
    if (exists) {
      onUpdateField(
        'keywords',
        existing.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
      );
    } else {
      onUpdateField('keywords', [...existing, clean]);
    }
  };

  const handleGenerateEnglishAbstract = async () => {
    if (!metadata.abstract.trim()) return;
    setAiError(null);
    const settings = await loadAiSettings();
    if (!isAiReadyToUse(settings)) {
      setIsOnboardingOpen(true);
      return;
    }

    setIsGeneratingEnglish(true);
    try {
      const result = await generateEnglishAbstractFromResumo({
        resumoPt: metadata.abstract,
        keywordsPt: metadata.keywords,
        settings,
      });

      setPendingComparison({
        title: 'Sugestão de Abstract em Inglês (IA)',
        originalText: metadata.foreignAbstract || '',
        suggestedText: result.abstract,
        showIntegrityNotice: !settings.academicIntegrityAcknowledged,
        onApply: (accepted) => {
          if (onUpdateFields) {
            onUpdateFields({
              foreignAbstract: accepted,
              ...(result.keywords.length > 0 ? { foreignKeywords: result.keywords } : {}),
            });
          } else {
            onUpdateField('foreignAbstract', accepted);
          }
        },
      });
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Não foi possível gerar o abstract em inglês.',
      );
    } finally {
      setIsGeneratingEnglish(false);
    }
  };

  const hasPortugueseAbstract = metadata.abstract.trim().length > 0;

  return (
    <div className="p-3">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          className="flex-1 flex items-center justify-between text-left text-xs font-semibold text-slate-700 py-1.5 hover:text-slate-900"
        >
          <span className="flex items-center gap-2">
            <BookOpen className="w-3.5 h-3.5 text-slate-500" />
            {capabilities.isAbntFamily
              ? 'Resumo & Abstract (NBR 6028)'
              : capabilities.effectiveType === 'ieee'
                ? 'Abstract & Index Terms'
                : 'Resumo & Palavras-chave'}
          </span>
          {isOpen ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </button>
        {onLocateInPdf && (
          <button
            type="button"
            onClick={onLocateInPdf}
            className="p-1 rounded text-slate-400 hover:text-brand-700 hover:bg-brand-50 transition-colors"
            title="Ver resumo no PDF"
            aria-label="Ver resumo no PDF"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isOpen && (
        <div className="space-y-2.5 mt-2 pl-2" onFocusCapture={() => onFocusSection?.()}>
          {aiError && (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800 flex items-start gap-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{aiError}</span>
            </div>
          )}

          {shortDocWarning && (
            <div
              role="status"
              className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 flex items-start gap-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
              <span>{shortDocWarning}</span>
            </div>
          )}

          {capabilities.resumoFields.resumo && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="sb-abs-resumo" className="text-xs font-medium text-slate-500">
                  {capabilities.effectiveType === 'ieee' ? 'Abstract' : 'Resumo em Português'}
                </label>
                {capabilities.isAbntFamily ||
                capabilities.effectiveType === 'sbc' ||
                capabilities.effectiveType === 'ieee' ? (
                  <span
                    id="sb-abs-resumo-contagem"
                    className={`text-xs font-mono px-1.5 py-0.5 rounded ${
                      isAbstractCountIdeal
                        ? 'bg-brand-50 text-brand-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                    title={`Recomendação do modelo: entre ${abstractMin} e ${abstractMax} palavras`}
                  >
                    {abstractWordCount} / {abstractMin}–{abstractMax} palavras
                  </span>
                ) : (
                  <span
                    id="sb-abs-resumo-contagem"
                    className="text-xs font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600"
                  >
                    {abstractWordCount} palavras
                  </span>
                )}
              </div>
              <textarea
                id="sb-abs-resumo"
                aria-describedby="sb-abs-resumo-contagem"
                rows={4}
                value={metadata.abstract}
                onChange={(e) => onUpdateField('abstract', e.target.value)}
                placeholder={
                  capabilities.effectiveType === 'ieee'
                    ? 'Concise English abstract summarizing objectives, methodology and main findings...'
                    : `Texto do resumo em parágrafo único (${abstractMin} a ${abstractMax} palavras conforme NBR 6028)...`
                }
                className="w-full text-xs p-2 border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={isSuggestingAbstract}
                  onClick={() => void handleSuggestAbstract()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-brand-200 bg-brand-50/70 hover:bg-brand-100 text-[11px] font-semibold text-brand-800 disabled:opacity-50"
                >
                  {isSuggestingAbstract ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>Sugerir resumo</span>
                </button>
              </div>
            </div>
          )}

          {capabilities.resumoFields.keywords && (
            <div>
              <div className="flex items-center justify-between mb-1 gap-1">
                <label htmlFor="sb-abs-campo" className="text-xs font-medium text-slate-500">
                  {capabilities.effectiveType === 'ieee'
                    ? 'Index Terms / Palavras-chave (vírgula)'
                    : 'Palavras-chave (separadas por vírgula)'}
                </label>
                <button
                  type="button"
                  disabled={isSuggestingKeywords}
                  onClick={() => void handleSuggestKeywords()}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-brand-200 bg-brand-50/70 hover:bg-brand-100 text-[11px] font-semibold text-brand-800 disabled:opacity-50"
                >
                  {isSuggestingKeywords ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>Sugerir palavras-chave</span>
                </button>
              </div>
              <input
                id="sb-abs-campo"
                type="text"
                value={metadata.keywords.join(', ')}
                onChange={(e) =>
                  onUpdateField(
                    'keywords',
                    e.target.value.split(',').map((k) => k.trim()),
                  )
                }
                placeholder={
                  capabilities.effectiveType === 'ieee'
                    ? 'Ex: Edge Computing, IoT, Performance'
                    : 'Ex: ABNT, Typst, Editor Acadêmico'
                }
                className="w-full text-xs px-2 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
              />
              {suggestedKeywords.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1" aria-label="Palavras-chave sugeridas">
                  {suggestedKeywords.map((kw) => {
                    const selected = metadata.keywords.some(
                      (k) => k.trim().toLowerCase() === kw.trim().toLowerCase(),
                    );
                    return (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => toggleSuggestedKeyword(kw)}
                        aria-pressed={selected}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors ${
                          selected
                            ? 'bg-brand-700 text-white border-brand-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-brand-50'
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5" />}
                        <span>{kw}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {capabilities.resumoFields.foreignAbstract && (
            <div className="pt-2 border-t border-slate-100 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <label
                  htmlFor="sb-abs-abstract-lingua-estrangeira-opcional"
                  className="text-xs font-medium text-slate-500"
                >
                  Abstract (Língua Estrangeira, Opcional)
                </label>
                <button
                  type="button"
                  disabled={!hasPortugueseAbstract || isGeneratingEnglish}
                  onClick={() => void handleGenerateEnglishAbstract()}
                  title={
                    !hasPortugueseAbstract
                      ? 'Preencha primeiro o Resumo em Português para gerar o Abstract em inglês'
                      : 'Traduzir o resumo e palavras-chave para inglês acadêmico'
                  }
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-brand-200 bg-brand-50/70 hover:bg-brand-100 text-[11px] font-semibold text-brand-800 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {isGeneratingEnglish ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Languages className="w-3 h-3" />
                  )}
                  <span>Gerar abstract</span>
                </button>
              </div>
              {!hasPortugueseAbstract && (
                <p className="text-[11px] text-slate-500">
                  Preencha o Resumo em Português acima para habilitar o botão Gerar abstract.
                </p>
              )}
              <textarea
                id="sb-abs-abstract-lingua-estrangeira-opcional"
                rows={3}
                value={metadata.foreignAbstract || ''}
                onChange={(e) => onUpdateField('foreignAbstract', e.target.value)}
                placeholder="English abstract..."
                className="w-full text-xs p-2 border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
              />
              <input
                type="text"
                value={(metadata.foreignKeywords ?? []).join(', ')}
                onChange={(e) =>
                  onUpdateField(
                    'foreignKeywords',
                    e.target.value.split(',').map((k) => k.trim()),
                  )
                }
                placeholder="Keywords separated by comma"
                className="w-full text-xs px-2 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:border-brand-600"
              />
            </div>
          )}
        </div>
      )}

      <AiOnboardingModal
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
      />

      {pendingComparison && (
        <AiRewriteModal
          isOpen
          title={pendingComparison.title}
          originalText={pendingComparison.originalText}
          suggestedText={pendingComparison.suggestedText}
          outOfLimitsNotice={pendingComparison.outOfLimitsNotice}
          showIntegrityNotice={pendingComparison.showIntegrityNotice}
          onAcknowledgeIntegrity={() => {
            void saveAiSettings({ academicIntegrityAcknowledged: true });
          }}
          onAccept={(accepted) => {
            pendingComparison.onApply(accepted);
            setPendingComparison(null);
          }}
          onReject={() => setPendingComparison(null)}
        />
      )}
    </div>
  );
};
