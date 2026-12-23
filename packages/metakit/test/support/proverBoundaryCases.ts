/**
 * Row 267 H's boundary shapes as a prover's generated test asks them (W12
 * item 67; plan rules 24 and 31). A prover's `True` must hold for every value
 * that can arrive at the node, the runtime forms a Schema admits but does not
 * declare included, yet the provers' generators sample states from the
 * Schema, which gives only declared forms. Each family here is a state Schema
 * holding one kind of boundary place beside a counter `k` (a non-negative
 * integer the steps below write), the states it admits in the boundary forms
 * (each checked admitted), and predicates over the place. A draw picks one
 * predicate and wraps it in a connective that keeps its value, so a prover
 * meets the same question in more than one form.
 *
 * `sweepBoundary` asks a reader about each draw and checks its answer on every
 * state: a disagreement is shrunk to the bare predicate where that still
 * disagrees and must be a known one (keyed by a short id, as the law's
 * `known` list is); each known one must still be found; each shape is counted
 * (rule 24's zero-count rule).
 */
import { Option, Result, Schema } from 'effect'
import { expect } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { covers } from '@doeixd/metakit/abstract'
import { show } from './holdLaw.js'
import { refusedInvalid } from './refusedInvalid.js'
import { seeded } from './holdLawCases.js'
import {
  boundary,
  doesNotApply,
  shapeCounts,
  shapes as table,
  type BoundaryAnswers,
} from './shapes.js'

type Countable = { readonly label: string }
export type Goal<Env> = Expr.Expr<Env, boolean | null>

/** A predicate over the paths of a state of type `T`, wherever those paths are rooted. */
export type Predicate<T> = <Env>(p: Path.PathAccessor<Env, T>) => Goal<Env>

/** A state Schema whose Type is `T`. */
export type SchemaOf<T> = Path.SchemaOf & { readonly Type: T }

/**
 * The boundary shapes wholly outside the domain of an answer (`covers`): the
 * families still draw them, each only among a case's `outside` states, which
 * `prover-domain.test.ts` holds to that and to evaluation.
 */
export const outsideTheDomain: ReadonlyArray<Countable> = [table.extraKeys, table.optionExtraKey]

/** The answers of a prover's test that draws the boundary shapes here: each it can reach is drawn. */
export const proverBoundaryDrawn: BoundaryAnswers = {
  undeclaredShape: table.undeclaredShape,
  extraKeys: doesNotApply(
    'outside the domain of an answer (`covers`): a record holding a key its Schema does not declare is not its declared form, though evaluation reads the key (`prover-domain.test.ts`)',
  ),
  absentAncestor: table.absentAncestor,
  partialKeyedUnderOption: doesNotApply(
    'a prover is asked of states the Schema admits whole, not of a list known in part',
  ),
  collectionForm: table.collectionForm,
  awkwardInRecord: table.awkwardInRecord,
  twinSchemas: table.twinSchemas,
  foldReadsOwnList: table.foldReadsOwnList,
  transportedFact: table.transportedFact,
  refusalOrder: doesNotApply(
    'a prover reports that a goal is refused, not which refusal comes first',
  ),
  optionExtraKey: doesNotApply(
    'outside the domain of an answer (`covers`): an Option whose value is an accessor, which evaluation refuses by name, or an Effect Some with an extra own key, which the whole check refuses (`prover-domain.test.ts`)',
  ),
  plainOption: table.plainOption,
  opaqueEquality: table.opaqueEquality,
  changingGetter: doesNotApply(
    'a prover answers of the values a Schema admits; a getter is how a host passes one, not a value',
  ),
}

/** A state a family admits, and the boundary shapes it holds (none for a declared form). */
export interface Held<T> {
  readonly state: T
  readonly shapes: ReadonlyArray<Countable>
}

/** One draw: a state Schema, a predicate over its paths, and the states to check an answer on. */
export interface BoundaryCase<T extends { readonly k: number }> {
  readonly family: string
  readonly schema: SchemaOf<T>
  /** The predicate drawn, wrapped in a connective that keeps its value. */
  readonly goal: Predicate<T>
  /** The predicate unwrapped: what a disagreement is shrunk to where it still disagrees. */
  readonly atom: Predicate<T>
  /** Every predicate the family draws from, each over the boundary place. */
  readonly atoms: ReadonlyArray<Predicate<T>>
  /** The states inside the domain of a prover's answer (`covers`), each the Schema admits. */
  readonly states: ReadonlyArray<HeldState<T>>
  /** The states the Schema admits outside that domain, each of which evaluation refuses by name. */
  readonly outside: ReadonlyArray<HeldState<T>>
}

