# CONTRACT.md — TutoTV (Run 2: Motor Linear + Player Fullscreen + Acesso Oculto)

## Visão geral
Evolução incremental sobre as Runs 0 e 1 (PWA de TV linear estilo anos 90 com `server/` em Fastify 5 + `better-sqlite3` + migrations SQL puras e `web/` em React 19 + Vite + Tailwind v4):
- **Run 0 (mantida)**: scaffold, `GET /health`, 404 JSON em `/api/*`, estáticos SPA, PWA mínimo e `Dockerfile` multi-stage.
- **Run 1 (mantida)**: migration reversível `001_create_schedule_items`, carregamento opcional de `.env`, importação do YouTube Data API v3, endpoints `/api/schedule*` e página `/grade`.
- **Run 2 (nova)**: motor de TV linear ancorado no epoch, endpoint `GET /api/now-playing`, tela da criança em `/` (Standby `"Ligar TV"`, player fullscreen YouTube IFrame API, touch-shield, cortina preta no `ENDED`, OSD 3,5 s, ciclo de ressincronização 1 s, `visibilitychange`, Wake Lock, cache offline em `localStorage`, tratamento local de `onError`) e acesso oculto de 3 s para `/grade`.

Fora de escopo desta Run 2 (Runs 3 e 4): múltiplas grades (`Dia`/`Noite`/`Live`), WebSocket, tema Catppuccin, PIN de autenticação e mudanças no `manifest.webmanifest`.

## Convenções de projeto e scripts
- Gerenciador de pacotes: `npm` com `package-lock.json` commitado em `server/` e `web/`.
- Node alvo no container: `node:22-slim`.
- Sem novas dependências em `server/package.json` nem em `web/package.json`.

### `server/package.json`
Scripts obrigatórios: `dev`, `build`, `start`, `test` (`vitest run`), `typecheck` (`tsc --noEmit`).

### `web/package.json`
Scripts obrigatórios: `dev` (proxy `/health` e `/api`), `build` (`web/dist/`), `preview`, `test` (`vitest run`), `typecheck` (`tsc --noEmit`).

## Variáveis de ambiente (`server/`)
- `PORT`: porta HTTP (default `3000`)
- `HOST`: endereço de bind (default `0.0.0.0`)
- `DB_PATH`: caminho do arquivo SQLite (`better-sqlite3`). Default: `./data/tutotv.db`. Em testes: `:memory:`.
- `STATIC_DIR`: diretório dos estáticos compilados do front-end (default `../web/dist` relativo a `server/`).
- `YOUTUBE_API_KEY`: chave da YouTube Data API v3 (carregada de `process.env` ou `.env` via `server/src/env.ts`; nunca versionada nem registrada em logs/respostas).

## Banco de dados e migrations (`server/migrations/`)
- Sem novas migrations nesta Run 2. Mantém integralmente `schema_migrations` e `001_create_schedule_items.{up,down}.sql`:
  - `schedule_items (id, youtube_id, title, duration_seconds CHECK (> 0), thumbnail_url, position, created_at, updated_at)` com índice `idx_schedule_items_position` e permissão a `youtube_id` duplicado.

## Motor linear (regra exata — igual no back-end e no front-end)
Dada uma lista ordenada de itens com `durationSeconds > 0` e um instante `nowMs` (epoch UTC em milissegundos):
1. Se a lista estiver vazia (ou soma das durações `<= 0`), retorna `null`.
2. `totalDurationSeconds = sum(item.durationSeconds)`.
3. `epochSeconds = Math.floor(nowMs / 1000)`.
4. `cycleSecond = ((epochSeconds % totalDurationSeconds) + totalDurationSeconds) % totalDurationSeconds`.
5. Percorre os itens em ordem acumulando `elapsed`: no primeiro item onde `cycleSecond < elapsed + item.durationSeconds`:
   - `index`: índice `0..N-1` do item na lista considerada;
   - `offsetSeconds = cycleSecond - elapsed` (`0 <= offsetSeconds < item.durationSeconds`);
   - `remainingSeconds = item.durationSeconds - offsetSeconds` (`1 <= remainingSeconds <= item.durationSeconds`).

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

