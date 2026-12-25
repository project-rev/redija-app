import React, { useMemo } from 'react';
import {
  ClipboardCheck,
  Presentation,
  Building2,
  Link2,
  Sparkles,
  Mic,
  Target,
  CheckCircle2,
  ArrowRight,
  Flame,
  ShieldCheck,
} from 'lucide-react';
import { getAllInstitutionalTemplates } from '@/core/templates/institutions';

interface LandingHighlightsProps {
  isDark: boolean;
  onStartNow: () => void;
  onOpenFullDocs?: (sectionId?: string) => void;
}

export const LandingHighlights: React.FC<LandingHighlightsProps> = ({
  isDark,
  onStartNow,
  onOpenFullDocs,
}) => {
  const institutions = useMemo(() => {
    const seen = new Set<string>();
    const list: { acronym: string; name: string }[] = [];
    for (const tpl of getAllInstitutionalTemplates()) {
      if (!seen.has(tpl.institutionAcronym)) {
        seen.add(tpl.institutionAcronym);
        list.push({ acronym: tpl.institutionAcronym, name: tpl.institutionName });
      }
    }
    return list;
  }, []);

  const cardSurface = isDark
    ? 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
    : 'bg-white border-slate-200 hover:border-slate-300 shadow-sm';

  const headingColor = isDark ? 'text-white' : 'text-slate-900';
  const bodyColor = isDark ? 'text-slate-300' : 'text-slate-600';
  const mutedColor = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <section
      id="diferenciais"
      className="py-20 sm:py-28 border-t border-slate-200/60 dark:border-slate-800/60 relative"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        {/* Cabeçalho da seção */}
        <div className="text-center max-w-3xl mx-auto space-y-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-brand-700 dark:text-brand-400">
            Do Primeiro Rascunho à Banca
          </span>
          <h2 className={`text-3xl sm:text-5xl font-extrabold tracking-tight ${headingColor}`}>
            Recursos pensados para cada etapa da entrega
          </h2>
          <p className={`text-base sm:text-lg ${mutedColor}`}>
            Muito além de formatar margens: audite seu trabalho antes de enviar, gere slides da defesa em 1 clique, compartilhe com a banca sem login e conte com IA privada e ditado por voz.
          </p>
        </div>

        {/* ============================================================ */}
        {/* LINHA 1: 2 CARDS PRINCIPAIS COM CAPTURAS REAIS               */}
        {/* ============================================================ */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Card 1: Verificar antes de entregar (Nota 0–100) */}
          <article
            className={`lg:col-span-6 rounded-3xl border p-6 sm:p-7 flex flex-col justify-between gap-5 transition-colors ${cardSurface}`}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>Checklist de Entrega</span>
                </span>
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-brand-700 text-white">
                  Nota 0–100
                </span>
              </div>

              <h3 className={`text-xl sm:text-2xl font-bold tracking-tight ${headingColor}`}>
                Verifique antes de entregar — sem sustos na banca
              </h3>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyColor}`}>
                Um diagnóstico completo em 4 grupos (Estrutura, Conteúdo, Citações e Formatação) calcula a prontidão do documento. Clicou em uma pendência? O editor fecha o modal e leva você exatamente ao bloco ou campo para corrigir.
              </p>
            </div>

            <div
              className={`rounded-2xl border overflow-hidden shadow-md ${
                isDark ? 'border-slate-800 bg-[#0f172a]' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <img
                src={
                  isDark
                    ? '/images/highlights/readiness-modal-dark.png'
                    : '/images/highlights/readiness-modal-light.png'
                }
                alt={
                  isDark
                    ? 'Captura real do modal Verificar antes de entregar no modo escuro exibindo nota 100/100 e checklist em 4 grupos'
                    : 'Captura real do modal Verificar antes de entregar no modo claro exibindo nota 100/100 e checklist em 4 grupos'
                }
                width={896}
                height={664}
                loading="lazy"
                decoding="async"
                className="w-full h-auto block"
              />
            </div>
          </article>

          {/* Card 2: Slides de Defesa & Pôster A0 em 1 clique */}
          <article
            className={`lg:col-span-6 rounded-3xl border p-6 sm:p-7 flex flex-col justify-between gap-5 transition-colors ${cardSurface}`}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-teal-500/10 text-teal-700 dark:text-teal-400 border border-teal-500/20">
                  <Presentation className="w-3.5 h-3.5" />
                  <span>Formatos Derivados</span>
                </span>
                <span
                  className={`font-mono text-xs font-semibold px-2 py-0.5 rounded-md border ${
                    isDark
                      ? 'border-slate-700 bg-slate-800 text-slate-200'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  16:9 • 4:3 • Pôster A0
                </span>
              </div>

              <h3 className={`text-xl sm:text-2xl font-bold tracking-tight ${headingColor}`}>
                Do TCC aos Slides de Defesa e Pôster em 1 clique
              </h3>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyColor}`}>
                Terminou de escrever? Gere uma apresentação de defesa pronta (com capa, seções, figuras e referências) ou um pôster científico A0 dentro do mesmo projeto — metadados e bibliografia permanecem sincronizados.
              </p>
            </div>

            <div
              className={`rounded-2xl border overflow-hidden shadow-md ${
                isDark ? 'border-slate-800 bg-[#0f172a]' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <img
                src={
                  isDark
                    ? '/images/highlights/defense-slides-dark.png'
                    : '/images/highlights/defense-slides-light.png'
                }
                alt={
                  isDark
                    ? 'Captura real da aba Slides de Defesa no modo escuro com editor de slides e prévia PDF 16:9 ao vivo'
                    : 'Captura real da aba Slides de Defesa no modo claro com editor de slides e prévia PDF 16:9 ao vivo'
                }
                width={1440}
                height={780}
                loading="lazy"
                decoding="async"
                className="w-full h-auto block"
              />
            </div>
          </article>
        </div>

        {/* ============================================================ */}
        {/* LINHA 2: 3 CARDS MÉDIOS (INSTITUIÇÕES, /LER/, IA PRIVADA)    */}
        {/* ============================================================ */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Card 3: Modelos oficiais por universidade */}
          <article
            className={`rounded-3xl border p-6 flex flex-col justify-between gap-4 transition-colors ${cardSurface}`}
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-2xl bg-brand-500/10 text-brand-700 dark:text-brand-400 flex items-center justify-center">
                <Building2 className="w-5 h-5" />
              </div>
              <h3 className={`text-lg font-bold tracking-tight ${headingColor}`}>
                Modelos por Universidade
              </h3>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyColor}`}>
                Comece com o manual da sua faculdade já configurado — brasão, margens e regras institucionais prontas para usar.
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              {institutions.map((inst) => (
                <span
                  key={inst.acronym}
                  title={inst.name}
                  className={`font-mono text-xs font-semibold px-2 py-0.5 rounded-md border ${
                    isDark
                      ? 'border-brand-500/30 bg-brand-950/40 text-brand-300'
                      : 'border-brand-200 bg-brand-50 text-brand-800'
                  }`}
                >
                  {inst.acronym}
                </span>
              ))}
              <span
                className={`text-xs px-2 py-0.5 rounded-md ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                + novas em expansão
              </span>
            </div>
          </article>

          {/* Card 4: Link público de leitura /ler/ */}
          <article
            className={`rounded-3xl border p-6 flex flex-col justify-between gap-4 transition-colors ${cardSurface}`}
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <Link2 className="w-5 h-5" />
              </div>
              <h3 className={`text-lg font-bold tracking-tight ${headingColor}`}>
                Link Público de Leitura (/ler/)
              </h3>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyColor}`}>
                Envie um link limpo para a banca, orientador ou família lerem o PDF direto no navegador — sem precisar de conta.
              </p>
            </div>

            <ul className={`space-y-1.5 text-xs pt-2 border-t border-slate-100 dark:border-slate-800 ${bodyColor}`}>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>Atualize o PDF mantendo sempre o mesmo link</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>Revogue o acesso público em 1 clique</span>
              </li>
            </ul>
          </article>

          {/* Card 5: Assistente de IA Privado (BYOK + Local WebGPU) */}
          <article
            className={`rounded-3xl border p-6 flex flex-col justify-between gap-4 transition-colors ${cardSurface}`}
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-2xl bg-violet-500/10 text-violet-600 dark:text-violet-400 flex items-center justify-center">
                <Sparkles className="w-5 h-5" />
              </div>
              <h3 className={`text-lg font-bold tracking-tight ${headingColor}`}>
                Assistente de IA Privado
              </h3>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyColor}`}>
                Reescreva trechos com comparação lado a lado e gere resumo/abstract usando sua própria chave (Gemini/OpenAI) ou um modelo local 100% offline via WebGPU.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-violet-700 dark:text-violet-300">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Zero assinatura • Seus dados não treinam modelos</span>
              </span>
            </div>
          </article>
        </div>

        {/* ============================================================ */}
        {/* LINHA 3: 2 CARDS LARGOS (DITADO POR VOZ + METAS & JORNADA)   */}
        {/* ============================================================ */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Card 6: Ditado por voz em pt-BR */}
          <article
            className={`rounded-3xl border p-6 flex flex-col sm:flex-row items-start gap-4 transition-colors ${cardSurface}`}
          >
            <div className="w-11 h-11 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <Mic className="w-5 h-5" />
            </div>
            <div className="space-y-2 min-w-0">
              <h3 className={`text-lg font-bold tracking-tight ${headingColor}`}>
                Ditado por Voz em pt-BR com Formalização
              </h3>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyColor}`}>
                Fale suas ideias naturalmente com pontuação por voz (&ldquo;vírgula&rdquo;, &ldquo;ponto final&rdquo;, &ldquo;novo parágrafo&rdquo;) direto no bloco e, se quiser, formalize apenas o trecho ditado com revisão aceitar/recusar.
              </p>
            </div>
          </article>

          {/* Card 7: Prazos, Metas Diárias & Jornada do TCC */}
          <article
            className={`rounded-3xl border p-6 flex flex-col sm:flex-row items-start gap-4 transition-colors ${cardSurface}`}
          >
            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Target className="w-5 h-5" />
            </div>
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={`text-lg font-bold tracking-tight ${headingColor}`}>
                  Prazos, Metas &amp; Jornada do TCC
                </h3>
                <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <Flame className="w-3 h-3" />
                  <span>Opcional</span>
                </span>
              </div>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyColor}`}>
                Defina a data da banca, acompanhe sua meta diária de palavras com lembretes no calendário (.ics), mantenha sua sequência de escrita e desbloqueie conquistas — ou desligue a gamificação quando preferir.
              </p>
            </div>
          </article>
        </div>

        {/* Rodapé discreto da seção com CTA */}
        <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
          <button
            type="button"
            onClick={onStartNow}
            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm transition-all shadow-sm ${
              isDark
                ? 'bg-brand-500 hover:bg-brand-400 text-slate-950'
                : 'bg-brand-700 hover:bg-brand-800 text-white'
            }`}
          >
            <span>Experimentar agora gratuitamente</span>
            <ArrowRight className="w-4 h-4" />
          </button>
          {onOpenFullDocs && (
            <a
              href="/docs"
              onClick={(e) => {
                if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
                  e.preventDefault();
                  onOpenFullDocs();
                }
              }}
              className="text-xs sm:text-sm font-semibold text-brand-700 dark:text-brand-400 hover:underline"
            >
              Explorar todos os recursos na Documentação &rarr;
            </a>
          )}
        </div>
      </div>
    </section>
  );
};
