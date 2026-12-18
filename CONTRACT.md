# CONTRACT.md — TutoTV (Run 1: Importação do YouTube + Gestão de Grade)

## Visão geral
Evolução do scaffold da Run 0 (PWA de TV linear estilo anos 90) adicionando:
- persistência da grade de programação em SQLite com migration reversível;
- importação de vídeo único e playlist (até 50 itens) via YouTube Data API v3;
- endpoints REST de listagem, importação, reordenação atômica e remoção da grade;
- navegação principal leve via History API (`/` e `/grade`) e tela mobile-first de gestão da grade.

Mantêm-se integralmente as convenções da Run 0 (`npm`, `node:22-slim`, scripts de `server/package.json` e `web/package.json`, `GET /health`, `404` JSON em `/api/*` desconhecidas, estáticos/fallback SPA e PWA mínimo).

## Convenções de projeto e scripts
- Gerenciador de pacotes: `npm` com `package-lock.json` commitado em `server/` e `web/`.
- Node alvo no container: `node:22-slim`.

### `server/package.json`
Scripts obrigatórios:
- `dev`: sobe servidor em desenvolvimento (watch)
- `build`: compila TypeScript para `server/dist/` (entrypoint `server/dist/index.js`)
- `start`: executa `node dist/index.js`
- `test`: executa Vitest em modo não-interativo (`vitest run`)
- `typecheck`: executa `tsc --noEmit`

### `web/package.json`
Scripts obrigatórios:
- `dev`: executa `vite` com proxy de `/health` e `/api` para `VITE_API_TARGET` (default `http://127.0.0.1:3000`)
- `build`: executa `vite build` gerando artefatos estáticos em `web/dist/`
- `preview`: executa `vite preview`
- `test`: executa Vitest em modo não-interativo (`vitest run`)
- `typecheck`: executa `tsc --noEmit`

## Variáveis de ambiente (`server/`)
- `PORT`: porta HTTP (default `3000`)
- `HOST`: endereço de bind (default `0.0.0.0`)
- `DB_PATH`: caminho do arquivo SQLite (`better-sqlite3`). Default em runtime: `./data/tutotv.db` (criando diretório pai se não existir). Em testes: `:memory:`.
- `STATIC_DIR`: diretório dos estáticos compilados do front-end. Default: caminho resolvido para `../web/dist` relativo à pasta `server/`. Se o diretório não existir, o servidor inicia normalmente sem montar estáticos.
- `YOUTUBE_API_KEY`: chave da YouTube Data API v3 (nunca versionada nem registrada em código, logs ou respostas).
  - Carregamento: `server/` lê primeiro `process.env.YOUTUBE_API_KEY`. Se não estiver definida no ambiente do processo, carrega variáveis de `.env` (sem sobrescrever variáveis já existentes em `process.env`), verificando nesta ordem: `.env` no diretório atual (`process.cwd()`), `server/.env` e `.env` na raiz do repositório (`../.env` relativo a `server/`). Se nenhum arquivo `.env` existir, o servidor sobe normalmente.
  - Se `YOUTUBE_API_KEY` estiver ausente ao chamar `POST /api/schedule/import`, responder `503 Service Unavailable`.

## Banco de dados e migrations (`server/migrations/`)
- Controle de migrations na tabela `schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`.
- Migration reversível `001_create_schedule_items`:
  - `server/migrations/001_create_schedule_items.up.sql`
  - `server/migrations/001_create_schedule_items.down.sql`
- Executada automaticamente de forma idempotente na inicialização do app/banco (`migrateUp(db)`), com `migrateDown(db)` exportado para reversão e testes.
- Tabela `schedule_items`:
  - `id INTEGER PRIMARY KEY AUTOINCREMENT`
  - `youtube_id TEXT NOT NULL` (permite duplicados — **sem** restrição `UNIQUE`)
  - `title TEXT NOT NULL`
  - `duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0)`
  - `thumbnail_url TEXT NOT NULL`
  - `position INTEGER NOT NULL` (inteiro baseado em 0: `0, 1, 2, ...`, mantido contíguo após inserções, reordenações e remoções)
  - `created_at TEXT NOT NULL` (ISO-8601 UTC)
  - `updated_at TEXT NOT NULL` (ISO-8601 UTC)
- Índice: `idx_schedule_items_position` em `schedule_items(position)`.

## Modelos JSON da API

### `ScheduleItem`
```json
{
  "id": 1,
  "youtubeId": "dQw4w9WgXcQ",
  "title": "Título do vídeo",
  "durationSeconds": 213,
  "thumbnailUrl": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  "position": 0,
  "createdAt": "2026-12-18T01:00:00.000Z",
  "updatedAt": "2026-12-18T01:00:00.000Z"
}
```

### `ScheduleResponse`
```json
{
  "items": [],
  "totalDurationSeconds": 0
}
```

### `SkippedItem`
```json
{
  "youtubeId": "abc12345678",
  "title": "Título indisponível",
  "reason": "not_embeddable",
  "message": "Este vídeo tem incorporação desativada pelo criador e não pode ser exibido na TutoTV."
}
```
Valores válidos de `reason`: `"not_embeddable" | "not_found" | "live_or_no_duration"`.

