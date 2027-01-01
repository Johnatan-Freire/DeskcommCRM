# Origem e mudanças

- Origem: `vercel-labs/agent-skills`, skill `react-best-practices` 1.0.0, commit `18e8440f8e9eebe072fe1617bf19af957e942a97`. Autoria original: Vercel.
- Licença declarada no cabeçalho da origem: MIT. Aquele commit não traz arquivo de licença na raiz (verificado em 01/01/2027).
- Adaptada em 01/01/2027 para o DeskcommCRM.

| Mudança | Motivo |
|---|---|
| `SKILL.md` reescrito em português, com descrição restrita a desempenho | A original disparava em qualquer trabalho de React |
| Novo `references/regras-do-crm.md` | Substitui `async-api-routes`, `async-defer-await`, `server-auth-actions`, `server-cache-lru`, `server-cache-react`, `server-no-shared-module-state`, `server-after-nonblocking` e `client-swr-dedup` |
| 17 regras mantidas; só `async-cheap-condition-before-await` perdeu uma frase que apontava para regra retirada | Úteis e sem conflito |
| Demais regras retiradas | Microajuste de pouco ganho, não se aplica ao projeto, ou conselho errado (relatório 05) |
| `REFERENCE.md`, `README.md`, `metadata.json` e modelos retirados | Repetição de cerca de 27 mil tokens |