### `NowPlayingInfo`
```json
{
  "item": { /* ScheduleItem */ },
  "index": 0,
  "offsetSeconds": 42,
  "remainingSeconds": 171
}
```

### `NowPlayingResponse`
```json
{
  "serverTimeMs": 1734480000000,
  "totalDurationSeconds": 500,
  "items": [],
  "nowPlaying": null
}
```

### `SkippedItem` e formato padrão de erro (`/api/*`)
- Mantidos integralmente da Run 1 (`{ "error": "Mensagem em pt-BR." }`, e `"skipped"` opcional no `400` de playlist sem itens importáveis). Nunca vazar chave de API, SQL ou stack trace.

## API HTTP (`server/`)

### Mantidos intactos das Runs 0 e 1
- `GET /health` → `200 { status: "ok", database: "ok" }` ou `503 { status: "error", database: "error" }`.
- `GET /api/schedule` → `200 { items, totalDurationSeconds }`.
- `POST /api/schedule/import` → `201 { sourceType, imported, skipped, truncated, limit: 50 }` (ou `400`/`502`/`503`).
- `PUT /api/schedule/reorder` → `200 { items, totalDurationSeconds }` (ou `400`).
- `DELETE /api/schedule/:id` → `200 { items, totalDurationSeconds }` (ou `400`/`404`).
- Rotas `/api/*` desconhecidas → `404 { error: "Not Found" }`.
- Estáticos + fallback SPA em `STATIC_DIR` (com precedência para `/health` e `/api/*`).

### `GET /api/now-playing` (novo na Run 2)
Retorna a grade atual ordenada (`position ASC, id ASC`), o relógio do servidor e o vídeo/segundo exato no ar agora segundo o motor linear.
- **Headers obrigatórios**: `Content-Type: application/json; charset=utf-8` e `Cache-Control: no-store`.
- **Sucesso com itens (`200 OK`)**: `NowPlayingResponse` com `nowPlaying` preenchido (`{ item, index, offsetSeconds, remainingSeconds }`).
- **Sucesso com grade vazia (`200 OK`)**:
  ```json
  {
    "serverTimeMs": 1734480000000,
    "totalDurationSeconds": 0,
    "items": [],
    "nowPlaying": null
  }
  ```
- **Erro inesperado no banco (`500 Internal Server Error`)**: `{ "error": "Internal Server Error" }` (sem vazar stack trace ou detalhes SQLite).
- **Testabilidade**: `AppOptions` em `server/src/app.ts` aceita `now?: () => number` (default `Date.now`).

## Front-end e PWA (`web/`)
- **Sem novas dependências** em `web/package.json`.
- **PWA (`web/public/manifest.webmanifest`, `web/public/icon.svg`, `web/index.html`)**: mantido intacto nesta Run 2.
- **Roteamento leve via History API**: respeita `import.meta.env.BASE_URL` (`/` e `/grade`, + fallback para rota desconhecida).
- **Página `/grade` (preservada intacta da Run 1)**:
  - Mantém `<header>` com logo `TutoTV`, `<MainNav>` (`Ao vivo` `/` e `Grade` `/grade`) e `<SchedulePage />` sem nenhuma alteração funcional.
