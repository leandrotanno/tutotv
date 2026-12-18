# CONTRACT.md — TutoTV (Run 5: Polimento do Player, Gruvbox Dia, Tela de Dormir e Playlists Agrupadas)

## Visão geral
Evolução sobre a Run 4 preservando integralmente a stack (`Node 22 + Fastify 5 + better-sqlite3 + migrations SQL puras` e `React 19 + Vite + Tailwind v4`, sem novas dependências), auth PIN (scrypt + HMAC 30 dias + rate limit), motor linear de 3 grades/turnos/Dormir/simulador, importador multi-link/playlist/live, WebSocket, subcaminho `/tutotv` e deploy Docker. Adiciona e refina:
- **Metadados de playlist no SQLite e YouTube** (`playlist_id`, `playlist_title` na tabela `schedule_items`, consulta a `playlists.list?part=snippet&id=...` na importação de playlists, expostos como `playlistId` e `playlistTitle` em REST e WebSocket);
- **Animação fluida de sintonia na moldura da TV** (assets estáticos `bg-room-day.png` e `bg-room-night.png` extraídos do frame 0 aberto dos GIFs, quarto e player sincronizados no mesmo elemento com `transform: scale(...)`, parando estáticos enquadrados na moldura da TV; cortina pós-`PLAYING` de ~700 ms; `videoExpanded = true` preservado para 100% Tela Cheia);
- **Remoção das pílulas de canal (`Auto | Dia | Noite`) na tela da TV** (troca de modo exclusiva do `/admin`);
- **Qualidade máxima do YouTube + bloqueio de legendas automáticas** (`iframe` lógico `1920x1080` escalado por CSS `transform: scale(...)`, chamadas defensivas `setPlaybackQualityRange` / `setPlaybackQuality` priorizando `highres`/`hd1080`, `cc_load_policy: 0` + `unloadModule('captions')`);
- **Botão redondo discreto de 3 s no canto inferior esquerdo** com anel circular SVG de progresso no contorno (presente em Standby, Player e Dormir; completar 3 s sai do fullscreen e navega direto para `/admin`, sem `PinModal` na TV; cores sincronizadas à paleta do modo ativo);
- **Paleta Gruvbox Light no modo Dia** na interface da TV (mantendo tema escuro/quente na Noite e Catppuccin Mocha no `/admin`);
- **Nova `SleepScreen` em tela cheia** exibindo `${BASE_URL}sleeping.jpeg` (`object-cover`, fundo `#050814`) sem texto HTML duplicado;
- **Playlists agrupadas com dropdown recolhível no `/admin`** preservando vídeos avulsos soltos e controles individuais.

## Variáveis de ambiente e prefixo de rotas (`server/`)
- Mantidos integralmente da Run 4 (`BASE_PATH` default `"/tutotv"`, `PORT`, `HOST`, `DB_PATH`, `STATIC_DIR`, `YOUTUBE_API_KEY`, `ADMIN_PIN`, `SESSION_SECRET`, `TZ`).

## Banco de dados (`server/migrations/`)
- Mantém `001` a `003` intactas.
- Adiciona migration reversível e idempotente `004_playlist_metadata.{up,down}.sql`:
  - `up.sql`:
    - `ALTER TABLE schedule_items ADD COLUMN playlist_id TEXT NULL;`
    - `ALTER TABLE schedule_items ADD COLUMN playlist_title TEXT NULL;`
  - `down.sql`:
    - `ALTER TABLE schedule_items DROP COLUMN playlist_title;`
    - `ALTER TABLE schedule_items DROP COLUMN playlist_id;`
  - Preserva 100% dos vídeos já existentes com `playlist_id = NULL` e `playlist_title = NULL`.

## Modelos JSON

