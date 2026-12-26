/**
 * AUDITOR EXATO DE INFERÊNCIA (0.3.0).
 *
 * Decide o que esconder em cada passo de um mês de modo que NENHUMA quantidade
 * natural de 1 a k−1 seja deduzível de tudo o que os passos publicaram, por
 * qualquer combinação de somas e subtrações. "Quantidade natural" = o número de
 * uma célula (chave) restrito a blocos consecutivos do mês: o mês até o dia 15
 * de um status, a segunda quinzena de uma origem, o mês inteiro do total.
 *
 * Modelo: cada chave tem uma quantidade POR BLOCO (`a[chave][b]`); o que um
 * passo j publica de uma chave é a soma dos blocos 1..j. As restrições da
 * resposta (`total = soma das partes`) valem bloco a bloco. O atacante conhece
 * as restrições, o calendário e todo número à mostra; o que ele consegue
 * deduzir é exatamente o espaço linear gerado por isso. O auditor calcula esse
 * espaço e, enquanto uma quantidade pequena estiver nele, esconde mais uma
 * célula do passo corrente — uma das que entram na combinação que a revelaria,
 * a de menor valor.
 *
 * Por que não a regra da 0.2.0 ("nenhuma restrição com uma só escondida"):
 * ela olha uma restrição por vez. Duas restrições e dois passos combinados
 * entregam o número — o teste `analytics-inferencia-entre-consultas` mostra o
 * caso, e mostra que este auditor o fecha.
 *
 * Passos anteriores são FIXOS: o que já saiu não volta. Se o passo corrente não
 * tiver mais o que esconder e ainda houver vazamento, a decisão é `inviavel` e
 * quem publica esconde tudo (falha fechada).
 */

export interface PassoAuditavel {
  /** Valor de cada chave NESTE passo (o recorte do mês até ele). */
  valores: ReadonlyMap<string, number>;
  /** `total = soma(partes)`, por chave. */
  restricoes: ReadonlyArray<{ total: string; partes: readonly string[] }>;
  /** Chaves que esta resposta não publica (totais publicados por outro endpoint). */
  implicitas: ReadonlySet<string>;
  /** Chaves que nunca saem (lista que o banco pode ter cortado): escondidas, sem escolha. */
  ocultas?: ReadonlySet<string>;
}

export interface DecisaoDoAuditor {
  /** Chaves escondidas, por passo. */
  escondidas: Array<Set<string>>;
  inviavel: boolean;
}

export interface OpcoesDoAuditor {
  k: number;
  /**
   * Bloco (1-based) de uma chave que é a quantidade de UM bloco só — a linha da
   * série. Ela não muda depois do bloco, e o atacante sabe disso.
   */
  blocoDaChave?: (chave: string) => number | null;
}

const EPS = 1e-9;

/** Base escalonada com rastreio de quais linhas do passo corrente formam cada vetor. */
class Base {
  readonly vetores: Array<{ pivo: number; v: Float64Array; prov: Float64Array }> = [];
  constructor(
    readonly n: number,
    readonly p: number,
  ) {}

  copia(): Base {
    const b = new Base(this.n, this.p);
    for (const x of this.vetores) b.vetores.push({ pivo: x.pivo, v: x.v.slice(), prov: x.prov.slice() });
    return b;
  }

  /** Reduz `v` (e a procedência junto). Devolve o resíduo. */
  reduzir(v: Float64Array, prov: Float64Array): void {
    for (const x of this.vetores) {
      const f = v[x.pivo]!;
      if (Math.abs(f) < EPS) continue;
      for (let j = 0; j < this.n; j++) v[j] = v[j]! - f * x.v[j]!;
      for (let j = 0; j < this.p; j++) prov[j] = prov[j]! - f * x.prov[j]!;
    }
  }

