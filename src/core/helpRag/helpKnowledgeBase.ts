// =====================================================================
// RedijaApp — Base de Conhecimento & Motor BM25 Local em PT-BR (RDJ-14.1)
// =====================================================================
// 100% client-side, custo zero, funciona inclusive offline no PWA.

import { DOCS_SECTIONS } from '@/core/docs/documentationCatalog';

export interface HelpKnowledgeChunk {
  id: string;
  sectionId: string;
  sectionLabel: string;
  badge: string;
  title: string;
  summary: string;
  bullets: string[];
  keywords: string[];
  docsSectionId: string;
}

export interface HelpSearchHit {
  chunk: HelpKnowledgeChunk;
  score: number;
  matchedTerms: string[];
}

const PT_BR_STOPWORDS = new Set([
  'a',
  'ao',
  'aos',
  'as',
  'ate',
  'com',
  'como',
  'consigo',
  'da',
  'das',
  'de',
  'do',
  'dos',
  'e',
  'ela',
  'ele',
  'em',
  'entre',
  'era',
  'essa',
  'esse',
  'esta',
  'este',
  'estou',
  'eu',
  'faco',
  'fazer',
  'foi',
  'ha',
  'isso',
  'isto',
  'ja',
  'mais',
  'mas',
  'me',
  'meu',
  'minha',
  'na',
  'nao',
  'nas',
  'no',
  'nos',
  'o',
  'onde',
  'os',
  'ou',
  'para',
  'pela',
  'pelo',
  'por',
  'posso',
  'pra',
  'qual',
  'quais',
  'quando',
  'que',
  'quero',
  'se',
  'sem',
  'ser',
  'sistema',
  'sobre',
  'tem',
  'ter',
  'um',
  'uma',
  'usar',
  'uso',
  'vai',
  'voce',
]);

const SYNONYM_MAP: Record<string, string[]> = {
  citacao: ['citar', 'referencia', 'referencias', 'bibliografia', 'abnt'],
  citar: ['citacao', 'referencia', 'bibliografia'],
  referencia: ['citacao', 'citar', 'bib', 'bibtex', 'doi', 'isbn'],
  referencias: ['citacao', 'citar', 'bib', 'bibtex', 'doi', 'isbn'],
  word: ['docx', 'exportar', 'baixar'],
  docx: ['word', 'exportar', 'baixar'],
  pdf: ['exportar', 'baixar', 'compilar', 'typst'],
  offline: ['internet', 'pwa', 'instalar', 'desconectado', 'conexao'],
  desconectado: ['offline', 'internet', 'pwa', 'conexao'],
  internet: ['offline', 'pwa', 'drive', 'sincronizar'],
  instalar: ['pwa', 'offline', 'celular', 'computador', 'app'],
  voz: ['ditar', 'ditado', 'microfone', 'audio'],
  ditar: ['voz', 'ditado', 'microfone'],
  ditado: ['voz', 'ditar', 'microfone'],
  microfone: ['voz', 'ditar', 'ditado'],
  compartilhar: ['colaboracao', 'colaborar', 'orientador', 'convidar', 'link', 'leitura'],
  colaborar: ['compartilhar', 'colaboracao', 'comentario', 'sugestao', 'tempo'],
  comentario: ['comentarios', 'revisao', 'orientador', 'sugestao'],
  comentarios: ['comentario', 'revisao', 'orientador', 'sugestao'],
  sugestao: ['sugestoes', 'revisao', 'comentario'],
  versao: ['versoes', 'historico', 'restaurar'],
  versoes: ['versao', 'historico', 'restaurar'],
  ia: ['inteligencia', 'gemini', 'openai', 'webgpu', 'reescrever', 'resumo', 'abstract'],
  gemini: ['ia', 'chave', 'byok', 'openai'],
  openai: ['ia', 'chave', 'byok', 'gemini'],
  resumo: ['abstract', 'palavras', 'chave', 'nbr'],
  abstract: ['resumo', 'ingles', 'traduzir'],
  norma: ['abnt', 'ieee', 'sbc', 'apa', 'vancouver', 'template', 'modelo'],
  normas: ['abnt', 'ieee', 'sbc', 'apa', 'vancouver', 'template', 'modelo'],
  atalho: ['atalhos', 'barra', 'comando', 'teclado'],
  atalhos: ['atalho', 'barra', 'comando', 'teclado'],
  equacao: ['matematica', 'formula', 'typst'],
  formula: ['equacao', 'matematica', 'typst'],
  imagem: ['figura', 'imagens', 'figuras', 'subfigura'],
  figura: ['imagem', 'figuras', 'subfigura'],
  drive: ['google', 'nuvem', 'backup', 'sincronizar', 'lixeira'],
  backup: ['redija', 'exportar', 'importar', 'drive'],
  jornada: ['conquistas', 'sequencia', 'streak', 'gamificacao'],
};

