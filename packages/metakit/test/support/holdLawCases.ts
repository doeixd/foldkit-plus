/**
 * The generated cases of W12 item 67's differential law: for each family, a
 * Schema built from the places that family is about (and a filler place drawn
 * beside them), an environment the Schema admits holding the family's shape
 * or an ordinary value, and terms over the places, composed at random. Each
 * family marks the shapes it drew (row 267 H's, and those of the
 * cross-reader review of 2026-12-18), so the law fails on a shape drawn zero
 * times (rule 24).
 *
 * Row 267 H's shapes are not yet in the shared table (`conformanceShapes.ts`,
 * which this test does not edit); they are named here, as `support/shapes.ts`
 * allows a test to name its own, until the table grows them.
 */
import { Equal, Option, Result, Schema } from 'effect'
import { Arr, Eq, Expr, Num, Opt, Ord, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { valuesForSchema } from '../../src/conformanceValues.js'
import {
  agrees,
  caught,
  declined,
  lawCase,
  referenceOutcome,
  show,
  value,
  type LawCase,
  type Outcome,
} from './holdLaw.js'
import { shapes as table } from './shapes.js'

/** Row 267 H's shapes, and the cross-reader review's (#850 to #853). */
export const holdShapes = {
  undeclaredShape: {
    label: 'a value its Schema admits in a runtime shape the Schema does not declare',
  },
  extraKeys: { label: 'a record holding keys its Schema does not declare' },
  absentAncestor: { label: 'an absent ancestor, of every absence form' },
  partialKeyedUnderOption: { label: 'a partial keyed list under an Option' },
  collectionForm: { label: 'a set or keyed element where an array is declared, and the reverse' },
  awkwardInRecord: { label: 'a NaN, a NUL or a lone surrogate inside a record an equality reads' },
  twinSchemas: {
    label: "two separately allocated but equal Schemas at one conditional's branches",
  },
  foldReadsOwnList: { label: 'a row expression reading the list it folds' },
  transportedFact: { label: 'a fact carried across a union, a conditional or a declaration' },
  refusalOrder: { label: 'a row whose predicate and projection refuse for different reasons' },
  optionExtraKey: { label: 'an Effect Some with an extra own key or a value getter (#850)' },
  plainOption: { label: 'an Effect Option and the plain Option form of the same value (#850 M3)' },
  opaqueEquality: {
    label: 'equality on a Map, typed array, class instance, symbol or non-enumerable key (#851)',
  },
  changingGetter: { label: 'a getter whose second read differs (#853)' },
} as const

/** The row 78 shapes the law also draws. */
export const tableShapes = [table.optionField, table.loneSurrogate, table.nullParent] as const

type Countable = { readonly label: string }

/** A drawn case and the shapes it holds. */
export interface Drawn {
  readonly case: LawCase
  readonly shapes: ReadonlyArray<Countable>
}

type Random = () => number

// Mulberry32, as in support/generate.ts.
export const seeded =
  (seed: number): Random =>
  () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

const fillers: ReadonlyArray<Schema.Top & Schema.Codec<unknown>> = [
  Schema.Int,
  Schema.NullOr(Schema.Int),
  Schema.Option(Schema.Int),
  Schema.String,
]

/**
 * The family drawers: each takes the seeded source and gives one case. A
 * family draws its shape about half the time and an ordinary value
 * otherwise, so the law also holds readers where they agree.
 */
export const families = (random: Random) => {
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const coin = () => random() < 0.5
  /** A filler place and an admitted value of it, drawn beside the family's own places. */
  const filler = () => {
    const schema = pick(fillers)
    const drawn = valuesForSchema(schema, { seed: Math.floor(random() * 1e6), count: 4 }).values
    return { schema, value: pick(drawn) }
  }
  /** `term` under up to two wrappers a reader must pass a value through unchanged. */
  const wrapped = <Env>(term: Expr.Expr<Env, unknown>): Expr.Expr<Env, unknown> => {
    let at: Expr.Expr<Env, unknown> = term
    for (let depth = Math.floor(random() * 3); depth > 0; depth--) {
      at = pick<(inner: Expr.Expr<Env, unknown>) => Expr.Expr<Env, unknown>>([
        inner => Opt.isNone(inner),
        inner => Opt.isSome(inner),
        inner => Eq.is(inner, inner),
      ])(at)
    }
    return at
  }

  const absentAncestor = (): Drawn => {
    const Row = Schema.Struct({ n: Schema.Int })
    const present = { row: { n: Math.floor(random() * 5) } }
    const f = filler()
    /** Terms over the record beneath the ancestor. */
    const terms = <Env>(
      row: Expr.Expr<Env, { readonly n: number } | null>,
      n: Expr.Expr<Env, number | null>,
    ) =>
      wrapped(
        pick<() => Expr.Expr<Env, unknown>>([
          () => n,
          () => row,
          () => Rec.pick(row, r => [r.n]),
          () => Rec.with(row, { n: 5 }),
          () => Eq.is(row, row),
        ])(),
      )
    const absent = coin()
    return pick<() => Drawn>([
      () => {
        const S = Schema.Struct({ c: Schema.NullOr(Schema.Struct({ row: Row })), f: f.schema })
        const p = Path.from(S)
        const env = { c: absent ? null : present, f: f.value }
        return {
          case: lawCase({
            family: 'absentAncestor',
            schema: S,
            expr: terms(p.c.row, p.c.row.n),
            env,
            known: [{}, { f: f.value }, env],
            visible: visibleOf(S, env),
          }),
          shapes: absent ? [holdShapes.absentAncestor, table.nullParent] : [],
        }
      },
      () => {
        const S = Schema.Struct({ c: Schema.Option(Schema.Struct({ row: Row })), f: f.schema })
        const p = Path.from(S)
        const env = { c: absent ? Option.none() : Option.some(present), f: f.value }
        return {
          case: lawCase({
            family: 'absentAncestor',
            schema: S,
            expr: terms(p.c.row, p.c.row.n),
            env,
            known: [{}, { f: f.value }, env],
            visible: visibleOf(S, env),
          }),
          shapes: absent ? [holdShapes.absentAncestor, table.optionField] : [table.optionField],
        }
      },
      () => {
        const S = Schema.Struct({ c: Schema.optionalKey(Schema.Struct({ row: Row })), f: f.schema })
        const p = Path.from(S)
        const env = absent ? { f: f.value } : { c: present, f: f.value }
        return {
          case: lawCase({
            family: 'absentAncestor',
            schema: S,
            expr: terms(p.c.row, p.c.row.n),
            env,
            known: [{}, { f: f.value }, env],
            visible: visibleOf(S, env),
          }),
          shapes: absent ? [holdShapes.absentAncestor] : [],
        }
      },
      () => {
        const S = Schema.Struct({ c: Schema.UndefinedOr(Schema.Struct({ row: Row })), f: f.schema })
        const p = Path.from(S)
        const env = { c: absent ? undefined : present, f: f.value }
        return {
          case: lawCase({
            family: 'absentAncestor',
            schema: S,
            expr: terms(p.c.row, p.c.row.n),
            env,
            known: [{}, { f: f.value }, env],
            visible: visibleOf(S, env),
          }),
          shapes: absent ? [holdShapes.absentAncestor] : [],
        }
      },
    ])()
  }

  /** An Effect Option where the Schema declares an object that is no Option (#793, #852). */
  const undeclaredOption = (): Drawn => {
    const place = pick<Schema.Top & Schema.Codec<unknown>>([
      Schema.Struct({}),
      Schema.Record(Schema.String, Schema.Unknown),
      Schema.Unknown,
    ])
    const S = Schema.Struct({ x: place, flag: Schema.Boolean })
    const p = Path.from(S)
    const undeclared = coin()
    const env = { x: undeclared ? pick([Option.none(), Option.some({})]) : {}, flag: coin() }
    return {
      case: lawCase({
        family: 'undeclaredOption',
        schema: S,
        expr: wrapped(
          pick<Expr.Expr<typeof S.Type, unknown>>([p.x, Opt.isSome(p.x), Opt.isNone(p.x)]),
        ),
        env,
        known: [{}, { flag: env.flag }, env],
        visible: visibleOf(S, env),
      }),
      shapes: undeclared ? [holdShapes.undeclaredShape] : [],
    }
  }

  /** A record holding keys its Schema does not declare, an awkward value among them (#788). */
  const extraKeys = (): Drawn => {
    const A = Schema.Struct({ x: Schema.Int })
    const S = Schema.Struct({ a: A, f: Schema.Int })
    const p = Path.from(S)
    class Point {
      constructor(
        readonly x: number,
        readonly y: number,
      ) {}
    }
    const extra = coin()
    const a = extra
      ? pick<{ readonly x: number }>([
          Object.assign({ x: 1 }, { y: NaN }),
          Object.assign({ x: 1 }, { y: 'a\u0000b' }),
          Object.assign({ x: 1 }, { y: '\uD800' }),
          new Point(1, NaN),
        ])
      : { x: 1 }
    const env = { a, f: 2 }
    return {
      case: lawCase({
        family: 'extraKeys',
        schema: S,
        expr: wrapped(
          pick<Expr.Expr<typeof S.Type, unknown>>([
            Eq.is(p.a, p.a),
            Eq.is(p.a, Rec.make(A, { x: 1 })),
            p.a.x,
            Opt.isSome(p.a),
          ]),
        ),
        env,
        known: [{}, { f: 2 }, env],
        visible: visibleOf(S, env),
      }),
      shapes: extra
        ? [holdShapes.extraKeys, holdShapes.undeclaredShape, holdShapes.awkwardInRecord]
        : [],
    }
  }

  /** A record holding an Option of a number or of text, compared whole (#789, #851 H2). */
  const optionInRecord = (): Drawn => {
    const R = Schema.Struct({ n: Schema.Option(Schema.Number), t: Schema.Option(Schema.String) })
    const S = Schema.Struct({ a: R, f: Schema.Int })
    const p = Path.from(S)
    const n = pick([Option.some(1), Option.some(1), Option.some(NaN), Option.none<number>()])
    const t = pick([
      Option.some('x'),
      Option.some('\uD800'),
      Option.some('�'),
      Option.some('a\u0000'),
      Option.none<string>(),
      Option.some('x'),
    ])
    const env = { a: { n, t }, f: 1 }
    const awkward =
      Option.exists(n, Number.isNaN) ||
      Option.exists(t, text => text === '\uD800' || text.includes('\u0000'))
    return {
      case: lawCase({
        family: 'optionInRecord',
        schema: S,
        expr: wrapped(
          pick<Expr.Expr<typeof S.Type, unknown>>([
            Eq.is(p.a, Rec.make(R, { n: 1, t: 'x' })),
            Eq.is(p.a, p.a),
            Eq.is(p.a.t, '�'),
            Opt.isSome(p.a.n),
            Num.add(p.a.n, 1),
          ]),
        ),
        env,
        known: [{}, { f: 1 }, env],
        visible: visibleOf(S, env),
      }),
      shapes: [
        table.optionField,
        ...(awkward ? [holdShapes.awkwardInRecord] : []),
        ...(Option.contains(t, '\uD800') ? [table.loneSurrogate] : []),
      ],
    }
  }

  /** Values at two `Schema.Any` places that only plain data reads alike in every reader (#850, #851, #853). */
  const anyEquality = (): Drawn => {
    const S = Schema.Struct({ l: Schema.Any, r: Schema.Any })
    const p = Path.from(S)
    type Pooled = { readonly value: () => unknown; readonly shapes: ReadonlyArray<Countable> }
    const withKey = (inner: unknown): unknown => Object.assign(Option.some(inner), { extra: 1 })
    const withGetter = (inner: unknown): unknown => {
      const some = Option.some(0)
      return Object.defineProperty(some, 'value', { get: () => inner, enumerable: true })
    }
    const hidden = (key: string, held: unknown) =>
      Object.defineProperty({ x: 1 }, key, { value: held, enumerable: false })
    class P {
      constructor(readonly x: number) {}
    }
    const pool: ReadonlyArray<Pooled> = [
      { value: () => 1, shapes: [] },
      { value: () => ({ x: 1 }), shapes: [] },
      { value: () => Option.some(1), shapes: [] },
      { value: () => withKey('a\u0000'), shapes: [holdShapes.optionExtraKey] },
      { value: () => withKey(NaN), shapes: [holdShapes.optionExtraKey] },
      { value: () => withGetter('a\u0000'), shapes: [holdShapes.optionExtraKey] },
      { value: () => ({ _tag: 'Some', value: 1 }), shapes: [holdShapes.plainOption] },
      {
        value: () => ({ _id: 'Option', _tag: 'Some', value: 1 }),
        shapes: [holdShapes.plainOption],
      },
      {
        value: () => Option.some('\uD800'),
        shapes: [holdShapes.opaqueEquality, table.loneSurrogate],
      },
      { value: () => Option.some('�'), shapes: [holdShapes.opaqueEquality] },
      { value: () => new Map([['a', 1]]), shapes: [holdShapes.opaqueEquality] },
      { value: () => new Uint8Array([1]), shapes: [holdShapes.opaqueEquality] },
      { value: () => new P(1), shapes: [holdShapes.opaqueEquality] },
      { value: () => ({ x: 1, [Symbol.for('k')]: 2 }), shapes: [holdShapes.opaqueEquality] },
      { value: () => hidden('y', NaN), shapes: [holdShapes.opaqueEquality] },
    ]
    // Half the time a pair the review found readers to part on, else two drawn alone.
    const pairs: ReadonlyArray<readonly [Pooled, Pooled]> = [
      [pool[8]!, pool[9]!],
      [pool[10]!, pool[10]!],
      [pool[11]!, pool[11]!],
      [pool[12]!, pool[12]!],
      [pool[12]!, pool[1]!],
      [pool[13]!, pool[1]!],
      [pool[14]!, pool[1]!],
      [pool[3]!, pool[3]!],
      [pool[6]!, pool[2]!],
      [pool[7]!, pool[2]!],
      [
        { value: () => Option.none(), shapes: [holdShapes.undeclaredShape] },
        { value: () => null, shapes: [] },
      ],
      [pool[2]!, pool[0]!],
    ]
    const paired = coin()
    const [left, right] = paired ? pick(pairs) : [pick(pool), pick(pool)]
    // Now and then `l` is a getter of the environment whose second read differs (#853 M4).
    const changing = !paired && random() < 0.15
    let reads = 0
    const env: { readonly l: unknown; readonly r: unknown } = changing
      ? {
          get l() {
            return ++reads
          },
          r: right.value(),
        }
      : { l: left.value(), r: right.value() }
    return {
      case: lawCase({
        family: 'anyEquality',
        schema: S,
        expr: paired
          ? Eq.is(p.l, p.r)
          : pick<Expr.Expr<typeof S.Type, unknown>>([Eq.is(p.l, p.l), Opt.isSome(p.l), p.l]),
        env,
        known: [{}, { r: env.r }, env],
      }),
      shapes: changing
        ? [holdShapes.changingGetter, ...right.shapes]
        : [...left.shapes, ...right.shapes],
    }
  }

  /** Lists of sets and of Options, a set, and a list under an Option or null (#794, #805, #807). */
  const collectionForm = (): Drawn => {
    const S = Schema.Struct({
      xs: Schema.Array(Sets.of(Schema.Int)),
      x: Schema.Array(Schema.Int),
      ns: Schema.Array(Schema.Option(Schema.Int)),
      set: Sets.of(Schema.Int),
      maybe: Schema.Option(Schema.Array(Schema.Int)),
      nullable: Schema.NullOr(Schema.Array(Schema.Int)),
      keyed: Arr.keyed(Schema.Struct({ id: Schema.Int }), r => r.id),
    })
    const p = Path.from(S)
    const env = {
      xs: [new Set(pick([[3], [1, 2], []]))],
      x: pick([[2, 1, 2], [4], []]),
      ns: pick([[Option.none<number>()], [Option.some(3)], []]),
      set: new Set(pick([[2, 3], [], [1]])),
      maybe: pick([Option.some([2, 3]), Option.none<ReadonlyArray<number>>()]),
      nullable: pick([[2, 3], null]),
      keyed: Keyed.make(S.fields.keyed, pick([[{ id: 1 }, { id: 2 }], []])),
    }
    return {
      case: lawCase({
        family: 'collectionForm',
        schema: S,
        expr: wrapped(
          pick<Expr.Expr<typeof S.Type, unknown>>([
            Eq.is(Arr.count(Arr.at(Arr.with(p.xs, 0, p.x), 0)), 2),
            Arr.count(Arr.at(Arr.with(p.xs, 0, p.x), 0)),
            Opt.isSome(Arr.find(p.ns, () => true)),
            Arr.find(p.ns, () => true),
            Arr.count(p.set),
            Arr.count(p.maybe),
            Arr.count(p.nullable),
            Arr.sum(p.x, each => each),
            Arr.count(p.xs),
            Arr.keep(p.keyed, () => true),
          ]),
        ),
        env,
        known: [{}, { xs: env.xs }, env],
        visible: visibleOf(S, env),
      }),
      shapes: [holdShapes.collectionForm, table.optionField],
    }
  }

  /** A partial keyed list bare and under `Option.some`: the plan reads a Some as its value (#804). */
  const partialKeyed = (): Drawn => {
    const L = Arr.keyed(Schema.Struct({ id: Schema.Int }), r => r.id)
    const S = Schema.Struct({ a: L, b: Schema.Option(L) })
    const p = Path.from(S)
    const partial = coin()
    const rows = [{ id: 1 }]
    const xs = partial ? Keyed.partial(L, rows) : Keyed.make(L, rows)
    const env = { a: xs, b: Option.some(xs) }
    return {
      case: lawCase({
        family: 'partialKeyed',
        schema: S,
        expr: Arr.count(p.b),
        env,
        known: [{}, { a: xs }, env],
        twin: () => referenceOutcome(Arr.count(p.a), env),
      }),
      shapes: partial
        ? [holdShapes.partialKeyedUnderOption, table.optionField]
        : [table.optionField],
    }
  }

  /** `Arr.with` over a conditional whose branches' Schemas are equal but separately allocated (#795). */
  const twinSchemas = (): Drawn => {
    const list = () => Schema.Array(Sets.of(Schema.Int))
    const S = Schema.Struct({ a: list(), b: list(), flag: Schema.Boolean })
    const p = Path.from(S)
    const once = list()
    const shared = Path.from(Schema.Struct({ a: once, b: once, flag: Schema.Boolean }))
    const written = pick([
      [3, 3],
      [1, 2],
    ])
    const env = { a: [new Set([1])], b: [new Set([2])], flag: coin() }
    return {
      case: lawCase({
        family: 'twinSchemas',
        schema: S,
        expr: Arr.with(Expr.when(p.flag, { then: p.a, else: p.b }), 0, written),
        env,
        known: [{}, { flag: env.flag }, env],
        twin: () =>
          referenceOutcome(
            Arr.with(Expr.when(shared.flag, { then: shared.a, else: shared.b }), 0, written),
            env,
          ),
      }),
      shapes: [holdShapes.twinSchemas],
    }
  }

  /** A record built from a stored one whose fields hold absence in other forms (#790, #792). */
  const recordWrite = (): Drawn => {
    const R = Schema.Struct({ x: Schema.UndefinedOr(Schema.String), y: Schema.Int })
    const A = Schema.Struct({ n: Schema.Int })
    const B = Schema.Struct({ n: Schema.optionalKey(Schema.String) })
    const S = Schema.Struct({ r: R, a: A, b: B })
    const p = Path.from(S)
    const undefinedField = coin()
    const env = { r: { x: undefinedField ? undefined : 'x', y: 1 }, a: { n: 1 }, b: {} }
    return {
      case: lawCase({
        family: 'recordWrite',
        schema: S,
        expr: pick<Expr.Expr<typeof S.Type, unknown>>([
          Rec.with(p.r, { y: 2 }),
          Rec.merge(p.a, Rec.make(B, {})),
          Rec.merge(p.a, p.b),
        ]),
        env,
        known: [{}, { a: env.a }, env],
      }),
      shapes: undefinedField ? [holdShapes.absentAncestor] : [],
    }
  }

  /** A fold whose row expression reads the list it folds (#799, #803). */
  const foldReadsOwnList = (): Drawn => {
    const S = Schema.Struct({ xs: Schema.Array(Schema.Struct({ n: Schema.Int })) })
    const p = Path.from(S)
    const env = { xs: pick([[{ n: 1 }, { n: 2 }], [{ n: 1 }], [], [{ n: 2 }, { n: 4 }, { n: 6 }]]) }
    return {
      case: lawCase({
        family: 'foldReadsOwnList',
        schema: S,
        expr: pick<Expr.Expr<typeof S.Type, unknown>>([
          Arr.sum(p.xs, r => Num.add(r.n, Arr.count(p.xs))),
          Arr.any(p.xs, () => Eq.is(Arr.count(p.xs), 2)),
          Arr.count(p.xs, r => Ord.lt(r.n, Arr.count(p.xs))),
        ]),
        env,
        known: [{}, {}, env],
        visible: visibleOf(S, env),
      }),
      shapes: [holdShapes.foldReadsOwnList],
    }
  }

  /** A fact carried past a conditional, a union or a declaration (#796, #801, #812). */
  const transportedFact = (): Drawn =>
    pick<() => Drawn>([
      () => {
        const S = Schema.Struct({ xs: Schema.Array(Schema.Finite), flag: Schema.Boolean })
        const p = Path.from(S)
        const env = { xs: pick([[2], [], [1, 3]]), flag: coin() }
        const rows = Expr.when(p.flag, { then: p.xs, else: [NaN] })
        return {
          case: lawCase({
            family: 'transportedFact',
            schema: S,
            expr: Opt.isSome(Arr.count(rows, n => Eq.is(n, n))),
            env,
            known: [{}, { flag: env.flag }, env],
          }),
          shapes: [holdShapes.transportedFact],
        }
      },
      () => {
        const N = Schema.declare((v): v is number | null => v === null || typeof v === 'number')
        const S = Schema.Struct({ x: N, ok: Schema.Boolean })
        const p = Path.from(S)
        const env = { x: pick([null, 1]), ok: coin() }
        return {
          case: lawCase({
            family: 'transportedFact',
            schema: S,
            expr: Opt.isSome(p.x),
            env,
            known: [{}, { ok: env.ok }, env],
          }),
          shapes: [holdShapes.transportedFact, holdShapes.undeclaredShape],
        }
      },
      () => {
        const tags = Sets.of(Schema.Int)
        const S = Schema.Struct({
          row: Schema.Union([
            Schema.TaggedStruct('A', { tags }),
            Schema.TaggedStruct('B', { tags }),
          ]),
        })
        const p = Path.from(S)
        const env = { row: { _tag: pick(['A', 'B'] as const), tags: new Set(pick([[9], [1, 2]])) } }
        return {
          case: lawCase({
            family: 'transportedFact',
            schema: S,
            expr: Ord.lte(Arr.count(p.row.tags), 2),
            env,
            known: [{}, {}, env],
          }),
          shapes: [holdShapes.transportedFact, holdShapes.collectionForm],
        }
      },
    ])()

  /** A countDistinct whose predicate refuses on one row and projection on another (#798). */
  const refusalOrder = (): Drawn => {
    const Row = Schema.Struct({ n: Schema.Int, x: Schema.Number })
    const S = Schema.Struct({ xs: Schema.Array(Row) })
    const p = Path.from(S)
    const MAX = Number.MAX_SAFE_INTEGER
    const env = {
      xs: pick([
        [
          { n: MAX, x: 1 },
          { n: 3, x: NaN },
        ],
        [
          { n: 3, x: NaN },
          { n: MAX, x: 1 },
        ],
        [{ n: 1, x: 1 }],
      ]),
    }
    return {
      case: lawCase({
        family: 'refusalOrder',
        schema: S,
        expr: Arr.countDistinct(
          p.xs,
          r => Num.add(r.n, 1),
          r => Ord.gt(r.x, 0),
        ),
        env,
        known: [{}, {}, env],
        visible: visibleOf(S, env),
      }),
      shapes: [holdShapes.refusalOrder],
    }
  }

  /** Ordinary places of each absence form, read by ordinary terms: where the readers already agree. */
  const plain = (): Drawn => {
    const S = Schema.Struct({
      i: Schema.Int,
      o: Schema.Option(Schema.Int),
      u: Schema.UndefinedOr(Schema.Int),
      k: Schema.optionalKey(Schema.Int),
      flag: Schema.Boolean,
    })
    const p = Path.from(S)
    const i = pick([0, 1, -3, Number.MAX_SAFE_INTEGER])
    const env = {
      i,
      o: pick([Option.some(2), Option.none<number>()]),
      u: pick([undefined, 4]),
      ...(coin() ? { k: 5 } : {}),
      flag: coin(),
    }
    return {
      case: lawCase({
        family: 'plain',
        schema: S,
        expr: wrapped(
          pick<Expr.Expr<typeof S.Type, unknown>>([
            Num.add(p.i, p.o),
            Opt.getOrElse(p.u, p.i),
            Opt.isNone(p.k),
            Expr.when(p.flag, { then: p.o, else: p.u }),
            Ord.lt(p.i, p.o),
            Num.add(p.i, 1),
          ]),
        ),
        env,
        known: [{}, { i }, env],
        visible: visibleOf(S, env),
      }),
      shapes: [table.optionField],
    }
  }

  return {
    absentAncestor,
    undeclaredOption,
    extraKeys,
    optionInRecord,
    anyEquality,
    collectionForm,
    partialKeyed,
    twinSchemas,
    recordWrite,
    foldReadsOwnList,
    transportedFact,
    refusalOrder,
    plain,
  }
}

/** A break of one of the hold plan's round-trip laws at a place. */
export interface RoundTripBreak {
  readonly place: string
  readonly law: 'read(write(v)) = v' | 'write(read(s)) = canonical(s)'
  readonly fixture: string
}

/** What a place's round trips gave: how many held, how many the plan refused by name, and what broke. */
export interface RoundTrips {
  readonly held: number
  readonly refused: number
  readonly broken: ReadonlyArray<RoundTripBreak>
}

/**
 * One place of the hold plan: a Schema, the path to the place, the logical
 * values the plan can write there, and stored states the Schema admits. The
 * plan's write is `Path.set`; its read is evaluation of the path. A write
 * that throws refuses by name; a read that refuses does too.
 * `canonical` names the stored form a state's read writes back as, where the
 * plan treats a form as lossy; by default every state is its own canonical form.
 */
const place =
  <S extends Schema.Top, A>(c: {
    readonly label: string
    readonly schema: S
    readonly path: Path.Path<S['Type'], A>
    readonly writes: ReadonlyArray<NoInfer<A>>
    readonly states: ReadonlyArray<S['Type']>
    readonly canonical?: (state: S['Type']) => S['Type']
  }) =>
  (): RoundTrips => {
    const is = Schema.is(c.schema)
    const broken: Array<RoundTripBreak> = []
    let held = 0
    let refused = 0
    const write = (state: S['Type'], v: A): Result.Result<S['Type'], string> => {
      try {
        return Result.succeed(Path.set(c.path, state, v))
      } catch (error) {
        // A refusal by name; anything else thrown is a crash, which the law does not count as one.
        if (error instanceof Error && error.message.startsWith('[metakit')) {
          return Result.fail(error.message)
        }
        throw error
      }
    }
    const breaks = (law: RoundTripBreak['law'], fixture: string) =>
      broken.push({ place: c.label, law, fixture })
    for (const state of c.states) {
      if (!is(state)) throw new Error(`${c.label}: the state ${show(state)} is not admitted`)
      for (const v of c.writes) {
        Result.match(write(state, v), {
          onFailure: () => refused++,
          onSuccess: next => {
            const back = referenceOutcome(c.path, next)
            if (is(next) && agrees(value(v), back) && back.kind === 'value') held++
            else
              breaks(
                'read(write(v)) = v',
                `${show(v)} into ${show(state)} stored ${show(next)}, read ${show(back)}`,
              )
          },
        })
      }
      // The plan's read is evaluation of the path; the value written back is that read as a value
      // of the place's type: `Path.get`'s where it finds the segments, else the write of the same value.
      const evaluated = referenceOutcome(c.path, state)
      const read = Option.orElse(Path.get(c.path, state), () =>
        Option.fromUndefinedOr(c.writes.find(v => agrees(evaluated, value(v)))),
      )
      if (evaluated.kind !== 'value' || Option.isNone(read)) {
        refused++
        continue
      }
      Result.match(write(state, read.value), {
        onFailure: why =>
          breaks(
            'write(read(s)) = canonical(s)',
            `${show(state)} read ${show(read.value)}, whose write refused: ${why}`,
          ),
        onSuccess: next => {
          const canonical = c.canonical === undefined ? state : c.canonical(state)
          if (Equal.equals(next, canonical)) held++
          else
            breaks(
              'write(read(s)) = canonical(s)',
              `${show(state)} read ${show(read.value)}, wrote back ${show(next)}, canonical ${show(canonical)}`,
            )
        },
      })
    }
    return { held, refused, broken }
  }

/** The places the round-trip laws run over: every absence form, a set, a child beneath a nullable parent, a union's fields. */
export const roundTripPlaces = (): ReadonlyArray<() => RoundTrips> => {
  const Int = Schema.Struct({ p: Schema.Int })
  const NullOr = Schema.Struct({ p: Schema.NullOr(Schema.Int) })
  const UndefinedOr = Schema.Struct({ p: Schema.UndefinedOr(Schema.Int) })
  const OptionalKey = Schema.Struct({ p: Schema.optionalKey(Schema.Int) })
  const Optional = Schema.Struct({ p: Schema.optional(Schema.Int) })
  const InOption = Schema.Struct({ p: Schema.Option(Schema.Int) })
  const InSet = Schema.Struct({ p: Sets.of(Schema.Int) })
  const List = Schema.Struct({ p: Schema.Array(Schema.Int) })
  const Parent = Schema.Struct({
    r: Schema.NullOr(Schema.Struct({ x: Schema.Int, y: Schema.Int })),
  })
  const Variants = Schema.Struct({
    x: Schema.Union([
      Schema.TaggedStruct('A', { v: Schema.Int, a: Schema.Int }),
      Schema.TaggedStruct('B', { v: Schema.String, b: Schema.Int }),
    ]),
  })
  const places = [
    place({
      label: 'Int',
      schema: Int,
      path: Path.from(Int).p,
      writes: [0, 7, -1],
      states: [{ p: 1 }],
    }),
    place({
      label: 'NullOr',
      schema: NullOr,
      path: Path.from(NullOr).p,
      writes: [null, 3],
      states: [{ p: null }, { p: 2 }],
    }),
    place({
      label: 'UndefinedOr',
      schema: UndefinedOr,
      path: Path.from(UndefinedOr).p,
      writes: [null, 3],
      states: [{ p: undefined }, { p: 2 }],
    }),
    place({
      label: 'optionalKey',
      schema: OptionalKey,
      path: Path.from(OptionalKey).p,
      writes: [null, 3],
      states: [{}, { p: 2 }],
    }),
    place({
      label: 'optional',
      schema: Optional,
      path: Path.from(Optional).p,
      writes: [null, 3],
      states: [{}, { p: undefined }, { p: 2 }],
    }),
    place({
      label: 'Option',
      schema: InOption,
      path: Path.from(InOption).p,
      writes: [null, 3],
      states: [{ p: Option.none() }, { p: Option.some(2) }],
    }),
    place({
      label: 'Sets.of',
      schema: InSet,
      path: Path.from(InSet).p,
      writes: [[], [1, 2]],
      states: [{ p: new Set([3]) }, { p: new Set<number>() }, { p: new Set([2, 1]) }],
    }),
    place({
      label: 'Array',
      schema: List,
      path: Path.from(List).p,
      writes: [[], [1, 2]],
      states: [{ p: [3] }],
    }),
    place({
      label: 'a child beneath a NullOr parent',
      schema: Parent,
      path: Path.from(Parent).r.x,
      writes: [5],
      states: [{ r: null }, { r: { x: 1, y: 2 } }],
    }),
    place({
      label: "a union's shared field",
      schema: Variants,
      path: Path.from(Variants).x.v,
      writes: [3, 'text'],
      states: [{ x: { _tag: 'A', v: 1, a: 8 } }, { x: { _tag: 'B', v: 'b', b: 8 } }],
    }),
    place({
      label: "a union's tag",
      schema: Variants,
      path: Path.from(Variants).x._tag,
      writes: ['A', 'B'],
      states: [{ x: { _tag: 'A', v: 1, a: 8 } }],
    }),
  ]
  return places
}

/**
 * Visible's derived value of an expression over `schema`'s machine, made on
 * `env` and after a step that writes nothing: each against fresh evaluation
 * over the visible state.
 */
const visibleOf =
  <S extends Schema.Top>(schema: S, env: S['Type']) =>
  (expr: Expr.Expr<S['Type'], unknown>): readonly [Outcome, Outcome] => {
    const machine = Machine.make({
      state: schema,
      transitions: {
        Touch: Transition.make({ state: schema, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    const made = Visible.make(machine, env, { derived: { value: { expr } } })
    // The derived value as published, a `Refusal` object included: its type says a value (#808).
    const enqueued = caught(() =>
      Result.match(
        Visible.enqueue(made, {
          id: 'touch',
          command: { _tag: 'Sent', arm: 'Touch', input: {}, supplied: {} },
        }),
        {
          onSuccess: next => value(next.derived.value),
          onFailure: () => declined('the intent was refused'),
        },
      ),
    )
    return [value(made.derived.value), enqueued]
  }
