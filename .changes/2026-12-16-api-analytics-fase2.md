---
impacto: capacidade_nova
secao: adicionado
titulo: A API de análise comercial passa a entregar os indicadores agregados
---

O token de análise (escopos `analytics:*`) agora lê sete indicadores agregados
da própria organização: leads por período e origem, passagem entre etapas do
funil, motivos de perda, tempo até a primeira resposta, follow-ups por desfecho,
conversas e leads parados, e pré-matrículas. Nenhuma resposta traz nome,
telefone, e-mail, texto de mensagem ou identificador de pessoa, e números
pequenos (de 1 a 4) aparecem ocultos. Cada número vem com a régua usada, que o
catálogo `/definicoes` explica. A atribuição por anúncio ainda não está liberada
e a matrícula paga não existe nesta versão: as duas respostas dizem isso em vez
de mostrar um número. A taxa de qualificação depende de uma etapa de
qualificação definida em cada funil; enquanto ela não estiver definida, o
indicador aparece como não configurado (nesta versão ainda não há tela para
escolhê-la).

Para ligar a API, quem opera a instalação ativa o acesso próprio dela no banco
(`alter role analytics_executor login password '…'`) e preenche
`ANALYTICS_DB_URL` com esse acesso. Ele só executa os cálculos de análise e
não lê tabela nenhuma; enquanto a variável estiver vazia, só os endpoints de
análise respondem indisponível, e o resto do CRM segue igual.
