---
impacto: capacidade_nova
secao: adicionado
titulo: O agente pode ser obrigado a consultar a base antes de responder
---

Até aqui quem decidia chamar a busca da base de conhecimento era o modelo, a cada mensagem: com material marcado, o agente podia responder de memória sobre preço, prazo e política que estavam escritos no acervo. A tela do agente ganhou a opção «Consultar a base sempre antes de responder» (na seção do material que ele consulta, para agente já salvo). Ligada, o sistema consulta a base com a última mensagem do cliente ANTES de chamar o modelo, em todo turno, e leva os trechos encontrados para o prompt — a resposta passa a sair do material, e as citações chegam à conversa como chegariam de uma busca feita pelo próprio modelo. Sem trecho encontrado, ou com a busca fora do ar, o agente é instruído a dizer que vai confirmar em vez de completar de memória. A opção nasce desligada e é por agente: custa uma busca por mensagem. A ferramenta de busca continua disponível para o modelo refinar a consulta. Agente sem material marcado não consulta nada.

Porte do upstream #5727 (contribuição de @webtecnica, #4358), adaptado ao fork sem o modo de leitura direta.