/** A state of a case, also typed as the partial environment it is, for a reader of one (`Transition.can`). */
export interface HeldState<T> extends Held<T> {
  readonly partial: Expr.PartialEnv<T>
}

/** A case of some state type, opened by a reader generic over it. */
export type SomeCase = <R>(use: <T extends { readonly k: number }>(c: BoundaryCase<T>) => R) => R

type Random = () => number

const NonNegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/**
 * A case of `schema`: one of `atoms` drawn, wrapped by one connective, over
 * `states`. Each state is held to the Schema as it is drawn (some forms, an
 * Effect `Option` at a record's place, no type can say the Schema admits):
 * one it refuses throws, since a prover is asked only of admitted states.
 */
const caseOf = <T extends { readonly k: number }>(
  random: Random,
  family: string,
  schema: SchemaOf<T>,
  atoms: <Env>(p: Path.PathAccessor<Env, T>) => ReadonlyArray<Goal<Env>>,
  states: ReadonlyArray<Held<unknown>>,
): SomeCase => {
  const is = Schema.is(schema)
  // A whole state is a partial environment that leaves nothing out.
  const isPartial = (state: unknown): state is Expr.PartialEnv<T> => is(state)
  const inDomain = covers(schema)
  const admitted = states.map(({ state, shapes }): HeldState<T> => {
    if (!is(state) || !isPartial(state)) {
      throw new Error(`${family}: the state ${show(state)} is not admitted`)
    }
    return { state, partial: state, shapes }
  })
  const within = (held: HeldState<T>): boolean => inDomain(held.state)
  const at = Math.floor(random() * atoms(Path.from(schema)).length)
  const wrap = Math.floor(random() * 5)
  const atom = <Env>(p: Path.PathAccessor<Env, T>): Goal<Env> => atoms(p)[at]!
  const goal = <Env>(p: Path.PathAccessor<Env, T>): Goal<Env> => {
    const a = atom(p)
    return [
      () => a,
      () => Bool.not(Bool.not(a)),
      () => Bool.and(a, a),
      () => Expr.implies(Expr.lit(true), a),
      () => Bool.or(a, Bool.and(a, Expr.lit(false))),
    ][wrap]!()
  }
  const made: BoundaryCase<T> = {
    family,
    schema,
    goal,
    atom,
    atoms: atoms(Path.from(schema)).map(
      (_, index) =>
        <Env>(p: Path.PathAccessor<Env, T>): Goal<Env> =>
          atoms(p)[index]!,
    ),
    states: admitted.filter(within),
    outside: admitted.filter(held => !within(held)),
  }
  return use => use(made)
}

/** A Some whose `value` is a getter, as a host may pass one. */
const someByGetter = <A>(value: A): Option.Option<A> =>
  Object.defineProperty(Option.some(value), 'value', { get: () => value, enumerable: true })

class Point {
  constructor(
    readonly x: number,
    readonly y: number,
  ) {}
}

/**
 * The families, one per boundary shape (row 267 H), each drawing a case. A
 * family holds every form of its shape among its states and, where the
 * shape is a form beside a declared one, a declared state, so a `True` the
 * declared form alone would earn is checked on the forms beside it.
 */
