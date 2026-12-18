# CONTRACT.md — TutoTV (Run 4: Modo Quarto TV de Tubo, Relógio, Fix de Bordas, Subcaminho /tutotv e Deploy)

## Visão geral
Evolução sobre a Run 3 preservando integralmente a stack (`Node 22 + Fastify 5 + better-sqlite3 + migrations SQL puras` e `React 19 + Vite + Tailwind v4`, sem novas dependências), auth PIN (scrypt + HMAC 30 dias + rate limit), motor linear de 3 grades/turnos/Dormir/simulador, importador multi-link/playlist/live e WebSocket. Adiciona:
- **Modo "Quarto com TV de Tubo" ↔ Tela Cheia** (cenário 16:9 com `bg-room-day.gif` e `bg-room-night.gif` + fallback CSS, constantes `TV_SCREEN_BOUNDS`, curvatura CRT, `SleepScreen` dentro da TV apagada, transição suave para Tela Cheia sem recarregar o vídeo, botão `"Modo TV / Tela Cheia"` no Controle Remoto do `/admin` e toggle `"Permitir toque para Tela Cheia"`);
- **Remoção do seletor de canal** enquanto o vídeo está sendo exibido em Tela Cheia (mantido no Standby e no Modo Quarto fora do `sleep`);
- **Relógio discreto `HH:MM` (24h)** dentro do container do vídeo (hora efetiva no fuso `TZ`, versão suavizada no `sleep`, toggle `"Exibir relógio na tela"` no `/admin`);
- **Ajuste de formatação de textos** saindo das bordas em todos os componentes do front-end;
- **Subcaminho `/tutotv`** configurável (`BASE_PATH`), `/healthz`, PWA `fullscreen`/`landscape`, hardening do `Dockerfile` (`node:22-bookworm-slim`, `tini`, usuário `node`, `HEALTHCHECK`, `tzdata`), `docker-compose.yml` e `README.md`.

## Variáveis de ambiente e prefixo de rotas (`server/`)
- `BASE_PATH`: prefixo HTTP/WS/estáticos (default `"/tutotv"`). Normalizado sem barra final (`""` ou `"/"` = raiz). Injetável via `AppOptions.basePath` para testes.
- `PORT`: porta HTTP (default `3000`).
- `HOST`: endereço de bind (default `0.0.0.0`).
- `DB_PATH`: caminho do SQLite (default `./data/tutotv.db` local; `/data/tutotv.db` no container; `:memory:` em testes).
- `STATIC_DIR`: diretório de `web/dist` (default `../web/dist` relativo a `server/`).
- `YOUTUBE_API_KEY`, `ADMIN_PIN`, `SESSION_SECRET`, `TZ` (default `America/Sao_Paulo`).
- `.env.example` na raiz documentando `YOUTUBE_API_KEY`, `ADMIN_PIN`, `SESSION_SECRET`, `TZ=America/Sao_Paulo` e `BASE_PATH=/tutotv`.

## Banco de dados (`server/migrations/`)
- Mantém `001_create_schedule_items.{up,down}.sql` e `002_grids_and_settings.{up,down}.sql`.
- Adiciona migration reversível `003_room_and_clock_settings.{up,down}.sql`:
  - Adiciona na tabela `settings`:
    - `show_clock INTEGER NOT NULL DEFAULT 1` (exibir relógio `HH:MM` na tela)
    - `allow_touch_expand INTEGER NOT NULL DEFAULT 0` (permitir toque/botão discreto na tela para alternar Tela Cheia)
    - `video_expanded INTEGER NOT NULL DEFAULT 0` (estado atual: `0` = Modo Quarto TV de Tubo, `1` = Tela Cheia)
  - `down.sql`: reverte as 3 colunas preservando os demais dados de `settings`.

## Modelos JSON

### `Video` e `NowPlayingStatus`
- Mantidos integralmente da Run 3.

### `PublicState`
Mantém todos os 16 campos da Run 3 e acrescenta:
```json
{
  "dayStart": "07:00",
  "nightStart": "18:30",
  "sleepStart": "20:30",
  "childName": "Augusto",
  "mode": "auto",
  "effectiveMode": "day",
  "scheduledMode": "day",
  "modeUntil": null,
  "clockOffsetSec": 0,
  "muted": false,
  "sleepAfterCurrent": false,
  "simulatedOffsetMs": null,
  "liveFallback": false,
  "liveQuarantineUntil": {},
  "version": 1,
  "timezone": "America/Sao_Paulo",
  "showClock": true,
  "allowTouchExpand": false,
  "videoExpanded": false
}
```
*(Nunca expor `pin_hash`, `ADMIN_PIN`, `SESSION_SECRET` ou `YOUTUBE_API_KEY`.)*

## API HTTP e WebSocket sob `BASE_PATH` (default `/tutotv`)

### Raiz (sem prefixo)
- `GET /health` e `GET /healthz` → `200 { status: "ok", database: "ok" }` ou `503 { status: "error", database: "error" }`.
- Quando `BASE_PATH` não é vazio (ex.: `"/tutotv"`):
  - `GET /` → `302` com `Location: /tutotv/`
  - `GET /tutotv` → `302` com `Location: /tutotv/`