### Formato padrão de erro (`/api/*`)
```json
{
  "error": "Mensagem clara em português do Brasil."
}
```
Em `400` de importação de playlist onde nenhum vídeo pôde ser importado, a resposta inclui também `"skipped": SkippedItem[]`. Nunca vazar chave de API, SQL ou stack trace.

## API HTTP (`server/`)

### `GET /health` (mantido da Run 0)
Verifica saúde do servidor e executa consulta simples no SQLite (`SELECT 1`).
- **Sucesso**: `200 OK`, `{ "status": "ok", "database": "ok" }`.
- **Falha no banco**: `503 Service Unavailable`, `{ "status": "error", "database": "error" }`.

### Rotas `/api/*` desconhecidas (mantido da Run 0)
- Qualquer requisição para `/api/*` não mapeada retorna `404 Not Found` em JSON: `{ "error": "Not Found" }`.

### Estáticos e fallback SPA (`web/dist/`, mantido da Run 0)
Quando `STATIC_DIR` existir no disco:
- Serve arquivos estáticos de `STATIC_DIR` na raiz `/`.
- Para requisições `GET` sem correspondência de arquivo estático cujo caminho NÃO comece com `/api/` e NÃO seja `/health` (e não seja arquivo com extensão ausente), retorna `index.html`.
- `GET /health` e `/api/*` têm sempre precedência sobre estáticos/SPA.

### `GET /api/schedule`
Lista todos os itens da grade ordenados por `position ASC, id ASC`.
- **Sucesso**: `200 OK` com `ScheduleResponse` (`{ items, totalDurationSeconds }`).
- Grade vazia retorna `200 OK` com `{ "items": [], "totalDurationSeconds": 0 }`.

### `POST /api/schedule/import`
Importa um vídeo único ou uma playlist do YouTube e adiciona os itens válidos ao final da grade, preservando a ordem original. Permite `youtube_id` duplicado (cada entrada ganha um `id` próprio).

- **Request body (JSON)**:
  ```json
  {
    "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  }
  ```
- **Validação de URL**:
  - `url` obrigatório, string não vazia após `trim()`, tamanho máximo 2048 caracteres; caso contrário `400 { "error": "Informe um link válido do YouTube." }`.
  - Hosts permitidos: `youtube.com`, `www.youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`.
  - **Regra de classificação**:
    - Playlist: caminho `/playlist` com query `list=<id>`, ou qualquer URL do YouTube com query `list=<id>` **sem** `v`.
    - Vídeo único: `/watch?v=<id>` (mesmo se houver `list`), `youtu.be/<id>`, `/shorts/<id>`, `/embed/<id>`.
    - Qualquer outro formato → `400 { "error": "Link do YouTube inválido. Use o link de um vídeo ou de uma playlist (/playlist?list=...)." }`.
- **Regras da YouTube Data API v3**:
  - Limite fixo por importação de playlist: **50 vídeos** (1 página de `playlistItems.list?part=contentDetails,snippet&maxResults=50`). Se `nextPageToken` vier preenchido, marcar `truncated: true`.
  - Metadados obtidos via `videos.list?part=snippet,contentDetails,status&id=...`.
  - Duração parseada de ISO-8601 (`contentDetails.duration`, ex.: `PT4M13S`, `PT1H2M3S`).
  - Thumbnail: primeira disponível em `snippet.thumbnails` na ordem `high`, `medium`, `default`, `standard`, `maxres` (fallback `https://i.ytimg.com/vi/<youtubeId>/hqdefault.jpg`).
  - Critérios de rejeição por vídeo:
    1. Ausente/privado/removido → `reason: "not_found"`.
    2. `status.embeddable === false` → `reason: "not_embeddable"`.
    3. Duração ausente, `<= 0` (`PT0S`) ou transmissão ao vivo (`snippet.liveBroadcastContent !== "none"` sem duração finita positiva) → `reason: "live_or_no_duration"`, mensagem `"Vídeos ao vivo ou sem duração definida não são suportados na grade."`.
- **Respostas**:
  - **Sucesso (`201 Created`)**:
    ```json
    {
      "sourceType": "video",
      "imported": [],
      "skipped": [],
      "truncated": false,
      "limit": 50
    }
    ```
    (`sourceType` é `"video"` ou `"playlist"`.)
  - **Vídeo único inválido/rejeitado (`400 Bad Request`)**:
    - Não encontrado/privado: `{ "error": "Vídeo não encontrado, privado ou removido." }`
    - `embeddable === false`: `{ "error": "Este vídeo tem incorporação desativada pelo criador e não pode ser exibido na TutoTV." }`
    - Ao vivo / `PT0S`: `{ "error": "Vídeos ao vivo ou sem duração definida não são suportados na grade." }`
  - **Playlist não encontrada/privada (`400 Bad Request`)**:
    - `{ "error": "Playlist não encontrada ou privada." }`
  - **Playlist sem nenhum vídeo importável (`400 Bad Request`)**:
    - `{ "error": "Nenhum vídeo da playlist pôde ser importado.", "skipped": [ ... ] }`
  - **`YOUTUBE_API_KEY` ausente (`503 Service Unavailable`)**:
    - `{ "error": "Chave da API do YouTube (YOUTUBE_API_KEY) não configurada no servidor." }`
  - **Falha de rede, cota ou erro inesperado da API do YouTube (`502 Bad Gateway`)**:
    - `{ "error": "Não foi possível consultar o YouTube no momento. Tente novamente em instantes." }`