const OPERATIONAL_FAQ_CHUNKS: HelpKnowledgeChunk[] = [
  {
    id: 'faq-atalhos-editor',
    sectionId: 'primeiros-passos',
    sectionLabel: 'Atalhos e Comandos Rápidos',
    badge: 'FAQ · Atalhos',
    title: 'Principais atalhos do Editor (/ , @ , Ctrl+Alt+M , /ditar , /ia)',
    summary:
      'Use comandos de barra e atalhos de teclado diretamente enquanto escreve para ganhar velocidade.',
    bullets: [
      'Digite "/" no início de um parágrafo vazio para abrir o menu de blocos (títulos, figuras, tabelas, quadros, equações, citações longas, /ditar e /ia).',
      'Digite "@" em qualquer lugar do texto para buscar e inserir uma chamada de citação formatada automaticamente.',
      'Selecione um trecho de texto para abrir a barra flutuante com negrito, itálico, matemática inline, "Comentar" (Ctrl+Alt+M) e "IA" (Deixar mais acadêmico, Melhorar coesão, Resumir).',
      'Use Ctrl+Z / Ctrl+Y para desfazer e refazer — em modo colaborativo, o desfazer reverte apenas as suas próprias edições.',
    ],
    keywords: ['atalho', 'atalhos', 'barra', 'comando', 'teclado', 'ditar', 'ia', 'comentar', 'citar'],
    docsSectionId: 'primeiros-passos',
  },
  {
    id: 'faq-offline-pwa',
    sectionId: 'nuvem-colaboracao',
    sectionLabel: 'PWA & Uso sem Internet',
    badge: 'FAQ · Offline',
    title: 'O que funciona offline e o que precisa de internet no Redija?',
    summary:
      'Você pode abrir o app instalado, escrever, formatar e compilar o PDF mesmo sem conexão com a internet.',
    bullets: [
      'Funciona 100% offline: edição de blocos, citações já cadastradas, compilação de PDF (Typst WASM e fontes em cache), histórico local, busca de ajuda local e Assistente de IA no Modo Local (WebGPU) após download.',
      'Precisa de internet: sincronizar com Google Drive, compartilhar/colaborar em tempo real, buscar referências por DOI/ISBN, importar arquivos .docx/.tex pelo conversor e usar chaves na nuvem (Gemini/OpenAI).',
      'Quando a internet cai, o cabeçalho exibe o indicador "Offline" e desabilita apenas as ações de rede; ao reconectar, o Drive sincroniza automaticamente.',
    ],
    keywords: ['offline', 'internet', 'pwa', 'instalar', 'pdf', 'compilar', 'sem conexao'],
    docsSectionId: 'nuvem-colaboracao',
  },
  {
    id: 'faq-assistente-ia-privacidade',
    sectionId: 'nuvem-colaboracao',
    sectionLabel: 'Assistente de IA & Privacidade',
    badge: 'FAQ · IA',
    title: 'Como configurar o Assistente de IA (chave gratuita Gemini, OpenAI ou Modo Local)',
    summary:
      'A IA no Redija é opcional, sem custo de servidor e com chave salva apenas no seu navegador.',
    bullets: [
      'Abra o menu do seu perfil (ou Perfil Local) no canto superior direito e clique em "Configurações da Conta" para acessar a seção "Assistente de IA".',
      'No Google AI Studio você gera uma chave gratuita do Google Gemini, cola no campo mascarado, aceita o aviso de privacidade e clica em "Testar conexão".',
      'Sua chave fica isolada no IndexedDB local e nunca é incluída em arquivos .redija nem enviada ao Google Drive ou servidores do Redija.',
      'Se preferir não usar nuvem e tiver navegador compatível com WebGPU (Chrome/Edge desktop), ative o "Modo local (experimental)".',
    ],
    keywords: ['ia', 'gemini', 'openai', 'chave', 'api', 'byok', 'webgpu', 'local', 'privacidade', 'resumo', 'abstract'],
    docsSectionId: 'nuvem-colaboracao',
  },
  {
    id: 'faq-colaboracao-revisao',
    sectionId: 'nuvem-colaboracao',
    sectionLabel: 'Colaboração, Comentários e Versões',
    badge: 'FAQ · Revisão',
    title: 'Como compartilhar, comentar com o orientador e restaurar versões anteriores',
    summary:
      'Convide coautores ou orientadores como Editor ou Somente Leitura e revise o texto sem poluir o PDF final.',
    bullets: [
      'Clique em "Compartilhar" no topo do editor para gerar um Link Público de Leitura (/ler/<id>) ou convidar por e-mail Google como Editor ou Somente Leitura (/abrir?file=<id>).',
      'Selecione qualquer trecho e clique em "Comentar" (ou Ctrl+Alt+M) para abrir uma thread no painel lateral de Comentários.',
      'Ative o "Modo sugestão" na barra do editor para propor alterações que o autor pode Aceitar ou Recusar; comentários e sugestões pendentes nunca saem no PDF ou .docx.',
      'Clique em "Versões" para salvar um marco manual ou restaurar uma versão antiga sem apagar o histórico existente.',
    ],
    keywords: ['compartilhar', 'colaborar', 'orientador', 'comentario', 'sugestao', 'versao', 'versoes', 'somente leitura', 'abrir', 'ler'],
    docsSectionId: 'nuvem-colaboracao',
  },
];