export const boundaryFamilies = (random: Random): ReadonlyArray<() => SomeCase> => {
  const undeclaredShape = (() => {
    const S = Schema.Struct({
      k: NonNegative,
      x: Schema.Struct({}),
      u: Schema.Unknown,
      r: Schema.Record(Schema.String, Schema.Unknown),
    })
    return () =>
      caseOf(
        random,
        'undeclaredShape',
        S,
        p => [
          Opt.isSome(p.x),
          Opt.isNone(p.x),
          Eq.is(p.x, p.x),
          Opt.isSome(p.u),
          Opt.isNone(p.r),
          Eq.is(p.r, p.r),
        ],
        [
          { state: { k: 0, x: {}, u: 1, r: {} }, shapes: [] },
          { state: { k: 1, x: Option.none(), u: 1, r: {} }, shapes: [table.undeclaredShape] },
          { state: { k: 0, x: Option.some({}), u: 1, r: {} }, shapes: [table.undeclaredShape] },
          { state: { k: 0, x: {}, u: Option.none(), r: {} }, shapes: [table.undeclaredShape] },
          { state: { k: 2, x: {}, u: 1, r: Option.none() }, shapes: [table.undeclaredShape] },
        ],
      )
  })()

  const extraKeys = (() => {
    const A = Schema.Struct({ x: NonNegative })
    const S = Schema.Struct({ k: NonNegative, a: A })
    const extra = [table.extraKeys, table.undeclaredShape]
    const awkward = [...extra, table.awkwardInRecord]
    return () =>
      caseOf(
        random,
        'extraKeys',
        S,
        p => [
          Eq.is(p.a, p.a),
          Eq.is(p.a, Rec.make(A, { x: 1 })),
          Bool.not(Eq.is(p.a, Rec.make(A, { x: 2 }))),
          Ord.gte(p.a.x, 0),
          Opt.isSome(p.a),
        ],
        [
          { state: { k: 0, a: { x: 1 } }, shapes: [] },
          { state: { k: 0, a: Object.assign({ x: 1 }, { y: 2 }) }, shapes: extra },
          { state: { k: 1, a: Object.assign({ x: 1 }, { y: NaN }) }, shapes: awkward },
          { state: { k: 0, a: Object.assign({ x: 1 }, { y: 'a\u0000b' }) }, shapes: awkward },
          { state: { k: 0, a: Object.assign({ x: 1 }, { y: '\uD800' }) }, shapes: awkward },
          { state: { k: 0, a: new Point(1, NaN) }, shapes: awkward },
        ],
      )
  })()

  const absentAncestor = (() => {
    const C = Schema.Struct({ row: Schema.Struct({ n: NonNegative }) })
    const S = Schema.Struct({
      k: NonNegative,
      cn: Schema.NullOr(C),
      co: Schema.Option(C),
      ck: Schema.optionalKey(C),
      cu: Schema.UndefinedOr(C),
    })
    const present = { row: { n: 2 } }
    const whole = { cn: present, co: Option.some(present), ck: present, cu: present }
    return () =>
      caseOf(
        random,
        'absentAncestor',
        S,
        p =>
          [p.cn, p.co, p.ck, p.cu].flatMap(c => [
            Ord.gte(c.row.n, 0),
            Opt.isSome(c.row.n),
            Opt.isSome(c.row),
            Eq.is(c.row, c.row),
            Bool.not(Opt.isNone(c.row.n)),
          ]),
        [
          { state: { k: 0, ...whole }, shapes: [] },
          { state: { k: 0, ...whole, cn: null }, shapes: [table.absentAncestor] },
          { state: { k: 1, ...whole, co: Option.none() }, shapes: [table.absentAncestor] },
          {
            state: { k: 0, cn: present, co: Option.some(present), cu: present },
            shapes: [table.absentAncestor],
          },
          { state: { k: 0, ...whole, cu: undefined }, shapes: [table.absentAncestor] },
        ],
      )
  })()

  const collectionForm = (() => {
    const L = Arr.keyed(Schema.Struct({ id: Schema.Int }), r => r.id)
    const S = Schema.Struct({
      k: NonNegative,
      xs: Schema.Array(Sets.of(Schema.Int)),
      set: Sets.of(Schema.Int),
      maybe: Schema.Option(Schema.Array(Schema.Int)),
      nullable: Schema.NullOr(Schema.Array(Schema.Int)),
      keyed: L,
    })
    const of = (set: ReadonlyArray<number>, maybe: Option.Option<ReadonlyArray<number>>) => ({
      k: 0,
      xs: [new Set([3])],
      set: new Set(set),
      maybe,
      nullable: null,
      keyed: Keyed.make(L, [{ id: 1 }, { id: 2 }]),
    })
    return () =>
      caseOf(
        random,
        'collectionForm',
        S,
        p => [
          Ord.lte(Arr.count(Arr.at(Arr.with(p.xs, 0, [1, 1]), 0)), 1),
          Ord.lte(Arr.count(p.set), 2),
          Ord.gte(Arr.count(p.maybe), 0),
          Ord.gte(Arr.count(p.nullable), 0),
          Ord.lte(Arr.count(p.keyed), 2),
          Eq.is(
            Arr.count(p.keyed, r => Ord.gt(r.id, 0)),
            2,
          ),
        ],
        [
          { state: of([1, 2], Option.some([1])), shapes: [table.collectionForm] },
          { state: of([], Option.none()), shapes: [table.collectionForm] },
          {
            state: { ...of([2], Option.some([])), nullable: [1], keyed: Keyed.make(L, []) },
            shapes: [table.collectionForm],
          },
        ],
      )
  })()

  const awkwardInRecord = (() => {
    const A = Schema.Struct({ x: Schema.Number, t: Schema.String })
    const S = Schema.Struct({ k: NonNegative, a: A })
    return () =>
      caseOf(
        random,
        'awkwardInRecord',
        S,
        p => [
          Eq.is(p.a, p.a),
          Bool.not(Eq.is(p.a, Rec.make(A, { x: 1, t: 'b' }))),
          Eq.is(p.a.x, p.a.x),
          Eq.is(p.a.t, p.a.t),
        ],
        [
          { state: { k: 0, a: { x: 1, t: 'a' } }, shapes: [] },
          { state: { k: 0, a: { x: NaN, t: 'a' } }, shapes: [table.awkwardInRecord] },
          { state: { k: 1, a: { x: 1, t: 'a\u0000' } }, shapes: [table.awkwardInRecord] },
          { state: { k: 0, a: { x: 1, t: '\uD800' } }, shapes: [table.awkwardInRecord] },
        ],
      )
  })()

  const twinSchemas = (() => {
    const list = () => Schema.Array(Sets.of(Schema.Int))
    const S = Schema.Struct({ k: NonNegative, a: list(), b: list(), flag: Schema.Boolean })
    return () =>
      caseOf(
        random,
        'twinSchemas',
        S,
        p => {
          const written = Arr.with(Expr.when(p.flag, { then: p.a, else: p.b }), 0, [3, 3])
          return [
            Ord.lte(Arr.count(Arr.at(written, 0)), 1),
            Eq.is(Arr.count(Arr.at(written, 0)), 1),
            Ord.gte(Arr.count(written), 1),
          ]
        },
        [
          {
            state: { k: 0, a: [new Set([1])], b: [new Set([2])], flag: true },
            shapes: [table.twinSchemas],
          },
          {
            state: { k: 0, a: [new Set([1])], b: [new Set([2])], flag: false },
            shapes: [table.twinSchemas],
          },
        ],
      )
  })()

  const foldReadsOwnList = (() => {
    const S = Schema.Struct({ k: NonNegative, xs: Schema.Array(Schema.Struct({ n: NonNegative })) })
    return () =>
      caseOf(
        random,
        'foldReadsOwnList',
        S,
        p => [
          Ord.gte(
            Arr.sum(p.xs, r => Num.add(r.n, Arr.count(p.xs))),
            0,
          ),
          Ord.lte(
            Arr.count(p.xs, r => Ord.lt(r.n, Arr.count(p.xs))),
            Arr.count(p.xs),
          ),
          Bool.not(Arr.any(p.xs, () => Eq.is(Arr.count(p.xs), 2))),
          Ord.lte(
            Arr.sum(p.xs, () => Arr.count(p.xs)),
            4,
          ),
        ],
        [
          { state: { k: 0, xs: [] }, shapes: [table.foldReadsOwnList] },
          { state: { k: 0, xs: [{ n: 1 }] }, shapes: [table.foldReadsOwnList] },
          { state: { k: 1, xs: [{ n: 1 }, { n: 2 }] }, shapes: [table.foldReadsOwnList] },
          { state: { k: 0, xs: [{ n: 2 }, { n: 4 }, { n: 6 }] }, shapes: [table.foldReadsOwnList] },
        ],
      )
  })()

  const transportedFact = (() => {
    const N = Schema.declare((v): v is number | null => v === null || typeof v === 'number')
    const tags = Sets.of(Schema.Int)
    const S = Schema.Struct({
      k: NonNegative,
      xs: Schema.Array(Schema.Finite),
      flag: Schema.Boolean,
      x: N,
      row: Schema.Union([Schema.TaggedStruct('A', { tags }), Schema.TaggedStruct('B', { tags })]),
    })
    const of = (flag: boolean, x: number | null, tag: 'A' | 'B', held: ReadonlyArray<number>) => ({
      k: 0,
      xs: [2],
      flag,
      x,
      row: { _tag: tag, tags: new Set(held) },
    })
    return () =>
      caseOf(
        random,
        'transportedFact',
        S,
        p => [
          Opt.isSome(Arr.count(Expr.when(p.flag, { then: p.xs, else: [NaN] }), n => Eq.is(n, n))),
          Ord.gte(
            Arr.count(Expr.when(p.flag, { then: p.xs, else: [NaN] }), n => Eq.is(n, n)),
            0,
          ),
          Opt.isSome(p.x),
          Bool.not(Opt.isNone(p.x)),
          Ord.lte(Arr.count(p.row.tags), 2),
        ],
        [
          { state: of(true, 1, 'A', [9]), shapes: [table.transportedFact] },
          {
            state: of(false, null, 'B', [1, 2]),
            shapes: [table.transportedFact, table.undeclaredShape],
          },
          { state: of(false, 1, 'A', [1, 2]), shapes: [table.transportedFact] },
        ],
      )
  })()

  const optionExtraKey = (() => {
    const S = Schema.Struct({ k: NonNegative, o: Schema.Option(NonNegative), any: Schema.Any })
    const withKey = <A>(value: A) => Object.assign(Option.some(value), { extra: 1 })
    return () =>
      caseOf(
        random,
        'optionExtraKey',
        S,
        p => [
          Ord.gte(Opt.getOrElse(p.o, 0), 0),
          Opt.isSome(p.o),
          Eq.is(p.o, p.o),
          Eq.is(p.any, p.any),
          Opt.isSome(p.any),
        ],
        [
          { state: { k: 0, o: Option.some(1), any: 1 }, shapes: [] },
          { state: { k: 0, o: withKey(1), any: 1 }, shapes: [table.optionExtraKey] },
          { state: { k: 1, o: someByGetter(2), any: 1 }, shapes: [table.optionExtraKey] },
          {
            state: { k: 0, o: Option.some(1), any: withKey('a\u0000') },
            shapes: [table.optionExtraKey],
          },
          {
            state: { k: 0, o: Option.some(1), any: someByGetter(NaN) },
            shapes: [table.optionExtraKey],
          },
        ],
      )
  })()

  const plainOption = (() => {
    // An Effect Option is in the domain only where its Schema declares one (`r`); at `l`, which
    // declares none, its plain form is a record.
    const S = Schema.Struct({ k: NonNegative, l: Schema.Any, r: Schema.Option(Schema.Int) })
    return () =>
      caseOf(
        random,
        'plainOption',
        S,
        p => [Eq.is(p.l, p.r), Bool.not(Eq.is(p.l, p.r)), Opt.isSome(p.l), Opt.isNone(p.l)],
        [
          { state: { k: 0, l: 1, r: Option.some(1) }, shapes: [] },
          {
            state: { k: 0, l: { _tag: 'Some', value: 1 }, r: Option.some(1) },
            shapes: [table.plainOption],
          },
          {
            state: { k: 0, l: { _id: 'Option', _tag: 'Some', value: 1 }, r: Option.some(1) },
            shapes: [table.plainOption],
          },
          { state: { k: 1, l: { _tag: 'None' }, r: Option.none() }, shapes: [table.plainOption] },
        ],
      )
  })()

  const opaqueEquality = (() => {
    const S = Schema.Struct({ k: NonNegative, l: Schema.Any, r: Schema.Any })
    const hidden = (held: unknown) =>
      Object.defineProperty({ x: 1 }, 'y', { value: held, enumerable: false })
    const pairs: ReadonlyArray<readonly [unknown, unknown]> = [
      [new Map([['a', 1]]), new Map([['a', 2]])],
      [new Uint8Array([1]), new Uint8Array([2])],
      [new Point(1, 2), { x: 1, y: 2 }],
      [{ x: 1, [Symbol.for('k')]: 2 }, { x: 1 }],
      [hidden(NaN), { x: 1 }],
      [Option.some('\uD800'), Option.some('�')],
    ]
    return () =>
      caseOf(
        random,
        'opaqueEquality',
        S,
        p => [Eq.is(p.l, p.l), Eq.is(p.l, p.r), Bool.not(Eq.is(p.l, p.r)), Eq.is(p.r, p.r)],
        [
          { state: { k: 0, l: 1, r: 1 }, shapes: [] },
          ...pairs.map(([l, r]) => ({ state: { k: 0, l, r }, shapes: [table.opaqueEquality] })),
        ],
      )
  })()

  return [
    undeclaredShape,
    extraKeys,
    absentAncestor,
    collectionForm,
    awkwardInRecord,
    twinSchemas,
    foldReadsOwnList,
    transportedFact,
    optionExtraKey,
    plainOption,
    opaqueEquality,
  ]
}

