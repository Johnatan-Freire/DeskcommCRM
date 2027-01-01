# Origem e mudanças

- Origem: `supabase/agent-skills`, skill `supabase-postgres-best-practices`, commit `c9be0e931b7930f7d02126d04774d904c381e7d7`. O cabeçalho original dizia versão 1.1.1 e o `CHANGELOG.md`, 1.6.0.
- Licença: MIT, texto em `LICENSE`.
- Adaptada em 01/01/2027 para o DeskcommCRM.

| Mudança | Motivo |
|---|---|
| `SKILL.md` reescrito em português, com descrição restrita a desempenho | A original disparava em qualquer trabalho de banco |
| Novo `references/regras-do-crm.md` | Organização no índice, UUID v4, cursor e migration do projeto |
| 11 referências mantidas sem alteração | Úteis e sem conflito |
| `security-rls-basics`, `security-rls-performance` e `security-privileges` retiradas | Um exemplo fazia a consulta do usuário falhar; o assunto é da `deskcomm-doutrina` |
| `conn-*`, `schema-primary-keys`, `schema-constraints`, `lock-deadlock-prevention`, `lock-advisory`, `lock-short-transactions` e outras retiradas | Mudam o servidor, contrariam o projeto ou estão incompletas (relatório 05) |
| `CHANGELOG.md`, `_contributing.md` e modelos retirados | Não servem ao uso |
