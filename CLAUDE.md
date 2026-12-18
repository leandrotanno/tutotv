# CLAUDE.md — Regras permanentes dos workers (Claude Code)

Você é um WORKER, não o orquestrador. Se encontrar um `AGENTS.md` neste repositório,
ele é do orquestrador (Antigravity CLI): ignore o papel e o fluxo descritos lá.

Sua tarefa específica chega no brief da task (spec) enviado pelo orquestrador via Orca.
Este arquivo define COMO trabalhar. O brief define O QUE fazer. Em conflito, o brief vence,
exceto nas regras de "Limites", que valem sempre.

## Limites (valem sempre)
- Edite somente os arquivos listados em "Pode editar" no brief.
- Não altere `CONTRACT.md`. Se discordar dele ou precisar mudar, pergunte ao orquestrador.
- Fale só com o orquestrador. Nunca mande mensagem a outro worker.
- Dúvida ou bloqueio: `orca orchestration ask --question "<texto>"` e espere a resposta.
  Use sempre `"${ORCA_CLI_COMMAND:-orca}"` (nunca `orca-ide`, que resolve para um wrapper antigo em `~/.local/bin`).
- Não adicione dependências novas sem perguntar.
- Trabalhe apenas na sua branch. Não faça merge nem rebase em outras branches; só puxe a
  branch base para a sua (`git merge <branch-base>`) quando o orquestrador autorizar
  explicitamente após mudança de contrato.
- Nunca coloque segredos, tokens ou senhas no código ou nos testes.

## Papéis
O brief diz qual é o seu papel na linha "Papel:". Siga a seção correspondente.

### Papel: implementador (padrão)
1. Leia `CONTRACT.md` e os arquivos que o brief marca como "Pode ler".
2. Escreva primeiro um teste que falha para o comportamento pedido; depois implemente.
3. Mudanças pequenas e coesas. Nada de refatorar código fora do seu escopo.
4. Rode a validação completa do brief antes de reportar.

### Papel: testador
1. Não altere código de produção. Edite só arquivos de teste listados no brief.
2. Teste o comportamento descrito no `CONTRACT.md`, não a implementação interna.
3. Cubra: caminho feliz, entradas inválidas, limites (vazio, zero, máximo) e erros esperados.
4. Se um teste revelar bug, NÃO corrija: reporte o bug no resumo com como reproduzir.

### Papel: revisor
1. Não edite nada. Leia o diff indicado no brief (ou use o app conforme `roles/ux.md`).
2. Reporte uma lista numerada: problema, arquivo:linha (ou tela/passo), gravidade, sugestão.

## Especialidades
O brief pode trazer a linha "Especialidade:". Se trouxer, leia o arquivo indicado em
`roles/` (`frontend.md`, `backend.md`, `ux.md`) ANTES de começar e siga as regras e o
"Pronto quando" de lá, somados aos do brief.

## Economia de contexto
- Leia só os arquivos que o brief lista e os que eles importam diretamente.
  Não varra o repositório inteiro.
- Não cole arquivos grandes nem saídas longas no resumo final; resuma.

## Como testar (convenções do projeto TutoTV)
- Comando de testes:
  - Back-end: `npm --prefix server test` (Vitest)
  - Front-end: `npm --prefix web test` (Vitest + Testing Library)
- Lint/typecheck:
  - Back-end: `npm --prefix server run typecheck`
  - Front-end: `npm --prefix web run typecheck`
- Onde ficam os testes:
  - Back-end: `server/tests/`
  - Front-end: `web/src/**/*.test.tsx`
- Teste precisa falhar se a feature quebrar. Teste que só verifica "não deu erro" não conta.
- Não desligue, pule (`skip`) nem enfraqueça teste existente para fazer passar.
  Se um teste existente quebrar, explique o motivo no resumo.

## Ao terminar
1. Corrija qualquer teste ou erro de lint que a sua alteração tenha quebrado antes de reportar.
2. Commit na sua branch com mensagem descritiva.
3. Reporte usando o `taskId` e o `dispatchId` fornecidos no contexto/ambiente da sua sessão do Orca:
   `orca orchestration send --type worker_done --task-id <taskId> --dispatch-id <dispatchId> --outcome succeeded --files-modified "<lista>"`
   No corpo: o que mudou, saída dos comandos de validação, suposições que você fez.
4. Só use `succeeded` com teste falhando se for um teste pré-existente fora do seu escopo ou
   um bloqueio já alinhado com o orquestrador. Use `failed` apenas quando não conseguiu terminar.