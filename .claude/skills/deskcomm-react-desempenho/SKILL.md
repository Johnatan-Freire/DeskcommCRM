---
name: deskcomm-react-desempenho
description: 'Desempenho de React e Next no DeskcommCRM. Use ao investigar tela lenta, pacote JavaScript grande, renderização repetida ou buscas em fila no servidor. Não use para criar tela, mudar visual ou corrigir defeito que não seja de lentidão.'
license: MIT
metadata:
  origem: vercel-labs/agent-skills, react-best-practices, commit 18e8440f8e
  adaptacao: ver ORIGEM.md
---

# Desempenho de React e Next no DeskcommCRM

O `CLAUDE.md` e a skill `deskcomm-doutrina` prevalecem. Esta skill só trata de desempenho.

## Limites que nenhum ganho de tempo compra

- Nada começa antes da autorização: nem consulta, nem configuração, nem promessa "adiantada".
- Cache de servidor nunca guarda dado de uma organização sem a organização na chave. Na dúvida, não guarde.
- Busca no navegador é com TanStack Query, que o projeto já usa. Não instale SWR, `better-all` nem `lru-cache`.
- Nunca registre cookie, token ou dado pessoal para medir tempo.

Exemplos prontos: `references/regras-do-crm.md`. Leia antes de mexer em rota, cache ou busca de dados.

## Como trabalhar

1. Meça primeiro: qual tela, qual ação, quanto demora. Sem medida, diga que é hipótese.
2. Ache a causa na tabela e abra **só** a referência dela.
3. Mude uma coisa por vez e meça de novo, do mesmo jeito.
4. Relate antes, depois e o que não mediu.

| Sintoma | Referência |
|---|---|
| Buscas independentes, uma esperando a outra | `references/async-parallel.md`, `references/server-parallel-fetching.md` |
| Busca por item dentro de lista | `references/server-parallel-nested-fetching.md`; se for banco, prefira uma consulta só (`deskcomm-postgres-desempenho`) |
| Espera por valor que talvez nem seja usado | `references/async-cheap-condition-before-await.md` |
| Página inteira parada por um trecho lento | `references/async-suspense-boundaries.md` |
| Pacote grande, componente pesado | `references/bundle-dynamic-imports.md`, `references/bundle-conditional.md`, `references/bundle-preload.md` |
| HTML grande, dado demais para o navegador | `references/server-serialization.md`, `references/server-dedup-props.md` |
| Renderiza a cada tecla ou rolagem | `references/rerender-derived-state.md`, `references/rerender-use-deferred-value.md` |
| Campo perde o foco, componente remonta | `references/rerender-no-inline-components.md` |
| Função ou efeito refeito sem precisar | `references/rerender-functional-setstate.md`, `references/rerender-dependencies.md`, `references/rerender-memo.md` |
| Lista longa | `@tanstack/react-virtual`, já no projeto; em lista simples, `references/rendering-content-visibility.md` |

As referências vieram em inglês e com exemplos genéricos. Onde elas divergirem dos limites acima, valem os limites.

- `next/dynamic` com `ssr: false` só em Client Component.
- Dúvida sobre o Next: consulte `node_modules/next/dist/docs/`, como manda o `AGENTS.md`.
