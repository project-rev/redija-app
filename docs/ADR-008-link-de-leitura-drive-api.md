# ADR 008 — Leitura Anônima via Google Drive API v3 e Link Público Compartilhável (RDJ-08.1)

- **Status:** Aceito
- **Data:** 2026-11-30
- **Épico Relacionado:** [RDJ-08 — Link de leitura compartilhável](https://github.com/project-rev/redija-app/issues/118)
- **Sub-issue:** RDJ-08.1 (#119) · Spike: validar a leitura anônima de arquivos pela Drive API

---

## 1. Contexto e Objetivo

No fluxo anterior de compartilhamento (`ShareModal`), apenas colaboradores com conta Google convidados por e-mail conseguiam abrir o projeto. Para mostrar o TCC, artigo ou relatório à banca, ao orientador sem conta no Redija, a colegas ou à família, o estudante precisava exportar o PDF e enviá-lo manualmente por WhatsApp ou e-mail — perdendo o controle de versão e eliminando o ponto de contato orgânico do leitor com o **RedijaApp**.

Precisamos viabilizar uma rota pública `/ler/:fileId` onde qualquer pessoa leia o PDF compilado sem login, respeitando estritamente as restrições arquiteturais do projeto:

1. **Zero banco de dados próprio**;
2. **Zero armazenamento ou tráfego de arquivos pelo servidor do Redija** (modelo _Bring Your Own Storage_ — BYOS no Google Drive do autor);
3. **Custo operacional e de infraestrutura igual a zero**;
4. **Suporte a prévia rica (Open Graph)** em mensageiros e redes sociais (WhatsApp, LinkedIn, Telegram, X/Twitter) que não executam JavaScript.

---

## 2. Prova de Conceito Validada (Cenário 1)

Validamos a publicação a partir do escopo `https://www.googleapis.com/auth/drive.file` (já utilizado pelo app, que concede controle total sobre arquivos criados pela própria aplicação no Drive do usuário) combinada com leitura anônima no navegador usando uma **Google Cloud API Key restrita por HTTP Referrer** (`VITE_GOOGLE_API_KEY`):

```ts
// 1. Publicação pelo autor autenticado (escopo drive.file):
// Cria/atualiza um arquivo PDF dedicado de leitura pública na pasta do projeto
// e aplica permissão pública somente leitura sem indexação em buscas:
await fetch(`https://www.googleapis.com/drive/v3/files/${pdfFileId}/permissions`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    role: 'reader',
    type: 'anyone',
    allowFileDiscovery: false,
  }),
});

// 2. Leitura anônima no cliente (/ler/:fileId) sem OAuth:
// a) Metadados públicos (título, autor, data de publicação e vínculo opcional com .redija):
const metaRes = await fetch(
  `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,mimeType,size,modifiedTime,description,properties&key=${apiKey}`,
);

// b) Download binário direto do Google Drive para o navegador do leitor (CORS nativo):
const pdfRes = await fetch(
  `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${apiKey}`,
);
const pdfBlob = new Blob([await pdfRes.arrayBuffer()], { type: 'application/pdf' });
const blobUrl = URL.createObjectURL(pdfBlob);
```

### Isolamento entre Rascunho e Versão Publicada

Como o `useDriveSyncOrchestrator` sincroniza automaticamente rascunhos e cópias privadas de PDF (`isRedijaPdf = 'true'`) a cada edição, a publicação cria/atualiza um artefato dedicado (`isRedijaPublicPdf = 'true'`, e opcionalmente `isRedijaPublicSnapshot = 'true'` quando o autor marca _"Permitir baixar o projeto (.redija)"_). Assim:

- Edições posteriores no editor **não alteram silenciosamente** o que a banca está lendo;
- O `ShareModal` detecta que o conteúdo mudou em relação à versão publicada (`publishedContentSignature`) e exibe _"A versão publicada está desatualizada"_ com atualização em 1 clique (`PATCH /upload/drive/v3/files/{pdfFileId}?uploadType=media`), **mantendo exatamente o mesmo link `/ler/:fileId`**;
- Metadados públicos para o leitor anônimo são gravados em `properties` (visíveis via API key em arquivos públicos, ao contrário de `appProperties`, que são privados ao cliente OAuth autenticado).

---

## 3. Cotas, Limites, Varredura de Vírus, CORS e Custos (Cenário 2)

| Dimensão                                                | Comportamento Verificado na Google Drive API v3                                                                                                                                                                                                                                                                                               | Impacto no RedijaApp                                                                                              |
| :------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| **Custo Financeiro**                                    | **US$ 0,00** — a Google Drive API v3 é integralmente gratuita (sem cobrança por chamada ou tráfego de rede).                                                                                                                                                                                                                                  | Custo de infraestrutura **zero**.                                                                                 |
| **Cota Global do Projeto GCP**                          | **12.000 requisições por minuto (QPM)** por projeto Google Cloud (~200 req/s) e **12.000 QPM por usuário/IP**.                                                                                                                                                                                                                                | Suporta milhares de leituras simultâneas por minuto sem custo.                                                    |
| **Cota por Arquivo Público**                            | Arquivos individuais com pico extremo de downloads anônimos em 24h podem receber `403 downloadQuotaExceeded` ou `429 Too Many Requests`.                                                                                                                                                                                                      | Tratado automaticamente pelo **Plano B** (Seção 4).                                                               |
| **Tamanho e Aviso de Antivírus**                        | Arquivos até **~100 MB** são baixados diretamente via `?alt=media&key=...`. Acima de ~100 MB (ou sinalizados por varredura), a Drive API sem OAuth retorna `403 cannotDownloadFile` / aviso de varredura de vírus. PDFs acadêmicos gerados pelo Typst pesam tipicamente **100 KB a 15 MB**.                                                   | PDFs normais baixam direto; arquivos > 100 MB ou com bloqueio de varredura acionam automaticamente o **Plano B**. |
| **CORS no Navegador**                                   | Os endpoints `https://www.googleapis.com/drive/v3/files/*` respondem com `Access-Control-Allow-Origin: *` para `GET` com `?key=...`, permitindo `fetch()` direto em `Blob`/`ArrayBuffer` sem proxy.                                                                                                                                           | Zero tráfego de arquivo pelo servidor do Redija.                                                                  |
| **Restrição da API Key**                                | `VITE_GOOGLE_API_KEY` restrita no Google Cloud Console por **HTTP Referrer** (`https://app.redija.com.br/*`, `https://dev.redija.com.br/*`, `http://localhost:3000/*`) e por **API** (apenas _Google Drive API_). O header `Referrer-Policy: strict-origin-when-cross-origin` já configurado no app envia a origem exata exigida pelo Google. | Impede uso da chave fora dos domínios autorizados.                                                                |
| **Revogação (`DELETE .../permissions/anyoneWithLink`)** | Assim que a permissão `anyone` é removida pelo autor, chamadas anônimas passam a receber `404 File not found` imediatamente.                                                                                                                                                                                                                  | Exibição imediata de _"Este trabalho não está mais disponível"_.                                                  |

