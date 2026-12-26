// =====================================================================
// RedijaApp — Modelo Oficial para Pôsteres Científicos e Acadêmicos (A0 / A1)
// Simpósios, Congressos, Encontros de IC e Mostras Científicas
// =====================================================================

#let fontes-serifadas = ("Tinos", "TeX Gyre Termes", "Liberation Serif", "Times New Roman")
#let fontes-sem-serifa = ("Arimo", "Liberation Sans", "Arial", "Helvetica")

#let tema-cores = (
  emerald: (
    primary: rgb("#059669"),
    header-bg: rgb("#064e3b"),
    card-header-bg: rgb("#ecfdf5"),
    card-header-text: rgb("#065f46"),
    border: rgb("#a7f3d0"),
  ),
  blue: (
    primary: rgb("#2563eb"),
    header-bg: rgb("#1e3a8a"),
    card-header-bg: rgb("#eff6ff"),
    card-header-text: rgb("#1e40af"),
    border: rgb("#bfdbfe"),
  ),
  classic_dark: (
    primary: rgb("#27272a"),
    header-bg: rgb("#09090b"),
    card-header-bg: rgb("#f4f4f5"),
    card-header-text: rgb("#18181b"),
    border: rgb("#e4e4e7"),
  ),
  clean: (
    primary: rgb("#10b981"),
    header-bg: rgb("#ffffff"),
    card-header-bg: rgb("#f8fafc"),
    card-header-text: rgb("#0f172a"),
    border: rgb("#cbd5e1"),
  ),
)

