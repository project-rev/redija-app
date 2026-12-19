import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bug,
  HelpCircle,
  Loader2,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import {
  isAiReadyToUse,
  loadAiSettings,
  type AiSettingsRecord,
} from '@/core/ai/aiSettingsStore';
import { getContextualHelpSuggestions } from '@/core/helpRag/helpKnowledgeBase';
import {
  answerHelpQuestion,
  type HelpAnswerMode,
  type HelpSourceCitation,
} from '@/core/helpRag/helpRagClient';

interface HelpAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  view: 'home' | 'editor';
  isOnline: boolean;
  onOpenDocsSection: (sectionId?: string) => void;
  onOpenAiSettings: () => void;
  onOpenBugReport: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode?: HelpAnswerMode;
  sources?: HelpSourceCitation[];
  canEnableAi?: boolean;
  fallbackNotice?: string;
}

function getModeBadgeInfo(
  settings: AiSettingsRecord | null,
  isOnline: boolean,
): { label: string; isAi: boolean } {
  if (!settings || !isAiReadyToUse(settings)) {
    return { label: 'Busca local (sem IA)', isAi: false };
  }
  if (settings.provider === 'local') {
    return { label: 'IA · Modo local (WebGPU)', isAi: true };
  }
  if (!isOnline) {
    return { label: 'Busca local (offline)', isAi: false };
  }
  if (settings.provider === 'gemini') {
    return { label: 'IA · Gemini', isAi: true };
  }
  if (settings.provider === 'openai') {
    return { label: 'IA · OpenAI', isAi: true };
  }
  return { label: 'Busca local (sem IA)', isAi: false };
}

function getAnswerModeLabel(mode: HelpAnswerMode): string {
  switch (mode) {
    case 'ai-gemini':
      return 'IA · Gemini';
    case 'ai-openai':
      return 'IA · OpenAI';
    case 'ai-local':
      return 'IA · Modo local (WebGPU)';
    default:
      return 'Busca local (sem IA)';
  }
}