- **Testabilidade**: `buildApp(options)` aceita cliente/fetcher do YouTube injetável opcionalmente para que testes automatizados rodem sem rede nem cota real.

### `PUT /api/schedule/reorder`
Atualiza a ordem completa da grade de forma atômica em transação SQLite (`position` renumerada para `0..N-1`).
- **Request body (JSON)**:
  ```json
  {
    "ids": [3, 1, 2]
  }
  ```
- **Validação**:
  - `ids` deve ser um array de inteiros positivos sem duplicados e conter **exatamente** todos os IDs existentes atualmente na grade.
  - Violação → `400 Bad Request` `{ "error": "A lista de IDs deve conter todos os itens atuais da grade sem repetições." }`.
- **Sucesso**: `200 OK` com `ScheduleResponse` na nova ordem.

### `DELETE /api/schedule/:id`
Remove o item informado e recompacta `position` (`0..N-1`) atomicamente em transação SQLite.
- **Validação**:
  - `:id` deve ser inteiro positivo; caso contrário `400 Bad Request` `{ "error": "ID do item inválido." }`.
  - Item inexistente → `404 Not Found` `{ "error": "Item não encontrado na grade." }`.
- **Sucesso**: `200 OK` com `ScheduleResponse` atualizado.

## Front-end e PWA (`web/`)
- Stack: React + Vite + Tailwind CSS v4 (`@tailwindcss/vite`) + TypeScript + Vitest + Testing Library (`jsdom`).
- **Sem novas dependências** em `web/package.json`.
- PWA mínimo e tela inicial de `/health` mantidos da Run 0.
- **Roteamento leve via History API**:
  - Respeita `import.meta.env.BASE_URL` ao montar `href`, comparar `window.location.pathname` e chamar `window.history.pushState`, escutando `popstate`.
  - Rotas:
    - `/` → **Ao vivo** (mantém a tela inicial atual com `SignalStatus` + `ChannelGrid`).
    - `/grade` → **Grade** (página de gestão da grade).
    - Rota desconhecida → exibe fallback amigável com link para `/` ou redireciona para `/`.
- **Navegação principal** (no `<header>`):
  - `<nav aria-label="Navegação principal">` com dois links `<a>` reais (`Ao vivo` e `Grade`), `aria-current="page"` no destino ativo, alvos >= 44px de altura.
- **Página `/grade` (mobile-first, pt-BR, estética TV anos 90)**:
  - **Formulário de importação**:
    - Campo com `<label>` explícito (`"Link do vídeo ou playlist do YouTube"`), texto de apoio informando vídeo único ou `/playlist?list=...` (limite de 50 vídeos) e botão `"Importar"` com estado de carregamento (`"Importando…"`).
    - Em erro: exibe `role="alert"` com a mensagem da API **sem apagar** o link digitado.
    - Em sucesso: limpa o campo, atualiza a lista e exibe feedback (`role="status"`) com total importado, aviso de truncamento quando `truncated === true` e lista resumida de `skipped` se houver.
  - **Lista da grade (4 estados)**:
    1. **Carregando**: `role="status"` / `aria-live="polite"` durante `GET /api/schedule`.
    2. **Vazio**: mensagem clara orientando a importar o primeiro vídeo/playlist.
    3. **Erro**: `role="alert"` + botão `"Tentar novamente"` que refaz `GET /api/schedule`.
    4. **Sucesso**: resumo com quantidade de vídeos e duração total formatada + `<ol>` com cada item exibindo posição (`#1`, `#2`, ...), thumbnail (`alt` descritivo, proporção 16:9), título completo, duração formatada (`MM:SS` ou `H:MM:SS`) e botões acessíveis (>= 44px) **Subir**, **Descer** e **Remover**.
  - **Reordenação**: Subir desabilitado no 1º item, Descer desabilitado no último; envia `PUT /api/schedule/reorder` com todos os IDs na nova ordem e atualiza com a resposta do servidor.
  - **Remoção**: imediata ao clicar (sem `window.confirm`), com estado de carregamento no botão, feedback visual de conclusão (`role="status"`) e erro em `role="alert"` preservando a lista se falhar.
- **Cliente HTTP (`web/src/services/schedule.ts`)**: usa `import.meta.env.VITE_API_BASE_URL ?? ""` consumindo exatamente os endpoints de `/api/schedule` (sem dados fake em produção; mocks apenas nos testes).

## Container (`Dockerfile` multi-stage na raiz)
- Mantém o build multi-stage da Run 0 (`web-builder`, `server-builder`, `runtime`) e adiciona no estágio `runtime`:
  `COPY --from=server-builder /app/server/migrations ./server/migrations`
  para disponibilizar as migrations SQL em `/app/server/migrations`.