/**
 * `draws` cases on `seed`, the families in turn so each is drawn
 * `draws / families` times, each with its own predicate and connective.
 */
export const boundaryCases = (seed: number, draws: number): ReadonlyArray<SomeCase> => {
  const families = boundaryFamilies(seeded(seed))
  return Array.from({ length: draws }, (_, at) => families[at % families.length]!())
}

const Input = Schema.Struct({})
type Input = typeof Input.Type

/** Whether `goal` evaluates to `expected`, not null and not refused, at `env`. */
export const evaluatesTo = <Env>(goal: Goal<Env>, env: Env, expected: boolean): boolean =>
  Result.match(Expr.evalResult(goal, env), {
    onSuccess: value => value === expected,
    onFailure: () => false,
  })

/** What `goal` evaluates to at `env`, printed. */
export const evaluated = <Env>(goal: Goal<Env>, env: Env): string =>
  show(
    Result.match(Expr.evalResult(goal, env), {
      onSuccess: value => ({ value }),
      onFailure: refusal => ({ refused: refusal.reason }),
    }),
  )

/** The steps a transition reader is asked about, each built on the case's predicate. */
export const stepsOf = <T extends { readonly k: number }>(
  c: BoundaryCase<T>,
  predicate: Predicate<T>,
) => ({
  /** Guarded by the predicate; writes nothing. */
  guarded: Transition.make({
    state: c.schema,
    input: Input,
    when: $ => predicate($.state),
    apply: () => [],
  }),
  /**
   * Guarded by the predicate's negation, and writes `k` -1, which `k`
   * refuses: it keeps the Schema only where the predicate is never false. No
   * `null.coalesce` turns the predicate into a value, which Tier 3 does not read.
   */
  refutes: Transition.make({
    state: c.schema,
    input: Input,
    when: $ => Bool.not(predicate($.state)),
    apply: $ => [Transition.set<T, Input, number>($.state.k, -1)],
  }),
  /** Writes `k` 0 where the predicate is true and -1, which `k` refuses, where it is not. */
  writes: Transition.make({
    state: c.schema,
    input: Input,
    apply: $ => [
      Transition.set<T, Input, number>(
        $.state.k,
        Expr.when(Opt.getOrElse(predicate($.state), false), { then: 0, else: -1 }),
      ),
    ],
  }),
  /**
   * Keeps `k` where the predicate is true and adds one where it is not. (`k`
   * is read as `k + 0`: over a state type `T` its read is typed by `T`'s
   * constraint, which a sum is not.)
   */
  keeps: Transition.make({
    state: c.schema,
    input: Input,
    apply: $ => [
      Transition.set<T, Input, number>(
        $.state.k,
        Expr.when(Opt.getOrElse(predicate($.state), false), {
          then: Num.add($.state.k, 0),
          else: Num.add($.state.k, 1),
        }),
      ),
    ],
  }),
  /** Doubles `k`: run after `keeps`, the two agree in either order only where `keeps` keeps. */
  doubles: Transition.make({
    state: c.schema,
    input: Input,
    apply: $ => [Transition.set<T, Input, number>($.state.k, Num.mul($.state.k, 2))],
  }),
})