### `Video`
Mantém todos os campos da Run 4 e acrescenta (camelCase):
```json
{
  "id": 1,
  "youtubeId": "dQw4w9WgXcQ",
  "grid": "day",
  "title": "Título do vídeo",
  "channelTitle": "Canal",
  "thumbnailUrl": "https://i.ytimg.com/vi/.../mqdefault.jpg",
  "durationSeconds": 180,
  "isLive": false,
  "embeddable": true,
  "enabled": true,
  "position": 0,
  "playlistId": "PL1234567890",
  "playlistTitle": "Desenhos do Dia",
  "createdAt": "2026-12-18T01:00:00.000Z",
  "updatedAt": "2026-12-18T01:00:00.000Z"
}
```
- Vídeos importados avulsos (ou pré-existentes antes da migration 004): `"playlistId": null, "playlistTitle": null`.
- Vídeos importados a partir de uma playlist (`list=...` não-Mix): `"playlistId": "<id>"`, `"playlistTitle": "<título retornado por playlists.list ou null>"`.

### `PublicState` e `NowPlayingStatus`
- Mantidos integralmente da Run 4.

## API HTTP, Importador YouTube e WebSocket (`server/`)
- Todas as rotas e códigos de status da Run 4 permanecem inalterados.
- **Importador (`POST ${BASE_PATH}/api/import`)**:
  - Para cada token de playlist (`youtube.com/playlist?list=...`, excluindo Mixes `RD...`):
    - Continua paginando `playlistItems.list` (até 500 vídeos).
    - Consulta também `GET https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=<playlistId>&key=<apiKey>` para obter `items[0].snippet.title` (`playlistTitle`; fallback para `null` se ausente/vazio, sem falhar a importação caso `playlistItems.list` tenha tido sucesso).
    - Grava `playlist_id` e `playlist_title` em todos os vídeos importados daquela playlist.
  - Vídeos importados avulsos permanecem com `playlist_id = NULL` e `playlist_title = NULL`.
  - A ordenação linear de reprodução permanece estritamente por `position ASC, id ASC` (sem alteração no motor linear).
- **Payloads**:
  - `GET ${BASE_PATH}/api/state`, `GET ${BASE_PATH}/api/now-playing` (`items`), `POST ${BASE_PATH}/api/import`, `POST ${BASE_PATH}/api/control`, `POST ${BASE_PATH}/api/control/skip`, `PATCH ${BASE_PATH}/api/videos/:id`, `PUT ${BASE_PATH}/api/videos/reorder`, `DELETE ${BASE_PATH}/api/videos/:id`, `PUT ${BASE_PATH}/api/settings` e WebSocket `state` passam a incluir `playlistId` e `playlistTitle` em cada item `Video`.

## Front-end (`web/`)
- **Sem novas dependências** em `web/package.json`.
- **Cenário estático do quarto e animação fluida de sintonia (`PlayerPage.tsx`, `index.css`)**:
  - Assets estáticos `web/public/bg-room-day.png` e `web/public/bg-room-night.png` (640x360, extraídos do frame 0 aberto de `bg-room-day.gif` e `bg-room-night.gif`), carregados via `${import.meta.env.BASE_URL}bg-room-day.png` e `${import.meta.env.BASE_URL}bg-room-night.png` (com `RoomFallback` CSS em caso de erro).
  - `TV_SCREEN_BOUNDS` calibrado ao frame 0 da TV CRT: `{ top: "28.6%", left: "38.9%", width: "22.2%", height: "29.7%" }`.
  - Cenário do quarto e container `tv-screen` dentro do mesmo elemento sincronizado (`data-testid="room"`), cobrindo o viewport sem faixas pretas laterais.
  - Ao clicar em **"Ligar TV"**: o Standby faz fade-out suave e o conjunto sincronizado quarto + `tv-screen` anima continuamente via CSS (`transform: scale(...)` com `transform-origin` focado na tela da TV e easing suave, respeitando `prefers-reduced-motion`) até parar **estático enquadrado na moldura da TV** (`videoExpanded = false`).
  - `videoExpanded = true` (acionado no `/admin` ou por toque se `allowTouchExpand = true`) continua expandindo o **mesmo container do player** (sem remontar/recarregar) para `fixed inset-0 w-screen h-screen rounded-none z-30`.
  - Cortina breve após `PLAYING`: `CURTAIN_AFTER_PLAYING_MS = 700` (~700 ms) para ocultar o flash inicial nativo do YouTube atrás do OSD.
