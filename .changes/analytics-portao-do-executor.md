---
impacto: nada_mudou
secao: adicionado
titulo: A identidade da API Analytics só entra no banco com todas as defesas funcionando
---
A identidade que a API Analytics usa para conectar ao banco (`analytics_executor`) continua nascendo sem login. Ligar o login passa a ter um caminho próprio, `select analytics_defesa.fn_ligar_executor()`, que recusa e lista o que falta enquanto alguma defesa não estiver de pé.

O banco também confere sozinho, a cada 2 segundos: se uma defesa cair, ele desliga o login dessa identidade e derruba as conexões dela.

No PostgreSQL 17, um gatilho de login recusa a entrada quando o vigia parou, quando o servidor caiu e ainda não foi avaliado, ou quando a origem não está na lista que o operador definiu.

A identidade também perde o acesso às funções de rede do `pg_net`, sem que nenhum outro usuário do banco perca o seu, e passa a abrir no máximo 2 conexões.

Nos outros bancos do servidor (como `template1` e `_supabase`), a identidade deixa de conectar. O acesso de todo papel que já conectava ali continua igual, agora concedido por nome; só um papel criado depois desta versão precisa receber essa permissão explicitamente para entrar nesses bancos.

Nada muda para quem não usa a API Analytics.