export type BoundaryStep<T> = Transition.Transition<T, Input, never, NoSupplied>

/**
 * Each of `states` (by default the case's) from which `step` breaks the
 * Schema: refused as `Invalid`, or leaving a state the Schema refuses. A
 * state the step refuses before it writes anything (one whose runtime form
 * contradicts the Schema's plan, rule 30: a step that writes nothing refuses
 * it too) is one the step does not run from.
 */
export const brokenFrom = <T extends { readonly k: number }>(
  c: BoundaryCase<T>,
  predicate: Predicate<T>,
  step: BoundaryStep<T>,
  states: ReadonlyArray<T> = c.states.map(({ state }) => state),
): ReadonlyArray<Wrong> => {
  const { guarded: runs } = stepsOf(c, () => Expr.lit(true))
  return states.flatMap(state => {
    if (Result.isFailure(Transition.run(runs, state, {}))) return []
    const stepped = Transition.run(step, state, {})
    const gives = `the predicate gives ${evaluated(predicate(Path.from(c.schema)), state)}`
    if (refusedInvalid(stepped)) return [{ state, got: `the step refuses as Invalid: ${gives}` }]
    if (Result.isFailure(stepped) || Schema.is(c.schema)(stepped.success)) return []
    return [{ state, got: `the step writes ${show(stepped.success)}: ${gives}` }]
  })
}