export function normalizePtBrToken(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9@/+._-]/g, '')
    .replace(/^[._-]+|[._-]+$/g, '');
}

export function tokenizePtBr(text: string, expandSynonyms = false): string[] {
  const rawParts = text.split(/[\s,;()[\]{}"'“”‘’!?:]+/);
  const tokens: string[] = [];

  for (const part of rawParts) {
    const clean = normalizePtBrToken(part);
    if (!clean) continue;
    if (clean.length < 2 && clean !== '@' && clean !== '/') continue;
    if (PT_BR_STOPWORDS.has(clean)) continue;
    tokens.push(clean);
    if (expandSynonyms && SYNONYM_MAP[clean]) {
      for (const syn of SYNONYM_MAP[clean]) {
        tokens.push(syn);
      }
    }
  }

  return tokens;
}

let cachedChunks: HelpKnowledgeChunk[] | null = null;

/**
 * Constrói (e faz cache em memória) de todos os chunks da base de conhecimento:
 * todos os artigos do `DOCS_SECTIONS` + FAQ operacional.
 */
export function getHelpKnowledgeChunks(): HelpKnowledgeChunk[] {
  if (cachedChunks) return cachedChunks;

  const catalogChunks: HelpKnowledgeChunk[] = [];
  for (const section of DOCS_SECTIONS) {
    for (const article of section.articles) {
      catalogChunks.push({
        id: article.id,
        sectionId: section.id,
        sectionLabel: section.label,
        badge: article.badge,
        title: article.title,
        summary: article.summary,
        bullets: article.bullets,
        keywords: tokenizePtBr(`${section.label} ${article.badge} ${article.title}`),
        docsSectionId: section.id,
      });
    }
  }

  cachedChunks = [...OPERATIONAL_FAQ_CHUNKS, ...catalogChunks];
  return cachedChunks;
}

interface IndexedDoc {
  chunk: HelpKnowledgeChunk;
  titleFreq: Map<string, number>;
  bodyFreq: Map<string, number>;
  bodyLength: number;
}

let cachedIndex: {
  docs: IndexedDoc[];
  avgBodyLength: number;
  docFreq: Map<string, number>;
} | null = null;

function buildBm25Index() {
  if (cachedIndex) return cachedIndex;

  const chunks = getHelpKnowledgeChunks();
  const docs: IndexedDoc[] = [];
  const docFreq = new Map<string, number>();
  let totalBodyLen = 0;

  for (const chunk of chunks) {
    const titleTokens = tokenizePtBr(
      `${chunk.title} ${chunk.badge} ${chunk.sectionLabel} ${chunk.keywords.join(' ')}`,
    );
    const bodyTokens = tokenizePtBr(`${chunk.summary} ${chunk.bullets.join(' ')}`);

    const titleFreq = new Map<string, number>();
    for (const t of titleTokens) {
      titleFreq.set(t, (titleFreq.get(t) ?? 0) + 1);
    }

    const bodyFreq = new Map<string, number>();
    for (const t of bodyTokens) {
      bodyFreq.set(t, (bodyFreq.get(t) ?? 0) + 1);
    }

    const uniqueTerms = new Set([...titleFreq.keys(), ...bodyFreq.keys()]);
    for (const term of uniqueTerms) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }

    totalBodyLen += bodyTokens.length;
    docs.push({
      chunk,
      titleFreq,
      bodyFreq,
      bodyLength: Math.max(1, bodyTokens.length),
    });
  }

  cachedIndex = {
    docs,
    avgBodyLength: docs.length > 0 ? totalBodyLen / docs.length : 1,
    docFreq,
  };
  return cachedIndex;
}

/**
 * Executa busca BM25 em PT-BR 100% local sobre toda a documentação e FAQ do Redija.
 */
export function searchHelpKnowledge(query: string, topK = 4): HelpSearchHit[] {
  const baseTerms = tokenizePtBr(query, false);
  if (baseTerms.length === 0) return [];

  const expandedTerms = Array.from(new Set(tokenizePtBr(query, true)));
  const baseSet = new Set(baseTerms);
  const { docs, avgBodyLength, docFreq } = buildBm25Index();
  const N = docs.length;
  const k1 = 1.5;
  const b = 0.75;

  const scored: HelpSearchHit[] = [];

  for (const doc of docs) {
    let score = 0;
    const matched = new Set<string>();

    for (const term of expandedTerms) {
      const df = docFreq.get(term) ?? 0;
      if (df === 0) continue;

      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const tfTitle = doc.titleFreq.get(term) ?? 0;
      const tfBody = doc.bodyFreq.get(term) ?? 0;
      if (tfTitle === 0 && tfBody === 0) continue;

      // Match direto na pergunta pesa mais que sinônimo expandido
      const queryWeight = baseSet.has(term) ? 1.0 : 0.45;
      const weightedTf = tfTitle * 2.5 + tfBody;
      const norm = weightedTf + k1 * (1 - b + (b * doc.bodyLength) / avgBodyLength);
      score += queryWeight * idf * ((weightedTf * (k1 + 1)) / norm);
      matched.add(term);
    }

    if (score > 0.35) {
      scored.push({
        chunk: doc.chunk,
        score,
        matchedTerms: Array.from(matched),
      });
    }
  }

  scored.sort((aHit, bHit) => bHit.score - aHit.score);
  return scored.slice(0, topK);
}

/** Sugestões contextuais de perguntas conforme a tela e conectividade atual (RDJ-14.3). */
export function getContextualHelpSuggestions(context: {
  view: 'home' | 'editor';
  isOnline: boolean;
}): string[] {
  if (!context.isOnline) {
    return [
      'O que funciona sem internet no Redija?',
      'Como instalar o Redija como app offline?',
      'Como inserir citações ABNT com @?',
    ];
  }
  if (context.view === 'editor') {
    return [
      'Como inserir citações com @ ou referências?',
      'Quais são os atalhos do editor (/ , /ditar, /ia)?',
      'Como comentar e usar o Modo Sugestão com meu orientador?',
      'Como configurar o Assistente de IA gratuitamente?',
    ];
  }
  return [
    'Como importar um arquivo .docx ou .tex?',
    'Como salvar e sincronizar meus trabalhos no Google Drive?',
    'Como instalar o Redija no computador ou celular?',
    'Como exportar o TCC em PDF e Word (.docx)?',
  ];
}
