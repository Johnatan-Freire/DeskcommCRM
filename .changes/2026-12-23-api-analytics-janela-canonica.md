---
impacto: capacidade_nova
secao: adicionado
titulo: A API de análise comercial também protege números pequenos entre consultas
---

Os indicadores da API de análise já escondiam números de 1 a 4 dentro de cada
resposta. Faltava a proteção entre respostas: duas consultas com períodos
quase iguais permitiam descobrir, pela diferença, um número que cada resposta
sozinha escondia. Agora cada consulta cobre exatamente um mês do calendário.
O mês em curso sai só em `/leads` e `/matriculas`, e só até o fim da última
quinzena encerrada. Os demais indicadores respondem apenas meses já
encerrados. Antes de mostrar um número, a API confere tudo o que já publicou
daquele mês e esconde o que a diferença revelaria. Um número escondido aparece
como "suprimido", nunca como zero.

Quem opera a instalação não precisa fazer nada. Há uma chave opcional,
`ANALYTICS_PASSOS_DESDE` (formato `AAAA-MM`), com o mês em que a API foi
ligada com dados reais. Vazia, a API esconde um pouco mais nos meses
anteriores, nunca menos. Quem já integrava com a versão de teste do contrato
(0.2.0) precisa ajustar as chamadas: o guia do consumidor, em
`docs/specs/analytics-v1-guia-do-consumidor.md`, explica a migração.

A credencial do banco usada pela API (`ANALYTICS_DB_URL`) agora chega só ao
processo `app`. O `worker` e o `voice-agent` recebem a chave vazia, mesmo
que ela esteja preenchida no `.env`.