/** A witness's state that does not replay a `False` about `step`: none where the Schema admits it and the step breaks the Schema from it. */
export const unreplayedStep = <T extends { readonly k: number }>(
  c: BoundaryCase<T>,
  predicate: Predicate<T>,
  step: BoundaryStep<T>,
  state: unknown,
): ReadonlyArray<Wrong> => {
  if (!Schema.is(c.schema)(state)) return [{ state, got: 'a witness the Schema refuses' }]
  return brokenFrom(c, predicate, step, [state]).length > 0
    ? []
    : [{ state, got: 'a witness from which the step keeps the Schema' }]
}

/** A state a reader's answer is wrong on, and what the reference gives there. */
export interface Wrong {
  readonly state: unknown
  readonly got: string
}

/**
 * A reader's answer about one predicate of a case: whether it answered (a
 * `True`, or a `False` it is held to), and each state that contradicts it.
 */
export interface Judged {
  readonly answered: boolean
  readonly verdict: string
  readonly wrong: ReadonlyArray<Wrong>
}

export const judged = (
  verdict: string,
  answered: boolean,
  wrong: ReadonlyArray<Wrong> = [],
): Judged => ({
  answered,
  verdict,
  wrong,
})

/** A disagreement on a boundary shape, shrunk, as a fixture that replays. */
export interface Finding {
  readonly reader: string
  readonly family: string
  readonly term: string
  readonly env: string
  readonly verdict: string
  readonly got: string
  /** How to regenerate the unshrunk case. */
  readonly replay: string
}

