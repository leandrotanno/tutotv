# CONTRACT.md — TutoTV (Run 3: 3 Grades, Turnos/Dormir, Seletor de Canal, PIN, Painel /admin e WebSocket)

## Visão geral
Evolução completa mantendo a stack atual (`Node 22 + Fastify 5 + better-sqlite3 + migrations SQL puras` e `React 19 + Vite + Tailwind v4`, sem Drizzle/tsup). Adiciona:
- 3 grades curadas (`day`, `night`, `live`) e configurações persistidas (`settings`);
- motor de TV linear com turnos automáticos (`Dia` → `Noite` → `Dormir`, cruzando meia-noite), expiração automática do modo manual, `clock_offset_sec` (Pular), suporte a Lives 24h com quarentena de 10 min e fallback, e simulador de relógio;
- seletor de canal curado acessível na TV (`/`) durante o horário ativo (bloqueado na Tela de Dormir);
- acesso oculto de 3 s abrindo modal de PIN de 4 dígitos (scrypt + HMAC 30 dias + rate limit 5/15 min);
- painel dos pais em `/admin` (tema escuro Catppuccin Mocha, mobile-first 360px e desktop) com controle remoto em tempo real, 4 abas (`Dia`, `Noite`, `Lives 24h`, `Horários`), importador multi-link/playlist/live e redirecionamento automático de `/grade` → `/admin`;
- tempo real via WebSocket (`@fastify/websocket` em `/ws`) entre tablet e celular dos pais.

## Convenções de projeto, dependências e ambiente
- Gerenciador de pacotes: `npm` com `package-lock.json` commitado em `server/` e `web/`.
- Node alvo no container: `node:22-slim`.
- Nova dependência autorizada em `server/package.json`: `@fastify/websocket` (atualizando `server/package-lock.json`).
- Nenhuma nova dependência em `web/package.json`.
- Scripts obrigatórios mantidos: `dev`, `build`, `start`/`preview`, `test` (`vitest run`), `typecheck` (`tsc --noEmit`).
- `.env.example` na raiz documentando:
  - `YOUTUBE_API_KEY`: chave YouTube Data API v3
  - `ADMIN_PIN`: PIN inicial de 4 dígitos (usado enquanto `settings.pin_hash` for nulo)
  - `SESSION_SECRET`: segredo HMAC-SHA256 para tokens de sessão de 30 dias
  - `TZ`: fuso horário das viradas (default `America/Sao_Paulo`)
- `server/src/env.ts` carrega todas as variáveis ausentes de `.env` (verificando CWD, `server/.env`, `../.env`) sem sobrescrever variáveis já presentes em `process.env` (sem early return por `YOUTUBE_API_KEY`) e sem falhar se nenhum `.env` existir.
- Nunca expor `YOUTUBE_API_KEY`, `ADMIN_PIN`, `SESSION_SECRET` ou `pin_hash` em código, logs ou respostas HTTP/WS.

