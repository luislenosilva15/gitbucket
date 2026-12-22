# gitbucket

Extensão do Chrome (Manifest V3) que troca a interface de pull requests do **Bitbucket Cloud** por uma interface no estilo do **GitHub**.

> 🚧 **Em construção.** Funciona no dia a dia, mas ainda tem arestas e partes faltando.

A extensão roda em `https://bitbucket.org/*` e usa a API interna do Bitbucket (`/!api/2.0/...`) com a sessão do navegador: não precisa de token nem de login extra. A tela fica dentro de um Shadow DOM, então o CSS do Bitbucket não interfere nela.

## O que já funciona

### Lista de pull requests (`/<workspace>/<repo>/pull-requests`)
- Lista no estilo GitHub, com abas Open / Closed e contadores.
- Busca com qualificadores do GitHub: `is:open`, `is:closed`, `is:merged`, `is:draft`, `author:`, `author:@me`, `review-requested:@me`, `base:`, `head:` e `sort:`.
- Filtros prontos ("Your pull requests", "Everything that needs your review"...), filtros por autor e por review, e ordenação.
- Ícone de status do CI (checks) em cada linha, situação do review, rascunhos (drafts) e contagem de tasks.
- Paginação e seletor de repositório do workspace.

### Conversation (aba Overview do PR)
- Timeline com o comentário de abertura, comentários, threads inline com trecho do código, commits enviados, reviewers adicionados ou removidos, renomeações, troca de branch base, aprovações, pedidos de mudança, merge, fechamento e reabertura.
- Responder, editar, apagar, citar e copiar o link de comentários.
- Menções `@usuário` com autocomplete (membros do workspace e reviewers recomendados).
- Caixa de merge: checks de CI, situação dos reviews e das tasks, escolha da estratégia de merge e confirmação.
- Approve / Remove approval / Request changes / Remove change request, e fechar (decline) o PR.
- Anexos do PR embaixo da descrição, com player para vídeos e prévia para imagens. Vídeos tocam pelo mp4 que o Bitbucket gera.
- **Upload video**: abre o seletor de arquivos e envia o vídeo como anexo nativo do PR (Atlassian Media API + `bulk_attachments`), visível também na tela do Bitbucket. O token vem do mesmo endpoint que a página do Bitbucket usa (`media-authorization`).
- Sidebar: editar reviewers (até 15) e criar, resolver e apagar tasks.

### Commits
- Lista dos commits do PR, com a mensagem completa expansível e um botão para copiar o SHA.

### Files changed (aba Diff)
- Diff no estilo GitHub, em modo **Split** ou **Unified**. A escolha fica salva.
- Syntax highlighting (highlight.js) e destaque das palavras que mudaram em cada linha.
- Árvore de arquivos lateral, que pode ser recolhida, com navegação até o arquivo.
- Expandir o contexto em volta dos trechos alterados e carregar sob demanda os diffs grandes.
- Recolher arquivo, marcar como **Viewed** (com contador) e copiar o caminho.
- Comentários inline nas linhas do diff, com as threads existentes.
- "Review changes": comentar, aprovar ou pedir mudanças.

### Geral
- Abre automaticamente nas páginas de PR. Um botão flutuante "GitHub view" reabre a tela, e `Esc` ou "Open in Bitbucket" volta para a tela original.
- Mesmo com a tela fechada, o diff nativo do Bitbucket ganha as cores do GitHub (`src/restyle.*`).
- No popup da extensão:
  - liga ou desliga a abertura automática;
  - **Coletar dados desta página**: baixa um JSON com as respostas da API, um resumo do DOM e as chamadas de rede da página do PR. Serve para depurar e mapear o que o Bitbucket expõe.
  - **Gravar upload de anexo**: grava as requisições `fetch`/XHR da página (com tokens, cookies e headers sensíveis removidos) enquanto você usa a interface original do Bitbucket. A aba é recarregada ao começar, para pegar também as chamadas do carregamento. Ao parar, baixa um JSON com essas requisições, a descrição e os últimos comentários do PR e trechos de configuração embutidos na página. Serve para mapear endpoints internos, como o de anexos.

## Instalação (modo desenvolvedor)

1. Clone o repositório.
2. Abra `chrome://extensions` e ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione a pasta do projeto.
4. Abra um PR em `bitbucket.org`.

Não tem etapa de build: os arquivos são carregados direto.

## Estrutura

| Arquivo | Papel |
| --- | --- |
| `manifest.json` | Configuração da extensão e content scripts |
| `src/main.js` | Detecta a rota (lista, PR, aba) e abre a tela certa |
| `src/app.js` | Shell da aplicação: header, abas, toolbar, árvore e review |
| `src/api.js` | Cliente da API do Bitbucket (usa o cookie da sessão e o CSRF) |
| `src/pr-list.js` | Lista de PRs, busca e filtros |
| `src/conversation.js` | Timeline, caixa de merge e sidebar |
| `src/commits-view.js` | Aba Commits |
| `src/file-view.js` | Renderização do diff de cada arquivo |
| `src/diff-parser.js` | Parser do diff unificado |
| `src/syntax.js` | Highlighting e diff por palavra |
| `src/threads.js`, `src/comment-actions.js` | Threads e ações de comentários |
| `src/people.js` | Usuários e menções `@` |
| `src/icons.js` | Ícones no estilo Octicons |
| `src/restyle.js` / `.css` | Cores do GitHub no diff nativo do Bitbucket |
| `src/collector.js` | Coleta de dados e controle do gravador de rede |
| `src/net-recorder.js` | Gravador de `fetch`/XHR, roda no contexto da página (`world: MAIN`) |
| `popup.*` | Popup da extensão |
| `vendor/highlight.min.js` | highlight.js (veja `vendor/highlight-LICENSE`) |
