# Notas de versão portadas do upstream

Este fork recebe mudanças do projeto original (`melgarafael/DeskcommCRM`) por cherry-pick e porte. Cada uma
traz o seu fragmento em `.changes/`, e o upstream já consumiu esses mesmos fragmentos nas releases dele.
Até dezembro de 2026, 339 desses fragmentos se acumularam aqui sem corte, e o acervo passou do que cabe na
tela da VPS (o passo `release:acervo-cabe` do `ci` deixou a `main` vermelha).

Na regularização RELEASE-01, eles saíram de `.changes/` **sem virar seção no `CHANGELOG.md` deste fork**: o
texto de cada um já está publicado, sem nenhuma alteração, no CHANGELOG do upstream, na versão indicada abaixo.
As notas próprias do fork (40), e mais 6 notas do upstream cujo texto foi adaptado aqui (o texto
adaptado nunca foi publicado), foram cortadas nas seções `[2.0.0]` e `[2.1.0]`.

## Como conferir

Para cada linha, o commit indicado é o `release(<versão>)` do upstream que apagou o fragmento e escreveu o
título na seção da versão. A conferência feita no corte (339/339) foi:

1. o commit que apagou `.changes/<arquivo>` no upstream tem o assunto `release(<versão>)`;
2. o título do fragmento aparece nas linhas que esse commit acrescentou ao `CHANGELOG.md`;
3. o conteúdo do fragmento no fork é **idêntico** (mesmo blob git) ao que o upstream consumiu.

```bash
git fetch https://github.com/melgarafael/DeskcommCRM.git main
git show <commit> --stat | grep '<arquivo>'           # o release apagou o fragmento
git show <commit> -- CHANGELOG.md | grep -F '<título>' # e publicou o título
```

Algumas seções antigas do CHANGELOG do upstream foram reescritas depois. Por isso o título pode não aparecer
mais, palavra por palavra, no `CHANGELOG.md` atual de lá; o commit da release continua sendo a prova.

## Numeração e links

- A numeração deste fork é independente da do upstream. O fork parou em `1.47.0` e passou para `2.0.0` no
  corte RELEASE-01, enquanto o upstream segue na série `1.x`. Os números dos dois **não se comparam**.
- O script de corte (`scripts/cortar-release.ts`) escreve os links de comparação apontando para o
  repositório do upstream. Nas seções do fork esses links não correspondem a nada lá. Ressalva conhecida,
  mantida provisoriamente.

## As 339 notas

