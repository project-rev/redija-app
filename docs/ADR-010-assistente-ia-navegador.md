# ADR-010: Assistente de Escrita Acadêmica com IA no Navegador (BYOK e Modo Local WebGPU)

- **Status:** Aceito
- **Épico:** `[RDJ-10]` Assistente de escrita acadêmica com IA (chave própria ou local) — `#131` / `#132`
- **Princípio Arquitetural:** *Privacy by Design* e zero backend pago/armazenamento de chaves ou textos de usuários nos servidores do RedijaApp.

---

## 1. Contexto e Decisão

O RedijaApp precisa oferecer auxílio de escrita acadêmica em português (reescrita de trecho selecionado, sugestão de resumo/palavras-chave e tradução para *abstract* em inglês) **sem** exigir servidor intermediário, sem cobrar assinatura e sem violar a política de privacidade (zero banco de dados de documentos ou segredos do usuário).

Decidimos suportar dois caminhos complementares executados 100% a partir do navegador:

1. **BYOK (*Bring Your Own Key*) — Chamada direta do navegador para Google Gemini ou OpenAI.**
2. **Modo Local (Experimental) — Execução offline no navegador via WebGPU / WebLLM.**

---

## 2. Avaliação dos Provedores BYOK no Navegador

| Critério | Google Gemini API (`generativelanguage.googleapis.com`) | OpenAI API (`api.openai.com`) |
|---|---|---|
| **CORS a partir do navegador** | Suportado nativamente em requisições `fetch` com header `x-goog-api-key` ou query/body padrão REST v1beta. | Suportado em requisições `fetch` com `Authorization: Bearer <key>` (a OpenAI permite uso client-side quando a chave pertence ao próprio usuário final, como em ferramentas BYOK locais). |
| **Termos de Serviço (ToS)** | Permite uso individual BYOK; o usuário é titular da chave e responsável pelo uso de sua cota no Google AI Studio. | Permite uso BYOK onde o usuário insere sua própria chave e ela nunca é compartilhada com terceiros nem embutida no bundle. |
| **Camada Gratuita (Free Tier)** | **Sim** (Google AI Studio oferece nível gratuito generoso para modelos Flash como `gemini-2.5-flash` / `gemini-2.0-flash`, ideal para estudantes). | Não há free tier recorrente (créditos pré-pagos a partir de USD 5). |
| **Limites e Retenção** | Rate limits por minuto (RPM) e cota diária no plano gratuito; no nível gratuito do AI Studio, prompts podem ser usados pelo Google para aprimoramento de modelos (avisar claramente o usuário). | Cobrança por token; dados enviados via API não são usados para treinamento por padrão pela OpenAI. |
| **Segurança da Chave** | Armazenada **exclusivamente** no IndexedDB local do navegador (`redija_ai_local_settings`), mascarada na UI, **nunca** exportada no `.redija`, **nunca** enviada ao Google Drive e **nunca** enviada a servidores do RedijaApp. | Mesma garantia de isolamento total em IndexedDB local. |

---

## 3. Avaliação de Modelos Locais (WebGPU / WebLLM) em PT-BR

| Aspecto | Avaliação |
|---|---|
| **Tecnologia** | WebGPU (`navigator.gpu`) + armazenamento em Cache Storage do navegador (`caches`), compatível com arquitetura WebLLM/MLC. |
| **Modelos adequados em PT-BR** | Modelos compactos quantizados em 4 bits (`Q4_K_M` / `q4f16`), como `Qwen2.5-1.5B-Instruct-q4f16_1-MLC` (~950 MB) ou `Llama-3.2-1B-Instruct-q4f16_1-MLC` (~850 MB), que oferecem boa fluência em português acadêmico com consumo razoável de VRAM (≥ 4 GB). |
| **Navegadores compatíveis** | Chrome / Edge ≥ 113 (desktop) com GPU habilitada; Safari 18+ (parcial/experimental); Firefox Nightly. Em navegadores sem `navigator.gpu`, o botão **Modo local (experimental)** permanece desabilitado com explicação clara. |
| **Experiência de download e privacidade** | Exige confirmação explícita informando o tamanho (~950 MB), exibe barra de progresso, funciona 100% offline após o download (zero bytes enviados à internet) e oferece o botão **Remover modelo local** para liberar o Cache Storage imediatamente. |

---

## 4. Integridade Acadêmica e Escopo do Assistente

O assistente atua estritamente como **revisor e editor de apoio**, nunca como gerador de trabalhos inteiros:
- Limite rígido de **3.000 caracteres** por trecho selecionado na reescrita.
- **Não existe** ação de "gerar capítulo inteiro" ou "escrever TCC completo".
- Toda alteração exige revisão humana em modal de comparação lado a lado com destaque de diferenças (**Aceitar** com suporte a `Ctrl+Z` / **Recusar**).
- Verificação automática de integridade estrutural: se uma sugestão remover citações (`<cite>`) ou equações inline (`data-inline-math`), exibimos o alerta explícito *"Esta sugestão removeu citações ou equações"*.
- No primeiro uso, exibimos um aviso lembrando o estudante de revisar criticamente o texto e respeitar as normas de integridade acadêmica da sua instituição.

---

## 5. Rascunho do Aviso de Privacidade (Exibido Antes de Ativar)

> **Aviso de Privacidade do Assistente de IA**
>
> - **Modo chave própria (Google Gemini ou OpenAI):** apenas o trecho selecionado (ou o texto necessário para sugerir o resumo/abstract) é enviado diretamente do seu navegador para a API do provedor escolhido, usando a sua chave pessoal. O RedijaApp **não** intercepta, não registra e não armazena seus textos nem sua chave em nenhum servidor.
> - **Armazenamento da chave:** sua chave fica salva apenas neste navegador (IndexedDB local) e nunca é incluída em arquivos `.redija` nem enviada ao Google Drive.
> - **Modo local (experimental):** após o download do modelo para o cache do navegador, todo o processamento ocorre localmente no seu dispositivo, inclusive sem internet.
