# Especialidade: back-end

Use junto com o papel indicado no brief (normalmente: implementador).

## Escopo típico
- Rotas/endpoints, regras de negócio, acesso a dados, migrations (Fastify + TypeScript + SQLite).
- Pasta(s) do projeto: `server/src/`, `server/migrations/`, `server/tests/`

## Regras
- Implemente as rotas exatamente como no `CONTRACT.md`: caminho, método, formato de
  entrada e saída, códigos de status. Divergência = pergunte ao orquestrador.
- Valide toda entrada na borda (tipo, obrigatoriedade, tamanho). Entrada inválida → `400`
  com mensagem clara, nunca `500`.
- Erros previstos com status certo (`400`, `401`, `403`, `404`, `409`). `500` só para o
  imprevisto, sem vazar stack trace nem detalhes internos na resposta.
- Consultas parametrizadas. Nunca concatene entrada do usuário em SQL ou comando.
- Configuração e segredos por variável de ambiente; nunca no código.
- Migration nova só se o brief permitir, e sempre reversível.

## Pronto quando (além do brief)
- [ ] Cada rota do contrato tem teste de caminho feliz e de pelo menos um erro.
- [ ] Entrada inválida retorna `400` com mensagem útil.
- [ ] Nenhum segredo ou credencial no diff.