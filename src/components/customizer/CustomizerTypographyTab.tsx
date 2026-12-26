import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, Type } from 'lucide-react';
import {
  BodyAlignment,
  DocumentLanguage,
  FontFamilyId,
  HeadingLevelKey,
  HeadingLevelStyle,
  HeadingStylesMap,
  TemplateConfig,
} from '@/types/document';
import { CustomizerScope } from '@/core/templates/templateCapabilities';
import { FONT_CATALOG, sanitizeCustomFontFamily } from '@/core/typst/fontCatalog';

const HEADING_LEVEL_DEFAULTS: Array<{
  key: HeadingLevelKey;
  label: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  uppercase: boolean;
}> = [
  { key: 'h1', label: 'H1 — Seção Primária', bold: true, italic: false, underline: false, uppercase: true },
  { key: 'h2', label: 'H2 — Seção Secundária', bold: true, italic: false, underline: false, uppercase: false },
  { key: 'h3', label: 'H3 — Seção Terciária', bold: false, italic: true, underline: false, uppercase: false },
  { key: 'h4', label: 'H4 — Seção Quaternária', bold: false, italic: false, underline: true, uppercase: false },
  { key: 'h5', label: 'H5 — Seção Quinária', bold: false, italic: false, underline: false, uppercase: false },
];

interface CustomizerTypographyTabProps {
  config: TemplateConfig;
  scope?: CustomizerScope;
  onUpdateField: <K extends keyof TemplateConfig>(key: K, value: TemplateConfig[K]) => void;
}

