# TutoTV

TV linear para crianças: uma grade de vídeos do YouTube (Dia, Noite e Lives) que toca sozinha conforme o horário, com Modo Dormir, painel dos pais em `/admin` protegido por PIN e tempo real via WebSocket. O player exibe o vídeo dentro de uma "TV de tubo" em um quarto, ou em Tela Cheia.

Stack: Node 22 + Fastify 5 + SQLite (better-sqlite3) no servidor; React 19 + Vite + Tailwind v4 no front-end.

Por padrão tudo vive sob o subcaminho `/tutotv`:

| O quê | URL |
| --- | --- |
| Player (TV) | `/tutotv/` |
| Painel dos pais | `/tutotv/admin` |
| API REST | `/tutotv/api/*` |
| WebSocket | `/tutotv/ws` |
| Saúde (sempre na raiz) | `/healthz` e `/health` |

`GET /` e `GET /tutotv` redirecionam (302) para `/tutotv/`.

## Variáveis de ambiente (`.env`)

Copie `.env.example` para `.env` na raiz e preencha:

| Variável | Descrição | Padrão |
| --- | --- | --- |
| `YOUTUBE_API_KEY` | Chave da YouTube Data API v3 (importador de vídeos, playlists e lives). | — |
| `ADMIN_PIN` | PIN inicial de 4 dígitos. Vale até o PIN ser trocado pelo painel. | — |
| `SESSION_SECRET` | Segredo HMAC dos tokens de sessão (30 dias). Use um valor longo e aleatório, por exemplo `openssl rand -hex 32`. | — |
| `TZ` | Fuso das viradas Dia/Noite/Dormir e do relógio. | `America/Sao_Paulo` |
| `BASE_PATH` | Subcaminho de rotas, WebSocket e estáticos. Vazio ou `/` = raiz. | `/tutotv` |
| `PORT` / `HOST` | Porta e endereço de bind do servidor. | `3000` / `0.0.0.0` |
| `DB_PATH` | Arquivo SQLite. | `./data/tutotv.db` (`/data/tutotv.db` no container) |
| `STATIC_DIR` | Pasta do `web/dist`. | `../web/dist` |

Nunca commite o `.env`.

## Rodando localmente

Requer Node 22.

```bash
cp .env.example .env        # preencha YOUTUBE_API_KEY, ADMIN_PIN e SESSION_SECRET

# Back-end (http://localhost:3000)
npm --prefix server install
npm --prefix server run dev   # ou: npm --prefix server run build && node server/dist/index.js

# Front-end em modo de desenvolvimento (Vite, com proxy para o servidor)
npm --prefix web install
npm --prefix web run dev
```

Para servir o front pelo próprio servidor: `npm --prefix web run build` e depois suba o servidor; ele serve `web/dist` em `/tutotv/`. Acesse `http://localhost:3000/tutotv/` (player) e `http://localhost:3000/tutotv/admin` (painel).

Testes e verificações:

```bash
npm --prefix server test && npm --prefix server run typecheck
npm --prefix web test && npm --prefix web run typecheck
```

## Docker Compose

```bash
cp .env.example .env     # preencha as três variáveis obrigatórias
docker compose up -d --build
docker compose logs -f tutotv
```

- A porta é publicada apenas em `127.0.0.1:3000`. Para acessar de fora, use um proxy reverso (veja abaixo).
- `YOUTUBE_API_KEY`, `ADMIN_PIN` e `SESSION_SECRET` são obrigatórias: o Compose recusa subir sem elas.
- O banco fica no volume nomeado `tutotv-data` (montado em `/data`).
- A imagem usa `node:22-bookworm-slim`, `tini` como init, roda como usuário `node` (não-root) e tem `HEALTHCHECK` em `/healthz`.
- Para atualizar: `git pull && docker compose up -d --build`.

## Cenário do Modo Quarto (TV de Tubo)

O player mostra um quarto 16:9 com a TV de tubo. As imagens do cenário não vêm no repositório. Coloque seus arquivos em:

- `web/public/bg-room-day.gif` — quarto de dia (Dia)
- `web/public/bg-room-night.gif` — quarto à noite (Noite e Dormir)

Sem os arquivos (ou se falharem ao carregar), o app usa um quarto desenhado em CSS como alternativa. Depois de adicionar as imagens, rode o build do front-end de novo (ou `docker compose up -d --build`).

### Calibrando `TV_SCREEN_BOUNDS`

O vídeo é posicionado sobre a tela da TV pela constante exportada `TV_SCREEN_BOUNDS` no topo do componente `PlayerPage.tsx` (em `web/src/`):

```ts
export const TV_SCREEN_BOUNDS = { top: "...", left: "...", width: "...", height: "..." };
```