| Versão do upstream | Arquivo | Commit da release | Impacto | Título |
|---|---|---|---|---|
| 1.48.0 | `aviso-de-retencao-diz-o-estado-de-agora.md` | `e5fb01c3a448` | nada_mudou | O aviso de mensagem retida na conversa mostra o que vale agora e de qual cidade é o horário |
| 1.48.0 | `doutrina-vitest-failed-suites.md` | `e5fb01c3a448` | nada_mudou | A reconciliação do Vitest ensina a checar Failed Suites antes de alertar sonda cega |
| 1.48.0 | `invariante-smtp-server-side.md` | `e5fb01c3a448` | nada_mudou | Invariante garante que a configuração de SMTP da instalação é estritamente server-side |
| 1.48.0 | `send-template-do-agente-usa-o-modelo-da-conexao.md` | `e5fb01c3a448` | nada_mudou | O agente usa o modelo do número da conversa, não o de outro canal com o mesmo nome |
| 1.81.0 | `auditoria-do-agente-fora-da-transacao-2426.md` | `dd46ffdead8d` | nada_mudou | A auditoria e o veto do agente saem da janela que travava atrás de uma mudança na tabela de contatos |
| 1.81.0 | `campos-condicionais-2728.md` | `dd46ffdead8d` | capacidade_nova | Campos personalizados condicionais — o campo aparece só quando outro tem o valor certo |
| 1.81.0 | `contagem-de-nao-achei-por-termo.md` | `dd46ffdead8d` | nada_mudou | O uso das ferramentas passa a saber QUAL termo não foi encontrado |
| 1.81.0 | `conversa-que-nasce-na-trava-do-contato-2748.md` | `dd46ffdead8d` | nada_mudou | A conversa que nasce durante uma trava do contato nasce no estado certo |
| 1.81.0 | `curinga-de-nome-literal-barra-a-resposta-2744.md` | `dd46ffdead8d` | nada_mudou | Resposta com {{nome}} literal não sai mais para o cliente |
| 1.81.0 | `digitando-renovado-ate-a-resposta.md` | `dd46ffdead8d` | nada_mudou | O "digitando…" fica aceso no WhatsApp do cliente até a resposta do agente sair |
| 1.81.0 | `espera-o-estilo-do-tema-2516.md` | `dd46ffdead8d` | nada_mudou | Teste da paleta da Agenda espera o estilo do tema, não só o atributo |
| 1.81.0 | `etiqueta-renomeada-mantem-a-cor-2771.md` | `dd46ffdead8d` | capacidade_nova | Renomear uma etiqueta colorida não a deixa mais cinza para quem renomeou, e a cor se troca direto no Inbox |
| 1.81.0 | `etiquetas-regras-preservadas.md` | `dd46ffdead8d` | nada_mudou | Duas regras do mesmo evento que adicionam etiquetas não apagam mais a etiqueta uma da outra |
| 1.81.0 | `excluir-etiqueta-preserva-as-outras-2895.md` | `dd46ffdead8d` | nada_mudou | Excluir uma etiqueta não apaga mais as outras etiquetas dos contatos, negócios e conversas |
| 1.81.0 | `gatilho-do-telefone-do-contato-2812.md` | `dd46ffdead8d` | capacidade_nova | Automações podem disparar quando um contato ganha um telefone |
| 1.81.0 | `inbox-celular-barra-de-acoes-em-uma-fileira.md` | `dd46ffdead8d` | nada_mudou | No celular, a barra de ações da conversa fica em uma fileira e devolve a tela às mensagens |
| 1.81.0 | `iniciar-conversa-no-inbox-2813.md` | `dd46ffdead8d` | capacidade_nova | O Inbox ganha o botão Iniciar conversa, para número novo ou contato existente |
| 1.81.0 | `nome-interno-das-conexoes.md` | `dd46ffdead8d` | capacidade_nova | Conexões podem receber um nome interno fácil de reconhecer |
| 1.81.0 | `pedido-lgpd-sem-email-vira-revisao-pendente.md` | `dd46ffdead8d` | nada_mudou | Pedido de dados LGPD numa instalação sem e-mail passa a "Revisão pendente", com o PDF para você entregar, em vez de ficar em "Processando" para sempre |
| 1.81.0 | `perdido-em-lote-no-quadro-2484.md` | `dd46ffdead8d` | capacidade_nova | Marcar vários negócios como perdidos de uma vez, com um motivo, no quadro do funil |
| 1.81.0 | `refetch-nao-roda-em-aba-oculta-2235.md` | `dd46ffdead8d` | nada_mudou | Aba oculta para de refazer as telas de atendimento a cada 45 segundos |
| 1.81.0 | `tarefa-nasce-presa-a-demanda-2818.md` | `dd46ffdead8d` | capacidade_nova | A tarefa combinada na conversa nasce presa à demanda, sem sair do Inbox |
| 1.82.0 | `aba-vizinha-recarga-uma-vez-2800.md` | `caabe58d06cb` | nada_mudou | A aba vizinha recarrega uma vez só ao sair do acompanhamento |
| 1.82.0 | `chave-conferida-no-supabase-local.md` | `caabe58d06cb` | nada_mudou | Instalação em servidor único com o domínio atrás de proxy não para mais na conferência da chave |
| 1.82.0 | `classificacoes-sem-raciocinio.md` | `caabe58d06cb` | nada_mudou | O agente responde mais rápido quando o modelo econômico raciocina |
| 1.82.0 | `credencial-do-google-e-da-meta-vale-na-hora-2905.md` | `caabe58d06cb` | nada_mudou | Credencial do Google Agenda e do app da Meta gravada no /admin passa a valer na hora |
| 1.82.0 | `curinga-digitado-interpola-no-envio-2891.md` | `caabe58d06cb` | nada_mudou | Na Inbox, {{nome}} e {{primeiro_nome}} digitados à mão saem com o nome do cliente |
| 1.82.0 | `fechamento-sem-raciocinio-2894.md` | `caabe58d06cb` | nada_mudou | O agente passa a salvar o resumo do atendimento quando o modelo raciocina antes de responder |
| 1.82.0 | `horarios-livres-dia-com-periodo-2889.md` | `caabe58d06cb` | nada_mudou | A busca de horários livres com dia e período juntos cobre o período a partir do dia |
| 1.82.0 | `lote-nao-troca-o-motivo-de-quem-ja-estava-perdido-2887.md` | `caabe58d06cb` | nada_mudou | Perder negócios em lote não troca mais o motivo de quem já estava perdido |
| 1.82.0 | `marca-de-aquecimento-completo-2432.md` | `caabe58d06cb` | nada_mudou | A marca de aquecimento completo de cada número passa a ser gravada, e pela mesma régua do controle de ritmo |
| 1.82.0 | `pausa-agendada-aviso-e-editar-2845.md` | `caabe58d06cb` | capacidade_nova | A pausa agendada avisa na Central quando falha, e a janela marcada pode ter o horário corrigido |
| 1.82.0 | `renomear-conexao-reabre-com-o-nome-atual-2892.md` | `caabe58d06cb` | nada_mudou | Renomear conexão reabre com o nome atual, não com o texto que foi cancelado |
| 1.82.0 | `renomear-que-junta-guarda-a-cor-2801.md` | `caabe58d06cb` | nada_mudou | Renomear uma etiqueta para um nome que já existe junta as duas sem perder a cor, e avisa |
| 1.82.0 | `roteador-abre-card-adicional-entre-produtos.md` | `caabe58d06cb` | capacidade_nova | O roteador abre um segundo card quando o cliente passa a falar de outro produto |
| 1.82.0 | `tira-de-tons-e-motivo-do-acompanhamento-2900.md` | `caabe58d06cb` | nada_mudou | A tira de tons da marca mostra a escala da segunda cor, e o acompanhamento recusado pela agenda diz que foi a agenda |
| 1.83.0 | `2026-10-14-inbox-em-lote.md` | `f3f1a613e936` | capacidade_nova | A Inbox aceita seleção múltipla e executa ações em lote por uma rota só |
| 1.83.0 | `aba-oculta-nao-refaz-telas-de-fluxo-2821.md` | `f3f1a613e936` | nada_mudou | Preparar extensão e parear conexão não consultam mais o servidor com a aba escondida |
| 1.83.0 | `ack-da-campanha-na-cloud-api-2937.md` | `f3f1a613e936` | nada_mudou | Entregue e lido das campanhas pela API oficial voltam a chegar ao destinatário |
| 1.83.0 | `add-tag-atomico-2888.md` | `f3f1a613e936` | nada_mudou | A etiqueta somada por uma automação não é mais apagada pela regra que rodou ao mesmo tempo |
| 1.83.0 | `caso-humano-so-quando-a-saida-falha-2938.md` | `f3f1a613e936` | nada_mudou | Resposta cortada ou vazia da IA vira caso para o time, e silêncio deliberado não abre caso à toa |
| 1.83.0 | `edicao-e-apagar-da-mensagem-recebida-2939.md` | `f3f1a613e936` | nada_mudou | Mensagem que o contato editou ou apagou para todos passa a aparecer assim na conversa |
| 1.83.0 | `espera-diz-que-o-boundary-ficou-em-erro-de-servidor-2351.md` | `f3f1a613e936` | nada_mudou | A espera da revelação do e2e diz quando o boundary terminou em erro de servidor |
| 1.83.0 | `hoje-e-o-dia-de-quem-usa-2935.md` | `f3f1a613e936` | nada_mudou | O "hoje" do Faturamento, da proposta nova e do filtro de atrasados é o dia de quem usa a tela |
| 1.83.0 | `inbox-previa-dos-tipos-de-midia-2742.md` | `f3f1a613e936` | nada_mudou | A prévia dos outros tipos de mensagem na lista do Inbox sai em português |
| 1.83.0 | `opt-out-assinatura-escala-2886.md` | `f3f1a613e936` | nada_mudou | Perguntar sobre cancelar a assinatura deixa de bloquear o contato |
| 1.83.0 | `retorno-combinado-sem-followup-agendado-2916.md` | `f3f1a613e936` | nada_mudou | Com casos ligados, o agente deixa de combinar um retorno que não agendou |
| 1.83.0 | `timeline-cabecalho-do-dia-no-fuso-local-2934.md` | `f3f1a613e936` | nada_mudou | Na linha do tempo do contato, o que aconteceu hoje aparece sob "Hoje |
| 1.83.0 | `visibilidade-na-agenda-e-nas-tarefas-2902.md` | `f3f1a613e936` | exige_acao | A agenda e as tarefas respeitam a visibilidade da empresa junto com a opção da agenda dos colegas |
| 1.83.0 | `worker-para-limpo-no-docker-stop-2826.md` | `f3f1a613e936` | nada_mudou | Parar ou atualizar o worker não o mata mais à força aos 5 segundos |
| 1.84.0 | `agenda-google-sync-janela.md` | `b71015d643db` | nada_mudou | Sincronização da agenda do Google conclui páginas grandes sem lotar o cache |
| 1.84.0 | `agente-pausado-nao-cala-o-numero.md` | `b71015d643db` | nada_mudou | Um agente pausado não cala mais o número quando há outro agente no ar nele |
| 1.84.0 | `automacao-chama-pelo-nome-do-perfil-do-whatsapp.md` | `b71015d643db` | nada_mudou | Mensagem de automação com {{nome}} passa a usar o nome do perfil do WhatsApp quando o contato não tem nome cadastrado |
| 1.84.0 | `conversa-arquivada-nao-vira-pendencia-2825.md` | `b71015d643db` | nada_mudou | Conversa arquivada não vira pendência no Radar depois da atualização |
| 1.84.0 | `deadlock-mensagem-e-trava-do-contato-2884.md` | `b71015d643db` | nada_mudou | Mensagem que chega junto da passagem para humano não derruba mais a trava do contato |
| 1.84.0 | `erro-legivel-nas-acoes-de-automacao-2980.md` | `b71015d643db` | nada_mudou | A aba Atividade mostra o motivo da falha de uma ação de automação em vez de "[object Object] |
| 1.84.0 | `ia-recebe-o-anuncio-do-contato.md` | `b71015d643db` | capacidade_nova | O agente de IA passa a saber de qual anúncio o contato veio |
| 1.84.0 | `inbox-fila-uma-busca-so-2365.md` | `b71015d643db` | nada_mudou | A lista do inbox carrega numa busca só — a Fila não pedia a mesma lista duas vezes |
| 1.84.0 | `inbox-filtro-por-atendente.md` | `b71015d643db` | capacidade_nova | O Inbox ganha o filtro por atendente, para gerentes e administradores |
| 1.84.0 | `levar-para-outro-funil-no-inbox-2874.md` | `b71015d643db` | capacidade_nova | Levar o negócio para outro funil sem sair da conversa |
| 1.84.0 | `radar-mensagem-do-vendedor-2953.md` | `b71015d643db` | nada_mudou | Negócio em que o vendedor responde não aparece mais como frio no radar de risco |
| 1.84.0 | `selecionada-legivel-no-escuro.md` | `b71015d643db` | nada_mudou | A conversa selecionada fica legível no tema escuro |
| 1.84.0 | `sugestao-de-etiqueta-abre-dialogo-de-cor-2789.md` | `b71015d643db` | nada_mudou | Clicar numa etiqueta sugerida abre a escolha de cor antes de gravar |
| 1.84.0 | `visto-azul-ao-responder-2981.md` | `b71015d643db` | capacidade_nova | Responder no WhatsApp (conexão por QR) marca a conversa como lida — o cliente vê o visto azul |
| 1.84.0 | `webhook-atualiza-o-card-por-fonte-2316.md` | `b71015d643db` | capacidade_nova | Fonte de webhook pode atualizar o card quando a integração reenvia o mesmo cadastro com dado novo |
| 1.85.0 | `agentes-de-ia-em-portugues.md` | `b0f6e928c01f` | nada_mudou | A lista de Agentes de IA diz "agente" no título e nas mensagens de lista vazia |
| 1.85.0 | `atalhos-na-linha-do-tenant-2778.md` | `b0f6e928c01f` | capacidade_nova | A listagem de instalações do admin ganha atalhos de acompanhar, editar e suspender em cada linha |
| 1.85.0 | `captacao-rotulo-longo-3014.md` | `b0f6e928c01f` | nada_mudou | No detalhe de uma captação de webhook, o rótulo longo quebra dentro da própria coluna |
| 1.85.0 | `condicao-contem-ignora-acento-2973.md` | `b0f6e928c01f` | capacidade_nova | A condição "contém" das automações ignora acento e trata pontuação como espaço |
| 1.85.0 | `desmarcar-exemplo-tira-trechos-do-rag-3042.md` | `b0f6e928c01f` | nada_mudou | Desmarcar uma conversa como exemplo para a IA tira o que o agente já tinha aprendido dela |
| 1.85.0 | `etiquetas-do-negocio-no-funil-2979.md` | `b0f6e928c01f` | capacidade_nova | Etiquetas do negócio no funil — o mesmo editor do Inbox |
| 1.85.0 | `exportar-contatos-em-csv-e-vcard-2759.md` | `b0f6e928c01f` | capacidade_nova | A tela de Contatos passa a exportar o que ela mesma importa, em CSV e vCard |
| 1.85.0 | `funil-mostra-chance-e-aviso-salvos-2999.md` | `b0f6e928c01f` | nada_mudou | Configurações › Funis mostra a chance de fechamento que você salvou, e apagá-la passa a gravar |
| 1.85.0 | `guias-curtas-na-barra-da-conversa-3003.md` | `b0f6e928c01f` | nada_mudou | Os botões da barra da conversa agora dizem o que acontece antes do clique |
| 1.85.0 | `inbox-lote-legivel-2990.md` | `b0f6e928c01f` | nada_mudou | As ações em lote da caixa de entrada ficam legíveis e o aviso concorda em número |
| 1.85.0 | `mcp-abrir-conversa-valida-a-mensagem-antes.md` | `b0f6e928c01f` | nada_mudou | A ferramenta de integração que abre conversa e envia confere a mensagem antes de abrir |
| 1.85.0 | `nome-do-whatsapp-nas-respostas-do-integrador-3000.md` | `b0f6e928c01f` | nada_mudou | As respostas prontas do integrador preenchem {{nome}} com o nome do perfil do WhatsApp |
| 1.85.0 | `painel-diz-qual-veto-2975.md` | `b0f6e928c01f` | nada_mudou | Painel de revisão diz qual trava barrou a sugestão de resposta |
| 1.85.0 | `perda-no-painel-da-conversa-2871.md` | `b0f6e928c01f` | capacidade_nova | Marcar o negócio como perdido pelo painel da conversa |
| 1.85.0 | `recolher-painel-e-abrir-no-funil-3004.md` | `b0f6e928c01f` | capacidade_nova | Recolher o painel do contato e abrir o negócio no quadro do funil, sem sair do Inbox |
| 1.85.0 | `regras-de-atendimento-por-numero-2837.md` | `b0f6e928c01f` | capacidade_nova | Cada número de WhatsApp pode ter o seu jeito de distribuir as conversas |
| 1.85.0 | `visibilidade-da-conversa-na-atribuicao-e-eventos.md` | `b0f6e928c01f` | nada_mudou | A visibilidade de cada conversa vale também na atribuição e no registro de eventos |
| 1.86.0 | `anuncio-na-conversa-e-no-painel.md` | `4ed2c7fb265d` | capacidade_nova | O anúncio que trouxe o cliente aparece na conversa e no painel |
| 1.86.0 | `campo-do-contato-ou-do-negocio-2791.md` | `4ed2c7fb265d` | exige_acao | No funil, cada campo personalizado agora diz se é do contato ou do negócio |
| 1.86.0 | `campo-lista-pesquisavel-2521.md` | `4ed2c7fb265d` | capacidade_nova | Campo personalizado do tipo lista pesquisável |
| 1.86.0 | `caso-link-ver-conversa-3082.md` | `4ed2c7fb265d` | capacidade_nova | O detalhe do caso leva direto à conversa do cliente |
| 1.86.0 | `exemplo-para-a-ia-na-lista-de-conversas-3006.md` | `4ed2c7fb265d` | capacidade_nova | Marcar um atendimento como exemplo para a IA, direto na lista de conversas |
| 1.86.0 | `janela-do-lote-pela-elegibilidade-3044.md` | `4ed2c7fb265d` | nada_mudou | Conversa marcada como exemplo e resolvida dias depois entra no aprendizado da IA |
| 1.86.0 | `motivo-da-passagem-pelo-agente.md` | `4ed2c7fb265d` | capacidade_nova | A IA distingue uma etapa que precisa da equipe de um pedido de atendente |
| 1.86.0 | `next-16-4-1-correcao-de-seguranca-3053.md` | `4ed2c7fb265d` | nada_mudou | O Next.js sobe para 16.4.1, com correção de segurança |
| 1.86.0 | `nome-da-agenda-do-celular.md` | `4ed2c7fb265d` | capacidade_nova | A caixa de entrada mostra o nome salvo na agenda do celular, só para a equipe |
| 1.86.0 | `seletor-resiste-traducao-do-navegador.md` | `4ed2c7fb265d` | nada_mudou | Trocar a localização no primeiro acesso não derruba a tela traduzida pelo navegador |
| 1.87.0 | `campanha-no-teto-nao-trava-a-seguinte-3102.md` | `e76bf75ce67d` | nada_mudou | Duas campanhas no mesmo número passam a dividir o dia |
| 1.87.0 | `etiquetas-da-ficha-com-autocompletar-2732.md` | `e76bf75ce67d` | capacidade_nova | As etiquetas em "Editar contato" passam a sugerir as que já existem na empresa |
| 1.87.0 | `filtro-de-palavra-chave-do-agente-2679.md` | `e76bf75ce67d` | exige_acao | O filtro de palavras do agente passa a valer |
| 1.87.0 | `foto-pela-conexao-do-contato.md` | `e76bf75ce67d` | nada_mudou | A foto de perfil do contato volta a aparecer quando a empresa tem Instagram ou Facebook ligado |
| 1.87.0 | `mfa-sem-segunda-ida-ao-gotrue.md` | `e76bf75ce67d` | nada_mudou | As telas do CRM deixam de consultar o login duas vezes só para conferir a verificação em duas etapas |
| 1.87.0 | `padrao-do-campo-2730.md` | `e76bf75ce67d` | capacidade_nova | Campo personalizado pode exigir um formato, com a frase de erro que você escrever |
| 1.87.0 | `passo-de-ia-fora-da-janela-nao-morre-3103.md` | `e76bf75ce67d` | nada_mudou | Follow-up escrito pela IA fora do horário de envio espera a janela em vez de morrer |
| 1.87.0 | `rotulo-do-tipo-de-campo-3037.md` | `e76bf75ce67d` | nada_mudou | Seletor de tipo de campo do funil fala em português, não em nome técnico |
| 1.87.0 | `rotulo-unico-do-tipo-3095.md` | `e76bf75ce67d` | nada_mudou | O mesmo tipo de campo tem o mesmo nome na captação e nos funis |
| 1.87.0 | `sincronizar-agenda-do-celular-2736.md` | `e76bf75ce67d` | capacidade_nova | Contatos ganham o botão "Sincronizar agenda" que importa os contatos salvos no celular conectado |
| 1.87.0 | `sugestao-sem-resposta-nao-e-erro.md` | `e76bf75ce67d` | nada_mudou | Sugerir resposta" deixa de culpar a configuração quando o agente termina sem propor resposta |
| 1.87.0 | `telefone-de-ficha-vazia.md` | `e76bf75ce67d` | capacidade_nova | O telefone que o cliente informa pode entrar sozinho na ficha sem número |
| 1.87.0 | `textos-fora-da-traducao-e-idioma-das-telas-de-acesso.md` | `e76bf75ce67d` | nada_mudou | O cadastro e o login seguem o idioma do navegador, e as telas de sequência deixam de mostrar português em espanhol |
| 1.88.0 | `3127-nome-do-funil-nao-some.md` | `25161a705920` | nada_mudou | Na tela Funis, o nome do funil não some mais sob os selos e os botões ficam dentro do cartão |
| 1.88.0 | `3295-portas-pessoais-na-interface-simplificada.md` | `25161a705920` | nada_mudou | A interface simplificada mostra as quatro portas pessoais de Configurações, incluindo Notificações e App no celular |
| 1.88.0 | `agentes-de-ia-dizem-agente-2997.md` | `25161a705920` | nada_mudou | A tela de Agentes de IA deixa de dizer "agent" no menu, na janela de renomear e no formulário |
| 1.88.0 | `apagada-visibilidade-e-trilha-3277.md` | `25161a705920` | capacidade_nova | Mensagem apagada fica cinza, diz quem apagou, e o apagamento pelo aplicativo entra na auditoria |
| 1.88.0 | `assistencia-sem-faixa-vazia-3027.md` | `25161a705920` | nada_mudou | Assistência do agente deixa de ocupar faixa sem sugestão |
| 1.88.0 | `atendente-sem-nome-nao-e-um-codigo-3023.md` | `25161a705920` | nada_mudou | Quem não tem nome no cadastro aparece como "Atendente sem nome", e não como um código |
| 1.88.0 | `aviso-do-espelho-abre-o-negocio.md` | `25161a705920` | nada_mudou | O aviso "o assistente quis marcar um negócio como perdido" passa a abrir o negócio |
| 1.88.0 | `canvas-do-designer-aparece-3153.md` | `25161a705920` | nada_mudou | O quadro do designer de automações não depende mais da altura da página para aparecer |
| 1.88.0 | `casos-detalhe-no-celular.md` | `25161a705920` | nada_mudou | Abra os detalhes de um Caso no celular em orientação vertical |
| 1.88.0 | `central-nao-mente-para-o-viewer-3147.md` | `25161a705920` | nada_mudou | A Central de avisos não diz mais "nenhum aviso em aberto" a quem não alcança a Central |
| 1.88.0 | `composer-de-toque-e-audio-no-iphone.md` | `25161a705920` | capacidade_nova | No celular, a tecla de retorno quebra linha, os campos não ampliam a tela e o áudio que o aparelho não toca é convertido na hora |
| 1.88.0 | `contatos-em-cartao-no-celular.md` | `25161a705920` | nada_mudou | No celular, a lista de contatos aparece em cartões que cabem na tela |
| 1.88.0 | `conversa-em-tela-cheia-no-celular.md` | `25161a705920` | capacidade_nova | No celular, a conversa aberta ocupa a tela inteira e o voltar leva de volta à lista sem reabrir a conversa |
| 1.88.0 | `conversoes-abre-o-negocio-no-quadro-3062.md` | `25161a705920` | nada_mudou | Os links de Conversões abrem o negócio, não a lista de funis |
| 1.88.0 | `cota-de-campos-do-funil-3111.md` | `25161a705920` | capacidade_nova | O funil volta a ter os 50 campos do negócio — os campos do contato não ocupam mais essa cota |
| 1.88.0 | `cpf-e-email-repetido-viram-409-3084.md` | `25161a705920` | nada_mudou | CPF ou e-mail já usado por outro contato responde 409, não "erro interno |
| 1.88.0 | `desligamento-do-worker-comeca-no-sinal-2823.md` | `25161a705920` | nada_mudou | O prazo do desligamento do worker começa no sinal e cabe no prazo do kit |
| 1.88.0 | `dica-no-icone-de-anexo-e-emoji-3268.md` | `25161a705920` | capacidade_nova | Os ícones de anexo e de emoji do compositor mostram a dica ao passar o mouse |
| 1.88.0 | `divisor-da-lista-aproveita-o-painel-recolhido-3046.md` | `25161a705920` | nada_mudou | O divisor da lista aproveita o espaço do painel do contato recolhido |
| 1.88.0 | `dossie-campos-antes-da-linha-do-tempo-3181.md` | `25161a705920` | capacidade_nova | Dossiê do negócio com os campos antes da linha do tempo e seções recolhíveis |
| 1.88.0 | `eco-carimbado-no-meio-nao-pausa-a-ia-3165.md` | `25161a705920` | nada_mudou | A resposta enviada pelo CRM parou de ser confundida com alguém digitando no celular |
| 1.88.0 | `eco-da-linha-sem-id-nao-pausa-a-ia-3138.md` | `25161a705920` | nada_mudou | O eco da mensagem que a IA acabou de enviar não pausa mais a IA |
| 1.88.0 | `encaminhar-mensagem-2835.md` | `25161a705920` | capacidade_nova | No chat, uma mensagem pode ser encaminhada para outra conversa |
| 1.88.0 | `endereco-smtp-sem-texto-cru-2804.md` | `25161a705920` | capacidade_nova | Servidor de e-mail aceita nome de relé com "_" e explica o formato sem erro cru do banco |
| 1.88.0 | `etiquetas-paginadas.md` | `25161a705920` | capacidade_nova | Etiquetas podem ser pesquisadas e paginadas além das primeiras 500 |
| 1.88.0 | `etiquetas-sugerem-pelo-que-se-digita-3180.md` | `25161a705920` | nada_mudou | As etiquetas sugeridas filtram pelo que se digita, e as mais usadas vêm primeiro |
| 1.88.0 | `falha-da-sugestao-sai-quando-a-conversa-anda.md` | `25161a705920` | nada_mudou | O aviso de sugestão que falhou sai da tela quando a conversa anda |
| 1.88.0 | `funis-listas-longas-recolhidas-3176.md` | `25161a705920` | capacidade_nova | Configurações › Funis abre rápido com listas longas, e a lista agora exporta CSV |
| 1.88.0 | `gatilho-de-data-do-funil-envia-no-whatsapp-3286.md` | `25161a705920` | nada_mudou | A regra com gatilho de data do funil voltou a enviar a mensagem no WhatsApp |
| 1.88.0 | `inbox-sem-regra-de-escrita-na-leitura-das-conexoes-3202.md` | `25161a705920` | nada_mudou | A lista de conversas da Inbox deixa de travar quando a organização tem muitas conversas |
| 1.88.0 | `linha-dos-graficos-de-uso-aparece.md` | `25161a705920` | nada_mudou | A linha do gráfico de mensagens do painel da instalação passa a aparecer, e as caixas de detalhe ganham a borda e o fundo do tema |
| 1.88.0 | `mediana-da-primeira-resposta-no-desempenho-3265.md` | `25161a705920` | capacidade_nova | A tela Desempenho mostra a mediana da 1ª resposta ao lado da média |
| 1.88.0 | `mfa-motivo-da-falha-no-log-do-servidor.md` | `25161a705920` | nada_mudou | A falha ao ativar a verificação em duas etapas deixa o motivo no log do servidor |
| 1.88.0 | `moeda-papel-e-telefone-do-pais.md` | `25161a705920` | nada_mudou | O campo de moeda, o convite e os exemplos de telefone seguem a organização |
| 1.88.0 | `motivo-da-falha-frase-unica.md` | `25161a705920` | nada_mudou | Mensagem que falhou não mostra mais o texto técnico do canal, e a recusa de um modelo diz a causa |
| 1.88.0 | `novo-lead-mostra-campos-da-etapa-3038.md` | `25161a705920` | nada_mudou | O formulário de novo lead mostra os campos que a etapa exige |
| 1.88.0 | `opt-out-com-assinatura-da-atendente-3078.md` | `25161a705920` | nada_mudou | O PARAR que vem depois da assinatura da atendente passa a bloquear o contato |
| 1.88.0 | `optout-encerra-demanda-aberta-3288.md` | `25161a705920` | nada_mudou | Quando o contato pede PARAR, a demanda aberta dele é encerrada como encerrada pelo cliente |
| 1.88.0 | `pedido-novo-em-caso-aberto-3097.md` | `25161a705920` | nada_mudou | A IA passa a ser instruída a não dizer que a equipe foi acionada quando ninguém foi avisado |
| 1.88.0 | `quadro-do-funil-coluna-vazia-acompanha-a-rolagem.md` | `25161a705920` | nada_mudou | No quadro do funil, a coluna vazia acompanha a rolagem e o cabeçalho preso mantém o topo |
| 1.88.0 | `reenvio-de-mensagem-que-falhou.md` | `25161a705920` | capacidade_nova | Mensagem que falhou mostra o motivo e pode ser enviada de novo pela própria conversa |
| 1.88.0 | `remetente-da-organizacao-no-email-da-automacao-3287.md` | `25161a705920` | capacidade_nova | O e-mail que as automações mandam ao seu cliente passa a sair com o nome e o "responder para" da sua empresa |
| 1.88.0 | `remetente-nome-de-exibicao-padronizado.md` | `25161a705920` | nada_mudou | O nome de exibição do remetente dos e-mails passa a ser formatado de forma padronizada |
| 1.88.0 | `rodape-volta-ao-piso-3061.md` | `25161a705920` | nada_mudou | A faixa vazia embaixo do conteúdo sai quando a barra de abas do celular é escondida |
| 1.88.0 | `router-membro-publica-sem-numero-3284.md` | `25161a705920` | nada_mudou | Especialista de um roteador de intenções pode ser publicado sem número próprio |
| 1.88.0 | `sino-so-para-quem-alcanca-a-central-3163.md` | `25161a705920` | nada_mudou | O sino de avisos deixa de aparecer para quem não alcança a Central |
| 1.88.0 | `telas-de-acesso-sem-texto-cru.md` | `25161a705920` | nada_mudou | As telas de acesso deixam de mostrar mensagem técnica, e a aba segue o idioma da tela |
| 1.88.0 | `telefone-da-captura-emite-o-gatilho-3283.md` | `25161a705920` | nada_mudou | O telefone gravado sozinho na ficha também acorda a regra "Quando um contato ganhar um telefone |
| 1.88.0 | `telefone-ganho-nos-quatro-caminhos-3315.md` | `25161a705920` | capacidade_nova | Automação "contato ganhou telefone" passa a rodar também na ingestão de canal e no cron de telefones |
| 1.88.0 | `telefone-nacional-do-cadastro-manual-3301.md` | `25161a705920` | capacidade_nova | Cadastro de contato aceita o telefone como o brasileiro escreve e grava o +55 sozinho |
| 1.88.0 | `texto-criar-funil.md` | `25161a705920` | nada_mudou | Os avisos sobre funil apontam para onde as coisas realmente estão |
| 1.88.0 | `traco-do-turno-do-agente.md` | `25161a705920` | capacidade_nova | Cada turno do agente passa a deixar o registro do que aconteceu nele |
| 1.88.0 | `turno-adiado-nao-roteia-duas-vezes.md` | `25161a705920` | nada_mudou | O turno adiado pelo horário do agente não conta roteamento duas vezes |
| 1.88.0 | `worker-pdf-import-tsx.md` | `25161a705920` | nada_mudou | Um PDF recebido no WhatsApp não derruba mais o worker |
| 1.89.0 | `aviso-de-opt-out-nao-manda-bloquear-1713.md` | `eff74bd0ab63` | nada_mudou | O aviso de suspeita de opt-out na Central para de mandar a equipe bloquear o contato à mão |
| 1.89.0 | `aviso-do-espelho-nomeia-a-etapa-3148.md` | `eff74bd0ab63` | nada_mudou | O aviso do espelho do funil nomeia a etapa do quadro, não o passo interno do assistente |
| 1.89.0 | `aviso-no-whatsapp-remover-destinatario-3338.md` | `eff74bd0ab63` | capacidade_nova | Dá para remover o destinatário dos avisos e devolver o número ao Inbox |
| 1.89.0 | `celular-f4-ia.md` | `eff74bd0ab63` | nada_mudou | No celular, dá para pausar agente, abrir a Central de avisos e acompanhar a IA com o dedo |
| 1.89.0 | `celular-f4-painel-e-relatorios.md` | `eff74bd0ab63` | nada_mudou | No celular, Desempenho e Atividades cabem na tela, e Performance por atendente vira cartão |
| 1.89.0 | `celular-f4-toque-nos-controles.md` | `eff74bd0ab63` | nada_mudou | No celular, interruptores, menus, abas e a gaveta de navegação respondem ao dedo sem erro de toque |
| 1.89.0 | `codigos-de-recuperacao-antigos-saem.md` | `eff74bd0ab63` | capacidade_nova | Os códigos de recuperação antigos saem, e a tela de Segurança pede para gerar novos |
| 1.89.0 | `codigos-de-recuperacao-pedem-o-codigo-do-aplicativo.md` | `eff74bd0ab63` | capacidade_nova | Códigos de recuperação passam a funcionar no login, e gerar novos pede o código do aplicativo |
| 1.89.0 | `estoque-da-planilha-nao-inventa-quantidade.md` | `eff74bd0ab63` | nada_mudou | A importação do catálogo recusa estoque inválido em vez de mudar a quantidade |
| 1.89.0 | `etapa-pelo-dossie.md` | `eff74bd0ab63` | capacidade_nova | Mudar a etapa do negócio direto no painel do card |
| 1.89.0 | `followup-dormente-cancelavel-3263.md` | `eff74bd0ab63` | nada_mudou | Cancelar um acompanhamento que espera a vez do contato encerra de verdade, em vez de dizer que já acabou |
| 1.89.0 | `marca-de-quem-foi-apagado-a-pedido.md` | `eff74bd0ab63` | nada_mudou | Quem foi apagado a pedido fica marcado, para a importação do histórico do WhatsApp não trazê-lo de volta |
| 1.89.0 | `meta-mensal-e-progresso-no-desempenho.md` | `eff74bd0ab63` | capacidade_nova | A empresa define a meta do mês e o Desempenho mostra o quanto falta para ela |
| 1.89.0 | `minhas-tarefas-no-celular.md` | `eff74bd0ab63` | capacidade_nova | Tarefas ganha o filtro "Minhas", e o lembrete abre direto nas suas tarefas |
| 1.89.0 | `monitoramento-nao-confunde-login-com-banco.md` | `eff74bd0ab63` | nada_mudou | O monitoramento de saúde não confunde mais a tela de login com o banco de dados |
| 1.89.0 | `painel-da-conversa-mostra-o-follow-up-3178.md` | `eff74bd0ab63` | capacidade_nova | Painel da conversa mostra e controla o follow-up do contato |
| 1.89.0 | `skill-entra-pela-etiqueta.md` | `eff74bd0ab63` | capacidade_nova | Uma skill também entra pela etiqueta da conversa ou do contato |
| 1.90.0 | `biblioteca-de-email-10-1-4-3384.md` | `d682ab8ea711` | nada_mudou | A biblioteca de envio de e-mail foi atualizada para a 10.1.4 |
| 1.90.0 | `caminho-real-das-etapas-do-funil-nos-avisos.md` | `d682ab8ea711` | nada_mudou | Os avisos que mandavam a "Configurações › Funis" agora mostram o caminho que existe no menu |
| 1.90.0 | `captura-da-meta-sem-401.md` | `d682ab8ea711` | nada_mudou | O endereço de captura da Meta abre o WhatsApp |
| 1.90.0 | `contatos-filtro-bloqueados.md` | `d682ab8ea711` | capacidade_nova | A API de contatos filtra quem pediu para não ser incomodado |
| 1.90.0 | `cpf-pela-plataforma-pede-o-codigo-da-sessao.md` | `d682ab8ea711` | nada_mudou | Ver o CPF de um contato pela administração da plataforma segue a mesma regra de acesso das alterações |
| 1.90.0 | `eventos-respeitam-adiamento-concorrente.md` | `d682ab8ea711` | nada_mudou | Eventos respeitam o intervalo de nova tentativa com processadores concorrentes |
| 1.90.0 | `ferramentas-no-idioma-da-conversa.md` | `d682ab8ea711` | nada_mudou | O agente escreve a mensagem, a busca e o caso no idioma da conversa, não em português fixo |
| 1.90.0 | `ficha-do-contato-com-alvos-de-toque.md` | `d682ab8ea711` | nada_mudou | No celular, os botões da ficha do contato têm o tamanho do dedo |
| 1.90.0 | `filtro-de-palavra-chave-decide-a-entrada-3142.md` | `d682ab8ea711` | nada_mudou | O filtro de palavras do agente passa a decidir a entrada da conversa, não cada mensagem |
| 1.90.0 | `importacao-do-historico-confere-a-conversa-antes-de-gravar.md` | `d682ab8ea711` | nada_mudou | A importação do histórico confere a conversa inteira antes de gravar a primeira mensagem dela |
| 1.90.0 | `inbox-acompanha-ultima-mensagem.md` | `d682ab8ea711` | nada_mudou | O inbox acompanha novas mensagens no computador e no celular |
| 1.90.0 | `lembrete-de-caso-parado-por-espera.md` | `d682ab8ea711` | capacidade_nova | O lembrete de caso parado vale para cada espera e tem cadência ajustável na Central |
| 1.90.0 | `quadro-do-funil-esconde-os-encerrados-antigos-2995.md` | `d682ab8ea711` | capacidade_nova | O quadro do funil pode esconder os negócios encerrados antigos |
| 1.90.0 | `tarefas-filtro-por-responsavel.md` | `d682ab8ea711` | capacidade_nova | A tela de Tarefas filtra por responsável |
| 1.90.0 | `telas-de-entrar-nao-travam-mais.md` | `d682ab8ea711` | nada_mudou | As telas de entrar e de verificação em duas etapas não ficam mais presas em "Verificando |
| 1.90.0 | `tipo-do-campo-sem-cortar-3099.md` | `d682ab8ea711` | nada_mudou | Funis: o seletor de tipo não corta mais os rótulos longos |
| 1.91.0 | `corrigir-dependencia-de-corpo-http.md` | `5abba7318d37` | nada_mudou | Atualização de segurança de dependência HTTP |
| 1.91.0 | `deploy-sem-404-longo.md` | `5abba7318d37` | nada_mudou | Atrás do Traefik da hospedagem com Docker antigo, a atualização deixa o domínio fora do ar por segundos, não por meio minuto |
| 1.91.0 | `trava-de-numero-novo-segura-os-retornos-automaticos.md` | `5abba7318d37` | exige_acao | A trava de número novo passa a segurar os retornos automáticos até você liberar o número na Central |
| 1.92.0 | `midia-da-mensagem-respeita-organizacao.md` | `f6772a67487b` | nada_mudou | Acesso à mídia das conversas respeita a organização ativa |
| 1.93.0 | `2613-fallback-e-nome-ao-baixar.md` | `9ba6adec6cfa` | nada_mudou | O cartão do documento diz "Documento XLSX" quando não há nome, e o download usa o nome original |
| 1.93.0 | `derivacao-de-midia-respeita-organizacao.md` | `9ba6adec6cfa` | nada_mudou | Leitura automática de mídia confere a organização do arquivo |
| 1.93.0 | `fixture-de-retencao-independe-do-horario.md` | `9ba6adec6cfa` | nada_mudou | Teste de retenção independe do horário de execução |
| 1.93.0 | `propriedade-da-fila-interna.md` | `9ba6adec6cfa` | nada_mudou | Segurança da fila interna de trabalho |
| 1.94.0 | `faixa-de-conexao-respeita-canal-do-atendente.md` | `4e2442da3ca1` | nada_mudou | A faixa de conexão caída respeita as regras de acesso da sessão |
| 1.95.0 | `contatos-importar-identidade-mesclada.md` | `b4da4f1effbb` | nada_mudou | A importação de contatos desconsidera identificadores que ficaram só na ficha mesclada |
| 1.95.0 | `crons-ociosos-param-de-gravar-sem-mudanca-3695.md` | `b4da4f1effbb` | nada_mudou | Três rotinas de fundo deixam de gravar no banco quando nada mudou |
| 1.95.0 | `e2e-715-ritmo-do-canal-na-fixture.md` | `b4da4f1effbb` | nada_mudou | Teste da recuperação de faltas deixa de depender da lentidão das telas |
| 1.95.0 | `eco-do-aviso-em-modo-privacidade-3716.md` | `b4da4f1effbb` | nada_mudou | O aviso de caso não abre mais conversa com o número da equipe quando o WhatsApp está em modo privacidade |
| 1.95.0 | `entrar-com-google-no-mesmo-dominio.md` | `b4da4f1effbb` | nada_mudou | Entrar com Google abre a tela do Google também quando o Supabase responde no domínio do CRM |
| 1.95.0 | `es-guardar-e-iniciar-conversacion.md` | `b4da4f1effbb` | nada_mudou | Em espanhol, o botão de salvar e abrir a conversa deixa de misturar português |
| 1.95.0 | `etapa-de-entrada-ao-trocar-de-funil.md` | `b4da4f1effbb` | capacidade_nova | Levar para outro funil deixa escolher a etapa de entrada |
| 1.95.0 | `grants-explicitos-das-tabelas-do-apendice.md` | `b4da4f1effbb` | nada_mudou | As tabelas criadas pela atualização recebem permissões explícitas e continuam acessíveis depois da mudança da Supabase de 30/10 |
| 1.95.0 | `guias-do-hub-na-ordem-de-instalacao.md` | `b4da4f1effbb` | nada_mudou | Guias do hub do CRM aparecem na ordem em que foram instalados |
| 1.95.0 | `health-projeto-supabase-indisponivel.md` | `b4da4f1effbb` | nada_mudou | O diagnóstico de saúde separa o projeto Supabase fora do ar da lentidão |
| 1.95.0 | `menu-prefetch-so-por-intencao.md` | `b4da4f1effbb` | nada_mudou | O menu pede a tela só quando alguém vai para ela |
| 1.95.0 | `midia-retenta-leitura-da-conexao.md` | `b4da4f1effbb` | nada_mudou | Mídias recebidas voltam a tentar após falha ao consultar a conexão |
| 1.95.0 | `negocio-guarda-valor-recorrente.md` | `b4da4f1effbb` | capacidade_nova | O negócio guarda o valor único e a mensalidade, cada um no seu campo |
| 1.95.0 | `painel-avisa-reescrita-barrada.md` | `b4da4f1effbb` | capacidade_nova | Sugestão de resposta avisa quando uma versão anterior foi barrada, com a causa |
| 1.95.0 | `titulo-do-modal-quebra-linha.md` | `b4da4f1effbb` | nada_mudou | O título das janelas não fica mais cortado quando traz um nome longo |
| 1.96.0 | `dica-no-icone-sugerir-resposta-3268.md` | `4b29b4071eb1` | capacidade_nova | O ícone "Sugerir resposta" do compositor também mostra a dica ao passar o mouse |
| 1.96.0 | `etiquetas-criar-so-o-que-nao-existe-3180.md` | `4b29b4071eb1` | capacidade_nova | Etiquetas: a opção de criar vem por último e só quando não existe |
| 1.96.0 | `falta-confirmada-cancela-ao-responder-3400.md` | `4b29b4071eb1` | nada_mudou | Follow-up de falta confirmada: a resposta do paciente encerra a sequência, como a tela mostrava |
| 1.96.0 | `funil-troca-de-etiqueta-no-filtro-1208.md` | `4b29b4071eb1` | nada_mudou | No funil, trocar uma etiqueta do filtro por outra não soma mais as duas |
| 1.96.0 | `oferta-de-humano-apos-reconhecimento-3725.md` | `4b29b4071eb1` | nada_mudou | Oferecer atendimento humano depois de um "Entendi!" não abre mais caso automático |
| 1.96.0 | `passo-depois-do-portao-declarado-3773.md` | `4b29b4071eb1` | nada_mudou | Passo novo abaixo do portão do piso ocioso deixa de nascer desligado sem ninguém ver |
| 1.96.0 | `piso-ocioso-dos-crons-3731.md` | `4b29b4071eb1` | nada_mudou | Os crons da prospecção, das campanhas, do histórico e da agenda Google param de consultar o banco quando não há nada para fazer |
| 1.96.0 | `titulo-livre-no-compromisso-3766.md` | `4b29b4071eb1` | capacidade_nova | O compromisso da agenda pode ter um título próprio, digitado na hora de marcar |
| 1.97.0 | `a-porta-do-modo-administrador-abre.md` | `7b3c3e9828fd` | nada_mudou | O menu do usuário leva ao modo administrador de primeira |
| 1.97.0 | `aprendizado-com-prazo-2369.md` | `7b3c3e9828fd` | capacidade_nova | Aprendizado da Memória da IA pode ter prazo e sai sozinho da conversa depois dele |
| 1.97.0 | `atendimento-alerta-humano-nome-informado.md` | `7b3c3e9828fd` | capacidade_nova | Avise a equipe na transferência humana e preencha nomes informados no atendimento |
| 1.97.0 | `equipe-membros-sem-erro-para-quem-nao-gerencia.md` | `7b3c3e9828fd` | nada_mudou | A tela Equipe não mostra mais erro a quem atende ou só consulta |
| 1.97.0 | `foto-do-produto-na-planilha.md` | `7b3c3e9828fd` | capacidade_nova | A planilha de produtos aceita a foto por URL |
| 1.97.0 | `repasse-alegado-sem-objeto-e-promessa.md` | `7b3c3e9828fd` | nada_mudou | O agente não diz mais "já encaminhei" sem que alguém tenha sido acionado de fato |
| 1.97.0 | `saida-da-etapa-cancela-o-toque-3603.md` | `7b3c3e9828fd` | capacidade_nova | Sair da etapa agora cancela o toque pendente do follow-up — e o operador vê o motivo na fila |
| 1.98.0 | `3701-worker-para-de-consultar-o-banco-a-toa-quando-nao-ha-movimento.md` | `3ef87d52340e` | nada_mudou | O worker para de consultar o banco a cada 10 segundos quando não há movimento |
| 1.98.0 | `3719-formulario-so-com-email-cria-e-completa-o-contato.md` | `3ef87d52340e` | capacidade_nova | Formulário que manda só nome e e-mail cria o contato, e o envio completa telefone ou e-mail que faltavam na ficha |
| 1.98.0 | `3739-rodizio-pula-conversa-cujo-caso-nao-pede-ninguem.md` | `3ef87d52340e` | nada_mudou | O rodízio deixa de entregar conversa cujo caso já foi concluído ou está esperando o cliente responder |
| 1.98.0 | `3793-marca-org-previa-escura-usa-logo-escuro.md` | `3ef87d52340e` | nada_mudou | A tela de Marca da organização mostra o logo escuro na prévia e deixa removê-lo |
| 1.98.0 | `3819-encerrar-caso-sem-avisar-o-cliente.md` | `3ef87d52340e` | capacidade_nova | Caso que já se resolveu pode ser encerrado sem mandar mensagem ao cliente |
| 1.98.0 | `barra-de-rolagem-acompanha-o-tema-3789.md` | `3ef87d52340e` | nada_mudou | A barra de rolagem acompanha a paleta do tema escolhido |
| 1.98.0 | `fila-do-agente-economia-opcional-de-consultas-3688.md` | `3ef87d52340e` | capacidade_nova | A fila de respostas do agente ganhou um modo econômico opcional, que reduz as consultas ao banco com o sistema parado |
| 1.98.0 | `fundo-da-coluna-do-funil.md` | `3ef87d52340e` | nada_mudou | Coluna do funil, painel da agenda e hover das ações voltam a ter fundo |
| 1.98.0 | `inbox-atualizacao-sem-refazer-busca-2366.md` | `3ef87d52340e` | nada_mudou | A lista do Inbox não pisca mais quando uma automação atualiza a conversa |
| 1.98.0 | `medir-acervo-waha-3377.md` | `3ef87d52340e` | nada_mudou | Medição do acervo do WhatsApp: memória e disco com histórico grande |
| 1.98.0 | `realtime-sem-consumidor-sai-da-publicacao-3697.md` | `3ef87d52340e` | nada_mudou | Três tabelas que nenhuma tela acompanha ao vivo deixam de pesar a cada gravação |
| 1.98.0 | `resposta-nao-e-segurada-pelo-limite-do-dia.md` | `3ef87d52340e` | nada_mudou | A IA responde quem escreveu mesmo depois de o número bater o limite do dia |
| 1.99.0 | `2916-retorno-sem-casos.md` | `0895c0e69edb` | nada_mudou | A promessa de retorno do assistente passa a ser verificada também com os casos humanos desligados |
| 1.99.0 | `baseline-e-cadeia-no-mesmo-schema.md` | `0895c0e69edb` | nada_mudou | Instalação e atualização passam a ser conferidas contra a cadeia de migrations |
| 1.99.0 | `cerca-do-alvo-de-toque-mede-a-caixa-3844.md` | `0895c0e69edb` | nada_mudou | A cerca do e2e do alvo de toque mede a caixa do alvo, e não um ponto a 1px da borda dela |
| 1.99.0 | `crons-de-minuto-saem-cedo-sem-recurso.md` | `0895c0e69edb` | nada_mudou | Quatro crons de minuto deixam de fazer consultas vazias quando não há trabalho |
| 1.99.0 | `e2e-corridas-da-faixa-e-do-carregando.md` | `0895c0e69edb` | nada_mudou | Dois testes de tela deixam de reprovar por acaso |
| 1.99.0 | `fluxos-ligados-a-etapa-do-funil-3603.md` | `0895c0e69edb` | capacidade_nova | A etapa do funil mostra quais fluxos de follow-up disparam ao entrar nela |
| 1.99.0 | `fotos-do-produto-pela-api-3858.md` | `0895c0e69edb` | capacidade_nova | A API de produto aceita fotos por URL — o servidor baixa, guarda e a URL deixa de ser a fonte |
| 1.99.0 | `limite-do-segundo-fator-3853.md` | `0895c0e69edb` | nada_mudou | O limite de tentativas do código de verificação em duas etapas vale também na troca de senha |
| 1.99.0 | `o-badge-das-abas-para-de-divergir-na-hidratacao-3736.md` | `0895c0e69edb` | nada_mudou | O Inbox para de dar erro de hidratação quando a contagem das abas chega durante o carregamento |
| 1.100.0 | `3363-resposta-no-negocio.md` | `67b34df8f665` | capacidade_nova | A pergunta do roteiro de atendimento pode gravar a resposta no card do negócio, e cada negócio responde por si |
| 1.100.0 | `3877-feriado-no-contexto.md` | `67b34df8f665` | capacidade_nova | O agente passa a saber quando hoje ou amanhã é feriado nacional |
| 1.100.0 | `3923-follow-up-sem-numero-conectado.md` | `67b34df8f665` | nada_mudou | Inscrever no follow-up sem número de WhatsApp conectado agora explica o que falta, em vez de dar erro |
| 1.100.0 | `agenda-fechar-horas-e-ver-na-grade.md` | `67b34df8f665` | capacidade_nova | A agenda fecha só algumas horas de um dia, e o que foi fechado aparece na grade |
| 1.100.0 | `busca-do-inbox-sem-acento-3918.md` | `67b34df8f665` | capacidade_nova | A busca do inbox acha o contato mesmo quando o acento não foi digitado |
| 1.100.0 | `busca-sem-acento-com-unaccent-em-outro-schema.md` | `67b34df8f665` | nada_mudou | A busca sem acento do inbox funciona também quando o banco já tinha a extensão de acentos ligada em outro lugar |
| 1.100.0 | `ordem-das-campanhas.md` | `67b34df8f665` | capacidade_nova | A tabela de campanhas do Meta Ads abre pela campanha mais recente |
| 1.100.0 | `passagem-sem-moldura-de-midia.md` | `67b34df8f665` | nada_mudou | O cartão da passagem mostra a transcrição do áudio, e não a instrução interna da IA |
| 1.100.0 | `teto-de-memoria-pelo-env.md` | `67b34df8f665` | capacidade_nova | O teto de memória do app, do worker e do WAHA se ajusta pelo .env |
| 1.100.0 | `up-agente-ve-o-anuncio-mais-recente.md` | `67b34df8f665` | capacidade_nova | O agente de IA sabe por qual anúncio o contato voltou, não só por qual ele chegou |
| 1.100.0 | `up-catalogo-com-descricao.md` | `67b34df8f665` | capacidade_nova | A descrição do produto se escreve no cadastro e chega pela planilha |
| 1.100.0 | `up-etiquetas-do-negocio-no-painel.md` | `67b34df8f665` | capacidade_nova | As tags do negócio aparecem no painel da conversa |
| 1.100.0 | `up-followup-com-modelo-proprio.md` | `67b34df8f665` | capacidade_nova | O follow-up pode usar um modelo de IA próprio, diferente do que responde o cliente |
| 1.100.0 | `visibilidade-papel-unico.md` | `67b34df8f665` | nada_mudou | Menos recálculos de papel na visibilidade de conversas e negócios |
| 1.101.0 | `3731-piso-ocioso-das-filas.md` | `322e0afd01d0` | nada_mudou | O cron das filas vazias para de consultar o banco — instalação ociosa gasta menos cota |
| 1.101.0 | `3849-hora-da-fala-no-caso.md` | `322e0afd01d0` | nada_mudou | A hora de cada mensagem no caso humano |
| 1.101.0 | `3922-lista-de-produtos-cabe-no-celular.md` | `322e0afd01d0` | nada_mudou | A lista de produtos cabe no celular — o nome do produto e o botão Desativar aparecem |
| 1.101.0 | `3929-painel-de-provedores-no-celular.md` | `322e0afd01d0` | nada_mudou | No celular, o cabeçalho dos cartões de Provedores de IA usa a largura toda e o título não quebra mais palavra por palavra |
| 1.101.0 | `3951-publicar-acende-sem-recarregar.md` | `322e0afd01d0` | nada_mudou | Publicar acende logo depois de Salvar rascunho, sem recarregar a página |
| 1.101.0 | `agente-confere-o-que-o-cliente-atribui-a-empresa.md` | `322e0afd01d0` | nada_mudou | O agente confere nas mensagens da empresa antes de confirmar o que o cliente diz que a empresa já combinou |
| 1.101.0 | `contador-de-tarefas-no-menu.md` | `322e0afd01d0` | capacidade_nova | O menu mostra quantas tarefas em aberto são suas |
| 1.101.0 | `mcp-por-agente-confere-emissor-e-recurso.md` | `322e0afd01d0` | nada_mudou | Servidores MCP por agente conferem os dados de autorização e respeitam o tempo do atendimento |
| 1.101.0 | `quadro-preserva-prazo-de-releitura.md` | `322e0afd01d0` | nada_mudou | O quadro mantém o prazo da releitura mesmo quando a tela redesenha |
| 1.101.0 | `tarefas-filtro-por-funil.md` | `322e0afd01d0` | capacidade_nova | A tela de Tarefas ganha o filtro por funil |
| 1.102.0 | `3952-nome-de-agente-repetido-409.md` | `385a19756c2b` | nada_mudou | Nome de agente repetido vira 409 com a frase no campo, não 500 |
| 1.102.0 | `agente-avisa-modo-de-teste.md` | `385a19756c2b` | nada_mudou | A tela do agente diz quando o número está em modo de teste |
| 1.102.0 | `avatar-confere-acesso-ao-contato.md` | `385a19756c2b` | nada_mudou | A foto do contato respeita o acesso da sessão humana |
| 1.102.0 | `gatilho-de-etapa-parada-envia-4018.md` | `385a19756c2b` | nada_mudou | Regra de "lead parado N dias na mesma etapa" volta a enviar WhatsApp |
| 1.102.0 | `integridade-funil-etapa.md` | `385a19756c2b` | nada_mudou | O banco recusa negócio em etapa de outro funil ou de outra empresa |
| 1.102.0 | `mostrar-quando-com-mais-de-uma-condicao.md` | `385a19756c2b` | capacidade_nova | Campo do funil pode aparecer com mais de uma condição (OU) |
| 1.102.0 | `nome-de-quem-enviou-no-balao.md` | `385a19756c2b` | capacidade_nova | O balão da conversa mostra o nome de quem da equipe enviou |
| 1.102.0 | `perda-identifica-negocio.md` | `385a19756c2b` | nada_mudou | A confirmação de perda identifica o negócio |
| 1.102.0 | `standalone-bindings-canvas.md` | `385a19756c2b` | nada_mudou | A imagem conserva os bindings instalados do canvas no standalone |
| 1.102.0 | `teste-do-agente-diz-a-causa-4020.md` | `385a19756c2b` | nada_mudou | Teste do agente diz quando quem falhou foi o banco, em vez de mandar conferir credencial |
| 1.102.0 | `watchdog-parada-durante-tick.md` | `385a19756c2b` | nada_mudou | O watchdog respeita a parada durante a reconciliação |
| 1.102.0 | `webhooks-celular-sem-rolagem-lateral.md` | `385a19756c2b` | nada_mudou | Webhooks no celular não rola mais para o lado com fonte de nome longo |
| 1.103.0 | `3971-id-do-erro-no-log.md` | `89950ecff1d2` | nada_mudou | O ID que o aviso de erro mostra sempre existe no log do servidor |
| 1.103.0 | `4043-reordenar-campos-do-funil.md` | `89950ecff1d2` | capacidade_nova | Editor do funil reordena os campos personalizados: arraste ou use as setas |
| 1.103.0 | `4073-regiao-do-supabase-perto-da-vps.md` | `89950ecff1d2` | nada_mudou | Os guias escolhem a região do Supabase pela distância até a VPS |
| 1.103.0 | `4078-busca-do-encaminhar-ignora-acento.md` | `89950ecff1d2` | nada_mudou | A busca da janela Encaminhar acha o contato digitado sem acento |
| 1.103.0 | `4098-micro-exige-plano-pago.md` | `89950ecff1d2` | nada_mudou | Os runbooks de Supabase dizem que o Micro exige plano pago |
| 1.103.0 | `casos-estado-vazio-diz-quem-abre-caso.md` | `89950ecff1d2` | nada_mudou | A tela de Casos vazia diz quem abre caso e para onde vai o repasse |
| 1.103.0 | `runbooks-de-banco-na-vps-4096.md` | `89950ecff1d2` | nada_mudou | Runbooks de banco passam a mostrar o comando que funciona na VPS |
| 1.104.0 | `3849-a-cerca-das-reguas-de-data.md` | `700f7438cc05` | nada_mudou | A hora que vem do banco deixa de ser conferida contra um dublê |
| 1.104.0 | `3878-varredura-do-event-log-sem-corpo.md` | `700f7438cc05` | nada_mudou | A varredura de eventos não carrega mais o corpo de quem não vai processar |
| 1.104.0 | `4083-funis-recolhidos.md` | `700f7438cc05` | capacidade_nova | Etapas do funil: cada funil abre recolhido, um por vez |
| 1.104.0 | `4124-lotes-na-protecao-de-agenda.md` | `700f7438cc05` | nada_mudou | A proteção de agenda volta a valer em organizações com 430+ contatos abertos |
| 1.104.0 | `contatos-resposta-so-diz-se-ha-cpf.md` | `700f7438cc05` | exige_acao | As respostas da API de contatos dizem só se há CPF |
| 1.104.0 | `e2e-dos-papeis-espera-a-revelacao.md` | `700f7438cc05` | nada_mudou | O teste dos papéis do agente parou de reprovar por acaso |
| 1.104.0 | `marca-de-apagamento-cobre-todos-os-telefones.md` | `700f7438cc05` | nada_mudou | A marca de quem foi apagado a pedido cobre todos os telefones do contato |
| 1.105.0 | `3725-failsafe-de-passagem-e-resumo-do-caso.md` | `bb22f770ec90` | capacidade_nova | Fail-safe de passagem só abre caso com sinal de pessoa, o resumo abre pela última fala do cliente e a frase do aviso tem campo na tela |
| 1.105.0 | `agenda-expira-pendentes-cancelled-at.md` | `bb22f770ec90` | nada_mudou | Pedidos de horário que ninguém confirmou voltam a expirar e liberar a agenda |
| 1.105.0 | `cadastro-so-convite-nao-reabre-ao-salvar-outra-configuracao.md` | `bb22f770ec90` | exige_acao | Salvar outra configuração da instalação não reabre mais o cadastro fechado por SIGNUP_MODE |
| 1.105.0 | `followup-ia-le-o-card-do-negocio.md` | `bb22f770ec90` | nada_mudou | A mensagem por IA de um fluxo de follow-up passa a usar o card do negócio |
| 1.105.0 | `metricas-campanhas-acima-do-limite-de-resposta.md` | `bb22f770ec90` | nada_mudou | Métricas de campanhas leem além do limite de uma resposta do banco |
| 1.105.0 | `uploads-teto-sem-tamanho-declarado.md` | `bb22f770ec90` | nada_mudou | O teto de tamanho dos uploads vale também para envio sem tamanho declarado |
| 1.106.0 | `conversa-fechada-reabre-com-mensagem-fora-de-ordem-3015.md` | `e49e3a1de2f5` | nada_mudou | A conversa encerrada volta a reabrir quando a mensagem do cliente chega atrasada |
| 1.106.0 | `recusa-da-ficha-bloqueia-o-envio.md` | `e49e3a1de2f5` | nada_mudou | Uma recusa registrada pela API da ficha do contato passa a bloquear os envios |
| 1.107.0 | `1863-nota-apagada-chega-no-canal.md` | `a75f9341a1c0` | nada_mudou | A nota interna apagada some da tela dos outros atendentes, sem recarregar |
| 1.107.0 | `4168-busca-da-auditoria-ignora-acento.md` | `a75f9341a1c0` | nada_mudou | A busca dos filtros da Auditoria acha a empresa digitada sem acento |
| 1.107.0 | `4173-aprendizados-recolhidos.md` | `a75f9341a1c0` | nada_mudou | Aprendizados da memória recolhem — um aberto por vez |
| 1.107.0 | `bolhas-na-ordem-que-o-agente-escreveu.md` | `a75f9341a1c0` | nada_mudou | Quando o agente responde em várias mensagens, elas chegam na ordem em que ele escreveu |
| 1.108.0 | `4222-backups-no-mesmo-segundo.md` | `6391e1b313da` | nada_mudou | Dois backups no mesmo segundo não escrevem mais no mesmo arquivo |
| 1.108.0 | `inbox-horario-contraste.md` | `6391e1b313da` | nada_mudou | O horário na lista de conversas ficou legível |
| 1.109.0 | `3877-aviso-de-feriado.md` | `45784804b8ef` | capacidade_nova | O agente pode não atender em feriado nacional, e o aviso de fora do horário ganha texto próprio de feriado (opção desligada de fábrica) |
| 1.109.0 | `4422-anexo-acima-de-10mb-e-xml.md` | `45784804b8ef` | capacidade_nova | Anexos entre 10 e 50 MB passam a sair, e XML de nota fiscal é aceito como documento |
| 1.109.0 | `4467-guarda-do-contato-antes-da-janela.md` | `45784804b8ef` | nada_mudou | Automação de WhatsApp para contato que não pode receber é pulada na hora, com o motivo, em vez de esperar a janela de envio |
| 1.115.0 | `3677-health-diz-a-causa-do-banco.md` | `bb8342746f54` | capacidade_nova | O /api/v1/health diz a CAUSA do banco fora e aponta o runbook certo |
| 1.115.0 | `conexoes-qr-escaneavel.md` | `bb8342746f54` | nada_mudou | Reconectar um WhatsApp parado voltou a mostrar o QR, na ficha e pela faixa de alerta |
| 1.124.0 | `3851-teto-do-warmup-so-na-abordagem.md` | `d4e5cfded920` | capacidade_nova | O teto diário do número pode contar só a primeira mensagem a pessoa nova |
| 1.133.0 | `midia-recebida-nao-some-antes-de-ser-guardada.md` | `b864050c62a5` | nada_mudou | Arquivo recebido pelo WhatsApp não some antes de o CRM guardar, mesmo quando chegam vários de uma vez |
| 1.136.0 | `5659-midia-do-lead-conta-como-resposta.md` | `10522b8b638a` | nada_mudou | Áudio, foto ou figurinha do lead contam como resposta no follow-up |
| 1.138.0 | `5684-gatilhos-da-distribuicao.md` | `31faf0edbc1f` | nada_mudou | A passagem para humano e a vaga liberada ao fechar a conversa voltam a acordar a distribuição |
| 1.138.0 | `indexacao-repete-quando-a-leitura-da-fonte-falha.md` | `31faf0edbc1f` | nada_mudou | A indexação volta a tentar quando o banco falha ao localizar o material |
| 1.138.0 | `tarefas-calendario-exibe-o-restante-do-dia.md` | `31faf0edbc1f` | nada_mudou | O calendário de tarefas mostra todas as tarefas do dia |
| 1.138.0 | `webhook-lead-de-teste-abre-card.md` | `31faf0edbc1f` | nada_mudou | O teste de uma fonte de captação abre o negócio recebido |
| 1.139.0 | `5219-rajada-nao-trava-a-linha.md` | `ac806dafa541` | nada_mudou | A rajada de mensagens no mesmo chat para de travar a conversa e de estourar o tempo do banco |
| 1.139.0 | `5772-aviso-de-espera-com-a-frase-da-rota.md` | `ac806dafa541` | nada_mudou | O aviso de "muitas tentativas" mostra a espera que a tela pediu |
| 1.139.0 | `5781-fechamento-vazio-sem-400.md` | `ac806dafa541` | nada_mudou | O fechamento do turno que volta vazio é corrigido em vez de falhar com 400 da Anthropic |
| 1.140.0 | `4797-aviso-so-para-quem-espera.md` | `2acd5f9d4a14` | nada_mudou | O aviso "deixei isso com uma pessoa da equipe" só sai para quem está esperando resposta, e fora do turno respeita a hora do canal |
| 1.140.0 | `campanhas-metricas-indisponiveis-nao-viram-zero.md` | `2acd5f9d4a14` | nada_mudou | A campanha avisa quando não consegue atualizar as métricas |
| 1.141.0 | `5793-aviso-so-dentro-de-24h.md` | `b9a25fde62b7` | nada_mudou | O aviso de passagem do CRM passa a exigir mensagem do cliente nas últimas 24 horas |
| 1.141.0 | `marcar-conversa-como-nao-lida.md` | `b9a25fde62b7` | capacidade_nova | Dá para marcar uma conversa como não lida no Inbox |
| 1.142.0 | `5877-convite-ja-aceito-vai-pro-app.md` | `417d45e50fde` | nada_mudou | Link de convite já aceito leva direto ao app |
| 1.143.0 | `5752-espera-nova-nao-corta.md` | `89a3529c65fe` | nada_mudou | A espera longa logo depois de uma classificação não é mais pulada quando o lead manda duas mensagens seguidas |
| 1.143.0 | `agenda-retomar-lote-de-dias.md` | `89a3529c65fe` | nada_mudou | Retome os dias fora da rotina depois de uma falha no lote |
| 1.143.0 | `inbox-audio-conversao-encerrada.md` | `89a3529c65fe` | nada_mudou | Áudio em preparação deixa de tocar depois que você sai da conversa |
