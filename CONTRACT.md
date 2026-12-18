# CONTRACT.md — TutoTV (Run 0: Scaffold)

## Visão geral
Scaffold inicial do TutoTV (PWA de TV linear estilo anos 90) com duas pastas independentes (`server/` e `web/`) integradas por um `Dockerfile` multi-stage na raiz que compila o front-end e serve os estáticos pelo Fastify na porta `3000`.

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

## API HTTP (`server/`)

### `GET /health`
Verifica saúde do servidor e executa consulta simples no SQLite (`SELECT 1`).
- **Sucesso**: `200 OK`, `Content-Type: application/json; charset=utf-8`
  ```json
  {
    "status": "ok",
    "database": "ok"
  }
  ```
- **Banco indisponível / falha na consulta**: `503 Service Unavailable`, `Content-Type: application/json; charset=utf-8`
  ```json
  {
    "status": "error",
    "database": "error"
  }
  ```
  Nunca vazar stack trace ou detalhes internos na resposta.

### Rotas `/api/*` desconhecidas
- Qualquer requisição para `/api/*` não mapeada retorna `404 Not Found` em JSON:
  ```json
  {
    "error": "Not Found"
  }
  ```

### Estáticos e fallback SPA (`web/dist/`)
Quando `STATIC_DIR` existir no disco:
- Serve arquivos estáticos de `STATIC_DIR` na raiz `/` (incluindo `/`, `/index.html`, `/manifest.webmanifest`, `/icon.svg`, `/assets/*`).
- Para requisições `GET` sem correspondência de arquivo estático cujo caminho NÃO comece com `/api/` e NÃO seja `/health` (e não seja arquivo com extensão ausente), retorna `index.html` (fallback SPA).
- `GET /health` e `/api/*` têm sempre precedência sobre estáticos/SPA.

## Front-end e PWA (`web/`)
- Stack: React + Vite + Tailwind CSS v4 (`@tailwindcss/vite`) + TypeScript + Vitest + Testing Library (`jsdom`).
- Saída de build obrigatória: `web/dist/` contendo `index.html`, `manifest.webmanifest`, `icon.svg` e assets.
- PWA mínimo:
  - `web/public/manifest.webmanifest` referenciado via `<link rel="manifest" href="/manifest.webmanifest" />` em `web/index.html` (`lang="pt-BR"`, `<title>TutoTV</title>`, `theme-color`).
  - Campos mínimos do manifest: `name` (`"TutoTV"`), `short_name` (`"TutoTV"`), `description`, `start_url` (`"/"`), `display` (`"standalone"`), `background_color`, `theme_color`, `icons` apontando para `/icon.svg`.
  - Ícone em `web/public/icon.svg` também usado como favicon para não gerar erro 404 no console.
- Cliente HTTP (`web/src/services/health.ts`):
  - Chama `GET /health` usando base configurável `import.meta.env.VITE_API_BASE_URL ?? ""` (relativo em produção e proxy no Vite em dev).
  - Valida que o retorno HTTP é `200` e o JSON possui `status === "ok"` e `database === "ok"`.
- Tela inicial mínima (pt-BR, estética TV linear anos 90, responsiva em 360px e desktop, acessível):
  - **Carregando**: feedback claro enquanto consulta `GET /health` (`role="status"` / `aria-live="polite"`).
  - **Sucesso + estado vazio**: indica que o sinal está no ar e informa de forma clara que ainda não há canais na grade (programação em preparação).
  - **Erro**: exibe mensagem clara em pt-BR quando `GET /health` falha (rede, `503` ou payload inválido) e oferece `<button type="button">` "Tentar novamente" que refaz a requisição.

## Container (`Dockerfile` multi-stage na raiz)
- Imagem base: `node:22-slim`.
- Stage `web-builder`: copia `web/package.json` + `web/package-lock.json`, executa `npm ci`, copia `web/` e executa `npm run build` gerando `web/dist/`.
- Stage `server-builder`: instala toolchain mínima para `better-sqlite3` (`python3`, `make`, `g++`), copia `server/package.json` + `server/package-lock.json`, executa `npm ci`, copia `server/`, executa `npm run build` gerando `server/dist/index.js` e remove devDependencies (`npm prune --omit=dev`).
- Stage `runtime` (`node:22-slim`): copia `server/package.json`, `server/node_modules`, `server/dist` para `/app/server` e os estáticos de `web-builder` para `/app/web/dist`; prepara `/app/data`; define `NODE_ENV=production`, `PORT=3000`, `HOST=0.0.0.0`, `DB_PATH=/app/data/tutotv.db`, `STATIC_DIR=/app/web/dist`; `EXPOSE 3000`; `CMD ["node", "server/dist/index.js"]`.