export const HelpAssistantModal: React.FC<HelpAssistantModalProps> = ({
  isOpen,
  onClose,
  view,
  isOnline,
  onOpenDocsSection,
  onOpenAiSettings,
  onOpenBugReport,
}) => {
  const titleId = useId();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [aiSettings, setAiSettings] = useState<AiSettingsRecord | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const msgCounterRef = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void loadAiSettings()
      .then((loaded) => {
        if (!cancelled) setAiSettings(loaded);
      })
      .catch(() => {
        if (!cancelled) setAiSettings(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, isLoading, isOpen]);

  const suggestions = useMemo(
    () => getContextualHelpSuggestions({ view, isOnline }),
    [view, isOnline],
  );

  const badgeInfo = useMemo(
    () => getModeBadgeInfo(aiSettings, isOnline),
    [aiSettings, isOnline],
  );

  if (!isOpen) return null;

  const handleSubmitQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || isLoading) return;

    const nextId = (prefix: string) => {
      msgCounterRef.current += 1;
      return `${prefix}-${msgCounterRef.current}`;
    };

    const userMsg: ChatMessage = {
      id: nextId('user'),
      role: 'user',
      text: question,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInputValue('');
    setIsLoading(true);

    try {
      const response = await answerHelpQuestion({
        question,
        isOnline,
        settings: aiSettings ?? undefined,
      });
      const assistantMsg: ChatMessage = {
        id: nextId('assistant'),
        role: 'assistant',
        text: response.answer,
        mode: response.mode,
        sources: response.sources,
        canEnableAi: response.canEnableAi,
        fallbackNotice: response.fallbackNotice,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId('err'),
          role: 'assistant',
          text: 'Não foi possível processar sua pergunta agora. Tente novamente ou abra a documentação completa.',
          mode: 'local-search',
          sources: [],
        },
      ]);
    } finally {
      setIsLoading(false);
      inputRef.current?.focus();
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSubmitQuestion(inputValue);
  };

  return (
    <Modal onClose={onClose} labelledBy={titleId} closeOnBackdrop>
      <div
        data-testid="help-assistant-modal"
        className="w-full max-w-2xl max-h-[88dvh] flex flex-col rounded-2xl border border-line bg-surface text-fg shadow-2xl overflow-hidden"
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line bg-surface">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand-100 dark:bg-brand-950/60 text-brand-700 dark:text-brand-400 flex items-center justify-center shrink-0">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id={titleId} className="text-base font-bold text-fg">
                  Assistente de Ajuda do Redija
                </h2>
                <span
                  data-testid="help-assistant-mode-badge"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                    badgeInfo.isAi
                      ? 'bg-brand-50 dark:bg-brand-950/50 text-brand-800 dark:text-brand-300 border-brand-200 dark:border-brand-800/60'
                      : 'bg-surface-sunken text-fg-muted border-line'
                  }`}
                >
                  {badgeInfo.isAi ? (
                    <Sparkles className="w-3 h-3" />
                  ) : (
                    <Search className="w-3 h-3" />
                  )}
                  <span>{badgeInfo.label}</span>
                </span>
                {!isOnline && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                    <WifiOff className="w-3 h-3" />
                    <span>Offline</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-fg-muted mt-0.5">
                Tire dúvidas sobre ABNT, citações, exportação, offline, colaboração e atalhos. Busca
                100% no seu navegador.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="touch-target p-1.5 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-sunken transition-colors shrink-0"
            aria-label="Fechar Assistente de Ajuda"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Corpo da conversa */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 bg-surface-sunken/40 min-h-[260px]">
          {messages.length === 0 ? (
            <div className="space-y-4 py-2">
              <div className="rounded-xl border border-line bg-surface p-4 text-sm text-fg-muted space-y-1.5">
                <p className="font-medium text-fg">Como posso ajudar com o Redija?</p>
                <p className="text-xs leading-relaxed">
                  Pesquiso diretamente na documentação oficial e no guia operacional do Redija.
                  Nenhuma conversa é salva em servidores.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-fg-muted">
                  Perguntas sugeridas
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      data-testid="help-suggestion-chip"
                      onClick={() => void handleSubmitQuestion(suggestion)}
                      className="text-left text-xs font-medium px-3 py-2 rounded-xl border border-line bg-surface hover:border-brand-400 hover:bg-brand-50/50 dark:hover:bg-brand-950/30 text-fg transition-colors"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-700 text-white px-4 py-2.5 text-sm shadow-xs">
                      {msg.text}
                    </div>
                  </div>
                ) : (
                  <div
                    key={msg.id}
                    data-testid="help-assistant-answer"
                    className="rounded-2xl rounded-bl-sm border border-line bg-surface p-4 space-y-3 shadow-xs"
                  >
                    {msg.mode && (
                      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-fg-muted">
                        <span
                          data-testid="help-answer-mode-tag"
                          className="inline-flex items-center gap-1"
                        >
                          {msg.mode === 'local-search' ? (
                            <Search className="w-3 h-3 text-brand-600 dark:text-brand-400" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-brand-600 dark:text-brand-400" />
                          )}
                          <span>{getAnswerModeLabel(msg.mode)}</span>
                        </span>
                      </div>
                    )}

                    {msg.fallbackNotice && (
                      <div className="rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                        {msg.fallbackNotice}
                      </div>
                    )}

                    <div className="text-sm text-fg leading-relaxed whitespace-pre-line">
                      {msg.text}
                    </div>

                    {msg.sources && msg.sources.length > 0 && (
                      <div className="pt-2 border-t border-line space-y-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                          Fontes na documentação
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.sources.map((src) => (
                            <button
                              key={`${msg.id}-${src.id}`}
                              type="button"
                              data-testid="help-source-link"
                              onClick={() => {
                                onOpenDocsSection(src.docsSectionId);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-line bg-surface-sunken hover:border-brand-400 hover:text-brand-700 dark:hover:text-brand-300 text-xs font-medium text-fg transition-colors"
                            >
                              <BookOpen className="w-3 h-3 shrink-0" />
                              <span className="truncate max-w-[260px]">{src.title}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {msg.canEnableAi && (
                      <div className="pt-2 border-t border-line flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-fg-muted">
                          Quer respostas sintetizadas em linguagem natural?
                        </span>
                        <button
                          type="button"
                          onClick={onOpenAiSettings}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand-50 dark:bg-brand-950/50 text-brand-800 dark:text-brand-300 border border-brand-200 dark:border-brand-800/60 hover:bg-brand-100 dark:hover:bg-brand-900/50 font-semibold transition-colors"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Ativar respostas com IA (grátis com Gemini ou local)</span>
                        </button>
                      </div>
                    )}
                  </div>
                ),
              )}

              {isLoading && (
                <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2 text-xs text-fg-muted">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-600" />
                  <span>Consultando documentação do Redija…</span>
                </div>
              )}
              <div ref={scrollEndRef} />
            </div>
          )}
        </div>

        {/* Rodapé com input e ações */}
        <div className="border-t border-line bg-surface px-5 py-3.5 space-y-2.5">
          <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              data-testid="help-assistant-input"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="Ex.: Como inserir citações ABNT ou compilar PDF offline?"
              aria-label="Digite sua dúvida sobre o Redija"
              disabled={isLoading}
              className="flex-1 rounded-xl border border-line bg-surface-sunken px-3.5 py-2.5 text-sm text-fg placeholder:text-fg-muted focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 disabled:opacity-60"
            />
            <button
              type="submit"
              data-testid="help-assistant-send"
              disabled={isLoading || !inputValue.trim()}
              className="touch-target inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
              aria-label="Enviar pergunta"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Enviar</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  onOpenDocsSection();
                  onClose();
                }}
                className="inline-flex items-center gap-1 hover:text-fg transition-colors"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Documentação completa</span>
              </button>
              <button
                type="button"
                onClick={onOpenBugReport}
                className="inline-flex items-center gap-1 hover:text-fg transition-colors"
              >
                <Bug className="w-3.5 h-3.5" />
                <span>Relatar problema ou sugestão</span>
              </button>
            </div>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => setMessages([])}
                className="inline-flex items-center gap-1 hover:text-fg transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Limpar conversa</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};