- **Tela da criança (`/`, novo na Run 2)**:
  - **Não exibe** `<MainNav>`, botão de "Pais", link para `/grade` nem dica do gesto oculto.
  - **Cliente HTTP (`web/src/services/nowPlaying.ts`)**:
    - Chama `GET /api/now-playing` (base `import.meta.env.VITE_API_BASE_URL ?? ""`).
    - Calcula `clockOffsetMs = serverTimeMs - Date.now()`.
    - Salva cache offline em `localStorage` (`tutotv:last-schedule:v1`) contendo `{ items, totalDurationSeconds, clockOffsetMs, savedAtMs }`.
    - Em falha de rede/API: se houver cache válido com itens no `localStorage`, retorna o cache offline para manter a TV funcionando; sem cache, lança erro.
  - **4 estados**:
    1. **Carregando**: `role="status"` (`"Sintonizando o sinal…"`).
    2. **Erro (sem cache)**: `role="alert"` + botão `"Tentar novamente"` que refaz `GET /api/now-playing`.
    3. **Vazio** (`items.length === 0` ou todos os vídeos excluídos localmente por erro): exibe `"Sem programação agora"`.
    4. **Standby → Player**:
       - **Standby** (tela cheia `min-h-screen`, estética TutoTV anos 90, mobile-first em 360px e desktop): pílula `"Agora: <título>"` atualizada pelo relógio linear + único botão grande `"Ligar TV"`.
       - Pré-carrega a YouTube IFrame Player API (`https://www.youtube.com/iframe_api`, loader injetável em `web/src/lib/youtubePlayer.ts` para testes sem rede) e monta o `YT.Player` cedo (sem vídeo) para, no clique de `"Ligar TV"`, chamar `loadVideoById({ videoId, startSeconds })` **sincronamente dentro do gesto**, além de chamar `document.documentElement.requestFullscreen?.({ navigationUI: "hide" })` e `screen.orientation?.lock?.("landscape")` com `.catch(() => {})` silencioso.
       - **Player fullscreen**: ocupa `100vw × 100vh` (`fixed inset-0 h-dvh w-screen bg-black overflow-hidden`), iframe com `pointer-events: none` e parâmetros `controls: 0, disablekb: 1, fs: 0, modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3, cc_load_policy: 0, origin: window.location.origin`.
       - **Touch-shield**: camada transparente cobrindo 100% do player (`inset-0 z-10`) absorvendo toques/cliques para impedir pausa ou clique em sugestões.
       - **Cortina preta no `ENDED` (estado `0`)**: camada preta cobrindo o player para ocultar cards de fim de vídeo do YouTube até o ciclo de 1 s detectar a virada para o próximo vídeo (sem fazer seek em loop no fim do vídeo atual).
       - **OSD translúcido (`PlayerOsd`)**: canto superior esquerdo (`pointer-events-none`), bolinha colorida + `"Ao vivo"` + título do vídeo atual; aparece ao ligar a TV e a cada troca de vídeo, sumindo após **3,5 s**.
       - **Ciclo de 1 s + `visibilitychange` + Wake Lock**:
         - A cada 1 s calcula o alvo atual (`computeLinearTarget(items, Date.now() + clockOffsetMs, excludedIds)`):
           - vídeo diferente → `loadVideoById({ videoId, startSeconds })`, remove cortina preta e exibe OSD por 3,5 s;
           - mesmo vídeo, fora da cortina de `ENDED` e `|player.getCurrentTime() - offsetSeconds| > 5` → `seekTo(offsetSeconds, true)`;
           - player pausado (`PAUSED = 2`) → `playVideo()`.
         - Em `visibilitychange` para `"visible"`: revalida `GET /api/now-playing` (mantendo estado atual se offline), ressincroniza imediatamente o player e solicita Wake Lock novamente.
         - **Wake Lock**: `navigator.wakeLock?.request("screen")` com `try/catch` silencioso ao ligar a TV; liberado ao sair/desmontar.
       - **`onError` do `YT.Player`** (códigos `100`, `101`, `150`, `2`, `5`): exclui o `youtubeId` localmente na sessão e ressincroniza imediatamente para o próximo vídeo elegível (se não restar nenhum, exibe `"Sem programação agora"`).
  - **Acesso oculto dos pais (`HiddenParentHotspot`)** — ativo em todos os estados de `/`:
    - Área invisível fixa no canto superior esquerdo (`64px × 64px`, `z-30`, acima do touch-shield).
    - Primeiros **1,5 s** segurando (`pointerdown`): nenhum indicador visual.
    - De **1,5 s a 3,0 s** segurando: anel de progresso discreto preenchendo até completar 3,0 s.
    - Soltar/cancelar (`pointerup`, `pointercancel`, `pointerleave`) antes de **3,0 s**: cancela e esconde o anel sem navegar.
    - Completar **3,0 s**: sai do fullscreen (`document.exitFullscreen?.().catch(() => {})`), libera Wake Lock e navega para `/grade`.

## Container (`Dockerfile` multi-stage na raiz)
- Mantido integralmente da Run 1 (`node:22-slim`, `web-builder`, `server-builder`, `runtime` copiando `server/migrations` e `web/dist`).