### Prefixadas em `${BASE_PATH}` (ex.: `/tutotv/api/*` e `/tutotv/ws`)
- **Públicas**:
  - `GET ${BASE_PATH}/api/state` (`Cache-Control: no-store`) → `200 { serverTimeMs, state: PublicState, videos: Video[], nowPlaying }`.
  - `GET ${BASE_PATH}/api/now-playing` (`Cache-Control: no-store`) → `200 { serverTimeMs, totalDurationSeconds, items, nowPlaying }`.
  - `POST ${BASE_PATH}/api/auth` (`{ pin }`) → `200 { token }` | `400` | `401` | `429` | `503`.
- **Protegidas (`Authorization: Bearer <token>`, `401` se ausente/inválido/expirado)**:
  - `POST ${BASE_PATH}/api/control`: aceita `{ mode?, muted?, sleepAfterCurrent?, videoExpanded? }` (valida `videoExpanded` como `boolean`, senão `400`), incrementa `version`, persiste em `settings` e faz broadcast WS → `200 { serverTimeMs, state, videos }`.
  - `POST ${BASE_PATH}/api/control/skip` → `200 { serverTimeMs, state, videos }` | `409`.
  - `POST ${BASE_PATH}/api/import` (`{ text, grid }`) → `201 { added, blocked, duplicates, movedToLive, ignoredMixes, errors, notFound, state, videos }` | `400` | `502` | `503`.
  - `PATCH ${BASE_PATH}/api/videos/:id` (`{ enabled }`) → `200 { video, state, videos }` | `400` | `404`.
  - `PUT ${BASE_PATH}/api/videos/reorder` (`{ grid, ids }`) → `200 { state, videos }` | `400`.
  - `DELETE ${BASE_PATH}/api/videos/:id` → `200 { state, videos }` | `400` | `404`.
  - `PUT ${BASE_PATH}/api/settings`: aceita `{ dayStart?, nightStart?, sleepStart?, childName?, simulatedTimeIso?, showClock?, allowTouchExpand? }` (valida `showClock` e `allowTouchExpand` como `boolean`, senão `400`), incrementa `version`, persiste em `settings` e faz broadcast WS → `200 { state, videos }`.
  - `PUT ${BASE_PATH}/api/pin` (`{ current, next }`) → `200 { ok: true }` | `400` | `401` | `429`.
- **WebSocket**:
  - `GET ${BASE_PATH}/ws?role=player` (público) ou `GET ${BASE_PATH}/ws?role=admin&token=<token>` (fecha com `4401` se inválido).
  - Ping a cada 30 s e mensagens `state`, `status`, `ended`, `embedError` idênticas à Run 3 (com `PublicState` incluindo `showClock`, `allowTouchExpand`, `videoExpanded`).
- **404 e Estáticos SPA**:
  - Qualquer `${BASE_PATH}/api/*` ou `/api/*` não mapeado → `404 { error: "Not Found" }`.
  - Quando `STATIC_DIR` existe: serve estáticos em `${BASE_PATH}/` (ex.: `/tutotv/manifest.webmanifest`, `/tutotv/icon.svg`, `/tutotv/bg-room-day.gif`, `/tutotv/assets/*`) e faz fallback SPA devolvendo `index.html` para GETs desconhecidos sob `${BASE_PATH}/` que não sejam API, WS nem arquivo com extensão.

## Front-end e PWA (`web/`)
- **Sem novas dependências** em `web/package.json`.
- **Subcaminho `/tutotv/`**:
  - `web/vite.config.ts`: `base: env.VITE_BASE_PATH || "/tutotv/"`, proxy de `/health`, `/healthz`, `/tutotv/api`, `/tutotv/ws` (`ws: true`), `/api` e `/ws` (`ws: true`).
  - `web/index.html`: links relativos (`manifest.webmanifest`, `icon.svg`).
  - `web/public/manifest.webmanifest`: `display: "fullscreen"`, `orientation: "landscape"`, `start_url: "/tutotv/"`, `scope: "/tutotv/"`, ícone `/tutotv/icon.svg`.
  - `web/src/services/api.ts` e `web/src/lib/useRealtime.ts`: derivam o prefixo de `VITE_API_BASE_URL` (quando definido) ou de `import.meta.env.BASE_URL` normalizado sem barra final (ex.: `/tutotv` → `/tutotv/api/state` e `ws(s)://host/tutotv/ws?role=...`).
  - Rotas internas sob `BASE_URL`: `/` (Player), `/admin` (Painel dos pais), `/grade` (redireciona com `replaceState` para `/admin`).
