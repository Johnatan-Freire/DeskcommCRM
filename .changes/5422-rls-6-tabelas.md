---
impacto: nada_mudou
secao: corrigido
titulo: Seis tabelas do RLS deixam de pagar a regra de escrita na leitura
---

As seis tabelas que ainda guardavam a escrita numa policy única `for all` — vínculo da versão do agente ao número, regra de automação, conexão de banco externo, resposta rápida, chamada de voz e trunk SIP — passam a ter uma policy por comando. `for all` vale também para SELECT, então toda leitura dessas tabelas somava, por OR, a condição de escrita (com o papel mínimo e, nas regras de automação, o poder de plataforma `_full`) ao filtro da tela. A condição de escrita é exatamente a mesma de antes, agora em INSERT, UPDATE e DELETE separados; a leitura continua com a policy de SELECT que já existia, sem alteração. Nenhuma tabela ganha escrita que não tinha.
