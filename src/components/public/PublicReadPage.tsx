import React, { useEffect, useState, useCallback } from 'react';
import {
  Download,
  ExternalLink,
  FileCode2,
  FileX2,
  Loader2,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
  WifiOff,
  Info,
} from 'lucide-react';
import { Logo } from '@/components/Logo';
import { triggerBlobDownload } from '@/core/typst/projectCompiler';
import {
  fetchPublicReadingWork,
  fetchPublicRedijaBlob,
  toSafeRedijaDownloadName,
  type PublicReadResult,
} from '@/core/storage/publicReadingLink';

interface PublicReadPageProps {
  fileId?: string;
  isDark: boolean;
  onToggleDarkMode: () => void;
  onNavigateHome: () => void;
}

function formatReadableDate(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function setMetaContent(selector: string, content: string): () => void {
  if (typeof document === 'undefined') return () => {};
  const el = document.querySelector<HTMLMetaElement>(selector);
  if (!el) return () => {};
  const previous = el.getAttribute('content') ?? '';
  el.setAttribute('content', content);
  return () => el.setAttribute('content', previous);
}

export const PublicReadPage: React.FC<PublicReadPageProps> = (props) => {
  const [reloadCounter, setReloadCounter] = useState(0);
  return (
    <PublicReadPageSession
      key={`${props.fileId ?? 'empty'}:${reloadCounter}`}
      {...props}
      onRetry={() => setReloadCounter((c) => c + 1)}
    />
  );
};

const PublicReadPageSession: React.FC<PublicReadPageProps & { onRetry: () => void }> = ({
  fileId,
  isDark,
  onToggleDarkMode,
  onNavigateHome,
  onRetry,
}) => {
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(fileId));
  const [result, setResult] = useState<PublicReadResult | null>(() =>
    fileId ? null : { status: 'unavailable' },
  );
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [isDownloadingRedija, setIsDownloadingRedija] = useState(false);
  const [redijaError, setRedijaError] = useState<string | null>(null);

  useEffect(() => {
    if (!fileId) return;

    let cancelled = false;
    let activeObjectUrl: string | null = null;

    fetchPublicReadingWork(fileId)
      .then((res) => {
        if (cancelled) return;
        setResult(res);
        if (res.status === 'ok') {
          const blob = new Blob([res.pdfBytes as unknown as BlobPart], {
            type: 'application/pdf',
          });
          if (typeof URL.createObjectURL === 'function') {
            activeObjectUrl = URL.createObjectURL(blob);
            setPdfBlobUrl(activeObjectUrl);
          }
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (activeObjectUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [fileId]);

  const activeMetadata =
    result?.status === 'ok'
      ? result.metadata
      : result?.status === 'fallback'
        ? result.metadata
        : undefined;

  // Atualiza título da aba e tags Open Graph no cliente para compartilhamento
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevTitle = document.title;

    const cleanups: (() => void)[] = [];
    if (activeMetadata?.title) {
      const fullTitle = `${activeMetadata.title} · RedijaApp`;
      const desc = activeMetadata.author
        ? `Por ${activeMetadata.author} · Leia gratuitamente no RedijaApp.`
        : 'Trabalho acadêmico compartilhado para leitura gratuita no RedijaApp.';
      document.title = fullTitle;
      cleanups.push(setMetaContent('meta[property="og:title"]', fullTitle));
      cleanups.push(setMetaContent('meta[property="og:description"]', desc));
      cleanups.push(setMetaContent('meta[name="description"]', desc));
    } else if (result?.status === 'unavailable') {
      document.title = 'Trabalho indisponível · RedijaApp';
    }

    return () => {
      document.title = prevTitle;
      cleanups.forEach((fn) => fn());
    };
  }, [activeMetadata?.title, activeMetadata?.author, result?.status]);

  const handleDownloadPdf = useCallback(() => {
    if (!result) return;
    if (result.status === 'ok') {
      const blob = new Blob([result.pdfBytes as unknown as BlobPart], {
        type: 'application/pdf',
      });
      triggerBlobDownload(blob, result.metadata.downloadFileName);
      return;
    }
    if (result.status === 'fallback') {
      window.open(result.directDownloadUrl, '_blank', 'noopener,noreferrer');
    }
  }, [result]);

  const handleDownloadRedija = useCallback(async () => {
    const redijaFileId = activeMetadata?.redijaFileId;
    if (!redijaFileId) return;

    setRedijaError(null);
    setIsDownloadingRedija(true);
    try {
      const fetched = await fetchPublicRedijaBlob(redijaFileId, fileId);
      if ('blob' in fetched) {
        triggerBlobDownload(
          fetched.blob,
          toSafeRedijaDownloadName(activeMetadata?.title || 'trabalho_academico'),
        );
      } else {
        window.open(fetched.directUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err: unknown) {
      setRedijaError(
        err instanceof Error ? err.message : 'Não foi possível baixar o arquivo .redija.',
      );
    } finally {
      setIsDownloadingRedija(false);
    }
  }, [activeMetadata, fileId]);

  const handleCtaClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      onNavigateHome();
    }
  };

  const canDownloadPdf = result?.status === 'ok' || result?.status === 'fallback';
  const inlinePdfUnsupported =
    typeof navigator !== 'undefined' &&
    'pdfViewerEnabled' in navigator &&
    navigator.pdfViewerEnabled === false;

  return (
    <div
      data-theme-compat
      className="min-h-dvh h-dvh flex flex-col bg-surface-sunken text-fg overflow-hidden"
    >
      {/* Cabeçalho de leitura pública (sem exigir login) */}
      <header className="shrink-0 border-b border-line bg-surface px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <a
            href="/"
            onClick={handleCtaClick}
            aria-label="Ir para a página inicial do RedijaApp"
            className="shrink-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <Logo
              size="sm"
              wordmarkClassName="hidden sm:flex"
              betaBadgeClassName="hidden lg:inline-flex"
            />
          </a>

          {activeMetadata && (
            <>
              <span
                className="text-slate-300 dark:text-slate-600 hidden sm:inline"
                aria-hidden="true"
              >
                /
              </span>
              <div className="min-w-0 flex-1">
                <h1 className="text-sm sm:text-base font-semibold text-fg truncate">
                  {activeMetadata.title}
                </h1>
                {(activeMetadata.author || activeMetadata.publishedAt) && (
                  <p className="text-xs text-fg-muted truncate">
                    {activeMetadata.author && <span>{activeMetadata.author}</span>}
                    {activeMetadata.author && activeMetadata.institution && (
                      <span> · {activeMetadata.institution}</span>
                    )}
                    {activeMetadata.publishedAt && (
                      <span>
                        {activeMetadata.author ? ' · ' : ''}
                        Publicado em {formatReadableDate(activeMetadata.publishedAt)}
                      </span>
                    )}
                  </p>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={isDark ? 'Ativar tema claro' : 'Ativar tema escuro'}
            title={isDark ? 'Tema claro' : 'Tema escuro'}
            className="touch-target flex items-center justify-center p-2 rounded-lg border border-line bg-surface text-slate-600 dark:text-slate-300 hover:bg-surface-sunken transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>

          {activeMetadata?.redijaFileId && (
            <button
              type="button"
              onClick={() => void handleDownloadRedija()}
              disabled={isDownloadingRedija}
              className="touch-target inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-line bg-surface hover:bg-surface-sunken text-xs sm:text-sm font-medium text-fg disabled:opacity-60 transition-colors"
            >
              {isDownloadingRedija ? (
                <Loader2 className="w-4 h-4 animate-spin text-brand-700" />
              ) : (
                <FileCode2 className="w-4 h-4 text-brand-700 dark:text-brand-400" />
              )}
              <span>Baixar projeto (.redija)</span>
            </button>
          )}

          {canDownloadPdf && (
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="touch-target inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Baixar PDF</span>
            </button>
          )}
        </div>
      </header>

      {redijaError && (
        <div
          role="alert"
          className="shrink-0 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 text-center"
        >
          {redijaError}
        </div>
      )}

      {/* Área principal de leitura */}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {isLoading ? (
          <div
            className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center"
            aria-busy="true"
          >
            <Loader2 className="w-8 h-8 animate-spin text-brand-700 dark:text-brand-400" />
            <p className="text-sm font-medium text-fg">Carregando trabalho…</p>
            <p className="text-xs text-fg-muted max-w-xs">
              Preparando a visualização do PDF sem necessidade de login.
            </p>
          </div>
        ) : result?.status === 'unavailable' ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <div className="max-w-md w-full rounded-2xl border border-line bg-surface p-6 sm:p-8 shadow-sm space-y-4">
              <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                <FileX2 className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold text-fg">
                  Este trabalho não está mais disponível
                </h2>
                <p className="text-sm text-fg-muted leading-relaxed">
                  O link de leitura foi revogado pelo autor ou o endereço informado não existe.
                </p>
              </div>
              <div className="pt-2">
                <a
                  href="/"
                  onClick={handleCtaClick}
                  className="touch-target inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Conhecer o Redija · Crie o seu grátis</span>
                </a>
              </div>
            </div>
          </div>
        ) : result?.status === 'network_error' ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <div className="max-w-md w-full rounded-2xl border border-line bg-surface p-6 sm:p-8 shadow-sm space-y-4">
              <div className="mx-auto w-12 h-12 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 flex items-center justify-center">
                <WifiOff className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold text-fg">Sem conexão no momento</h2>
                <p className="text-sm text-fg-muted leading-relaxed">{result.message}</p>
              </div>
              <button
                type="button"
                onClick={onRetry}
                className="touch-target inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Tentar novamente</span>
              </button>
            </div>
          </div>
        ) : result?.status === 'fallback' ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <div
              data-testid="public-drive-fallback-banner"
              className="shrink-0 border-b border-line bg-surface-muted px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted"
            >
              <span className="inline-flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-brand-700 dark:text-brand-400 shrink-0" />
                <span>Exibindo diretamente pelo visualizador do Google Drive.</span>
              </span>
              <a
                href={result.viewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-brand-700 dark:text-brand-400 hover:underline"
              >
                <span>Abrir no Google Drive</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <iframe
              data-testid="public-drive-fallback-viewer"
              title={`Leitura de ${activeMetadata?.title || 'Trabalho Acadêmico'}`}
              src={result.embedUrl}
              className="w-full flex-1 border-0 bg-white"
              allow="autoplay"
            />
          </div>
        ) : result?.status === 'ok' ? (
          <div className="flex-1 min-h-0 flex flex-col">
            {inlinePdfUnsupported && pdfBlobUrl && (
              <div className="shrink-0 border-b border-line bg-surface-muted px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
                <span>
                  Caso seu navegador móvel não exiba todas as páginas abaixo, abra ou baixe o PDF:
                </span>
                <a
                  href={pdfBlobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-brand-700 dark:text-brand-400 hover:underline"
                >
                  <span>Abrir PDF em tela cheia</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
            {pdfBlobUrl && (
              <iframe
                data-testid="public-pdf-viewer"
                title={`PDF: ${result.metadata.title}`}
                src={pdfBlobUrl}
                className="w-full flex-1 border-0 bg-slate-200 dark:bg-slate-900"
              />
            )}
          </div>
        ) : null}
      </main>

      {/* Rodapé com chamada viral para o Redija (RDJ-08.3 Cenário 2) */}
      <footer className="shrink-0 border-t border-line bg-surface px-4 py-2.5 flex flex-wrap items-center justify-center gap-2 text-xs sm:text-sm text-fg-muted">
        <a
          href="/"
          onClick={handleCtaClick}
          className="inline-flex items-center gap-1.5 font-medium text-fg hover:text-brand-700 dark:hover:text-brand-400 transition-colors"
        >
          <Sparkles className="w-4 h-4 text-brand-700 dark:text-brand-400 shrink-0" />
          <span>
            Feito com <strong className="font-semibold">Redija</strong> ·{' '}
            <span className="underline decoration-brand-600/50 underline-offset-2 font-semibold text-brand-700 dark:text-brand-400">
              Crie o seu trabalho grátis
            </span>
          </span>
        </a>
      </footer>
    </div>
  );
};
