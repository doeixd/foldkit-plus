/**
 * Reproducible policies over generated row and principal Schemas, and the
 * admitted environments to run them on, for the policy conformance sweep.
 *
 * Each policy has three rules: `From` and `To`, drawn often so that `From`
 * entails `To` (`To` is `From` or more, `From` is `To` and more, or a
 * threshold `To` is looser than), and `Dead`, drawn often from rules no
 * admitted environment satisfies (a contradiction, or a bound the Schema
 * or a refinement already excludes). The field Schemas are the transition
 * sweep's pools: ranges, `Finite`, a bare `Number`, unread filters, unions,
 * `NullOr` and an optional key.
 */
import { Bool, Eq, Expr, Null, Num, Ord, type Path } from '@doeixd/metakit'
import * as Policy from '@doeixd/metakit/policy'
import { Schema } from 'effect'
import {
  admitted,
  awkwardNumbers,
  choice,
  nullableSchemas,
  numberSchemas,
  randomOf,
  Small,
  texts,
  textSchemas,
  type Choice,
  type Random,
} from './generateTransitions.js'

const kinds = ['open', 'frozen', 'closed'] as const
const roles = ['owner', 'editor', 'guest'] as const

export interface Row {
  readonly a: number
  readonly b: number
  readonly t: string
  readonly k: (typeof kinds)[number]
  readonly nn: number | null
  readonly o?: number
}

export interface Principal {
  readonly level: number
  readonly role: (typeof roles)[number]
  readonly id: string
}

type Env = Policy.PolicyEnv<Row, Principal>
type Numeric = Expr.Expr<Env, number>
type Predicate = Expr.Expr<Env, boolean>

const NotClosed = Schema.makeFilter((k: string) => k !== 'closed', { expected: 'not closed' })
const kindSchemas: ReadonlyArray<Choice<Row['k']>> = [
  choice('Literals(open, frozen, closed)', Schema.Literals(kinds)),
  choice('Literals filtered not closed', Schema.Literals(kinds).check(NotClosed)),
]
const roleSchema = Schema.Literals(roles)

interface Accessors {
  readonly row: Path.PathAccessor<Env, Row>
  readonly principal: Path.PathAccessor<Env, Principal>
}

const rulesOf = ({ pick }: Random, { row, principal }: Accessors) => {
  const constant = (): number => pick([0, 1, 3, 5, 10, -1, 0.5])
  const leaf = (): Numeric =>
    pick<() => Numeric>([
      () => row.a,
      () => row.b,
      () => principal.level,
      () => Null.coalesce(row.nn, 0),
      () => Null.coalesce(row.o, 1),
      () => Expr.lit(constant()),
    ])()
  const numeric = (depth: number): Numeric => {
    if (depth <= 0) return leaf()
    const child = () => numeric(depth - 1)
    return pick<() => Numeric>([
      leaf,
      () => Num.add(child(), child()),
      () => Num.sub(child(), child()),
      () => Num.neg(child()),
    ])()
  }
  const predicate = (depth: number): Predicate => {
    const number = () => numeric(depth - 1)
    const atoms: ReadonlyArray<() => Predicate> = [
      () => Ord.gt(number(), constant()),
      () => Ord.gte(number(), constant()),
      () => Ord.lt(number(), number()),
      () => Ord.lte(number(), constant()),
      () => Eq.equals(number(), number()),
      () => Eq.is(row.k, pick(kinds)),
      () => Eq.is(principal.role, pick(roles)),
      () => Eq.equals(row.t, principal.id),
      () => Eq.is(row.t, pick(['', 'ab', 'abc'])),
      () => Null.isNull(row.nn),
      () => Null.coalesce(Ord.gt(row.nn, constant()), false),
    ]
    if (depth <= 0) return pick(atoms)()
    const child = () => predicate(depth - 1)
    return pick<() => Predicate>([
      ...atoms,
      () => Bool.not(child()),
      () => Bool.and(child(), child()),
      () => Bool.or(child(), child()),
    ])()
  }
  const entailing = (depth: number): { readonly From: Predicate; readonly To: Predicate } =>
    pick<() => { readonly From: Predicate; readonly To: Predicate }>([
      () => ({ From: predicate(depth), To: predicate(depth) }),
      () => {
        const from = predicate(depth)
        return { From: from, To: Bool.or(from, predicate(depth)) }
      },
      () => {
        const to = predicate(depth)
        return { From: Bool.and(to, predicate(depth)), To: to }
      },
      () => {
        const x = numeric(depth)
        const high = constant()
        return { From: Ord.gt(x, high), To: Ord.gte(x, Math.min(high, constant())) }
      },
      () => {
        const same = predicate(depth)
        return { From: same, To: same }
      },
    ])()
  const dead = (depth: number): Predicate =>
    pick<() => Predicate>([
      () => {
        const x = numeric(depth)
        const c = constant()
        return Bool.and(Ord.gt(x, c), Ord.lt(x, c))
      },
      () => {
        const p = predicate(depth)
        return Bool.and(p, Bool.not(p))
      },
      () => Bool.and(Eq.is(row.k, 'open'), Eq.is(row.k, 'frozen')),
      () => Eq.is(row.k, 'closed'),
      () => Ord.lt(row.a, 0),
      () => Ord.gt(principal.level, 10),
      () => predicate(depth),
    ])()
  return { entailing, dead }
}