export const CustomizerTypographyTab: React.FC<CustomizerTypographyTabProps> = ({
  config,
  scope,
  onUpdateField,
}) => {
  const [showHeadingStyles, setShowHeadingStyles] = useState(false);
  const isCustomFontInvalid =
    config.fontFamily === 'custom' &&
    Boolean(config.customFontFamily?.trim()) &&
    !sanitizeCustomFontFamily(config.customFontFamily);

  const showColumnsControl = scope ? scope.showTextColumnsControl : true;
  const quickFontSizes = scope?.showPosterSettings ? [20, 22, 24] : [10, 11, 12];

  const updateHeadingLevel = (lvl: HeadingLevelKey, patch: Partial<HeadingLevelStyle>) => {
    const prev: HeadingStylesMap = config.headingStyles ?? {};
    const nextLvl: HeadingLevelStyle = { ...(prev[lvl] ?? {}), ...patch };
    if (nextLvl.sizePt === undefined) delete nextLvl.sizePt;
    onUpdateField('headingStyles', {
      ...prev,
      [lvl]: nextLvl,
    });
  };

  return (
    <div className="space-y-4">
      <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
        <Type className="w-3.5 h-3.5 text-brand-700" />
        Tipografia, Alinhamento e Idioma
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label
            htmlFor="template-font-family"
            className="block text-xs font-medium text-slate-600 mb-1"
          >
            Família da Fonte
          </label>
          <select
            id="template-font-family"
            value={config.fontFamily}
            onChange={(e) => onUpdateField('fontFamily', e.target.value as FontFamilyId)}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-brand-600"
          >
            {FONT_CATALOG.map((font) => (
              <option key={font.id} value={font.id}>
                {font.label}
              </option>
            ))}
            <option value="custom">Outra fonte externa...</option>
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="template-font-size"
              className="text-xs font-medium text-slate-600"
            >
              Tamanho do Corpo (pt)
            </label>
            <div className="flex items-center gap-1">
              {quickFontSizes.map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => onUpdateField('fontSizePt', pt)}
                  className={`px-1.5 py-0.2 rounded text-xs font-semibold border ${
                    config.fontSizePt === pt
                      ? 'bg-brand-700 text-white border-brand-600'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {pt}
                </button>
              ))}
            </div>
          </div>
          <input
            id="template-font-size"
            type="number"
            min={8}
            max={24}
            step={0.5}
            value={config.fontSizePt}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (Number.isFinite(val)) {
                onUpdateField('fontSizePt', Math.min(24, Math.max(8, val)));
              }
            }}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-brand-600"
          />
        </div>

        <div>
          <label
            htmlFor="template-line-spacing"
            className="block text-xs font-medium text-slate-600 mb-1"
          >
            Entrelinha
          </label>
          <select
            id="template-line-spacing"
            value={config.lineSpacing}
            onChange={(e) =>
              onUpdateField('lineSpacing', e.target.value as TemplateConfig['lineSpacing'])
            }
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-brand-600"
          >
            <option value="1.5">1,5 linhas (ABNT)</option>
            <option value="1.0">Simples (1,0)</option>
            <option value="2.0">Duplo (2,0)</option>
          </select>
        </div>
      </div>

      {config.fontFamily === 'custom' && (
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
          <label
            htmlFor="template-custom-font-name"
            className="block text-xs font-semibold text-slate-700"
          >
            Nome da Fonte Externa
          </label>
          <input
            id="template-custom-font-name"
            type="text"
            value={config.customFontFamily || ''}
            onChange={(e) => onUpdateField('customFontFamily', e.target.value)}
            placeholder="Ex: Open Sans, Source Serif 4, Merriweather, PT Serif"
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-brand-600"
          />
          {isCustomFontInvalid ? (
            <p className="text-xs text-red-600">
              Use apenas letras, números, espaços ou hífens no nome da fonte.
            </p>
          ) : (
            <p className="text-xs text-slate-500">
              Carregada sob demanda quando selecionada, com fallback offline automático.
            </p>
          )}
        </div>
      )}

      <div
        className={`grid grid-cols-1 ${
          showColumnsControl ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
        } gap-3 pt-2 border-t border-slate-100`}
      >
        <div>
          <label
            htmlFor="template-body-alignment"
            className="block text-xs font-medium text-slate-600 mb-1"
          >
            Alinhamento do Corpo
          </label>
          <select
            id="template-body-alignment"
            value={config.bodyAlignment ?? 'justify'}
            onChange={(e) => onUpdateField('bodyAlignment', e.target.value as BodyAlignment)}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-brand-600"
          >
            <option value="justify">Justificado</option>
            <option value="left">Alinhado à Esquerda</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="template-paragraph-spacing"
            className="block text-xs font-medium text-slate-600 mb-1"
          >
            Espaço Parágrafos (em)
          </label>
          <input
            id="template-paragraph-spacing"
            type="number"
            min={0}
            max={3}
            step={0.1}
            placeholder="Auto"
            value={config.paragraphSpacingEm ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') {
                onUpdateField('paragraphSpacingEm', undefined);
              } else {
                const n = Number(raw);
                if (Number.isFinite(n)) {
                  onUpdateField('paragraphSpacingEm', Math.min(3, Math.max(0, n)));
                }
              }
            }}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-brand-600"
          />
        </div>

        {showColumnsControl && (
          <div>
            <label
              htmlFor="template-columns"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Colunas do Texto
            </label>
            <select
              id="template-columns"
              value={config.columns}
              onChange={(e) =>
                onUpdateField('columns', Number(e.target.value) as TemplateConfig['columns'])
              }
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-brand-600"
            >
              <option value={1}>1 Coluna</option>
              <option value={2}>2 Colunas</option>
              <option value={3}>3 Colunas</option>
            </select>
          </div>
        )}

        <div>
          <label
            htmlFor="template-document-language"
            className="block text-xs font-medium text-slate-600 mb-1"
          >
            Idioma / Hifenização
          </label>
          <select
            id="template-document-language"
            value={config.documentLanguage ?? 'pt'}
            onChange={(e) =>
              onUpdateField('documentLanguage', e.target.value as DocumentLanguage)
            }
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-brand-600"
          >
            <option value="pt">Português (BR)</option>
            <option value="en">English (US)</option>
            <option value="es">Español (ES)</option>
          </select>
        </div>
      </div>

      {/* Personalização de Títulos H1–H5 */}
      <div className="border-t border-slate-200 pt-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setShowHeadingStyles((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600 hover:text-slate-900"
          >
            {showHeadingStyles ? (
              <ChevronDown className="w-3.5 h-3.5 text-brand-700" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-brand-700" />
            )}
            <span>Personalizar Aparência dos Títulos (H1 a H5)</span>
          </button>
          {config.headingStyles && Object.keys(config.headingStyles).length > 0 && (
            <button
              type="button"
              onClick={() => onUpdateField('headingStyles', undefined)}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
            >
              <RotateCcw className="w-3 h-3" />
              Restaurar padrão da norma
            </button>
          )}
        </div>

        {showHeadingStyles && (
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2 text-xs">
            {HEADING_LEVEL_DEFAULTS.map((lvl) => {
              const cur = config.headingStyles?.[lvl.key];
              const isBold = cur?.bold ?? lvl.bold;
              const isItalic = cur?.italic ?? lvl.italic;
              const isUnderline = cur?.underline ?? lvl.underline;
              const isUpper = cur?.uppercase ?? lvl.uppercase;
              return (
                <div
                  key={lvl.key}
                  className="flex flex-wrap items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200"
                >
                  <span className="font-medium text-slate-700 min-w-[140px]">{lvl.label}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="number"
                      min={8}
                      max={36}
                      step={0.5}
                      placeholder={`${config.fontSizePt}pt`}
                      value={cur?.sizePt ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        updateHeadingLevel(lvl.key, {
                          sizePt:
                            raw === '' ? undefined : Math.min(36, Math.max(8, Number(raw))),
                        });
                      }}
                      title="Tamanho em pt (vazio = mesmo tamanho do corpo)"
                      className="w-16 px-1.5 py-0.5 text-xs bg-slate-50 border border-slate-200 rounded text-center"
                    />
                    {(
                      [
                        { field: 'bold', active: isBold, label: 'N', title: 'Negrito' },
                        { field: 'italic', active: isItalic, label: 'I', title: 'Itálico' },
                        { field: 'underline', active: isUnderline, label: 'S', title: 'Sublinhado' },
                        { field: 'uppercase', active: isUpper, label: 'AA', title: 'CAIXA ALTA' },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.field}
                        type="button"
                        onClick={() => updateHeadingLevel(lvl.key, { [btn.field]: !btn.active })}
                        title={btn.title}
                        className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                          btn.active
                            ? 'bg-brand-700 text-white border-brand-700'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
