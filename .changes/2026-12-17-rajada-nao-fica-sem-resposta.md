---
impacto: nada_mudou
secao: corrigido
titulo: O agente responde a quem manda várias mensagens seguidas
---

Quando o cliente mandava uma mensagem e, em poucos segundos, mais uma ou duas,
o sistema juntava todas num único turno de resposta, como deve. Só que esse
turno, na hora de rodar, via as mensagens mais novas, concluía que outro turno
cuidaria delas e se descartava. Nenhum outro existia: a conversa ficava sem
resposta, sem erro e sem aviso na Central.

Agora o turno sabe quais mensagens vieram junto com ele e responde ao lote
inteiro. Uma mensagem que chega depois, com turno próprio, ou uma resposta da
equipe continuam fazendo o turno antigo dar lugar, como antes. Nada muda para
quem usa: sem tela nova, sem configuração e sem migração de dados.
