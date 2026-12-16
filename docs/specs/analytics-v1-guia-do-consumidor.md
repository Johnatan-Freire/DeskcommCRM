# API Analytics v0.2.0 — guia para quem consome (MCP de marketing)

O contrato formal é [`analytics-v1.openapi.json`](analytics-v1.openapi.json) (OpenAPI 3.1).
Este guia resume o que o contrato não deixa óbvio. Se os dois divergirem, vale o contrato:
o teste `tests/unit/analytics-contrato-openapi.test.ts` o compara com o código.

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

- `de` (inclusivo) e `ate` (**exclusivo**), `AAAA-MM-DD`, no fuso da organização (`regua.fuso`).
  Informe os dois ou nenhum; sem eles, os últimos 30 dias até hoje.
- Período máximo de 366 dias; `granularidade=dia` só até 92 dias.
- `granularidade`: `total`, `dia`, `semana` (começa na segunda) ou `mes`. Período parcial sai com `parcial: true`.
- `agrupar_por` (`/leads`): `origem`, `funil`, `anuncio`, `campanha`. Lista fechada; não existe
  escolha livre de tabela, coluna ou expressão.
- `funil_id`: de outra organização → 404 `not_found`.
- `dias_parado` (`/pendencias`): 1 a 90, padrão 7.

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

A supressão reduz, mas **não elimina**, o risco de reidentificação: consultas com períodos
sobrepostos podem isolar células pequenas por diferença. O MCP não deve tentar reconstruir
valores suprimidos.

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
| 400 | `validation_failed` | — | parâmetro inválido, desconhecido, de organização, período inválido |
| 401 | `unauthenticated`, `token_expired`, `token_revoked` | — | credencial |
| 403 | `forbidden`, `token_finalidade_incompativel`, `https_obrigatorio` | — | escopo ou finalidade |
| 404 | `not_found` | — | `funil_id` fora da organização |
| 429 | `rate_limited` | sim | cota |
| 503 | `analytics_consulta_excedeu_tempo` | 60 | a consulta passou de 5 s e foi cancelada no servidor; tente um período menor |
| 503 | `analytics_ocupado` | 5 | concorrência esgotada |
| 503 | `analytics_fonte_indisponivel` | 30 | banco fora do ar, ou a instalação ainda não configurou o acesso de análise (ou o configurou com um acesso privilegiado, que a API recusa): é com quem opera a instalação, não com o consumidor |
| 503 | `analytics_limite_indisponivel` | 30 | armazenamento da cota fora do ar |

Erro nunca vira zero e nunca entra no cache.

## 8. Paginação

Não há. Toda lista tem teto fixo (20 grupos + `__outros__`, 20 funis, 60 etapas por funil,
30 fluxos, 200 linhas de etapa) e informa o que ficou de fora. Não existe cursor nesta versão.

## 9. Fixtures

Respostas fictícias e determinísticas em [`analytics-v1-fixtures/`](analytics-v1-fixtures/),
geradas a partir da semente `tests/fixtures/analytics-semente.ts` pelos montadores reais
(`tests/fixtures/gerar-fixtures-analytics.ts`). Mostram sucesso, supressão primária e
complementar, configuração ausente, atribuição aguardando a R1 e matrícula paga inexistente.
`medido_em` é fixo; os números de `/pendencias` valem para o dia em que foram geradas.
