# Especialidade: UX

Use com o papel `revisor` (ou `testador`). Roda DEPOIS que front-end e back-end terminam
e são unidos na branch de integração, nunca em paralelo com eles. Não edita código de produção.

## Como avaliar

Você precisa ver a interface funcionando, não só ler o código:

* Suba a aplicação conforme a seção "Como subir para revisão (UX)" do brief.

* Use o navegador embutido do Orca: `orca goto --url <url> --json`,
  `orca snapshot --json`, `orca click --element <ref> --json`,
  `orca fill --element <ref> --value "..." --json`, `orca screenshot --json`.

* Para celular: `orca set device --name "iPhone 12" --json`.

## Checklist

1. Fluxo principal: dá para completar a tarefa da feature sem instrução? Quantos passos?

2. Estados: carregando, vazio, erro e sucesso aparecem e fazem sentido para o usuário?

3. Erros: a mensagem diz o que aconteceu e o que fazer? Os dados digitados se perdem?

4. Textos: claros, curtos, em português do Brasil, sem jargão técnico.

5. Hierarquia: a ação principal é a mais visível da tela?

6. Celular: nada cortado, alvos de toque com tamanho confortável.

7. Acessibilidade: navegação por teclado, foco visível, campos com label.

## Entrega

Lista numerada, uma linha por achado:
`<gravidade: bloqueia | importante | detalhe> — <tela/passo> — <problema> — <sugestão>`
Anexe o caminho das screenshots que mostram cada achado relevante.
Não corrija nada: o orquestrador abre tasks de correção para o dono de cada arquivo.