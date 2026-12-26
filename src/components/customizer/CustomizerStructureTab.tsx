import React, { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Crop,
  Image as ImageIcon,
  Layers,
  Palette,
  Presentation,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DocumentMetadata,
  DocumentPreTextualElementId,
  HorizontalAlign,
  TemplateConfig,
} from '@/types/document';
import { CustomizerScope } from '@/core/templates/templateCapabilities';
import { DEFAULT_PRE_TEXTUAL_ORDER } from '@/core/templates/institutions/schema';
import { ImageEditorModal } from '@/components/editor/ImageEditorModal';

const PRE_TEXTUAL_LABELS: Record<DocumentPreTextualElementId, string> = {
  approval_page: 'Folha de Aprovação',
  dedicatory: 'Dedicatória',
  acknowledgments: 'Agradecimentos',
  epigraph: 'Epígrafe',
  abstract: 'Resumo (Português)',
  foreign_abstract: 'Abstract (Língua Estrangeira)',
  figures_list: 'Lista de Ilustrações / Figuras',
  boxes_list: 'Lista de Quadros',
  tables_list: 'Lista de Tabelas',
  abbreviations: 'Lista de Abreviaturas e Siglas',
  symbols: 'Lista de Símbolos',
  toc: 'Sumário',
};

interface CustomizerStructureTabProps {
  config: TemplateConfig;
  metadata: DocumentMetadata;
  scope?: CustomizerScope;
  onUpdateField: <K extends keyof TemplateConfig>(key: K, value: TemplateConfig[K]) => void;
  onLogoUpload: (file: File) => void;
  onReplaceLogoDataUrl?: (dataUrl: string) => void;
  onRemoveLogo: () => void;
  onCoverBgUpload?: (file: File) => void;
  onReplaceCoverBgDataUrl?: (dataUrl: string) => void;
  onRemoveCoverBg?: () => void;
  defaultLogoHeightCm?: number;
}

