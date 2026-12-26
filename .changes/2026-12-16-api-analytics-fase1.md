---
impacto: capacidade_nova
secao: adicionado
titulo: Token de leitura para análise comercial, separado dos tokens de integração
---

Em Configurações › Tokens de API dá para emitir um token só de análise
(escopos `analytics:*`), que vale no máximo 90 dias e não abre nenhuma outra
rota do CRM — nem as do MCP, nem as de contatos, mensagens ou agentes. Nesta
versão ele lê apenas a saúde da API e o catálogo de definições dos indicadores;
os números em si chegam numa versão seguinte. A tela deixou de oferecer escopos
que nunca concederam nada (`contacts:*`, `leads:*`, `messages:read/write`,
`audit:read`); tokens que já os tinham continuam funcionando como antes e a
tabela os mostra marcados "sem efeito". Criar token novo com eles passa a ser
recusado com uma explicação.
