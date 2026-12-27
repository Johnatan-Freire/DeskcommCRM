---
impacto: nada_mudou
secao: adicionado
titulo: O banco se defende de quem tiver a senha da identidade da API Analytics
---
A identidade que a API Analytics usa para conectar ao banco (`analytics_executor`) nasce sem login e assim continua. Para o dia em que o operador ligar o login, o banco ganha quatro defesas restritas a essa identidade: limites de custo e de disco temporário que ela não consegue desfazer, recusa de qualquer comando de estrutura (tabela temporária inclusive), um vigia no `pg_cron` que a cada 2 segundos derruba sessão dela que segure trava, rode mais de 4 segundos ou fique parada em transação, e a limpeza de objeto grande criado por ela. Nada muda para quem não usa a API Analytics. Duas partes exigem o superusuário do banco (`supabase_admin`); a função `analytics_defesa.fn_defesa_estado()` mostra o que está ativo antes de ligar o login.