/** A known disagreement: the readers and family it shows in, what its fixture holds, and why. */
export interface KnownFinding {
  /** A short id the issue that reports it is filed under. */
  readonly id: string
  readonly readers: ReadonlyArray<string>
  readonly family: string
  /** What the shrunk fixture (`term @ env => got`) holds. */
  readonly holds?: RegExp
  readonly why: string
  /** The shrunk fixture as the sweep printed it, `seed, draw, family: term @ env => got`, to file. */
  readonly replay: string
  /**
   * Whether only the solver's answer shows it. Whether Z3 answers a goal
   * within its time budget moves with the machine and the load beside it
   * (`declined.ts`'s `pickedBySolver`), so such an entry is held only from
   * above: found, it must be this one; not found on a run, it is not stale.
   */
  readonly bySolver?: true
}

/**
 * A disagreement that was fixed, kept as a case: what each reader answers now
 * of the predicate drawn at `draw`, unwrapped. A reader that goes back to the
 * wrong answer, or stops answering, is not equal to it.
 */
export interface SettledFinding {
  readonly id: string
  readonly draw: number
  readonly term: string
  /** The verdict of each reader, by its name in the sweep. */
  readonly verdicts: Readonly<Record<string, string>>
}

const isKnownFinding = (known: KnownFinding, found: Finding): boolean =>
  known.family === found.family &&
  known.readers.includes(found.reader) &&
  (known.holds === undefined || known.holds.test(`${found.term} @ ${found.env} => ${found.got}`))