## Banco de dados e migrations (`server/migrations/`)
- Controle na tabela `schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`.
- Mantém `001_create_schedule_items.{up,down}.sql` e adiciona migration reversível `002_grids_and_settings.{up,down}.sql`:
  - **`schedule_items`** (recriada preservando dados existentes como `grid = 'day'`):
    - `id INTEGER PRIMARY KEY AUTOINCREMENT`
    - `youtube_id TEXT NOT NULL`
    - `grid TEXT NOT NULL DEFAULT 'day' CHECK (grid IN ('day', 'night', 'live'))`
    - `title TEXT NOT NULL`
    - `channel_title TEXT NOT NULL DEFAULT ''`
    - `duration_seconds INTEGER NOT NULL CHECK (is_live = 1 OR duration_seconds > 0)`
    - `thumbnail_url TEXT NOT NULL`
    - `is_live INTEGER NOT NULL DEFAULT 0`
    - `embeddable INTEGER NOT NULL DEFAULT 1`
    - `enabled INTEGER NOT NULL DEFAULT 1`
    - `position INTEGER NOT NULL`
    - `created_at TEXT NOT NULL`
    - `updated_at TEXT NOT NULL`
    - Restrição `UNIQUE(grid, youtube_id)` (duplicados na mesma grade são ignorados no importador e contados em `duplicates`; em caso de dados legados duplicados na 001 durante o `up`, manter apenas a primeira ocorrência por `position ASC, id ASC`).
    - Índice `idx_schedule_items_grid_position` em `(grid, position)`.
  - **`settings`** (linha única `id INTEGER PRIMARY KEY CHECK (id = 1)`, inicializada com a linha padrão `id = 1`):
    - `day_start TEXT NOT NULL DEFAULT '07:00'`
    - `night_start TEXT NOT NULL DEFAULT '18:30'`
    - `sleep_start TEXT NOT NULL DEFAULT '20:30'`
    - `child_name TEXT NOT NULL DEFAULT 'Augusto'`
    - `pin_hash TEXT` (`null` = usa `ADMIN_PIN` do ambiente)
    - `mode TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'day', 'night', 'live', 'sleep'))`
    - `mode_until INTEGER` (epoch ms; `null` quando `auto`)
    - `clock_offset_sec INTEGER NOT NULL DEFAULT 0`
    - `muted INTEGER NOT NULL DEFAULT 0`
    - `sleep_after_current INTEGER NOT NULL DEFAULT 0`
    - `simulated_offset_ms INTEGER` (`null` = relógio real; inteiro = deslocamento do simulador de relógio que continua correndo segundo a segundo)
    - `version INTEGER NOT NULL DEFAULT 1`
  - **`002_grids_and_settings.down.sql`**: dropa `settings` e restaura `schedule_items` no formato da `001` (removendo linhas com `duration_seconds <= 0` se houver).

## Motor linear e viradas de horário (idêntico no back-end e front-end)
1. **Relógio efetivo**: `effectiveNowMs = realNowMs + (simulatedOffsetMs ?? 0)`.
2. **Grade horária** (no fuso `TZ`, default `America/Sao_Paulo`, usando `Intl.DateTimeFormat`, suportando horários que cruzam meia-noite):
   - `day`: de `dayStart` (inclusive) até `nightStart` (exclusivo)
   - `night`: de `nightStart` (inclusive) até `sleepStart` (exclusivo)
   - `sleep`: restante
3. **Modo efetivo**: se `mode !== 'auto'` e (`modeUntil === null` ou `effectiveNowMs < modeUntil`), vale `mode`; senão vale o turno da grade horária (`scheduledMode`).
4. **Expiração automática do modo manual** (calculada em relação a `effectiveNowMs` no fuso `TZ`):
   - `day`, `night`, `live` → `modeUntil` = menor instante futuro entre os próximos `dayStart`, `nightStart` e `sleepStart`.
   - `sleep` → `modeUntil` = próximo `dayStart` futuro.
   - `auto` → `modeUntil = null`.
5. **Grade tocável (`day` ou `night`)**: filtra itens da grade com `enabled && embeddable && !isLive && durationSeconds > 0`, ordenados por `position ASC, id ASC`. Posição ancorada no epoch:
   - `epochSec = Math.floor(effectiveNowMs / 1000) + clockOffsetSec`
   - `cycleSecond = ((epochSec % totalDurationSeconds) + totalDurationSeconds) % totalDurationSeconds`
   - Retorna `{ item, index, offsetSeconds, remainingSeconds }` (ou `null` se vazia).
6. **Live (`live`)**: escolhe a primeira live (`grid === 'live' && enabled && embeddable`) cujo `liveQuarantineUntil[youtubeId]` não existe ou já expirou (`<= effectiveNowMs`); toca sem `seekTo` (`offsetSeconds = 0`). Se nenhuma estiver disponível, cai na grade gravada do horário (`night` se `scheduledMode === 'night'`, senão `day`) com `liveFallback: true`.
7. **Pular (`POST /api/control/skip`)**: soma `(remainingSeconds + 1)` ao `clock_offset_sec` (usando o status atual do tablet ou o cálculo do motor linear), incrementa `version` e faz broadcast. Retorna `409 Conflict` se o modo efetivo for `live`, `sleep` ou grade vazia.
8. **Desligar ao fim**: quando o player envia `{ type: "ended", youtubeId }` e `sleepAfterCurrent` está ativo, o servidor coloca `mode = 'sleep'` até o próximo `dayStart`, zera `sleepAfterCurrent = false`, incrementa `version` e faz broadcast. Mensagens `ended` duplicadas são inofensivas.