  acrescentar(v0: Float64Array, prov0: Float64Array): void {
    const v = v0.slice();
    const prov = prov0.slice();
    this.reduzir(v, prov);
    let pivo = -1;
    let maior = EPS;
    for (let j = 0; j < this.n; j++)
      if (Math.abs(v[j]!) > maior) {
        maior = Math.abs(v[j]!);
        pivo = j;
      }
    if (pivo < 0) return;
    const f = v[pivo]!;
    for (let j = 0; j < this.n; j++) v[j] = v[j]! / f;
    for (let j = 0; j < this.p; j++) prov[j] = prov[j]! / f;
    for (const x of this.vetores) {
      const g = x.v[pivo]!;
      if (Math.abs(g) < EPS) continue;
      for (let j = 0; j < this.n; j++) x.v[j] = x.v[j]! - g * v[j]!;
      for (let j = 0; j < this.p; j++) x.prov[j] = x.prov[j]! - g * prov[j]!;
    }
    this.vetores.push({ pivo, v, prov });
  }

  /** Se `f` está no espaço, devolve a procedência (linhas do passo usadas); senão `null`. */
  procedencia(f: Float64Array): Float64Array | null {
    const v = f.slice();
    const prov = new Float64Array(this.p);
    this.reduzir(v, prov);
    for (let j = 0; j < this.n; j++) if (Math.abs(v[j]!) > 1e-7) return null;
    return prov;
  }
}

/** Componentes: chaves ligadas por alguma restrição, em qualquer passo. */
function componentes(passos: readonly PassoAuditavel[]): string[][] {
  const pai = new Map<string, string>();
  const achar = (x: string): string => {
    let r = x;
    while (pai.get(r) !== r) r = pai.get(r)!;
    let y = x;
    while (pai.get(y) !== r) {
      const z = pai.get(y)!;
      pai.set(y, r);
      y = z;
    }
    return r;
  };
  const unir = (a: string, b: string) => pai.set(achar(a), achar(b));
  for (const p of passos) for (const k of p.valores.keys()) if (!pai.has(k)) pai.set(k, k);
  for (const p of passos)
    for (const r of p.restricoes) {
      if (!pai.has(r.total)) pai.set(r.total, r.total);
      for (const x of r.partes) {
        if (!pai.has(x)) pai.set(x, x);
        unir(r.total, x);
      }
    }
  const grupos = new Map<string, string[]>();
  for (const k of [...pai.keys()].sort()) {
    const r = achar(k);
    if (!grupos.has(r)) grupos.set(r, []);
    grupos.get(r)!.push(k);
  }
  return [...grupos.values()];
}