Os valores são porcentagens do cenário. Para ajustar:

1. Rode `npm --prefix web run dev` e abra `/tutotv/`.
2. Mude `top` e `left` (canto superior esquerdo da tela da TV) e `width` e `height` (tamanho da tela), sempre em `%`.
3. Salve e confira com o Vite recarregando a página, até o vídeo cobrir exatamente o vidro da TV.
4. Confira o `/admin` com o Modo Dia e o Modo Noite, pois os dois GIFs devem ter a TV na mesma posição.

No `/admin`, o botão "Modo TV / Tela Cheia" alterna a exibição, "Exibir relógio na tela" liga o relógio `HH:MM` e "Permitir toque para Tela Cheia" libera o toque na TV.

## Reverse proxy

O WebSocket (`/tutotv/ws`) precisa de upgrade HTTP. O servidor escuta em `127.0.0.1:3000`.

### Caddy

```caddyfile
tv.exemplo.com {
    encode zstd gzip
    # O Caddy já encaminha WebSocket automaticamente.
    reverse_proxy 127.0.0.1:3000
}
```

### Nginx

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl http2;
    server_name tv.exemplo.com;
    # ssl_certificate / ssl_certificate_key ...

    location /tutotv/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 120s;   # o servidor envia ping a cada 30 s
    }
}
```

Se o proxy remover o prefixo, ajuste `BASE_PATH` (por exemplo, vazio) para que servidor e proxy concordem.

### Cloudflare Access para o painel

Recomendado: proteja `/tutotv/admin*` com uma aplicação do Cloudflare Access (Zero Trust → Access → Applications → Self-hosted), com caminho `tv.exemplo.com/tutotv/admin*` e uma política que permita só os e-mails dos responsáveis. O player (`/tutotv/`) continua público na TV, e o PIN segue como segunda camada. Se usar Access na API de admin (`/tutotv/api/*`), lembre que a TV usa só rotas públicas (`/api/state`, `/ws?role=player`).

O servidor usa o cabeçalho `CF-Connecting-IP` para o limite de tentativas de PIN; só confie nele com o proxy da Cloudflare à frente.

## Backup do SQLite

Todo o estado (grades, ajustes, hash do PIN) fica em `/data/tutotv.db`. Faça backup consistente com o servidor ligado:

```bash
docker compose exec tutotv node -e "
const D=require('/app/server/node_modules/better-sqlite3');
new D('/data/tutotv.db').backup('/data/backup.db').then(()=>console.log('ok'))"
docker compose cp tutotv:/data/backup.db ./tutotv-$(date +%F).db
```

Ou, com o serviço parado, copie o volume:

```bash
docker compose stop tutotv
docker run --rm -v tutotv_tutotv-data:/data -v "$PWD":/backup busybox \
  tar czf /backup/tutotv-data-$(date +%F).tgz -C /data .
docker compose start tutotv
```

(O nome do volume é `<pasta-do-projeto>_tutotv-data`; confira com `docker volume ls`.) Para restaurar, pare o serviço e coloque o arquivo de volta em `/data/tutotv.db`.

## Fixação de app no Android + Fully Kiosk

Para deixar o tablet/celular preso na TutoTV:

### Fixação de app (Screen pinning)

1. Abra o Chrome em `https://tv.exemplo.com/tutotv/` e use "Instalar app" (PWA). O manifesto abre em tela cheia e paisagem.
2. Ajustes → Segurança → Avançado → **Fixação de app** (ou "Fixar tela") → ative, mantendo "Pedir PIN antes de desafixar".
3. Abra a TutoTV, toque em **Visão geral** (recentes), toque no ícone do app e escolha **Fixar**.
4. Para sair: segure **Voltar** e **Visão geral** juntos e digite o PIN do aparelho.

### Fully Kiosk Browser

1. Instale o Fully Kiosk Browser e defina a **Start URL** como `https://tv.exemplo.com/tutotv/`.
2. Em *Web Content Settings*: ative **Autoplay Videos** e **Enable Fullscreen Videos**.
3. Em *Kiosk Mode*: ative **Kiosk Mode**, defina um PIN de saída e ligue **Disable Status Bar** e **Disable Volume Buttons** se quiser.
4. Em *Device Management*: ative **Keep Screen On** e **Launch on Boot**; em *Motion Detection/Screen* deixe o brilho ao gosto.
5. Em *Web Auto Reload*: ative **Reload on Network Reconnect** para voltar sozinho após queda de rede.
6. Acesse o painel dos pais de outro aparelho, em `/tutotv/admin`.

## Estrutura

- `server/` — API Fastify, WebSocket e migrations SQL (`server/migrations`).
- `web/` — SPA React (player e painel).
- `Dockerfile`, `docker-compose.yml`, `.env.example` — deploy.