const drawRowSchema = ({ random, pick }: Random) => {
  const a = pick(numberSchemas)
  const b = pick(numberSchemas)
  const t = pick(textSchemas)
  const k = pick(kindSchemas)
  const nn = pick(nullableSchemas)
  const o = pick(numberSchemas)
  const refined = random() < 0.3
  const struct = Schema.Struct({
    a: a.schema,
    b: b.schema,
    t: t.schema,
    k: k.schema,
    nn: nn.schema,
    o: Schema.optionalKey(o.schema),
  })
  const schema: Schema.Codec<Row> = refined
    ? struct.pipe(Expr.refine($ => Ord.gte($.a, 0)))
    : struct
  const label = `row { a: ${a.label}, b: ${b.label}, t: ${t.label}, k: ${k.label}, nn: ${nn.label}, o?: ${o.label}${refined ? ', refined a >= 0' : ''} }`
  const pools = {
    a: admitted(a.schema, awkwardNumbers),
    b: admitted(b.schema, awkwardNumbers),
    t: admitted(t.schema, texts),
    k: admitted(k.schema, kinds),
    nn: admitted(nn.schema, [null, ...awkwardNumbers]),
    o: admitted(o.schema, awkwardNumbers),
  }
  return { schema, label, pools }
}

const drawPrincipalSchema = ({ random, pick }: Random) => {
  const level = pick(numberSchemas)
  const id = pick(textSchemas)
  const refined = random() < 0.3
  const struct = Schema.Struct({ level: level.schema, role: roleSchema, id: id.schema })
  const schema: Schema.Codec<Principal> = refined
    ? struct.pipe(Expr.refine($ => Ord.gt($.level, 0)))
    : struct
  const label = `principal { level: ${level.label}, id: ${id.label}${refined ? ', refined level > 0' : ''} }`
  const pools = {
    level: admitted(level.schema, awkwardNumbers),
    role: roles,
    id: admitted(id.schema, texts),
  }
  return { schema, label, pools }
}

export type GeneratedPolicy = ReturnType<typeof generatePolicies>[number]

/**
 * Environments both Schemas admit: for each field, one environment per value
 * of that field its Schema admits, the other fields drawn; then `extra` drawn.
 */
const envsOf = (
  { random, pick }: Random,
  row: ReturnType<typeof drawRowSchema>,
  principal: ReturnType<typeof drawPrincipalSchema>,
  extra: number,
): ReadonlyArray<Env> => {
  const drawRow = (): Row => {
    const { o, ...rest } = {
      a: pick(row.pools.a),
      b: pick(row.pools.b),
      t: pick(row.pools.t),
      k: pick(row.pools.k),
      nn: pick(row.pools.nn),
      o: pick(row.pools.o),
    }
    return random() < 0.3 ? rest : { ...rest, o }
  }
  const drawPrincipal = (): Principal => ({
    level: pick(principal.pools.level),
    role: pick(principal.pools.role),
    id: pick(principal.pools.id),
  })
  const envs: Array<Env> = []
  for (const key of ['a', 'b', 't', 'k', 'nn', 'o'] as const) {
    for (const value of row.pools[key]) {
      envs.push({ row: { ...drawRow(), [key]: value }, principal: drawPrincipal() })
    }
  }
  for (const key of ['level', 'role', 'id'] as const) {
    for (const value of principal.pools[key]) {
      envs.push({ row: drawRow(), principal: { ...drawPrincipal(), [key]: value } })
    }
  }
  // The row and the principal share a text, so a rule comparing them is sometimes true.
  for (let n = 0; n < extra; n++) {
    const drawn = { row: drawRow(), principal: drawPrincipal() }
    envs.push(
      random() < 0.3 ? { ...drawn, principal: { ...drawn.principal, id: drawn.row.t } } : drawn,
    )
  }
  const rowAccepts = Schema.is(row.schema)
  const principalAccepts = Schema.is(principal.schema)
  return envs.filter(env => rowAccepts(env.row) && principalAccepts(env.principal))
}

/** `count` policies drawn by `seed`, each with its rules `From`, `To` and `Dead`. */
export const generatePolicies = (seed: number, count: number) => {
  const random = randomOf(seed)
  return Array.from({ length: count }, (_, index) => {
    const row = drawRowSchema(random)
    const principal = drawPrincipalSchema(random)
    const depth = random.pick([0, 1, 2])
    const policy = Policy.make({
      row: row.schema,
      principal: principal.schema,
      rules: $ => {
        const rules = rulesOf(random, $)
        return { ...rules.entailing(depth), Dead: rules.dead(depth) }
      },
    })
    const { From, To, Dead } = policy.rules
    const label = [
      `#${index}`,
      row.label,
      principal.label,
      `From ${Expr.show(From)}`,
      `To ${Expr.show(To)}`,
      `Dead ${Expr.show(Dead)}`,
    ].join('\n')
    return { index, policy, label, envs: envsOf(random, row, principal, 30) }
  })
}