export const CustomizerStructureTab: React.FC<CustomizerStructureTabProps> = ({
  config,
  metadata,
  scope,
  onUpdateField,
  onLogoUpload,
  onReplaceLogoDataUrl,
  onRemoveLogo,
  onCoverBgUpload,
  onReplaceCoverBgDataUrl,
  onRemoveCoverBg,
  defaultLogoHeightCm,
}) => {
  const showPreTextualStructureToggles = scope?.showPreTextualStructureToggles !== false;
  const showPosterSettings = Boolean(scope?.showPosterSettings);
  const showPresentationSettings = Boolean(scope?.showPresentationSettings);
  const [editingTarget, setEditingTarget] = useState<'logo' | 'coverBg' | null>(null);
  const [showPreOrder, setShowPreOrder] = useState(false);

  const logoHeightCm =
    config.coverLogoHeightCm ??
    (showPosterSettings ? 6 : showPresentationSettings ? 1.5 : (defaultLogoHeightCm ?? 2.4));
  const logoPos = config.coverLogoPosition ?? 'top';
  const logoAlign: HorizontalAlign = config.coverLogoAlign ?? 'center';
  const natureWidthPct = config.titlePageNatureWidthPct ?? 50;
  const coverBgOpacity = config.coverBackgroundOpacity ?? 0.18;
  const preOrder: DocumentPreTextualElementId[] =
    config.preTextualOrder && config.preTextualOrder.length > 0
      ? config.preTextualOrder
      : [...DEFAULT_PRE_TEXTUAL_ORDER];

  const movePreOrder = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= preOrder.length) return;
    const next = [...preOrder];
    [next[idx], next[target]] = [next[target], next[idx]];
    onUpdateField('preTextualOrder', next);
  };

  return (
    <div className="space-y-5">
      {/* Opções de Apresentação de Slides */}
      {showPresentationSettings && (
        <div>
          <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
            <Presentation className="w-3.5 h-3.5 text-brand-700" />
            Tema Visual e Proporção dos Slides (Defesa)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tema Visual da Apresentação
              </label>
              <select
                value={config.presentationTheme || 'institucional'}
                onChange={(e) =>
                  onUpdateField(
                    'presentationTheme',
                    e.target.value as TemplateConfig['presentationTheme'],
                  )
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value="institucional">Institucional (Verde Esmeralda Acadêmico)</option>
                <option value="sobrio">Sóbrio (Azul Marinho Clássico)</option>
                <option value="dark">Escuro (Dark Mode para Projetores)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Proporção dos Slides
              </label>
              <select
                value={config.presentationAspectRatio || '16:9'}
                onChange={(e) =>
                  onUpdateField(
                    'presentationAspectRatio',
                    e.target.value as TemplateConfig['presentationAspectRatio'],
                  )
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value="16:9">16:9 (Widescreen — Padrão Moderno)</option>
                <option value="4:3">4:3 (Projetor Tradicional)</option>
              </select>
            </div>

            <div className="sm:col-span-2 flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-200/70">
              <span className="text-xs font-medium text-slate-700">
                Cor Institucional Personalizada (Opcional):
              </span>
              <input
                type="color"
                aria-label="Cor institucional dos slides"
                value={config.customAccentColor || '#059669'}
                onChange={(e) => onUpdateField('customAccentColor', e.target.value)}
                className="w-7 h-7 rounded border border-slate-300 cursor-pointer bg-white p-0.5"
              />
              <span className="text-xs font-mono text-slate-600">
                {config.customAccentColor || 'Padrão do tema'}
              </span>
              {config.customAccentColor && (
                <button
                  type="button"
                  onClick={() => onUpdateField('customAccentColor', undefined)}
                  className="text-xs text-slate-500 hover:text-slate-900 underline ml-auto"
                >
                  Restaurar cor do tema
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Opções de Pôster */}
      {showPosterSettings && (
        <div>
          <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
            <Palette className="w-3.5 h-3.5 text-brand-700" />
            Configurações de Pôster Acadêmico (A0 / A1)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tamanho do Pôster
              </label>
              <select
                value={config.posterDimensions || 'a0'}
                onChange={(e) =>
                  onUpdateField(
                    'posterDimensions',
                    e.target.value as TemplateConfig['posterDimensions'],
                  )
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value="a0">A0 (84,1 × 118,9 cm — Padrão Oficial)</option>
                <option value="a1">A1 (59,4 × 84,1 cm — Simpósio Menor)</option>
                <option value="a2">A2 (42,0 × 59,4 cm — Painel Compacto)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Orientação do Banner
              </label>
              <select
                value={config.posterOrientation || 'portrait'}
                onChange={(e) =>
                  onUpdateField(
                    'posterOrientation',
                    e.target.value as TemplateConfig['posterOrientation'],
                  )
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value="portrait">Retrato (Vertical — Mais Usado)</option>
                <option value="landscape">Paisagem (Horizontal)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Número de Colunas no Pôster
              </label>
              <select
                value={config.posterColumns || 3}
                onChange={(e) =>
                  onUpdateField(
                    'posterColumns',
                    Number(e.target.value) as TemplateConfig['posterColumns'],
                  )
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value={2}>2 Colunas Largas</option>
                <option value={3}>3 Colunas (Clássico)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tema Visual do Banner
              </label>
              <select
                value={config.posterTheme || 'emerald'}
                onChange={(e) =>
                  onUpdateField('posterTheme', e.target.value as TemplateConfig['posterTheme'])
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value="emerald">Verde Esmeralda Institucional</option>
                <option value="blue">Azul Real Científico</option>
                <option value="classic_dark">Dark Minimalista</option>
                <option value="clean">Clean / Fundo Claro</option>
              </select>
            </div>

            <div className="sm:col-span-2 flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-200/70">
              <span className="text-xs font-medium text-slate-700">
                Cor Institucional Personalizada (Opcional):
              </span>
              <input
                type="color"
                aria-label="Cor institucional do pôster"
                value={config.customAccentColor || '#059669'}
                onChange={(e) => onUpdateField('customAccentColor', e.target.value)}
                className="w-7 h-7 rounded border border-slate-300 cursor-pointer bg-white p-0.5"
              />
              <span className="text-xs font-mono text-slate-600">
                {config.customAccentColor || 'Padrão do tema'}
              </span>
              {config.customAccentColor && (
                <button
                  type="button"
                  onClick={() => onUpdateField('customAccentColor', undefined)}
                  className="text-xs text-slate-500 hover:text-slate-900 underline ml-auto"
                >
                  Restaurar cor do tema
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Estrutura & Brasão */}
      <div
        className={
          showPosterSettings || showPresentationSettings ? 'border-t border-slate-200 pt-4' : ''
        }
      >
        <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
          <BookOpen className="w-3.5 h-3.5 text-brand-700" />
          {showPreTextualStructureToggles
            ? 'Estrutura de Páginas & Brasão da Universidade'
            : 'Identidade Visual & Brasão da Instituição'}
        </label>

        <div
          className={`grid grid-cols-1 ${
            showPreTextualStructureToggles ? 'sm:grid-cols-2' : ''
          } gap-4`}
        >
          {showPreTextualStructureToggles && (
            <div className="space-y-2 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div className="flex items-center justify-between mb-1">
                <span className="block text-xs font-semibold text-slate-800">
                  Elementos Automáticos do Documento
                </span>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeCoverPage}
                  onChange={(e) => onUpdateField('includeCoverPage', e.target.checked)}
                  className="rounded text-brand-700 focus:ring-brand-500"
                />
                Gerar Capa (NBR 14724)
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeTitlePage}
                  onChange={(e) => onUpdateField('includeTitlePage', e.target.checked)}
                  className="rounded text-brand-700 focus:ring-brand-500"
                />
                Gerar Folha de Rosto com Natureza e Orientador
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeToc}
                  onChange={(e) => onUpdateField('includeToc', e.target.checked)}
                  className="rounded text-brand-700 focus:ring-brand-500"
                />
                Gerar Sumário Automático (NBR 6027)
              </label>
            </div>
          )}

          <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 flex flex-col justify-between gap-2.5">
            <div>
              <span className="block text-xs font-semibold text-slate-800 mb-1">
                Brasão / Logotipo da Universidade (Opcional)
              </span>
              <p className="text-xs text-slate-500">
                {showPreTextualStructureToggles
                  ? 'Ajuste tamanho, posição, alinhamento e recorte na capa.'
                  : 'Exibido no cabeçalho do artigo, slides ou pôster institucional.'}
              </p>
            </div>

            {metadata.institutionLogoDataUrl ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 bg-white p-2 rounded-lg border border-slate-200">
                  <img
                    src={metadata.institutionLogoDataUrl}
                    alt="Logo da instituição"
                    className="h-10 max-w-[120px] object-contain"
                  />
                  <div className="flex items-center gap-1">
                    {onReplaceLogoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setEditingTarget('logo')}
                        className="flex items-center gap-1 text-xs text-brand-700 hover:bg-brand-50 px-2 py-1 rounded border border-brand-200"
                        title="Recortar, girar ou espelhar o brasão"
                      >
                        <Crop className="w-3.5 h-3.5" />
                        Editar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onRemoveLogo}
                      className="flex items-center gap-1 text-xs text-red-600 hover:bg-red-50 px-2 py-1 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remover
                    </button>
                  </div>
                </div>

                {/* Controles de tamanho, posição e alinhamento do brasão */}
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600 font-medium">Altura do brasão</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        aria-label="Altura do brasão em centímetros"
                        min={1}
                        max={8}
                        step={0.2}
                        value={logoHeightCm}
                        onChange={(e) => onUpdateField('coverLogoHeightCm', Number(e.target.value))}
                        className="w-24 accent-brand-700"
                      />
                      <span className="font-mono text-[11px] font-semibold text-slate-800 w-11 text-right">
                        {logoHeightCm.toFixed(1)} cm
                      </span>
                    </div>
                  </div>

                  {showPreTextualStructureToggles && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Posição na capa
                        </label>
                        <select
                          value={logoPos}
                          onChange={(e) =>
                            onUpdateField(
                              'coverLogoPosition',
                              e.target.value as 'top' | 'below_institution',
                            )
                          }
                          className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded"
                        >
                          <option value="top">Acima da instituição</option>
                          <option value="below_institution">Abaixo da instituição</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Alinhamento
                        </label>
                        <div className="flex items-center gap-1">
                          {(
                            [
                              { id: 'left', icon: AlignLeft, label: 'Esquerda' },
                              { id: 'center', icon: AlignCenter, label: 'Centro' },
                              { id: 'right', icon: AlignRight, label: 'Direita' },
                            ] as const
                          ).map(({ id, icon: Icon, label }) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => onUpdateField('coverLogoAlign', id)}
                              title={label}
                              className={`flex-1 inline-flex items-center justify-center py-1 rounded border ${
                                logoAlign === id
                                  ? 'bg-brand-50 border-brand-400 text-brand-800'
                                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <label className="flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-slate-300 rounded-lg bg-white hover:border-brand-500 hover:bg-brand-50/30 cursor-pointer text-xs font-medium text-slate-700 transition-colors">
                <Upload className="w-3.5 h-3.5 text-brand-700" />
                <span>Enviar Brasão / Logo (PNG, JPG, SVG)</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onLogoUpload(file);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>
        </div>
      </div>

      {/* Estilo da Capa, Folha de Rosto e Arte de Fundo */}
      {showPreTextualStructureToggles && (
        <div className="border-t border-slate-200 pt-4 space-y-3">
          <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
            <ImageIcon className="w-3.5 h-3.5 text-brand-700" />
            Personalização da Capa &amp; Folha de Rosto
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2.5 text-xs">
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.coverUppercaseInstitution ?? true}
                  onChange={(e) => onUpdateField('coverUppercaseInstitution', e.target.checked)}
                  className="rounded text-brand-700"
                />
                <span>Instituição e curso em CAIXA ALTA na capa</span>
              </label>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.coverUppercaseTitle ?? true}
                  onChange={(e) => onUpdateField('coverUppercaseTitle', e.target.checked)}
                  className="rounded text-brand-700"
                />
                <span>Título em CAIXA ALTA na capa</span>
              </label>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.coverShowCourse ?? true}
                  onChange={(e) => onUpdateField('coverShowCourse', e.target.checked)}
                  className="rounded text-brand-700"
                />
                <span>Exibir Curso / Departamento na capa</span>
              </label>

              <div className="pt-2 border-t border-slate-200/70 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">
                    Largura da Natureza (Folha de Rosto)
                  </span>
                  <span className="font-mono font-semibold text-slate-800">{natureWidthPct}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Largura do bloco de natureza na folha de rosto"
                  min={35}
                  max={80}
                  step={5}
                  value={natureWidthPct}
                  onChange={(e) => onUpdateField('titlePageNatureWidthPct', Number(e.target.value))}
                  className="w-full accent-brand-700"
                />
              </div>
            </div>

            {onCoverBgUpload && (
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 flex flex-col justify-between gap-2.5 text-xs">
                <div>
                  <span className="block font-semibold text-slate-800 mb-1">
                    Imagem de Fundo / Arte de Capa (Opcional)
                  </span>
                  <p className="text-slate-500">
                    Útil para relatórios, apostilas e portfólios com capa visual.
                  </p>
                </div>

                {metadata.coverBackgroundImageDataUrl ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 bg-white p-2 rounded-lg border border-slate-200">
                      <img
                        src={metadata.coverBackgroundImageDataUrl}
                        alt="Imagem de fundo da capa"
                        className="h-12 w-16 object-cover rounded border border-slate-200"
                      />
                      <div className="flex items-center gap-1">
                        {onReplaceCoverBgDataUrl && (
                          <button
                            type="button"
                            onClick={() => setEditingTarget('coverBg')}
                            className="flex items-center gap-1 text-xs text-brand-700 hover:bg-brand-50 px-2 py-1 rounded border border-brand-200"
                          >
                            <Crop className="w-3.5 h-3.5" />
                            Editar
                          </button>
                        )}
                        {onRemoveCoverBg && (
                          <button
                            type="button"
                            onClick={onRemoveCoverBg}
                            className="flex items-center gap-1 text-xs text-red-600 hover:bg-red-50 px-2 py-1 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remover
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600 font-medium">Opacidade na capa</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          aria-label="Opacidade da imagem de fundo da capa"
                          min={0.05}
                          max={1}
                          step={0.05}
                          value={coverBgOpacity}
                          onChange={(e) =>
                            onUpdateField('coverBackgroundOpacity', Number(e.target.value))
                          }
                          className="w-24 accent-brand-700"
                        />
                        <span className="font-mono text-[11px] font-semibold text-slate-800 w-10 text-right">
                          {Math.round(coverBgOpacity * 100)}%
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-slate-300 rounded-lg bg-white hover:border-brand-500 hover:bg-brand-50/30 cursor-pointer font-medium text-slate-700 transition-colors">
                    <Upload className="w-3.5 h-3.5 text-brand-700" />
                    <span>Enviar Imagem de Fundo (PNG, JPG, WebP)</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onCoverBgUpload(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Ordem dos Elementos Pré-Textuais */}
      {showPreTextualStructureToggles && (
        <div className="border-t border-slate-200 pt-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setShowPreOrder((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600 hover:text-slate-900"
            >
              <Layers className="w-3.5 h-3.5 text-brand-700" />
              <span>Ordem dos Elementos Pré-Textuais</span>
              <span className="text-[10px] font-medium normal-case px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                {showPreOrder ? 'Ocultar' : 'Personalizar'}
              </span>
            </button>
            {config.preTextualOrder && (
              <button
                type="button"
                onClick={() => onUpdateField('preTextualOrder', undefined)}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
              >
                <RotateCcw className="w-3 h-3" />
                Restaurar ordem ABNT
              </button>
            )}
          </div>

          {showPreOrder && (
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
              {preOrder.map((id, idx) => (
                <div
                  key={id}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-white border border-slate-200 text-xs"
                >
                  <span className="text-slate-700 font-medium">
                    <span className="text-slate-400 mr-2 font-mono">{idx + 1}.</span>
                    {PRE_TEXTUAL_LABELS[id]}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => movePreOrder(idx, -1)}
                      aria-label={`Subir ${PRE_TEXTUAL_LABELS[id]}`}
                      className="p-1 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-35"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === preOrder.length - 1}
                      onClick={() => movePreOrder(idx, 1)}
                      aria-label={`Descer ${PRE_TEXTUAL_LABELS[id]}`}
                      className="p-1 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-35"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {editingTarget === 'logo' && metadata.institutionLogoDataUrl && onReplaceLogoDataUrl && (
        <ImageEditorModal
          isOpen
          onClose={() => setEditingTarget(null)}
          imageSrc={metadata.institutionLogoDataUrl}
          title="Editar Brasão / Logotipo da Instituição"
          onApply={(res) => {
            onReplaceLogoDataUrl(res.dataUrl);
            setEditingTarget(null);
          }}
        />
      )}

      {editingTarget === 'coverBg' && metadata.coverBackgroundImageDataUrl && onReplaceCoverBgDataUrl && (
        <ImageEditorModal
          isOpen
          onClose={() => setEditingTarget(null)}
          imageSrc={metadata.coverBackgroundImageDataUrl}
          title="Editar Imagem de Fundo da Capa"
          onApply={(res) => {
            onReplaceCoverBgDataUrl(res.dataUrl);
            setEditingTarget(null);
          }}
        />
      )}
    </div>
  );
};