---

## 4. Plano B — Detecção de Cota/Limites e Fallback Direto do Drive (Cenário 3)

### Como detectar

O cliente classifica a resposta da Drive API em três categorias:

1. **Indisponível / Revogado (`unavailable`):** HTTP `404` ou HTTP `403` com `reason` em `notFound`, `insufficientFilePermissions` ou `forbidden` (quando o arquivo existe mas não é público). Exibe _"Este trabalho não está mais disponível"_ e CTA para criar conta grátis.
2. **Limite / Cota / Chave ausente / Arquivo grande (`quota_or_limit_fallback`):**
   - HTTP `429` (_Too Many Requests_);
   - HTTP `403` com `reason` em `rateLimitExceeded`, `userRateLimitExceeded`, `dailyLimitExceeded`, `dailyLimitExceededUnreg`, `downloadQuotaExceeded`, `cannotDownloadFile`, `keyInvalid` ou `ipRefererBlocked`;
   - Ausência de `VITE_GOOGLE_API_KEY` configurada no ambiente de execução.
3. **Sucesso (`ok`):** HTTP `200` com bytes do PDF validados.

### Como funciona o Fallback (Plano B)

Quando `quota_or_limit_fallback` é detectado:

1. A página `/ler/:fileId` **não quebra** nem pede login: ela comuta automaticamente para o **visualizador nativo embarcado do Google Drive** (`<iframe src="https://drive.google.com/file/d/{fileId}/preview" />`), liberado via `frame-src https://drive.google.com https://docs.google.com` no CSP;
2. O botão **"Baixar PDF"** aponta diretamente para `https://drive.google.com/uc?export=download&id={fileId}` (e link auxiliar de visualização `https://drive.google.com/file/d/{fileId}/view`);
3. Se o arquivo tiver sido revogado e mesmo no fallback não estiver acessível, o leitor continua contando com a moldura e o rodapé institucional do RedijaApp.

---

## 5. Prévia nas Redes Sociais — Open Graph sem Tráfego de Arquivo (Cenário 4)

Robôs de prévia de links (`WhatsApp`, `LinkedInBot`, `Twitterbot`, `facebookexternalhit`, `TelegramBot`, `Slackbot`, `Discordbot`) **não executam JavaScript** e leem apenas o HTML inicial da requisição HTTP.

### Solução Adotada

1. **Função Serverless Leve (`api/og-ler.ts`):**
   - Recebe `GET /api/og-ler?id=:fileId`;
   - Consulta **exclusivamente os metadados JSON** (~300 bytes) na Drive API (`GET https://www.googleapis.com/drive/v3/files/{id}?fields=name,description,properties&key=${GOOGLE_API_KEY}`), **jamais baixando o PDF (`alt=media`)**;
   - Retorna HTML mínimo com tags `og:title`, `og:description`, `og:site_name`, `og:type`, `og:url`, `og:image` e `twitter:*` devidamente escapadas contra XSS, trazendo o **título do trabalho**, o **autor** (quando disponível) e a **marca do RedijaApp**, com cache na borda (`Cache-Control: public, s-maxage=300, stale-while-revalidate=3600`).
2. **Roteamento Condicional por `User-Agent` em `vercel.json`:**
   - Requisições a `/ler/:fileId` vindas de _crawlers_ de redes sociais e mensageiros são reescritas para `/api/og-ler?id=:fileId`;
   - Leitores humanos em navegadores normais continuam recebendo `index.html` diretamente da CDN estática (latência zero, sem _cold start_ serverless), e o componente `PublicReadPage` sincroniza `document.title` e `<meta property="og:*">` no cliente após carregar os metadados.
