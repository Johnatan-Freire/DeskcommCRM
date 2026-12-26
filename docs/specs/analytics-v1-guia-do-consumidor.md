# API Analytics v0.3.0 — guia para quem consome (MCP de marketing)

O contrato formal é [`analytics-v1.openapi.json`](analytics-v1.openapi.json) (OpenAPI 3.1).
Este guia resume o que o contrato não deixa óbvio. Se os dois divergirem, vale o contrato:
o teste `tests/unit/analytics-contrato-openapi.test.ts` o compara com o código.

**Vindo da 0.2.0?** Leia primeiro a [seção 10](#10-janela-canônica-supressão-e-migração-020--030):
o período livre, várias granularidades e dois filtros saíram, e chamadas que funcionavam
passam a receber 400.

## 1. Autenticação

- Só `Authorization: Bearer dsk_…`. Credencial na query string → 400 `auth_in_query_forbidden`.
- O token precisa ser **de finalidade analytics**: só escopos `analytics:*` e prazo de até 90 dias.
  Token comum, misto ou sem prazo → 403 `token_finalidade_incompativel`.
- A organização vem **do token**. `organization_id`, `org`, `tenant_id` e qualquer parâmetro
  desconhecido → 400.
- A revogação vale na chamada seguinte, mesmo com o cache quente.
- Produção exige HTTPS (o proxy precisa enviar `X-Forwarded-Proto: https`).

## 2. Endpoints, escopos, custo e cache

| Endpoint | Escopo | Custo | Cache | Régua |
|---|---|---|---|---|
| `GET /saude` | qualquer `analytics:*` | 2 | 60 s (dados); a credencial é por token | fotografia |
| `GET /definicoes` | qualquer `analytics:*` | 1 | — | catálogo |
| `GET /leads` | `analytics:leads` | 3 | 300 s | coorte |
| `GET /funil` | `analytics:funil` | 5 | 300 s | movimento + coorte |
| `GET /perdas` | `analytics:funil` | 3 | 300 s | movimento |
| `GET /atendimento/tempos` | `analytics:atendimento` | 5 | 300 s | coorte de conversas |
| `GET /followup` | `analytics:atendimento` | 2 | 300 s | coorte de inscrições |
| `GET /pendencias` | `analytics:atendimento` | 3 | 60 s | fotografia |
| `GET /matriculas` | `analytics:atribuicao` | 2 | 300 s | coorte de pré-matrículas |

Base: `https://<instalação>/api/v1/analytics`.

## 3. Cota (rate limit ponderado)

- Janela de 60 s. **30 unidades por token** e **120 por organização** (soma de todos os tokens dela).
- Cada chamada consome o custo da tabela. Exemplo: 6 chamadas a `/funil` esgotam a janela do token.
- 429 `rate_limited` com `Retry-After` (segundos) e `X-RateLimit-Limit`, `-Remaining`, `-Reset`.
- Sem o armazenamento da cota (Redis), a API **falha fechada**: 503 `analytics_limite_indisponivel`.

## 4. Período e filtros

- Um mês do calendário por consulta: `de=AAAA-MM-01&ate=<dia 1 do mês seguinte>`, os dois
  juntos, ou nenhum. Regras completas, exemplos e motivos de 400 na [seção 10](#10-janela-canônica-supressão-e-migração-020--030).
- `granularidade` (`/leads`): `total` (sem série) ou `quinzena` (uma linha por bloco fechado).
- `agrupar_por` (`/leads`): `origem`, `anuncio`, `campanha`. Lista fechada; não existe
  escolha livre de tabela, coluna ou expressão.
- `funil_id`: só em `/funil` (recorta a resposta da organização) e `/pendencias`.
  De outra organização → 404 `not_found`.
- `dias_parado` (`/pendencias`): 7, 14, 30, 60 ou 90; padrão 7.

## 5. Como ler um número

Todo valor é **um número** ou um objeto **`Ausencia`** `{ valor: null, disponibilidade, motivo }`:

| disponibilidade | motivo | O que dizer ao usuário |
|---|---|---|
| `suprimido` | `protecao_de_amostra` | Amostra pequena demais para mostrar (k = 5), ou vizinha de uma que permitiria deduzi-la. |
| `nao_aplicavel` | `denominador_zero` | Não há base para a taxa (ex.: nenhum negócio encerrado). **Não é 0%.** |
| `indisponivel` | `configuracao_ausente` | Falta configurar (etapa de qualificação, prazo da etapa). |
| `indisponivel` | `aguardando_validacao_r1` | Atribuição por anúncio ainda não validada. Não apresente como dado. |
| `inexistente` | `integracao_escolar_inexistente` | O CRM não sabe (matrícula paga). |

Zero é zero de verdade. Taxas vêm como `{ valor, n }`, com `n` = denominador.
Mediana exige 5 medidas e p90 exige 20.

Desde a 0.3.0 a supressão vale também **entre consultas** (seção 10). O MCP não deve tentar
reconstruir valores suprimidos, nem tratá-los como zero.

## 6. Réguas que não se misturam

- **Coorte** (`/leads`, `coorte` de `/funil`, `/matriculas`, `/followup`, `/atendimento/tempos`):
  quem entrou no período, com o estado de hoje. **O número muda** enquanto houver abertos
  (`ainda_abertos`, aviso `coorte_imatura`).
- **Movimento** (`passagem` e `fechamentos_no_periodo` de `/funil`, `/perdas`): o que aconteceu no período.
- **Fotografia** (`/pendencias`, `/saude`): o estado no instante `regua.medido_em`.
- `taxa_de_fechamento_entre_encerrados` é ganhos ÷ (ganhos + perdidos). **Não é a conversão
  de todos os leads.** Para isso existe `ganhos_sobre_leads_da_coorte`.
- Lead (negócio) ≠ contato (pessoa) ≠ conversa ≠ pré-matrícula.
- Pré-matrícula, matrícula registrada à mão, lead ganho e evento Purchase **não comprovam pagamento**.

Antes de apresentar qualquer número, leia `/definicoes`: cada indicador traz fonte, régua,
denominador, exclusões, limitações e se bate com alguma tela do CRM (`comparabilidade`).

## 7. Erros

| HTTP | code | Retry-After | Quando |
|---|---|---|---|
| 400 | `validation_failed` | — | parâmetro inválido, desconhecido (inclusive os que saíram na 0.3.0), de organização, janela fora do contrato (`motivo`, seção 10.5) |
| 401 | `unauthenticated`, `token_expired`, `token_revoked` | — | credencial |
| 403 | `forbidden`, `token_finalidade_incompativel`, `https_obrigatorio` | — | escopo ou finalidade |
| 404 | `not_found` | — | `funil_id` fora da organização (`/funil`, `/pendencias`) |
| 429 | `rate_limited` | sim | cota |
| 503 | `analytics_consulta_excedeu_tempo` | 60 | a consulta passou de 5 s e foi cancelada no servidor; tente de novo mais tarde (não há período menor que um mês) |
| 503 | `analytics_ocupado` | 5 | concorrência esgotada |
| 503 | `analytics_fonte_indisponivel` | 30 | banco fora do ar, ou a instalação ainda não configurou o acesso de análise (ou o configurou com um acesso privilegiado, que a API recusa): é com quem opera a instalação, não com o consumidor |
| 503 | `analytics_limite_indisponivel` | 30 | armazenamento da cota fora do ar |

Erro nunca vira zero e nunca entra no cache.

## 8. Paginação

Não há. Toda lista tem teto fixo (20 grupos + `__outros__`, 20 funis, 60 etapas por funil,
30 fluxos, 200 linhas de etapa) e informa o que ficou de fora. Não existe cursor nesta versão.
Desde a 0.3.0, algumas listas que chegam ao teto saem com as partes suprimidas (seção 10.4).

## 9. Fixtures

Respostas fictícias e determinísticas em [`analytics-v1-fixtures/`](analytics-v1-fixtures/),
geradas a partir da semente `tests/fixtures/analytics-semente.ts` pelos montadores reais
(`tests/fixtures/gerar-fixtures-analytics.ts`). Mostram sucesso, supressão primária e
complementar, configuração ausente, atribuição aguardando a R1 e matrícula paga inexistente.
`medido_em` é fixo; os números de `/pendencias` valem para o dia em que foram geradas.

As fixtures são da 0.3.0 e saem pelo mesmo caminho das rotas (janela canônica de
novembro de 2026, mês encerrado, auditada). `leads.quinzena.json` mostra a série por
quinzena. Comparadas às da 0.2.0, uma célula a mais some em `leads.origem.json`: os leads de
`meta_ads`. Com ela à mostra, total de leads − `meta_ads` − abertos revelaria as perdas de
`site` (3) — uma dedução que a regra da 0.2.0 não via. Nenhuma fixture mostra o aviso de mês
em curso (a semente é de um mês encerrado); a forma dele está no contrato.

## 10. Janela canônica, supressão e migração 0.2.0 → 0.3.0

### 10.1 Por que mudou

Na 0.2.0 qualquer `[de, ate)` de 1 a 366 dias era aceito. Duas consultas que diferem por um
dia — `[d, d+31)` e `[d+1, d+31)` — entregavam, pela subtração, o número daquele dia, mesmo
quando ele era 1 a 4 e cada resposta, sozinha, o escondia. A 0.3.0 fecha essa porta: só
existem janelas fixas, e cada resposta é decidida levando em conta o que as anteriores da
mesma janela já mostraram.

### 10.2 A janela: um mês do calendário

- `de` = dia 1 do mês; `ate` = dia 1 do mês seguinte (fim **exclusivo**). Os dois juntos.
- Sem `de` e `ate`: `/leads` e `/matriculas` respondem o mês corrente (se ele ainda não tem
  bloco fechado, o mês anterior); `/funil`, `/perdas`, `/atendimento/tempos` e `/followup`
  respondem o último mês encerrado.
- Não há janela de vários meses. Para um trimestre, peça os três meses e some só o que veio
  **à mostra** — e diga ao usuário que a soma deixou de fora o que estava suprimido.
- Mês futuro → 400 `periodo_futuro`.

### 10.3 O mês em curso sai em blocos fechados

O mês é cortado em blocos fixos, definidos por `FRONTEIRAS_DOS_BLOCOS` em
`lib/analytics/janela-canonica.ts`. **Nesta versão são quinzenas: dias 1–15 e 16–fim.**
Por que quinzenas e não semanas (o primeiro desenho da 0.3.0): com o volume de uma escola (~200 leads por mês),
blocos de 7 dias deixavam só cerca de 20% dos totais do mês à mostra, porque o acréscimo
semanal de um status costuma ficar entre 1 e 4 e a diferença entre dois recortes o
revelaria; com quinzenas, 90% ou mais aparecem.

- **Só `/leads` e `/matriculas` respondem o mês em curso**, e só até o fim do último bloco
  fechado — nunca "até hoje", porque um total que cresce todo dia entregaria, pela diferença
  de um dia para o outro, o número de cada dia. A resposta traz o aviso
  `mes_em_curso_ate_o_ultimo_bloco_fechado`, e `regua.ate` é o fim efetivo (não o fim do mês).
- Um bloco fecha quando o dia seguinte a ele já começou em **todo** fuso (UTC−12). Em
  Brasília, isso é até 9 horas depois da meia-noite: o bloco que termina no dia 15 é liberado
  na manhã do dia 16.
- Mês corrente pedido antes de o primeiro bloco fechar → 400 `mes_corrente_sem_bloco_fechado`.
- `/funil`, `/perdas`, `/atendimento/tempos` e `/followup` respondem **só mês encerrado**;
  o mês em curso → 400 `mes_em_curso_so_em_leads_e_matriculas`.
- Com `granularidade=quinzena`, `/leads` traz uma linha por bloco fechado, com `periodo`
  (primeiro dia) e `fim` (dia seguinte ao último, exclusivo).

### 10.4 Suprimido não é zero

- Contagens de 1 a 4 aparecem como `{ "valor": null, "disponibilidade": "suprimido",
  "motivo": "protecao_de_amostra" }`. **Isso não é zero**: não some, não compare, não mostre
  "0" nem "nenhum". Diga "amostra pequena demais para mostrar".
- Quem decide é um auditor exato (`lib/analytics/auditor.ts`): nenhuma célula de 1 a 4 fica
  deduzível por **qualquer** combinação de somas e subtrações do que está à mostra. Por isso
  números grandes também podem sair suprimidos — são vizinhos que, junto com um total,
  revelariam um pequeno.
- Cada recorte do mês leva em conta o que os recortes anteriores do **mesmo** mês publicaram.
  Um número que estava à mostra num recorte parcial pode sair suprimido no mês inteiro
  (ou o contrário). Não "complete" um recorte com o outro.
- Em `/leads`, a resposta com e sem `agrupar_por` sai da mesma decisão — as duas nunca
  discordam sobre o que esconder. Se o grupo `__outros__` aparecer em **qualquer** recorte do
  mês, nenhuma origem sai daquele recorte em diante (o total continua saindo).
- **Lista cortada pelo banco:** quando uma lista chega ao teto (constantes `CORTE_*` em
  `lib/analytics/respostas.ts` — funis da `coorte` e de `fechamentos_no_periodo` em `/funil`,
  origens em `/matriculas`, linhas em `/perdas`), as partes daquela lista saem suprimidas e o
  total continua à mostra: o total menos as partes revelaria o que ficou de fora do corte.
  Em `/perdas`, nesse caso, **tudo** sai suprimido.
- Falha fechada: se esconder mais não bastar, a resposta inteira sai suprimida.
- O que a 0.3.0 **não** garante: a coorte muda com o tempo (um lead fechado depois muda o
  número), e duas leituras do mesmo mês em dias diferentes podem diferir por um encerramento.

### 10.5 Erros 400 da janela

Todos com `code` = `validation_failed`. O `motivo` aparece em dois lugares, conforme a
regra seja de **forma** (conferida antes de ler o banco) ou de **relógio**:

| `motivo` | Onde | Quando |
|---|---|---|
| `informe_de_e_ate_juntos` | `details.problemas[].motivo` | só `de` ou só `ate` |
| `data_invalida` | `details.problemas[].motivo` | data fora do formato `AAAA-MM-DD` |
| `janela_nao_canonica` | `details.problemas[].motivo` | `de` não é dia 1, ou `ate` não é o dia 1 do mês seguinte |
| `dias_parado_fora_da_lista` | `details.problemas[].motivo` | `dias_parado` fora de 7, 14, 30, 60, 90 |
| `periodo_futuro` | `details.motivo` | mês que ainda não começou |
| `mes_em_curso_so_em_leads_e_matriculas` | `details.motivo` | mês não encerrado em `/funil`, `/perdas`, `/atendimento/tempos`, `/followup` |
| `mes_corrente_sem_bloco_fechado` | `details.motivo` | mês corrente em `/leads`/`/matriculas` antes do primeiro bloco fechar |

Leia a lista `problemas` inteira: um mesmo pedido pode trazer mais de um item. Uma data com
formato certo e dia inexistente (`2026-02-30`) traz um item com `motivo` =
`data_invalida`, possivelmente ao lado de `janela_nao_canonica`.

### 10.6 Exemplos

```bash
BASE=https://<instalação>/api/v1/analytics
AUTH="Authorization: Bearer $TOKEN_DE_ANALYTICS"   # dsk_…, nunca na URL

# Leads de novembro, em quinzenas e por origem
curl -sH "$AUTH" "$BASE/leads?de=2026-11-01&ate=2026-12-01&granularidade=quinzena&agrupar_por=origem"

# Leads do mês corrente, até a última quinzena fechada (sem de/ate)
curl -sH "$AUTH" "$BASE/leads?granularidade=quinzena"

# Funil do último mês encerrado; e só um funil, recortado da mesma resposta
curl -sH "$AUTH" "$BASE/funil"
curl -sH "$AUTH" "$BASE/funil?de=2026-11-01&ate=2026-12-01&funil_id=<uuid>"

# Leads parados há mais de 30 dias
curl -sH "$AUTH" "$BASE/pendencias?dias_parado=30"
```

Recusas típicas:

```bash
curl -sH "$AUTH" "$BASE/leads?de=2026-11-10&ate=2026-12-10"
# 400 {"error":{"code":"validation_failed",...,"details":{"problemas":[{"caminho":"de","codigo":"custom","motivo":"janela_nao_canonica"}]}}}

curl -sH "$AUTH" "$BASE/perdas?de=2026-12-01&ate=2027-01-01"     # em dezembro de 2026
# 400 {"error":{"code":"validation_failed",...,"details":{"motivo":"mes_em_curso_so_em_leads_e_matriculas"}}}
```

### 10.7 O que o consumidor precisa mudar (0.2.0 → 0.3.0)

| Na 0.2.0 | Na 0.3.0 | O que fazer |
|---|---|---|
| `de`/`ate` livres (1 a 366 dias); sem eles, os últimos 30 dias | um mês do calendário; sem eles, o mês corrente (`/leads`, `/matriculas`) ou o último encerrado (demais) | trocar "últimos N dias" por meses; período longo = vários meses somando só o que veio à mostra |
| mês em curso em qualquer endpoint, até hoje | só `/leads` e `/matriculas`, até o último bloco fechado | tratar o aviso `mes_em_curso_ate_o_ultimo_bloco_fechado` e ler `regua.ate` |
| `granularidade=dia\|semana\|mes` | `total` ou `quinzena` | série diária/semanal/mensal não existe mais |
| `/leads?agrupar_por=funil` | saiu (400) | usar `/funil` (`coorte`) |
| `/leads?funil_id=` | saiu (400) | usar `/funil?funil_id=` |
| `/perdas?funil_id=` | saiu (400) | só a organização inteira |
| `/funil?funil_id=` filtrava no banco | recorta a resposta da organização | nenhuma; os números suprimidos passam a ser os mesmos da resposta sem filtro |
| `dias_parado` de 1 a 90 | 7, 14, 30, 60 ou 90 | escolher da lista |
| 400 sem motivo de janela | `motivo` (seção 10.5) | traduzir o motivo para o usuário em vez de mensagem genérica |
| `info.version` = `0.2.0` | `0.3.0` (também em `/saude` → `versao_api`) | conferir a versão antes de chamar |

