# Desempenho sem quebrar a segurança do CRM

Substitui regras da origem que conflitavam com o projeto.

## Rota: autorize, depois paralelize

Errado: disparar configuração ou consulta junto com a autenticação.

```ts
const dadosPromise = buscarDados(id);          // já rodou sem saber quem é
const authz = await requireRole("manager", { requestId });
```

Certo: a ordem do projeto é validar (Zod), autorizar, obter a organização e consultar. O paralelo vem depois.

```ts
const authz = await requireRole("manager", { requestId });
if (!authz.ok) return authz.response;
const organizationId = authz.org.orgId;        // nunca do body

const [contatos, etiquetas] = await Promise.all([
  buscarContatos(organizationId),
  buscarEtiquetas(organizationId),
]);
return ok({ contatos, etiquetas }, { requestId });
```

- Não busque o recurso antes da permissão para "economizar" a checagem: a diferença entre 404 e 403 revela que ele existe.
- Com admin client, cada consulta filtra `organization_id` à mão.
- Server Action segue a mesma ordem.

## Cache

- Entre requisições, no servidor (variável de módulo, `Map`, LRU): não guarde dado de organização ou de usuário. Se for mesmo necessário, a organização faz parte da chave, há limite e validade, e um teste com duas organizações prova que não mistura.
- `React.cache()` vale só dentro de uma renderização. Serve para não repetir a mesma leitura; use argumentos simples, não objeto novo.
- Variável de módulo nunca guarda o usuário ou a organização da requisição.

## Busca no navegador: TanStack Query

```tsx
const { data } = useQuery({
  queryKey: ["contatos", { etapa, busca }],    // tudo que muda o resultado entra na chave
  queryFn: () => buscarContatos({ etapa, busca }),
});
```

- Mesma chave, uma requisição só. Não troque por `useEffect` com `fetch`.
- O padrão do projeto fica em `lib/query/client.ts`. Leia antes de mudar `staleTime` ou `retry`.
- Depois de gravar, invalide só as chaves afetadas.
- Hoje a troca de organização recarrega a página, o que esvazia esse cache. Se um dia deixar de recarregar, a organização precisa entrar na chave.

## Trabalho depois da resposta

`after()` serve para tarefa que pode se perder. Auditoria e efeito de negócio seguem os caminhos do projeto: `audit()` e `event_log` com worker.