## Modelos JSON

### `Video`
```json
{
  "id": 1,
  "youtubeId": "dQw4w9WgXcQ",
  "grid": "day",
  "title": "Título do vídeo",
  "channelTitle": "Canal",
  "thumbnailUrl": "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
  "durationSeconds": 213,
  "isLive": false,
  "embeddable": true,
  "enabled": true,
  "position": 0,
  "createdAt": "2026-12-18T01:00:00.000Z",
  "updatedAt": "2026-12-18T01:00:00.000Z"
}
```

### `PublicState`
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
  "timezone": "America/Sao_Paulo"
}
```

### `NowPlayingStatus`
```json
{
  "youtubeId": "dQw4w9WgXcQ",
  "title": "Título do vídeo",
  "channelTitle": "Canal",
  "thumbnailUrl": "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
  "grid": "day",
  "isLive": false,
  "offsetSeconds": 42,
  "durationSeconds": 213,
  "updatedAtMs": 1734480000000
}
```

### Formato padrão de erro (`/api/*`)
```json
{
  "error": "Mensagem clara em português do Brasil."
}
```

## API REST (`server/`)

### Públicas
- `GET /health` → `200 { status: "ok", database: "ok" }` ou `503 { status: "error", database: "error" }`.
- `GET /api/state` (`Cache-Control: no-store`) → `200 { serverTimeMs, state: PublicState, videos: Video[], nowPlaying }`.
- `GET /api/now-playing` (`Cache-Control: no-store`, retrocompatível) → `200 { serverTimeMs, totalDurationSeconds, items, nowPlaying }` sobre a grade tocável efetiva atual.
- `POST /api/auth` (`{ pin: string }`):
  - Valida formato 4 dígitos (`^\d{4}$`) → senão `400`.
  - Rate limit: 5 tentativas a cada 15 min por IP (`CF-Connecting-IP` quando presente, senão `req.ip`) → excedeu `429`.
  - Valida PIN contra `settings.pin_hash` (scrypt) ou `process.env.ADMIN_PIN` (timing-safe); se nenhum estiver configurado ou `SESSION_SECRET` ausente → `503`.
  - PIN inválido → `401`.
  - PIN válido → `200 { token }` (HMAC-SHA256 válido por 30 dias).

### Protegidas (`Authorization: Bearer <token>`; ausente/inválido/expirado → `401`)
Toda mutação bem-sucedida incrementa `settings.version` e faz broadcast `{ type: "state", ... }` no WebSocket.

- `POST /api/control` (`{ mode?: "auto" | "day" | "night" | "live" | "sleep", muted?: boolean, sleepAfterCurrent?: boolean }`) → calcula `modeUntil` conforme motor linear → `200 { serverTimeMs, state, videos }` | `400`.
- `POST /api/control/skip` → soma `remainingSeconds + 1` ao `clock_offset_sec` → `200 { serverTimeMs, state, videos }` | `409`.
- `POST /api/import` (`{ text: string, grid: "day" | "night" | "live" }`):
  - Aceita 1 ou vários links separados por linha, espaço ou vírgula: `watch?v=`, `youtu.be/`, `/live/ID`, `/shorts/ID`, `/embed/ID`, `/playlist?list=` (pagina de 50 em 50 até 500 itens) e ID puro de 11 caracteres.
  - `list=RD...` (mix/rádio): ignora a lista, importa só o vídeo principal e conta em `ignoredMixes`.
  - `@canal/live` ou `channel/.../live`: recusa em `errors` com `"Link de canal /live não tem ID fixo, cole o link do vídeo da live."`.
  - Metadados via `videos.list?part=snippet,contentDetails,status` em lotes de 50; thumbnail na ordem `medium`, `high`, `default` (fallback `hqdefault.jpg`).
  - Lives (`liveBroadcastContent` = `'live'` ou `'upcoming'` ou duração `PT0S`/`P0D` marcada como live) vão para `grid = 'live'` (`movedToLive` se coladas em `day`/`night`); vídeo gravado colado em `live` vai para `grid = 'day'`.
  - Bloqueado (`status.embeddable === false` ou `status.privacyStatus === 'private'`) entra na grade com `enabled = 0, embeddable = 0` e conta em `blocked`.
  - Duplicado na mesma grade é ignorado e conta em `duplicates`.
  - IDs ausentes da resposta da API vão para `notFound` (array de IDs/strings).
  - Resposta `201`: `{ added: number, blocked: number, duplicates: number, movedToLive: number, ignoredMixes: number, errors: string[], notFound: string[], state: PublicState, videos: Video[] }`.
  - `400` para `text` vazio ou `grid` inválido; `503` sem `YOUTUBE_API_KEY`; `502` falha da YouTube API.
- `PATCH /api/videos/:id` (`{ enabled: boolean }`) → `200 { video, state, videos }` (`400` se ID inválido, payload inválido ou tentar habilitar vídeo com `embeddable === false`) | `404`.
- `PUT /api/videos/reorder` (`{ grid: "day" | "night" | "live", ids: number[] }`) → valida conjunto exato de IDs daquela grade e atualiza `position = 0..N-1` atomicamente em transação → `200 { state, videos }` | `400`.
- `DELETE /api/videos/:id` → remove e recompacta `position = 0..N-1` naquela grade atomicamente → `200 { state, videos }` | `400` | `404`.
- `PUT /api/settings` (`{ dayStart?, nightStart?, sleepStart?, childName?, simulatedTimeIso?: string | null }`):
  - Valida `HH:MM` (`00:00`..`23:59`), `childName` não vazio (`<= 60` chars), `simulatedTimeIso` ISO-8601 válida (calcula `simulated_offset_ms = Date.parse(iso) - realNowMs`) ou `null` (volta ao relógio real).
  - Resposta `200 { state, videos }` | `400`.
- `PUT /api/pin` (`{ current: string, next: string }`):
  - Rate limit 5 tentativas / 15 min por IP → `429`.
  - Valida ambos 4 dígitos (`400`), confere `current` (`401`), grava hash scrypt em `settings.pin_hash` → `200 { ok: true }`.

### Rotas `/api/*` desconhecidas e estáticos SPA
- Mantidos: `/api/*` desconhecidas → `404 { error: "Not Found" }`; estáticos de `STATIC_DIR` com fallback SPA para `index.html` (precedência para `/health`, `/api/*` e `/ws`).

## WebSocket (`/ws`)
- `GET /ws?role=player` (público) ou `GET /ws?role=admin&token=<token>`.
- Token ausente ou inválido para `role=admin` fecha a conexão com código **`4401`**.
- Ping a cada 30 s (keep-alive Cloudflare).
- **Servidor → todos** (na conexão e a cada mutação):
  ```json
  { "type": "state", "serverTimeMs": 1734480000000, "state": { /* PublicState */ }, "videos": [] }
  ```
- **Servidor → admins** (na conexão e quando status/presença do player mudar):
  ```json
  { "type": "status", "online": true, "now": null }
  ```
- **Player → servidor**:
  - `{ "type": "status", "now": NowPlayingStatus | null }` (enviado a cada 5 s)
  - `{ "type": "ended", "youtubeId": "..." }` (se `sleepAfterCurrent` ativo → muda para `sleep` até próximo `dayStart`, zera flag e faz broadcast)
  - `{ "type": "embedError", "youtubeId": "...", "code": 150 }` (códigos `100`, `101`, `150`: vídeo gravado → `embeddable = 0, enabled = 0` no banco + broadcast; live → quarentena 10 min em `liveQuarantineUntil` + broadcast).

## Testabilidade (`server/src/app.ts`)
- `AppOptions` aceita opcionalmente `now?: () => number`, `youtube?: YoutubeClient`, `youtubeFetch`, `adminPin?: string`, `sessionSecret?: string`, `timezone?: string`, permitindo testes 100% isolados sem rede nem dependência de variáveis globais.

## Front-end (`web/`)
- **Proxy Vite (`web/vite.config.ts`)**: proxy de `/health`, `/api` e `/ws` (`ws: true`) para `VITE_API_TARGET`.
- **Rotas (History API + `import.meta.env.BASE_URL`)**:
  - `/` → Tela da criança (`PlayerPage`).
  - `/admin` → Painel dos pais (`AdminPage`).
  - `/grade` → redireciona automaticamente para `/admin` (`history.replaceState`).
- **Tempo real (`web/src/lib/useRealtime.ts`)**:
  - Conecta em `/ws?role=player` ou `/ws?role=admin&token=...`, reconecta com backoff exponencial até 30 s.
  - Em fechamento `4401`, limpa token do `localStorage` e volta para a tela de login PIN.
  - No player, salva último `{ state, videos, clockOffsetMs }` em `localStorage` (`tutotv:state-cache:v1`) para continuidade offline.
- **Tela da criança (`/`)**:
  - **Nunca** exibe link/botão visível para `/admin`, nem dica de PIN padrão.
  - **Tela de Dormir (`SleepScreen`)** quando `effectiveMode === 'sleep'`: tema escuro quente, lua "respirando", estrelas piscando, `"A TutoTV foi dormir"` / `"Boa noite, {childName}"`, player pausado, Wake Lock liberado, **sem** seletor de canal.
  - **Standby** (tema Dia claro/suave ou Noite escuro/quente conforme turno) com pílula `"{Canal} · Agora: {título}"`, **seletor de canal curado** (`Auto`, `Dia`, `Noite`, `Lives 24h` — mostrando apenas canais com vídeos tocáveis) e botão único grande `"Ligar TV"`.
  - **Player fullscreen**: touch-shield, `pointer-events: none` no iframe, cortina preta de carregamento (`loading-curtain` até `PLAYING + 1s`), cortina preta no `ENDED` (`ended-curtain`), OSD translúcido colorido por canal (Dia amarelo, Noite lavanda, Ao vivo rosa, 3,5 s), controle de `muted` remoto (`mute()`/`unMute()`), Wake Lock, envio WS (`status` 5 s, `ended`, `embedError`) e **seletor discreto de canal curado** acima do touch-shield (alterna localmente entre canais curados disponíveis enquanto fora de `sleep`; comandos manuais dos pais prevalecem e atualizam a seleção).
  - **Acesso oculto (canto superior esquerdo 3 s, anel só após 1,5 s)** → abre **Modal de PIN (`PinModal`)** com teclado numérico de 4 dígitos (sem dica de PIN) → `POST /api/auth` → salva token, sai do fullscreen e navega para `/admin`.
- **Painel dos pais (`/admin`, tema Catppuccin Mocha, mobile-first 360px e desktop)**:
  - Paleta Catppuccin Mocha: base `#1e1e2e`, mantle `#181825`, crust `#11111b`, surface0 `#313244`, surface1 `#45475a`, overlay0 `#6c7086`, subtext0 `#a6adc8`, text `#cdd6f4`, mauve `#cba6f7`, green `#a6e3a1`, yellow `#f9e2af`, peach `#fab387`, red `#f38ba8`, blue `#89b4fa`.
  - Sem token (ou após 401 / WS 4401) → exibe login com teclado numérico de PIN (`PinPad`).
  - Autenticado → cabeçalho (`Tablet online/offline`, `"Abrir TV"`, `"Sair"`), **Controle Remoto** (o que está passando + barra de progresso + `"AO VIVO"` / `"live caiu"`, modos `Auto`/`Dia`/`Noite`/`Live`/`Dormir` + `"Manual até HH:MM, depois volta ao Auto"`, botões `Mudo`, `Pular`, `"Desligar ao fim"`), **4 abas** (`Dia`, `Noite`, `Lives 24h`, `Horários`) e toast discreto.
  - Abas de grade: importador multi-link/playlist com resumo detalhado (`added`, `blocked`, `duplicates`, `movedToLive`, `ignoredMixes`, `notFound`, `errors`), contagem + duração do loop, lista com thumbnail, título, canal, duração, etiqueta `"Bloqueado"` (chave desativada se `embeddable=false`), `Subir`/`Descer`, chave Ativar/Desativar e Remover com confirmação inline na página (sem `window.confirm`).
  - Aba `Horários`: campos `dayStart`, `nightStart`, `sleepStart`, `childName`, **Simulador de relógio** (definir data/hora + botão `"Voltar ao horário real"`) e **Troca de PIN** (`current` + `next`).

## Container (`Dockerfile` multi-stage na raiz)
- Mantido da Run 1 (`node:22-slim`, copiando `server/migrations` e `web/dist`).