export function auditar(passos: readonly PassoAuditavel[], opcoes: OpcoesDoAuditor): DecisaoDoAuditor {
  const k = opcoes.k;
  const J = passos.length;
  const escondidas = passos.map(() => new Set<string>());
  let inviavel = false;
  const pequeno = (x: number) => Math.abs(x) > 0.5 && Math.abs(x) < k - 0.5;
  const valor = (j: number, chave: string) => passos[j]!.valores.get(chave) ?? 0;

  for (const chaves of componentes(passos)) {
    const m = chaves.length;
    const pos = new Map(chaves.map((c, i) => [c, i]));
    const n = m * J;
    const at = (c: number, b: number) => c * J + b; // b = 0..J-1
    // Quantidade real por bloco.
    const atomo = (c: string, b: number) => valor(b, c) - (b > 0 ? valor(b - 1, c) : 0);
    const implicita = (c: string) => passos.some((p) => p.implicitas.has(c));
    const bloco = (c: string) => opcoes.blocoDaChave?.(c) ?? null;

    // Relações que o atacante conhece (não dependem de nada publicado).
    const relacoes: Float64Array[] = [];
    const vistas = new Set<string>();
    for (const p of passos)
      for (const r of p.restricoes) {
        if (!pos.has(r.total)) continue;
        const assinatura = `${r.total}=${[...r.partes].sort().join("+")}`;
        if (vistas.has(assinatura)) continue;
        vistas.add(assinatura);
        for (let b = 0; b < J; b++) {
          const v = new Float64Array(n);
          v[at(pos.get(r.total)!, b)] = 1;
          for (const x of r.partes) v[at(pos.get(x)!, b)] = v[at(pos.get(x)!, b)]! - 1;
          relacoes.push(v);
        }
      }
    for (const c of chaves) {
      const i = bloco(c);
      if (i === null) continue;
      for (let b = 0; b < J; b++) {
        if (b === i - 1) continue;
        const v = new Float64Array(n);
        v[at(pos.get(c)!, b)] = 1;
        relacoes.push(v);
      }
    }

    // Quantidades sensíveis: chave × blocos consecutivos, valor de 1 a k−1.
    const sensiveis: Array<{ f: Float64Array; ate: number }> = [];
    for (const c of chaves)
      for (let i = 0; i < J; i++) {
        let soma = 0;
        for (let j = i; j < J; j++) {
          soma += atomo(c, j);
          if (!pequeno(soma)) continue;
          const f = new Float64Array(n);
          for (let b = i; b <= j; b++) f[at(pos.get(c)!, b)] = 1;
          sensiveis.push({ f, ate: j });
        }
      }

    const linhaPublicada = (c: string, j: number) => {
      const v = new Float64Array(n);
      for (let b = 0; b <= j; b++) v[at(pos.get(c)!, b)] = 1;
      return v;
    };

    const fixa = new Base(n, 0);
    for (const r of relacoes) fixa.acrescentar(r, new Float64Array(0));

    for (let j = 0; j < J; j++) {
      // Estado inicial do passo: primária; linha de bloco herda o passo anterior.
      const escolhiveis: string[] = [];
      const visiveis = new Set<string>();
      for (const c of chaves) {
        if (passos[j]!.ocultas?.has(c)) {
          escondidas[j]!.add(c);
          continue;
        }
        if (implicita(c)) {
          if (!pequeno(valor(j, c))) visiveis.add(c); // publicado alhures: conta como visto
          continue;
        }
        const b = bloco(c);
        if (b !== null && b - 1 < j) {
          if (!escondidas[j - 1]!.has(c)) visiveis.add(c);
          else escondidas[j]!.add(c);
          continue; // travada: mesma quantidade já publicada
        }
        if (b !== null && b - 1 > j) continue; // bloco ainda não existe neste passo
        if (!passos[j]!.valores.has(c)) {
          // Ausente da resposta = zero que o atacante infere: visto, e não há como escondê-lo.
          visiveis.add(c);
          continue;
        }
        if (pequeno(valor(j, c))) {
          escondidas[j]!.add(c);
          continue;
        }
        visiveis.add(c);
        escolhiveis.push(c);
      }

      for (;;) {
        const linhas = [...visiveis];
        const base = new Base(n, linhas.length);
        for (const x of fixa.vetores) base.vetores.push({ pivo: x.pivo, v: x.v.slice(), prov: new Float64Array(linhas.length) });
        linhas.forEach((c, i) => {
          const prov = new Float64Array(linhas.length);
          prov[i] = 1;
          base.acrescentar(linhaPublicada(c, j), prov);
        });
        let vazamento: Float64Array | null = null;
        for (const s of sensiveis) {
          if (s.ate > j) continue;
          const prov = base.procedencia(s.f);
          if (prov) {
            vazamento = prov;
            break;
          }
        }
        if (!vazamento) {
          for (const c of linhas) fixa.acrescentar(linhaPublicada(c, j), new Float64Array(0));
          break;
        }
        const usadas = linhas
          .map((c, i) => ({ c, peso: Math.abs(vazamento![i]!) }))
          .filter((x) => x.peso > 1e-7 && escolhiveis.includes(x.c) && visiveis.has(x.c))
          .sort((a, b) => {
            const va = Math.abs(valor(j, a.c));
            const vb = Math.abs(valor(j, b.c));
            const za = va === 0 ? 1 : 0;
            const zb = vb === 0 ? 1 : 0;
            return za - zb || va - vb || a.c.localeCompare(b.c);
          });
        const alvo = usadas[0]?.c;
        if (alvo === undefined) {
          // Falha fechada no componente: nada dele sai neste passo. O que já saiu
          // (passos anteriores, linhas de bloco travadas) não é desfeito — e não
          // revela o que é novo neste passo, porque não toca os blocos novos.
          for (const c of escolhiveis) escondidas[j]!.add(c);
          for (const c of linhas) if (!escolhiveis.includes(c)) fixa.acrescentar(linhaPublicada(c, j), new Float64Array(0));
          if (j === J - 1) inviavel = inviavel || sensiveis.some((s) => s.ate <= j && fixa.procedencia(s.f) !== null);
          break;
        }
        visiveis.delete(alvo);
        escondidas[j]!.add(alvo);
      }
    }
  }
  return { escondidas, inviavel };
}