// Citação no pôster
#let citacao(referencia: none, parenteses: true, corpo) = block(
  inset: (left: 2cm),
  above: 1em,
  below: 1em,
  width: 100%,
  {
    set text(size: 0.9em, style: "italic")
    corpo
    if referencia != none {
      if parenteses [ (#referencia)] else [ #referencia]
    }
  },
)

// Figura em tamanho de banner de pôster
#let figura(
  legenda: [],
  fonte: [do autor],
  imagem: none,
  mostrar-fonte: true,
  alinhamento: center,
  posicao-legenda: auto,
) = {
  let fig = figure(
    kind: image,
    supplement: [Figura],
    caption: legenda,
    {
      align(alinhamento, if imagem == none {
        rect(
          width: 100%,
          height: 12cm,
          stroke: 1pt + luma(180),
          radius: 8pt,
          align(center + horizon, text(fill: luma(120), size: 0.9em)[Imagem / Gráfico]),
        )
      } else {
        imagem
      })
      if mostrar-fonte and fonte != none and fonte != [] {
        v(0.4em)
        align(alinhamento, text(size: 0.82em)[*Fonte:* #fonte.])
      }
    },
  )
  if posicao-legenda == "top" {
    show figure.caption: set figure.caption(position: top)
    fig
  } else if posicao-legenda == "bottom" {
    show figure.caption: set figure.caption(position: bottom)
    fig
  } else {
    fig
  }
}

// Tabela no pôster
#let tabela(
  legenda: [],
  fonte: [do autor],
  mostrar-fonte: true,
  posicao-legenda: auto,
  corpo,
) = {
  let fig = figure(
    kind: table,
    supplement: [Tabela],
    caption: legenda,
    {
      corpo
      if mostrar-fonte and fonte != none and fonte != [] {
        v(0.4em)
        text(size: 0.82em)[*Fonte:* #fonte.]
      }
    },
  )
  if posicao-legenda == "top" {
    show figure.caption: set figure.caption(position: top)
    fig
  } else if posicao-legenda == "bottom" {
    show figure.caption: set figure.caption(position: bottom)
    fig
  } else {
    fig
  }
}

// Quadro no pôster
#let quadro(
  legenda: [],
  fonte: [do autor],
  mostrar-fonte: true,
  posicao-legenda: auto,
  corpo,
) = {
  let fig = figure(
    kind: "quadro",
    supplement: [Quadro],
    caption: legenda,
    {
      corpo
      if mostrar-fonte and fonte != none and fonte != [] {
        v(0.4em)
        text(size: 0.82em)[*Fonte:* #fonte.]
      }
    },
  )
  if posicao-legenda == "top" {
    show figure.caption: set figure.caption(position: top)
    fig
  } else if posicao-legenda == "bottom" {
    show figure.caption: set figure.caption(position: bottom)
    fig
  } else {
    fig
  }
}

// Bloco de Código-Fonte / Algoritmo no pôster
#let codigo(
  legenda: none,
  fonte: none,
  prefixo: "Algoritmo",
  mostrar-fonte: true,
  numerar-linhas: false,
  corpo,
) = block(
  width: 100%,
  above: 1.2em,
  below: 1.2em,
  {
    if legenda != none {
      let titulo-codigo = if prefixo != none and prefixo != "" and prefixo != "none" {
        [#prefixo — #legenda]
      } else {
        legenda
      }
      align(center, text(size: 0.85em, weight: "bold")[#titulo-codigo])
      v(0.3em)
    }
    block(
      width: 100%,
      inset: 14pt,
      radius: 6pt,
      fill: luma(248),
      stroke: 0.8pt + luma(200),
      {
        set par(justify: false, first-line-indent: 0pt, leading: 0.55em)
        set text(size: 0.8em)
        show raw.line: it => {
          if numerar-linhas {
            grid(
              columns: (2.2em, 1fr),
              gutter: 0.6em,
              align(right, text(fill: luma(140))[#it.number]),
              it.body,
            )
          } else {
            it
          }
        }
        corpo
      },
    )
    if mostrar-fonte and fonte != none {
      v(0.3em)
      align(center, text(size: 0.82em)[*Fonte:* #fonte.])
    }
  },
)

// Lista de referências compacta para pôster (configurável)
#let referencias(
  titulo: auto,
  alinhamento: "justify",
  espacamento: 0.6em,
  numeracao: none,
  ..itens
) = {
  let heading-title = if titulo != auto { titulo } else [Referências]
  heading(level: 1, numbering: none)[#heading-title]
  set par(
    justify: alinhamento == "justify",
    first-line-indent: 0pt,
    leading: 0.5em,
  )
  set text(size: 0.75em)
  let idx = 1
  for item in itens.pos() {
    if numeracao == "bracket" {
      block(
        above: 0pt,
        below: espacamento,
        grid(
          columns: (2.2em, 1fr),
          gutter: 0.4em,
          align: (left, left),
          [[#idx]],
          [#item],
        ),
      )
    } else if numeracao == "dot" {
      block(
        above: 0pt,
        below: espacamento,
        grid(
          columns: (2.2em, 1fr),
          gutter: 0.4em,
          align: (left, left),
          [#idx.],
          [#item],
        ),
      )
    } else {
      block(above: 0pt, below: espacamento, item)
    }
    idx = idx + 1
  }
}

// =====================================================================
// Função Principal do Modelo Pôster Acadêmico A0 / A1
// =====================================================================
#let academic-poster(
  titulo: "",
  subtitulo: none,
  autor: "",
  instituicao: "",
  curso: "",
  local: "",
  ano: "",
  logo: none,
  fonte: "sans",
  tamanho-fonte: 22pt,
  justificar-corpo: true,
  idioma: "pt",
  regiao: auto,
  numeracao-secoes: "none",
  dimensoes: "a0",
  orientacao: "portrait",
  colunas: 3,
  tema: "emerald",
  cor-primaria: none,
  body,
) = {
  set document(title: titulo, author: autor)

  let familia-fonte = if type(fonte) == array {
    fonte
  } else if fonte == "serif" {
    fontes-serifadas
  } else if fonte == "sans" {
    fontes-sem-serifa
  } else {
    (fonte, ..fontes-sem-serifa)
  }
  let base-colors = tema-cores.at(tema, default: tema-cores.emerald)
  let colors = if cor-primaria != none {
    (
      primary: cor-primaria,
      header-bg: if tema == "clean" { rgb("#ffffff") } else { cor-primaria.darken(35%) },
      card-header-bg: cor-primaria.lighten(88%),
      card-header-text: cor-primaria.darken(30%),
      border: cor-primaria.lighten(60%),
    )
  } else {
    base-colors
  }

  let is-clean = tema == "clean"
  let header-text-color = if is-clean { rgb("#0f172a") } else { rgb("#ffffff") }
  let papel-typst = if dimensoes == "letter" { "us-letter" } else { dimensoes }
  let resolved-regiao = if regiao != auto {
    regiao
  } else if idioma == "en" {
    "US"
  } else if idioma == "es" {
    "ES"
  } else {
    "BR"
  }
  let num-secoes = if numeracao-secoes == "none" or numeracao-secoes == none { none } else { numeracao-secoes }

  // Tamanho do Pôster (A0: 84.1cm x 118.9cm)
  set page(
    paper: papel-typst,
    flipped: (orientacao == "landscape"),
    margin: (
      top: 2.5cm,
      bottom: 2.5cm,
      left: 2.5cm,
      right: 2.5cm,
    ),
    fill: rgb("#fcfcfc"),
  )

  set text(
    font: familia-fonte,
    size: tamanho-fonte,
    lang: idioma,
    region: resolved-regiao,
  )

  set par(
    leading: 0.65em,
    justify: justificar-corpo,
  )

  set heading(numbering: num-secoes)

  // Formatação de títulos como caixas visuais de seção (Cards)
  show heading.where(level: 1): it => block(
    width: 100%,
    stroke: 1.5pt + colors.primary,
    radius: 12pt,
    fill: colors.card-header-bg,
    inset: (x: 1.2cm, y: 0.8cm),
    above: 1.6cm,
    below: 0.8cm,
    [
      #set text(size: 1.27em, weight: "bold", fill: colors.card-header-text)
      #if it.numbering != none [#numbering(it.numbering, ..counter(heading).at(it.location())) ]#it.body
    ]
  )

  show heading.where(level: 2): it => block(
    above: 1.2cm,
    below: 0.5cm,
    [
      #set text(size: 1.09em, weight: "bold", fill: colors.primary)
      #if it.numbering != none [#numbering(it.numbering, ..counter(heading).at(it.location())) ]#it.body
    ]
  )

  // --- BANNER SUPERIOR INSTITUCIONAL ---
  block(
    width: 100%,
    fill: colors.header-bg,
    radius: 16pt,
    inset: (x: 3cm, y: 2.2cm),
    below: 2cm,
    stroke: if is-clean { 1.5pt + colors.border } else { none },
    [
      #grid(
        columns: if logo != none { (14cm, 1fr) } else { (1fr,) },
        gutter: 2.5cm,
        align: horizon + center,
        if logo != none [
          #align(center + horizon)[#logo]
        ],
        [
          #set text(fill: header-text-color)
          #text(size: 2.36em, weight: "bold")[#titulo]
          #if subtitulo != none [
            \ #v(0.6cm) #text(size: 1.45em, weight: "medium", fill: header-text-color.lighten(20%))[#subtitulo]
          ]
          #v(1cm)
          #text(size: 1.18em, weight: "bold")[#autor] \
          #v(0.3cm)
          #text(size: 0.91em, fill: header-text-color.lighten(15%))[
            #if curso != "" [#curso | ]
            #if instituicao != "" [#instituicao]
            #if local != "" [ — #local]
          ]
        ]
      )
    ]
  )

  // --- GRID DE COLUNAS DO PÔSTER ---
  if colunas > 1 {
    columns(colunas, gutter: 2cm)[#body]
  } else {
    body
  }
}