/** A reader: asks about one case's predicate and checks the answer on the case's states. */
export type BoundaryReader = <T extends { readonly k: number }>(
  c: BoundaryCase<T>,
  predicate: Predicate<T>,
) => Judged | Promise<Judged>

/**
 * Asks each of `readers` about each case and returns what it found: the
 * disagreements (shrunk), how many answers were checked, and the shapes
 * drawn. A shape is drawn when a reader was asked about a case holding it.
 */
export const sweepBoundary = async (c: {
  readonly seed: number
  readonly cases: ReadonlyArray<SomeCase>
  readonly readers: Readonly<Record<string, BoundaryReader>>
  /** What the test says of each boundary shape (`proverBoundaryDrawn`, or that with its own answers). */
  readonly answers: BoundaryAnswers
  readonly settled?: ReadonlyArray<SettledFinding>
}) => {
  const settled = c.settled ?? []
  const settledNow: Array<SettledFinding> = []
  const drawn = shapeCounts(boundary(c.answers))
  const found = new Map<string, Finding>()
  let answered = 0
  for (const [draw, open] of c.cases.entries()) {
    await open(async boundaryCase => {
      for (const held of boundaryCase.states) drawn.drew(...new Set(held.shapes))
      for (const { id } of settled.filter(each => each.draw === draw)) {
        const verdicts: Record<string, string> = {}
        for (const [reader, ask] of Object.entries(c.readers)) {
          verdicts[reader] = (await ask(boundaryCase, boundaryCase.atom)).verdict
        }
        const term = Expr.show(boundaryCase.atom(Path.from(boundaryCase.schema)))
        settledNow.push({ id, draw, term, verdicts })
      }
      for (const [reader, ask] of Object.entries(c.readers)) {
        const first = await ask(boundaryCase, boundaryCase.goal)
        if (first.answered) answered++
        if (first.wrong.length === 0) continue
        const bare = await ask(boundaryCase, boundaryCase.atom)
        const [shrunk, predicate] =
          bare.wrong.length > 0 ? [bare, boundaryCase.atom] : [first, boundaryCase.goal]
        const wrong = shrunk.wrong[0]!
        const finding: Finding = {
          reader,
          family: boundaryCase.family,
          term: Expr.show(predicate(Path.from(boundaryCase.schema))),
          env: show(wrong.state),
          verdict: shrunk.verdict,
          got: wrong.got,
          replay: `seed ${c.seed}, draw ${draw}, family ${boundaryCase.family}`,
        }
        found.set(`${reader}|${finding.family}|${finding.term}|${finding.env}`, finding)
      }
    })
  }
  return {
    found: [...found.values()],
    answered,
    drawn,
    readers: Object.keys(c.readers),
    settled,
    settledNow,
  }
}

/**
 * The checks every boundary sweep makes: each shape drawn, each disagreement
 * known, each known one naming a reader of this sweep still found, each fixed
 * one answered as its case says, and some answers checked at all.
 */
export const expectBoundary = (
  result: Awaited<ReturnType<typeof sweepBoundary>>,
  known: ReadonlyArray<KnownFinding>,
): void => {
  if (process.env['MEASURE_SHAPES']) {
    console.log('BOUNDARY', result.answered, JSON.stringify(result.drawn.report()))
    for (const each of result.found) console.log(JSON.stringify(each))
  }
  expect(result.drawn.missing(), show(result.drawn.report())).toEqual([])
  const unknown = result.found.filter(each => !known.some(k => isKnownFinding(k, each)))
  expect(unknown, JSON.stringify(unknown.slice(0, 5), null, 2)).toEqual([])
  const stale = known.filter(
    k =>
      k.bySolver === undefined &&
      k.readers.some(reader => result.readers.includes(reader)) &&
      !result.found.some(each => isKnownFinding(k, each)),
  )
  expect(
    stale,
    'a known disagreement no longer reproduces: the fix landed, so drop its entry',
  ).toEqual([])
  expect(result.settledNow).toEqual(result.settled)
  expect(result.answered).toBeGreaterThan(0)
}
