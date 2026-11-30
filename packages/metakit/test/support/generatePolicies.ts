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
 * `NullOr` and an optional key. Beside them the row holds what a rule given
 * as a hypothesis must not lose: a list that may be null, written with an
 * element that may refuse or hold a NUL; a boolean that may be null, chosen on between
 * texts holding a NUL or a control character; the key `"p.q"` beside the
 * field `q` of `p`; and literal Schemas past the safe range. Each is one of
 * row 78's shapes (`shapes`), and each policy names the shapes its rules drew.
 */
import { Arr, Bool, Eq, Expr, Null, Num, Ord, Sets, type Path } from '@doeixd/metakit'
import * as Policy from '@doeixd/metakit/policy'
import { Option, Schema } from 'effect'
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
import { shapes, type Shape } from './shapes.js'

const dotted = shapes.delimiterKey.keys[0]
const controls: ReadonlyArray<string> = shapes.controlText.values
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values

/** The shapes the policy being drawn holds; drawing is synchronous. */
let drawn = new Set<Shape>()
const mark = (shape: Shape, when = true): void => {
  if (when) drawn.add(shape)
}

const kinds = ['open', 'frozen', 'closed'] as const
const roles = ['owner', 'editor', 'guest'] as const

export interface Row {
  readonly a: number
  readonly b: number
  readonly t: string
  readonly k: (typeof kinds)[number]
  readonly nn: number | null
  readonly o?: number
  readonly xs: ReadonlyArray<number> | null
  readonly ts: ReadonlyArray<string> | null
  readonly nb: boolean | null
  /** A key holding a dot, beside the struct whose field it would be if the dot were a step. */
  readonly [dotted]: number
  readonly p: { readonly q: number }
  readonly big: number
  /** Numbers held as an `Option`, by `Schema.Option` and by `OptionFromNullOr` (the Policy review's shape). */
  readonly op: Option.Option<number>
  readonly opn: Option.Option<number>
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
const MAX = Number.MAX_SAFE_INTEGER
const listSchemas: ReadonlyArray<Choice<ReadonlyArray<number> | null>> = [
  choice('NullOr(Array(Int))', Schema.NullOr(Schema.Array(Schema.Int))),
  choice('NullOr(Array(Int 0..10))', Schema.NullOr(Schema.Array(Small))),
]
const dottedSchemas: ReadonlyArray<Choice<number>> = [
  choice('Int', Schema.Int),
  choice('Int 0..10', Small),
]
/** Schemas past the safe range, which the solver must read without failing, and `Int`. */
const bigSchemas: ReadonlyArray<Choice<number>> = [
  ...shapes.pastSafeRange.schemas.map(({ schema, admits }) =>
    choice(`a Schema past the safe range admitting ${admits}`, schema),
  ),
  choice('Int', Schema.Int),
]
const [OptionInt, OptionFromNull] = shapes.optionField.schemas
/** None, and some of each integer of the awkward numbers. */
const options: ReadonlyArray<Option.Option<number>> = [
  Option.none(),
  ...admitted(Schema.Int, awkwardNumbers).map(n => Option.some(n)),
]
/** Text holding a NUL or a control character, which only a branch not taken may hold. */
const oddTexts: ReadonlyArray<string> = [...shapes.untakenBranch.branches, 'x']

interface Accessors {
  readonly row: Path.PathAccessor<Env, Row>
  readonly principal: Path.PathAccessor<Env, Principal>
}

/** `refuses`: whether the row Schema refuses a text in `t`, for the rule shape. */
const rulesOf = (
  { pick }: Random,
  { row, principal }: Accessors,
  refuses: (text: string) => boolean,
) => {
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
  /** A number held as an Option, by `Schema.Option` or by `OptionFromNullOr`. */
  const optional = () => {
    mark(shapes.optionField)
    return pick([row.op, row.opn])
  }
  /** An integer that refuses where its divisor is 0, as many leaves are. */
  const refusable = (): Numeric => Num.div(1, leaf(), { rounding: 'floor' })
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
      () => {
        const text = pick(['', 'ab', 'abc'])
        mark(shapes.schemaRule, refuses(text))
        return Eq.is(row.t, text)
      },
      () => Null.isNull(row.nn),
      () => Null.coalesce(Ord.gt(row.nn, constant()), false),
      // A set write over a list that may be null, of an element that may refuse.
      () => {
        mark(shapes.nullContainer)
        return Null.isNull(pick([Sets.include, Sets.exclude])(row.xs, refusable()))
      },
      () => {
        mark(shapes.nullContainer)
        return Null.coalesce(
          Arr.has(pick([Sets.include, Sets.exclude])(row.xs, refusable()), pick([0, 3])),
          false,
        )
      },
      // A conditional on a boolean that may be null, its branches text a NUL or a control character is in.
      () => {
        mark(shapes.untakenBranch)
        return Eq.is(Expr.when(row.nb, { then: pick(oddTexts), else: pick(oddTexts) }), null)
      },
      () => {
        mark(shapes.untakenBranch)
        return Eq.is(Expr.when(row.nb, { then: pick(oddTexts), else: pick(oddTexts) }), row.t)
      },
      () => {
        mark(shapes.controlText)
        return Eq.is(row.t, pick(controls))
      },
      () => {
        mark(shapes.nullContainer)
        return Null.isNull(pick([Sets.include, Sets.exclude])(row.ts, pick(oddTexts)))
      },
      // The key "p.q" and the field q of p are two fields.
      () => {
        mark(shapes.delimiterKey)
        return Ord.lt(row[dotted], row.p.q)
      },
      () => {
        mark(shapes.delimiterKey)
        return Eq.equals(row[dotted], row.p.q)
      },
      () => {
        mark(shapes.pastSafeRange)
        return Ord.gt(row.big, constant())
      },
      () => {
        mark(shapes.pastSafeRange)
        return Eq.equals(row.big, pick([...pastSafe, 0]))
      },
      // Fields held as an Option, read as null where none: a witness must give them back as an Option.
      () => pick([Null.isNull, Null.isNotNull])(optional()),
      () =>
        Null.coalesce(
          pick<() => Expr.Expr<Env, boolean | null>>([
            () => Eq.is(optional(), pick([0, 1, 3])),
            () => pick([Ord.gt, Ord.lte])(optional(), constant()),
          ])(),
          false,
        ),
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
      // A null list does not absorb a refused element: `To` refuses where the divisor is 0.
      () => {
        mark(shapes.nullContainer)
        return {
          From: Null.isNull(row.xs),
          To: Null.isNull(pick([Sets.include, Sets.exclude])(row.xs, refusable())),
        }
      },
      // `From` holds where `nb` is null, though both its branches hold a NUL; `To` does not hold there.
      () => {
        mark(shapes.untakenBranch)
        return {
          From: Eq.is(
            Expr.when(row.nb, { then: '\u0000x', else: pick(['a\u0000', '\u0000\u0001']) }),
            null,
          ),
          To: Null.isNotNull(row.nb),
        }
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
  const xs = pick(listSchemas)
  const dottedField = pick(dottedSchemas)
  const q = pick(dottedSchemas)
  const big = pick(bigSchemas)
  const refined = random() < 0.3
  const struct = Schema.Struct({
    a: a.schema,
    b: b.schema,
    t: t.schema,
    k: k.schema,
    nn: nn.schema,
    o: Schema.optionalKey(o.schema),
    xs: xs.schema,
    ts: Schema.NullOr(Schema.Array(Schema.String)),
    nb: Schema.NullOr(Schema.Boolean),
    [dotted]: dottedField.schema,
    p: Schema.Struct({ q: q.schema }),
    big: big.schema,
    op: OptionInt,
    opn: OptionFromNull,
  })
  // `OptionFromNullOr` is stored as null, so the row is encoded otherwise than it is held.
  const schema: Schema.Codec<Row, unknown> = refined
    ? struct.pipe(Expr.refine($ => Ord.gte($.a, 0)))
    : struct
  const label = `row { a: ${a.label}, b: ${b.label}, t: ${t.label}, k: ${k.label}, nn: ${nn.label}, o?: ${o.label}, xs: ${xs.label}, "p.q": ${dottedField.label}, p.q: ${q.label}, big: ${big.label}${refined ? ', refined a >= 0' : ''} }`
  const pools = {
    a: admitted(a.schema, awkwardNumbers),
    b: admitted(b.schema, awkwardNumbers),
    t: admitted(t.schema, [...texts, ...oddTexts]),
    k: admitted(k.schema, kinds),
    nn: admitted(nn.schema, [null, ...awkwardNumbers]),
    o: admitted(o.schema, awkwardNumbers),
    xs: admitted(xs.schema, [null, [], [0], [3, 1], [MAX]]),
    ts: [null, [], ['x'], ['\u0001']],
    nb: [null, true, false],
    [dotted]: admitted(dottedField.schema, awkwardNumbers),
    p: admitted(q.schema, awkwardNumbers).map(value => ({ q: value })),
    big: admitted(big.schema, [...pastSafe, 1e300, 0, 5]),
    op: options,
    opn: options,
  }
  return { schema, label, pools, refuses: (text: string) => !Schema.is(t.schema)(text) }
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
      xs: pick(row.pools.xs),
      ts: pick(row.pools.ts),
      nb: pick(row.pools.nb),
      [dotted]: pick(row.pools[dotted]),
      p: pick(row.pools.p),
      big: pick(row.pools.big),
      op: pick(row.pools.op),
      opn: pick(row.pools.opn),
    }
    return random() < 0.3 ? rest : { ...rest, o }
  }
  const drawPrincipal = (): Principal => ({
    level: pick(principal.pools.level),
    role: pick(principal.pools.role),
    id: pick(principal.pools.id),
  })
  const envs: Array<Env> = []
  for (const key of [
    'a',
    'b',
    't',
    'k',
    'nn',
    'o',
    'xs',
    'ts',
    'nb',
    dotted,
    'p',
    'big',
    'op',
    'opn',
  ] as const) {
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
    drawn = new Set()
    const held: ReadonlySet<Shape> = drawn
    const row = drawRowSchema(random)
    const principal = drawPrincipalSchema(random)
    const depth = random.pick([0, 1, 2])
    const policy = Policy.make({
      row: row.schema,
      principal: principal.schema,
      rules: $ => {
        const rules = rulesOf(random, $, row.refuses)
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
    // `shapes`: the shapes of row 78 its rules drew.
    return { index, policy, label, envs: envsOf(random, row, principal, 30), shapes: held }
  })
}