- **Remoção de pílulas de canal na tela da TV**:
  - Nenhum seletor `Auto | Dia | Noite | Lives 24h` renderizado no Standby, na tela "Sem programação agora" nem no Player tocando. A troca de modo fica restrita ao `/admin`.
- **Qualidade máxima do YouTube e bloqueio de legendas (`youtubePlayer.ts`, `PlayerPage.tsx`)**:
  - `YT.Player` montado em resolução lógica alta (`1920x1080`) dentro de um wrapper dimensionado por CSS `transform: scale(...)` (via `ResizeObserver` com fallback seguro em ambientes sem layout) para preencher o `tv-screen` sem jamais reduzir `width`/`height` físicos do `iframe`.
  - Em `onReady` e `onStateChange` (`BUFFERING` / `PLAYING`), aplicar defensivamente (`try/catch`) `setPlaybackQualityRange` / `setPlaybackQuality` priorizando `highres` / `hd1080`.
  - Manter `cc_load_policy: 0` em `playerVars` e chamar silenciosamente (`try/catch`) `unloadModule('captions')` em `onApiChange` (e `onReady`).
- **Botão redondo discreto de 3 s para `/admin` (`HiddenParentHotspot.tsx`)**:
  - Visível e discreto no **canto inferior esquerdo** (`fixed bottom-3 left-3 z-50`), presente no Standby, Player tocando e Tela de Dormir, mantendo `touch-shield` ativo no restante do vídeo.
  - Suporta mouse e toque (`pointerdown`, `pointerup`, `pointerleave`, `pointercancel`, `contextmenu` bloqueado, `touch-none select-none`).
  - Ao segurar, anima uma **barra de progresso circular SVG no contorno** ao longo de `3000 ms` indicando o tempo restante.
  - Soltar/sair/cancelar antes de 3 s reseta imediatamente sem interferir no vídeo; completar 3 s sai do fullscreen (se ativo) e navega direto para `/admin` (sem `PinModal` na TV).
  - Cores do botão e do anel acompanham dinamicamente a paleta do modo ativo (`day` = Gruvbox Light; `night` / `sleep` = paleta noturna quente).
- **Paleta Gruvbox Light no modo Dia**:
  - Aplicada em Standby, `PlayerOsd`, `VideoClock` (no modo Dia) e botão redondo de 3 s + anel:
    - Fundos: `#fbf1c7` (base), `#f2e5bc` (suave), `#ebdbb2` (superfície), `#d5c4a1` (borda)
    - Textos: `#3c3836` (principal), `#504945` (secundário), `#665c54` (sutil)
    - Destaques: `#d79921` / `#b57614` (amarelo), `#d65d0e` (laranja), `#98971a` (verde), `#458588` (azul), `#cc241d` (vermelho)
  - Modo Noite mantém paleta escura/quente; `/admin` mantém Catppuccin Mocha.
- **Nova Tela de Dormir (`SleepScreen.tsx`, `PlayerPage.tsx`)**:
  - Cobre 100% da tela (`fixed inset-0 z-40 bg-[#050814]`) exibindo `<img src="${import.meta.env.BASE_URL}sleeping.jpeg" ... className="h-full w-full object-cover" />`.
  - **Não renderiza texto HTML duplicado** sobre a imagem (a arte já contém *"A TutoTV foi dormir / Boa noite, Augusto"*).
  - Mantém player pausado, Wake Lock liberado, relógio discreto opcional (se `showClock`) e botão redondo de 3 s (`z-50`) funcional por cima.
- **Playlists agrupadas no `/admin` (`GridTab.tsx`)**:
  - Vídeos avulsos (`playlistId === null`) continuam listados soltos normalmente.
  - Vídeos com o mesmo `playlistId !== null` são agrupados em um bloco recolhível (accordion/dropdown, recolhido por padrão) exibindo: título da playlist (`playlistTitle || "Playlist"`), quantidade de vídeos, duração total e seta de abrir/fechar (`aria-expanded`).
  - Ao abrir, lista os vídeos da playlist preservando todos os controles individuais (`Subir`, `Descer`, `Ativo/Inativo`, `Remover`) sem quebrar o layout em 360 px.