- **Modo "Quarto com TV de Tubo" ↔ Tela Cheia (`PlayerPage.tsx`)**:
  - Constante exportada no topo do componente: `TV_SCREEN_BOUNDS = { top: "...", left: "...", width: "...", height: "..." }` (porcentagens calibráveis pelo usuário).
  - Cenário 16:9 centralizado (`aspect-video`, `max-w-full max-h-full`) sobre fundo `#11111b`, carregando `${BASE_URL}bg-room-day.gif` (Dia) ou `${BASE_URL}bg-room-night.gif` (Noite/Dormir) com fallback visual CSS elegante de quarto + moldura CRT caso os `.gif` ainda não existam ou falhem no carregamento.
  - Container do player do YouTube posicionado absolutamente em `TV_SCREEN_BOUNDS` com `rounded-[2.5%] overflow-hidden` e overlay CSS sutil de curvatura de vidro CRT (`box-shadow: inset ...`, `pointer-events: none`).
  - Estado `isVideoExpanded` sincronizado com `state.videoExpanded` (default `false`, abrindo na TV de Tubo):
    - Quando `true`: o **mesmo container do YouTube** (sem desmontar, recarregar nem reiniciar o vídeo!) transiciona suavemente via CSS (`transition-all duration-300`) para `fixed inset-0 w-screen h-screen rounded-none z-30`.
    - `HiddenParentHotspot` (`z-50`) e `PinModal` (`z-[60]`) permanecem sempre acima da Tela Cheia.
  - **Modo `sleep`**: mensagem calma (`"A TutoTV foi dormir"` / `"Boa noite, {childName}"` + lua/estrelas) exibida **dentro** da tela da TV apagada, mantendo o quarto em clima noturno (`bg-room-night.gif` / tema noturno) ao redor (sempre no Modo Quarto).
  - **Seletor de canal curado (`ChannelPicker`)**: mantido no Standby e no Modo Quarto (fora de `sleep`), e **removido** enquanto o vídeo estiver sendo exibido em Tela Cheia (`on && isVideoExpanded`).
  - **Toggle `allowTouchExpand`**:
    - `false` (padrão): 100% travado no Touch Shield e **esconde também o botão discreto** de expandir/recolher no canto inferior direito (expansão controlada apenas pelo `/admin`).
    - `true`: exibe o botão discreto translúcido de expandir/recolher no canto inferior direito do container do vídeo e permite alternar TV de Tubo ↔ Tela Cheia tocando na área da tela.
- **Relógio discreto `HH:MM` (24h)**:
  - Dentro do container do vídeo, no canto superior direito (`pointer-events: none`, fonte monoespaçada, `bg-black/35 backdrop-blur-sm text-white/80 rounded-md px-2 py-0.5`), aparecendo no canto da tela da TV no Modo Quarto e indo automaticamente para o canto superior direito da tela em Tela Cheia.
  - Usa a **hora efetiva** (`Date.now() + clockOffsetMs + (simulatedOffsetMs ?? 0)`) no fuso `state.timezone`.
  - No modo `sleep`: permanece visível com baixa opacidade (`opacity-45`) como relógio de cabeceira.
  - Visível somente quando `state.showClock === true`.
- **Painel `/admin`**:
  - `RemoteControl.tsx`: botão `"Modo TV / Tela Cheia"` (exibindo estado claro + `aria-pressed={state.videoExpanded}`) chamando `POST ${BASE_PATH}/api/control { videoExpanded }`.
  - `SettingsTab.tsx` (aba `Horários`): toggles acessíveis (`>= 44px`) `"Exibir relógio na tela"` (`showClock`) e `"Permitir toque para Tela Cheia"` (`allowTouchExpand`) chamando `PUT ${BASE_PATH}/api/settings`.
- **Formatação de textos**: todos os componentes em `web/src/**` ajustados (`min-w-0`, `overflow-hidden`, `break-words`, `truncate`, `flex-wrap`) para nenhum texto ou rótulo sair das bordas em 360px/390px ou desktop.

## Container, Docker Compose e Documentação
- **`Dockerfile`**: multi-stage em `node:22-bookworm-slim` com `tzdata` e `tini`, rodando como usuário não-root `node`, diretório `/data` com dono `node`, `VOLUME /data`, `ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DB_PATH=/data/tutotv.db STATIC_DIR=/app/web/dist TZ=America/Sao_Paulo BASE_PATH=/tutotv`, `HEALTHCHECK` consultando `/healthz`, `ENTRYPOINT ["/usr/bin/tini", "--"]`, `CMD ["node", "server/dist/index.js"]`.
- **`docker-compose.yml`**: porta `127.0.0.1:3000:3000`, volume nomeado `tutotv-data:/data`, env obrigatórias `${YOUTUBE_API_KEY:?...}`, `${ADMIN_PIN:?...}`, `${SESSION_SECRET:?...}`, `TZ=${TZ:-America/Sao_Paulo}`, `BASE_PATH=${BASE_PATH:-/tutotv}`, `restart: unless-stopped`.
- **`README.md`**: documentação completa em pt-BR (local, Docker Compose, `.env`, onde colocar `bg-room-day.gif` e `bg-room-night.gif` + calibração de `TV_SCREEN_BOUNDS`, proxy Caddy/Nginx com WebSocket, Cloudflare Access para `/tutotv/admin*`, backup do SQLite e guia de Fixação de app no Android + Fully Kiosk).
