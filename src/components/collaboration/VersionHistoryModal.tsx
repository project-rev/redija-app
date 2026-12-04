import React, { useState } from 'react';
import { Clock, History, RotateCcw, X } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import type { ProjectVersionSnapshot } from '@/types/document';
import { stripHtmlTags } from '@/core/transpiler/escape';

interface VersionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  versions: ProjectVersionSnapshot[];
  canEdit: boolean;
  onSaveManualCheckpoint: () => void;
  onRestoreVersion: (versionId: string) => void;
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  isOpen,
  onClose,
  versions,
  canEdit,
  onSaveManualCheckpoint,
  onRestoreVersion,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);

  if (!isOpen) return null;

  const activeVersion = versions.find((v) => v.id === selectedId) ?? versions[0] ?? null;

  return (
    <Modal onClose={onClose} labelledBy="version-history-title">
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-brand-700 dark:text-brand-400" />
            <h2
              id="version-history-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              Histórico de versões
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {canEdit && (
              <button
                type="button"
                onClick={onSaveManualCheckpoint}
                className="px-3 py-1.5 rounded-lg border border-brand-200 bg-brand-50 hover:bg-brand-100 text-brand-800 text-xs font-semibold"
              >
                Salvar versão agora
              </button>
            )}
            <button
              type="button"
              aria-label="Fechar histórico de versões"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Lista de versões */}
          <div className="w-full md:w-72 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 overflow-y-auto p-3 space-y-2 shrink-0">
            {versions.length === 0 ? (
              <p className="text-xs text-slate-500 p-3 text-center">
                Ainda não há versões salvas. Clique em <strong>Salvar versão agora</strong> ou aguarde a sincronização automática.
              </p>
            ) : (
              versions.map((ver) => {
                const isSelected = activeVersion?.id === ver.id;
                return (
                  <button
                    key={ver.id}
                    type="button"
                    data-testid={`version-item-${ver.id}`}
                    onClick={() => {
                      setSelectedId(ver.id);
                      setConfirmRestoreId(null);
                    }}
                    className={`w-full text-left p-3 rounded-xl border text-xs transition-colors ${
                      isSelected
                        ? 'border-brand-600 bg-brand-50/50 dark:bg-brand-950/30'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <p className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-brand-700 shrink-0" />
                      <span>{new Date(ver.savedAt).toLocaleString('pt-BR')}</span>
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                      {ver.author.name}
                    </p>
                    {ver.label && (
                      <p className="text-[11px] text-brand-700 dark:text-brand-400 font-medium mt-0.5">
                        {ver.label}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Prévia somente leitura da versão selecionada */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/40 dark:bg-slate-950/30">
            {!activeVersion ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Selecione uma versão à esquerda para visualizar o conteúdo.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {activeVersion.snapshot.metadata.title || activeVersion.snapshot.name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Versão salva por {activeVersion.author.name} em{' '}
                      {new Date(activeVersion.savedAt).toLocaleString('pt-BR')} ·{' '}
                      {activeVersion.snapshot.blocks.length} blocos
                    </p>
                  </div>

                  {canEdit &&
                    (confirmRestoreId === activeVersion.id ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-amber-800 font-medium">
                          Restaurar como nova versão?
                        </span>
                        <button
                          type="button"
                          onClick={() => setConfirmRestoreId(null)}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onRestoreVersion(activeVersion.id);
                            setConfirmRestoreId(null);
                            onClose();
                          }}
                          className="px-3 py-1 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold"
                        >
                          Confirmar restauração
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreId(activeVersion.id)}
                        className="px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restaurar</span>
                      </button>
                    ))}
                </div>

                <div
                  data-testid="version-preview-content"
                  className="space-y-3 bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800"
                >
                  {activeVersion.snapshot.blocks.map((b) => {
                    const plain = stripHtmlTags(b.content);
                    if (!plain) return null;
                    if (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') {
                      return (
                        <h4
                          key={b.id}
                          className="text-sm font-bold text-slate-900 dark:text-slate-100"
                        >
                          {plain}
                        </h4>
                      );
                    }
                    return (
                      <p
                        key={b.id}
                        className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed"
                      >
                        {plain}
                      </p>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};
