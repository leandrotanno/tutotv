# Especialidade: front-end

Use junto com o papel indicado no brief (normalmente: implementador).

## Escopo típico
- Componentes, páginas, estado da interface, chamadas à API, estilos (React + Vite + Tailwind + TypeScript).
- Pasta(s) do projeto: `web/src/components/`, `web/src/pages/`, `web/src/hooks/`, `web/src/services/`

## Regras
- Consuma a API exatamente como descrita no `CONTRACT.md`. Não invente campos.
- O código de produção deve chamar os endpoints reais do `CONTRACT.md` (via cliente HTTP /
  variável de ambiente). Restrinja mocks à camada de testes (MSW, fixtures) ou a um toggle
  de desenvolvimento desligado por padrão — nunca entregue dados fake ativos em produção.
- Toda tela que busca dados trata quatro estados: carregando, vazio, erro e sucesso.
- Componentes pequenos e reaproveitáveis. Não duplique componente que já existe no projeto.
- Acessibilidade básica: botões e links reais (não `div` clicável), `label` em todo campo,
  texto alternativo em imagem, navegação por teclado funcionando, contraste legível.
- Textos visíveis ao usuário em português do Brasil, claros e curtos.
- Nada de lógica de negócio na interface quando ela pertence ao back-end.

## Pronto quando (além do brief)
- [ ] Os quatro estados aparecem e foram testados.
- [ ] Nenhum erro ou aviso no console do navegador.
- [ ] Funciona em largura de celular (360 px) e de desktop.
- [ ] Testes de componente cobrem o comportamento principal.