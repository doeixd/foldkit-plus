/**
 * Reproducible transitions over generated state Schemas, and the admitted
 * states and inputs to run them on, for the transition conformance sweep.
 *
 * The state has one shape (its TypeScript type), and each field's Schema is
 * drawn from a pool of Schemas of that type: ranges, `Finite`, a bare
 * `Number` (NaN and the infinities), filters no reader reads (`makeFilter`,
 * `isMultipleOf`), unions whose first member differs from the rest, a check
 * on a union, on a struct and on the whole state, `NullOr` and an optional key.
 * Beside them, row 78's shapes: a key holding a dot beside the field `q` of
 * `p`, Schemas past the safe range, text holding a control character,
 * constants a field's rule refuses, conditions that are null with such
 * constants in both branches, null written onto the optional key `o` where
 * the state may hold it, and `r` copied whole from `r2` where `r`'s `lo` is
 * 0 or 1 and `r2`'s Schema is another. Each generated transition and machine names
 * the shapes it drew.
 */
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Null,
  Num,
  Ord,
  Path,
  Sets,
  Str,
  Time,
  Transition,
} from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Machine from '@doeixd/metakit/machine'
import { Option, Schema } from 'effect'
import { shapes, type Shape } from './shapes.js'

/** The key holding a dot, beside the field `q` of `p`. */
export const dotted = shapes.delimiterKey.keys[0]

interface Range {
  readonly lo: number
  readonly hi: number
}

export interface State {
  readonly n0: number
  readonly n1: number
  readonly x: number
  readonly t: string
  readonly s: string
  readonly mix: number | string
  readonly nn: number | null
  readonly r: Range
  readonly r2: Range
  readonly o?: number
  readonly [dotted]: number
  readonly p: { readonly q: number }
}

export interface Input {
  readonly i: number
}

type Paths = Transition.TransitionPaths<State, Input, NoSupplied>
type Env = Transition.TransitionEnv<State, Input, NoSupplied>
type Numeric = Expr.Expr<Env, number>
type Textual = Expr.Expr<Env, string>
type Predicate = Expr.Expr<Env, boolean>

/** A Schema of one field, named for a diagnostic. */
export interface Choice<A> {
  readonly label: string
  readonly schema: Schema.Codec<A>
}

export const choice = <A>(label: string, schema: Schema.Codec<A>): Choice<A> => ({ label, schema })
const MAX = Number.MAX_SAFE_INTEGER
const Even = Schema.makeFilter((n: number) => n % 2 === 0, { expected: 'an even number' })
const NotZero = Schema.makeFilter((u: string | number) => u !== 0, { expected: 'not zero' })
const Ordered = Schema.makeFilter((r: Range) => r.lo <= r.hi, { expected: 'lo at most hi' })
const NotThree = Schema.makeFilter((s: State) => s.n0 !== 3, { expected: 'n0 is not 3' })
export const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
const Long = Schema.String.check(Schema.isMinLength(3))
const Short = Schema.String.check(Schema.isMaxLength(2))

export const numberSchemas: ReadonlyArray<Choice<number>> = [
  choice('Int', Schema.Int),
  choice('Int 0..10', Small),
  choice('Finite', Schema.Finite),
  choice('Number', Schema.Number),
  choice('Number > 0', Schema.Number.check(Schema.isGreaterThan(0))),
  choice('Int filtered even', Schema.Int.check(Even)),
  choice('Int isMultipleOf(3)', Schema.Int.check(Schema.isMultipleOf(3))),
  choice('Union(Int, Number)', Schema.Union([Schema.Int, Schema.Number])),
  choice('Union(Int 0..10, Finite)', Schema.Union([Small, Schema.Finite])),
]

/** Schemas that admit or bound only integers past the safe range, one in ten of `x`'s. */
const pastSafeSchemas: ReadonlyArray<Choice<number>> = shapes.pastSafeRange.schemas.map(
  ({ schema, admits }) => choice(`a Schema past the safe range admitting ${admits}`, schema),
)

export const textSchemas: ReadonlyArray<Choice<string>> = [
  choice('String', Schema.String),
  choice('String minLength 3', Long),
  choice('Union(minLength 3, String)', Schema.Union([Long, Schema.String])),
  choice('Union(minLength 3, maxLength 2)', Schema.Union([Long, Short])),
  choice('String maxLength 2', shapes.schemaRule.rules[2].schema),
]

/** `s`'s Schemas: a literal set beside `textSchemas` (`t` is matched on by its texts, which a literal set refuses). */
const sSchemas: ReadonlyArray<Choice<string>> = [
  ...textSchemas,
  choice<string>('Literals(a, b)', shapes.schemaRule.rules[0].schema),
]

const mixSchemas: ReadonlyArray<Choice<number | string>> = [
  choice('Union(Int, String)', Schema.Union([Schema.Int, Schema.String])),
  choice('Union(Int, String) not zero', Schema.Union([Schema.Int, Schema.String]).check(NotZero)),
  choice('Union(String, Finite)', Schema.Union([Schema.String, Schema.Finite])),
]

export const nullableSchemas: ReadonlyArray<Choice<number | null>> = [
  choice('NullOr(Int)', Schema.NullOr(Schema.Int)),
  choice('NullOr(Finite)', Schema.NullOr(Schema.Finite)),
  choice('NullOr(Int 0..10)', Schema.NullOr(Small)),
]

const IntRange = Schema.Struct({ lo: Schema.Int, hi: Schema.Int })
const rangeSchemas: ReadonlyArray<Choice<Range>> = [
  choice('Struct(Int, Int)', IntRange),
  choice('Struct(Int, Int) ordered', IntRange.check(Ordered)),
  choice('Struct(Int 0..10, Int 0..10)', Schema.Struct({ lo: Small, hi: Small })),
  choice<Range>('Struct(Literals(0, 1), Int)', shapes.structCopy.target),
]

const optionalSchemas: ReadonlyArray<Choice<number>> = [
  choice('Int', Schema.Int),
  choice('Finite', Schema.Finite),
]

const inputSchemas: ReadonlyArray<Choice<number>> = [
  choice('Int', Schema.Int),
  choice('Int 0..10', Small),
  choice('Finite', Schema.Finite),
  choice('Number', Schema.Number),
]

/** The values a field of each type is drawn from; each is kept only where its Schema admits it. */
const numbers = [0, -0, 1, -1, 2, 3, 6, 7, 10, 11, -7, 0.5, -2.25, 1e200, MAX, -MAX]
export const awkwardNumbers = [...numbers, NaN, Infinity, -Infinity]
export const texts = ['', 'a', 'ab', 'abc', 'abcd', ' ab ', 'a\u0000b', '🚀🚀']
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values
const controls: ReadonlyArray<string> = shapes.controlText.values
/** What a state's fields are drawn from: the pools above and row 78's values. */
const stateNumbers = [...awkwardNumbers, ...pastSafe]
const stateTexts = [...texts, ...controls]
const ranges: ReadonlyArray<Range> = [
  { lo: 0, hi: 0 },
  { lo: 1, hi: 5 },
  { lo: 5, hi: 1 },
  { lo: 10, hi: 10 },
  { lo: -MAX, hi: MAX },
  { lo: MAX, hi: MAX },
]

// Mulberry32, as in generate.ts.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

export const randomOf = (seed: number) => {
  const random = seeded(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  return { random, pick }
}

export type Random = ReturnType<typeof randomOf>

/** The shapes of row 78 the transition or machine being drawn holds; drawing is synchronous. */
let drawn = new Set<Shape>()
const mark = (shape: Shape, when = true): void => {
  if (when) drawn.add(shape)
}
/** The shapes the guards of the transition or machine being drawn hold. */
let guardDrawn = new Set<Shape>()
/** Start counting the shapes of a new transition or machine; `taken` gives what it drew. */
const counting = () => {
  drawn = new Set()
  guardDrawn = new Set()
  const [all, guards] = [drawn, guardDrawn]
  return {
    taken: (): ReadonlySet<Shape> => all,
    /** What its guards drew, the part `Transition.can` reads. */
    guards: (): ReadonlySet<Shape> => guards,
  }
}

/** The Schema each field of the state was given. */
export interface StateSchemas {
  readonly n0: Choice<number>
  readonly n1: Choice<number>
  readonly x: Choice<number>
  readonly t: Choice<string>
  readonly s: Choice<string>
  readonly mix: Choice<number | string>
  readonly nn: Choice<number | null>
  readonly r: Choice<Range>
  readonly r2: Choice<Range>
  readonly o: Choice<number>
  /** The key `"p.q"`, and the field `q` of `p`. */
  readonly dotted: Choice<number>
  readonly q: Choice<number>
  readonly whole: boolean
}

const stateSchemaOf = (chosen: StateSchemas): Schema.Codec<State> => {
  const struct = Schema.Struct({
    [dotted]: chosen.dotted.schema,
    p: Schema.Struct({ q: chosen.q.schema }),
    n0: chosen.n0.schema,
    n1: chosen.n1.schema,
    x: chosen.x.schema,
    t: chosen.t.schema,
    s: chosen.s.schema,
    mix: chosen.mix.schema,
    nn: chosen.nn.schema,
    r: chosen.r.schema,
    r2: chosen.r2.schema,
    o: Schema.optionalKey(chosen.o.schema),
  })
  return chosen.whole ? struct.check(NotThree) : struct
}

const describeSchemas = (chosen: StateSchemas): string =>
  [
    ...(['n0', 'n1', 'x', 't', 's', 'mix', 'nn', 'r', 'r2', 'o'] as const).map(
      key => `${key}: ${chosen[key].label}`,
    ),
    `"${dotted}": ${chosen.dotted.label}`,
    `p.q: ${chosen.q.label}`,
    ...(chosen.whole ? ['the whole state: n0 is not 3'] : []),
  ].join(', ')

const numericOf = ({ pick }: Random, $: Paths) => {
  const leaf = (): Numeric =>
    pick<() => Numeric>([
      () => $.state.n0,
      () => $.state.n1,
      () => $.state.x,
      () => $.input.i,
      () => $.state.r.lo,
      () => {
        mark(shapes.delimiterKey)
        return pick([$.state[dotted], $.state.p.q])
      },
      () => Null.coalesce($.state.nn, 0),
      () => Null.coalesce($.state.o, 1),
      () => Expr.lit(pick([0, 1, 2, -1, 3, 0.5])),
      () => {
        // Null where nn is null, so neither branch past the safe range is taken.
        mark(shapes.untakenBranch)
        mark(shapes.pastSafeRange)
        return Null.coalesce(
          Expr.when(Ord.gt($.state.nn, 0), { then: pick(pastSafe), else: pick(pastSafe) }),
          pick([0, 1]),
        )
      },
    ])()
  const predicate = (depth: number): Predicate => {
    const number = () => numeric(depth - 1)
    return pick<() => Predicate>([
      () => Ord.gt(number(), pick([0, 1, 5])),
      () => Ord.lt(number(), number()),
      () => Ord.gte(number(), 0),
      () => Eq.equals(number(), number()),
      () => Null.isNull($.state.nn),
      () => {
        mark(shapes.controlText)
        return Eq.is($.state.t, pick(controls))
      },
      () => Bool.not(Ord.lt(number(), 0)),
      () => Bool.and(Ord.gt(number(), 0), Ord.lt(number(), 10)),
    ])()
  }
  const numeric = (depth: number): Numeric => {
    if (depth <= 0) return leaf()
    const child = () => numeric(depth - 1)
    return pick<() => Numeric>([
      leaf,
      () => Num.add(child(), child()),
      () => Num.sub(child(), child()),
      () => Num.neg(child()),
      () => Num.mul(child(), pick([0, 1, 2])),
      () => Expr.when(predicate(depth), { then: child(), else: child() }),
    ])()
  }
  const textual = (depth: number): Textual => {
    const textLeaf = (): Textual =>
      pick<() => Textual>([
        () => $.state.t,
        () => $.state.s,
        () => Expr.lit(pick(['', 'ab', 'abcd'])),
        () => {
          mark(shapes.controlText)
          return Expr.lit(pick(controls))
        },
        () => {
          mark(shapes.untakenBranch)
          const branches: ReadonlyArray<string> = shapes.untakenBranch.branches
          return Null.coalesce(
            Expr.when(Ord.gt($.state.nn, 0), { then: pick(branches), else: pick(branches) }),
            'ab',
          )
        },
      ])()
    if (depth <= 0) return textLeaf()
    const child = () => textual(depth - 1)
    return pick<() => Textual>([
      textLeaf,
      () => Str.concat(child(), child()),
      () => Str.trim(child()),
      () => Expr.when(predicate(depth), { then: child(), else: child() }),
    ])()
  }
  return { numeric, textual, predicate }
}

/** A guard: `numericOf`'s predicate, whose shapes are counted as the guard's as well. */
const guardOf = (random: Random, $: Paths): Predicate => {
  const outer = drawn
  drawn = guardDrawn
  try {
    return numericOf(random, $).predicate(1)
  } finally {
    drawn = outer
    for (const shape of guardDrawn) outer.add(shape)
  }
}

type Target = 'n0' | 'n1' | 'x' | 't' | 's' | 'mix' | 'nn' | 'r.lo' | 'r' | 'o' | typeof dotted
const targets: ReadonlyArray<Target> = [
  'n0',
  'n1',
  'x',
  't',
  's',
  'mix',
  'nn',
  'r.lo',
  'r',
  'o',
  dotted,
]

/** One write to `target`; a plain copy of another field is drawn as often as an expression. */
const writeOf: WriteOf = (random, $, target, depth) => {
  const { pick } = random
  const { numeric, textual } = numericOf(random, $)
  const number = (): Numeric =>
    random.random() < 0.5 ? pick([$.state.n0, $.state.n1, $.state.x, $.input.i]) : numeric(depth)
  const text = (): Textual =>
    random.random() < 0.5 ? pick([$.state.t, $.state.s]) : textual(depth)
  switch (target) {
    case 'n0':
      return Transition.set($.state.n0, number())
    case 'n1':
      return Transition.set($.state.n1, number())
    case 'x':
      return Transition.set($.state.x, number())
    case 'r.lo':
      return Transition.set($.state.r.lo, number())
    case 'o': {
      const value = number()
      // At depth 2, nn copied where it is null, onto a key the state may hold; it draws
      // nothing more, so the transitions after it keep their draws.
      if (depth !== 2) return Transition.set($.state.o, value)
      mark(shapes.nullOntoHeldKey)
      return Transition.set(
        $.state.o,
        Expr.when(Null.isNull($.state.nn), { then: $.state.nn, else: value }),
      )
    }
    case dotted:
      mark(shapes.delimiterKey)
      return Transition.set($.state[dotted], number())
    case 'nn':
      return Transition.set($.state.nn, random.random() < 0.2 ? Expr.lit(null) : number())
    case 't':
      return Transition.set($.state.t, text())
    case 's':
      return Transition.set($.state.s, text())
    case 'mix':
      return Transition.set(
        $.state.mix,
        pick<() => Expr.Expr<Env, number | string>>([number, text, () => $.state.mix])(),
      )
    case 'r':
      return Transition.set($.state.r, pick([$.state.r2, $.state.r]))
  }
}

/** How a write to a target is drawn. */
type WriteOf = (
  random: Random,
  $: Paths,
  target: Target,
  depth: number,
) => Transition.WriteEquation<State, Input, unknown, NoSupplied>

/** Constants of each type: each Schema of the pools above admits some of them and most refuse some. */
const [literalSet, , textLength, numberRange] = shapes.schemaRule.rules
const numberConstants = [0, 1, 2, 3, 5, 6, 7, numberRange.breaks, -1, 0.5, 1.5]
const textConstants = ['', 'ab', 'abc', 'abcd', literalSet.breaks, textLength.breaks]

/**
 * A write of a constant, or of an `If` or a `Match` whose cases are
 * constants (and now and then an expression): the field's Schema admits some
 * of them and refuses others, so a refused case may be taken or not.
 */
export const constantWriteOf: WriteOf = (random, $, target, depth) => {
  const { pick } = random
  const { numeric, textual, predicate } = numericOf(random, $)
  const choose = <A>(constant: () => Expr.Expr<Env, A>, other: () => Expr.Expr<Env, A>) => {
    const leaf = () => (random.random() < 0.75 ? constant() : other())
    return pick<() => Expr.Expr<Env, A>>([
      constant,
      () => Expr.when(predicate(1), { then: leaf(), else: leaf() }),
      () =>
        Expr.when(predicate(1), {
          then: leaf(),
          else: Expr.when(predicate(1), { then: leaf(), else: leaf() }),
        }),
      () => Expr.matchOrElse($.state.t, { ab: leaf(), abcd: leaf() }, leaf()),
    ])()
  }
  const number = () =>
    choose(
      () => Expr.lit(pick(numberConstants)),
      () => numeric(depth),
    )
  const text = () =>
    choose(
      () => Expr.lit(pick(textConstants)),
      () => textual(depth),
    )
  switch (target) {
    case 'n0':
      return Transition.set($.state.n0, number())
    case 'n1':
      return Transition.set($.state.n1, number())
    case 'x':
      return Transition.set($.state.x, number())
    case 'r.lo':
      return Transition.set($.state.r.lo, number())
    case 'o': {
      const value = number()
      // At depth 2, a literal null where nn is null, as `writeOf` copies nn.
      if (depth !== 2) return Transition.set($.state.o, value)
      mark(shapes.nullOntoHeldKey)
      return Transition.set(
        $.state.o,
        Expr.when(Null.isNull($.state.nn), { then: Expr.lit(null), else: value }),
      )
    }
    case dotted:
      mark(shapes.delimiterKey)
      return Transition.set($.state[dotted], number())
    case 'nn':
      return Transition.set(
        $.state.nn,
        choose<number | null>(
          () => Expr.lit(pick([null, ...numberConstants])),
          () => numeric(depth),
        ),
      )
    case 't':
      return Transition.set($.state.t, text())
    case 's':
      return Transition.set($.state.s, text())
    case 'mix':
      return Transition.set(
        $.state.mix,
        choose<number | string>(
          () => Expr.lit(pick<number | string>([...numberConstants, ...textConstants])),
          () => $.state.mix,
        ),
      )
    case 'r':
      return Transition.set($.state.r, pick([$.state.r2, $.state.r]))
  }
}

export interface GeneratedTransition<S = State, I = Input> {
  readonly index: number
  readonly stateSchema: Schema.Codec<S>
  readonly inputSchema: Schema.Codec<I>
  readonly transition: Transition.Transition<S, I, never, NoSupplied>
  /** The Schemas, the guard and the writes, for a diagnostic. */
  readonly label: string
  /** Admitted states and inputs: every admitted value of each field, the rest drawn. */
  readonly runs: ReadonlyArray<readonly [S, I]>
  /** The shapes of row 78 it drew. */
  readonly shapes: ReadonlySet<Shape>
  /** The shapes its guard drew, the part `Transition.can` reads. */
  readonly guardShapes: ReadonlySet<Shape>
}

/** The constants a write may leave: a literal, and each literal arm of a conditional or a match. */
const constantsOf = (node: Node.Node): ReadonlyArray<unknown> =>
  Node.$match(node, {
    Lit: ({ value }) => [value],
    If: ({ then, otherwise }) => [...constantsOf(then), ...constantsOf(otherwise)],
    Match: ({ cases, otherwise }) => [
      ...cases.flatMap(([, arm]) => constantsOf(arm)),
      ...Option.toArray(otherwise).flatMap(constantsOf),
    ],
    Path: () => [],
    Call: () => [],
    Opaque: () => [],
    Rows: () => [],
  })

/** Marks the rule shape where a write may leave a constant its field's Schema refuses. */
const markBrokenRules = (
  chosen: StateSchemas,
  transition: Transition.Transition<State, Input, never, NoSupplied>,
): void => {
  const fields = {
    n0: chosen.n0,
    n1: chosen.n1,
    x: chosen.x,
    t: chosen.t,
    s: chosen.s,
    o: chosen.o,
  }
  for (const write of transition.writes) {
    const [key, ...rest] = write.target
    const field = Object.entries(fields).find(([name]) => name === key)
    if (field === undefined || rest.length > 0) continue
    const admits = Schema.is(field[1].schema)
    mark(
      shapes.schemaRule,
      constantsOf(write.value.node).some(value => !admits(value)),
    )
  }
}

/** Marks `r` written whole from `r2` where `r`'s fields check what `r2`'s do not. */
const markStructCopy = (
  chosen: StateSchemas,
  transition: Transition.Transition<State, Input, never, NoSupplied>,
): void => {
  const copied = transition.writes.some(
    ({ target, value }) =>
      Path.format(target) === 'r' &&
      Node.$is('Path')(value.node) &&
      Path.format(value.node.segments) === 'state.r2',
  )
  mark(
    shapes.structCopy,
    copied && chosen.r.schema === shapes.structCopy.target && chosen.r2.schema !== chosen.r.schema,
  )
}

const drawSchemas = ({ random, pick }: Random): StateSchemas => {
  const past = random() < 0.1
  const x = pick(past ? pastSafeSchemas : numberSchemas)
  mark(shapes.pastSafeRange, past)
  return {
    n0: pick(numberSchemas),
    n1: pick(numberSchemas),
    x,
    t: pick(textSchemas),
    s: pick(sSchemas),
    mix: pick(mixSchemas),
    nn: pick(nullableSchemas),
    r: pick(rangeSchemas),
    r2: pick(rangeSchemas),
    o: pick(optionalSchemas),
    // Bounds the solver reads: a filter here would leave more of its answers unreplayed.
    dotted: pick(numberSchemas.slice(0, 5)),
    q: pick(numberSchemas.slice(0, 5)),
    whole: random() < 0.25,
  }
}

/** The values of a pool `schema` admits. */
export const admitted = <A>(
  schema: Schema.Codec<A>,
  pool: ReadonlyArray<unknown>,
): ReadonlyArray<A> => pool.filter(Schema.is(schema))

/** The inputs of a pool `schema` admits. */
const inputsOf = (schema: Schema.Codec<Input>): ReadonlyArray<Input> =>
  admitted(
    schema,
    awkwardNumbers.map(i => ({ i })),
  )

/**
 * States the state Schema admits: for each field, one state per value of
 * that field its Schema admits, the other fields drawn; then `extra` drawn
 * states. Each comes with an input its Schema admits.
 */
const runsOf = (
  random: Random,
  chosen: StateSchemas,
  stateSchema: Schema.Codec<State>,
  inputSchema: Schema.Codec<Input>,
  extra: number,
): ReadonlyArray<readonly [State, Input]> => {
  const inputs = inputsOf(inputSchema)
  return statesOf(random, chosen, stateSchema, extra).map(
    (state, n) => [state, inputs[n % inputs.length]!] as const,
  )
}

/** `runsOf`'s states, without the inputs. */
const statesOf = (
  { random, pick }: Random,
  chosen: StateSchemas,
  stateSchema: Schema.Codec<State>,
  extra: number,
): ReadonlyArray<State> => {
  const pools = {
    n0: admitted(chosen.n0.schema, awkwardNumbers),
    n1: admitted(chosen.n1.schema, awkwardNumbers),
    x: admitted(chosen.x.schema, stateNumbers),
    t: admitted(chosen.t.schema, stateTexts),
    s: admitted(chosen.s.schema, stateTexts),
    mix: admitted(chosen.mix.schema, [...awkwardNumbers, ...texts]),
    nn: admitted(chosen.nn.schema, [null, ...awkwardNumbers]),
    r: admitted(chosen.r.schema, ranges),
    r2: admitted(chosen.r2.schema, ranges),
    o: admitted(chosen.o.schema, awkwardNumbers),
    [dotted]: admitted(chosen.dotted.schema, awkwardNumbers),
    p: admitted(chosen.q.schema, awkwardNumbers).map(q => ({ q })),
  }
  const draw = (): State => {
    const { o, ...rest } = {
      n0: pick(pools.n0),
      n1: pick(pools.n1),
      x: pick(pools.x),
      t: pick(pools.t),
      s: pick(pools.s),
      mix: pick(pools.mix),
      nn: pick(pools.nn),
      r: pick(pools.r),
      r2: pick(pools.r2),
      o: pick(pools.o),
      [dotted]: pick(pools[dotted]),
      p: pick(pools.p),
    }
    return random() < 0.3 ? rest : { ...rest, o }
  }
  const states: Array<State> = []
  const keys = ['n0', 'n1', 'x', 't', 's', 'mix', 'nn', 'r', 'r2', 'o', dotted, 'p'] as const
  for (const key of keys) {
    for (const value of pools[key]) states.push({ ...draw(), [key]: value })
  }
  for (let n = 0; n < extra; n++) states.push(draw())
  const kept = states.filter(Schema.is(stateSchema))
  mark(
    shapes.controlText,
    kept.some(state => controls.includes(state.t) || controls.includes(state.s)),
  )
  return kept
}

/** `count` transitions drawn by `seed`, each with one or two writes (drawn by `writes`) and, mostly, a guard. */
export const generateTransitions = (
  seed: number,
  count: number,
  writes: WriteOf = writeOf,
): ReadonlyArray<GeneratedTransition> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    const { taken, guards } = counting()
    const chosen = drawSchemas(random)
    const stateSchema = stateSchemaOf(chosen)
    const inputChoice = pick(inputSchemas)
    const inputSchema: Schema.Codec<Input> = Schema.Struct({ i: inputChoice.schema })
    const first = pick(targets)
    // Two writes never overlap: `r` and `r.lo` together are refused by `Transition.make`.
    const apart = targets.filter(t => t !== first && !(t.startsWith('r') && first.startsWith('r')))
    const written = random.random() < 0.4 ? [first, pick(apart)] : [first]
    const guarded = random.random() < 0.6
    const depth = pick([0, 1, 2])
    const transition = Transition.make({
      state: stateSchema,
      input: inputSchema,
      when: $ => (guarded ? guardOf(random, $) : Expr.lit(true)),
      apply: $ => written.map(target => writes(random, $, target, depth)),
    })
    markBrokenRules(chosen, transition)
    markStructCopy(chosen, transition)
    const label = [
      `#${index}`,
      `state { ${describeSchemas(chosen)} }`,
      `input { i: ${inputChoice.label} }`,
      `when ${Expr.show(transition.when)}`,
      ...transition.writes.map(write => `${write.target.join('.')} := ${Expr.show(write.value)}`),
    ].join('\n')
    return {
      index,
      stateSchema,
      inputSchema,
      transition,
      label,
      runs: runsOf(random, chosen, stateSchema, inputSchema, 20),
      shapes: taken(),
      guardShapes: guards(),
    }
  })
}

type NumberTarget = 'n0' | 'n1' | 'x'

/**
 * `writeOf`, or a way the pair and twice-run rules read: an `add` to a
 * number field (by the input, a field or a literal, some near the ends of
 * the safe range) or a literal set.
 */
const armWriteOf: WriteOf = (random, $, target, depth) => {
  const { pick } = random
  const numberPath = { n0: $.state.n0, n1: $.state.n1, x: $.state.x }
  const draw = random.random()
  if ((target === 'n0' || target === 'n1' || target === 'x') && draw < 0.3) {
    const path = numberPath[target satisfies NumberTarget]
    const amount = pick<() => Numeric>([
      () => $.input.i,
      () => $.state.n1,
      () => Expr.lit(pick([1, -1, 2, 0.5, MAX, -MAX])),
    ])()
    return Transition.set(path, Num.add(path, amount))
  }
  if (draw < 0.5) {
    switch (target) {
      case 'n0':
      case 'n1':
      case 'x':
        return Transition.set(numberPath[target], Expr.lit(pick([0, 1, 2])))
      case 't':
        return Transition.set($.state.t, Expr.lit(pick(['', 'ab', 'abcd'])))
      case 's':
        return Transition.set($.state.s, Expr.lit(pick(['', 'ab', 'abcd'])))
      case 'nn':
        return Transition.set($.state.nn, Expr.lit(pick([null, 0, 1])))
      default:
        break
    }
  }
  return writeOf(random, $, target, depth)
}

/** Two states are one: the same keys, and each leaf the same by `Object.is` (NaN is NaN, -0 is not 0). */
export const sameValue = (x: unknown, y: unknown): boolean => {
  if (Object.is(x, y)) return true
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false
  const left = Object.entries(x)
  const right = new Map(Object.entries(y))
  return (
    left.length === right.size &&
    left.every(([key, value]) => right.has(key) && sameValue(value, right.get(key)))
  )
}

export interface GeneratedArm<S = State, I = Input> {
  readonly tag: string
  readonly transition: Transition.Transition<S, I, never, NoSupplied>
  readonly inputSchema: Schema.Codec<I>
  /** Inputs the input Schema admits. */
  readonly inputs: ReadonlyArray<I>
}

export const machineOf = <S, I>(
  state: Schema.Codec<S>,
  transitions: Readonly<Record<string, Transition.Transition<S, I, never, NoSupplied>>>,
  start: Option.Option<S>,
) =>
  Option.match(start, {
    onNone: () => Machine.make({ state, transitions }),
    onSome: value => Machine.make({ state, transitions, start: value }),
  })

export interface GeneratedMachine<S = State, I = Input> {
  readonly index: number
  readonly stateSchema: Schema.Codec<S>
  readonly machine: ReturnType<typeof machineOf<S, I>>
  readonly arms: ReadonlyArray<GeneratedArm<S, I>>
  /** The Schemas, and each arm's guard and writes, for a diagnostic. */
  readonly label: string
  /** States the state Schema admits: every admitted value of each field, the rest drawn. */
  readonly states: ReadonlyArray<S>
  /** The shapes of row 78 it drew. */
  readonly shapes: ReadonlySet<Shape>
}

/**
 * `count` machines drawn by `seed`, each of two to four arms (their writes
 * drawn by `writes`) over one state Schema; half are given a start, the
 * first admitted state.
 */
export const generateMachines = (
  seed: number,
  count: number,
  writes: WriteOf = armWriteOf,
): ReadonlyArray<GeneratedMachine> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    const { taken } = counting()
    const chosen = drawSchemas(random)
    const stateSchema = stateSchemaOf(chosen)
    const arms = Array.from({ length: pick([2, 3, 4]) }, (_, n): GeneratedArm => {
      const inputChoice = pick(inputSchemas)
      const inputSchema: Schema.Codec<Input> = Schema.Struct({ i: inputChoice.schema })
      const first = pick(targets)
      const apart = targets.filter(
        t => t !== first && !(t.startsWith('r') && first.startsWith('r')),
      )
      const written = random.random() < 0.4 ? [first, pick(apart)] : [first]
      const guarded = random.random() < 0.6
      const depth = pick([0, 1])
      const transition = Transition.make({
        state: stateSchema,
        input: inputSchema,
        when: $ => (guarded ? guardOf(random, $) : Expr.lit(true)),
        apply: $ => written.map(target => writes(random, $, target, depth)),
      })
      markBrokenRules(chosen, transition)
      markStructCopy(chosen, transition)
      return { tag: `a${n}`, transition, inputSchema, inputs: inputsOf(inputSchema) }
    })
    const states = statesOf(random, chosen, stateSchema, 20)
    const start = random.random() < 0.5 ? Option.fromUndefinedOr(states[0]) : Option.none()
    const machine = machineOf(
      stateSchema,
      Object.fromEntries(arms.map(arm => [arm.tag, arm.transition])),
      start,
    )
    const label = [
      `#${index}`,
      `state { ${describeSchemas(chosen)} }`,
      ...(Option.isSome(start) ? ['with a start'] : []),
      ...arms.flatMap(({ tag, transition }) => [
        `${tag}: when ${Expr.show(transition.when)}`,
        ...transition.writes.map(
          write => `  ${write.target.join('.')} := ${Expr.show(write.value)}`,
        ),
      ]),
    ].join('\n')
    return { index, stateSchema, machine, arms, label, states, shapes: taken() }
  })
}

export interface GeneratedFn {
  readonly index: number
  readonly fn: Fn.Fn<{ readonly a: Schema.Codec<number>; readonly b: Schema.Codec<number> }, number>
  readonly label: string
  /** Parameters the parameter Schemas admit: every admitted value of each, the other drawn. */
  readonly runs: ReadonlyArray<{ readonly a: number; readonly b: number }>
}

type FnBody = (p: Fn.ParamPaths<FnParams>) => Expr.Expr<Fn.ParamValues<FnParams>, number>

/** The bodies a function is drawn from: copies and arithmetic of its parameters. */
export const expressionBodies = ({ pick }: Random): ReadonlyArray<readonly [string, FnBody]> => {
  const constant = pick([0, 1, 2, 0.5])
  return [
    ['a', p => p.a],
    ['b', p => p.b],
    [`a + ${constant}`, p => Num.add(p.a, constant)],
    ['a - b', p => Num.sub(p.a, p.b)],
    ['-a', p => Num.neg(p.a)],
    ['a * 2', p => Num.mul(p.a, 2)],
  ]
}

/**
 * Bodies that give a constant, or an `If` whose cases are constants (one now
 * and then a parameter): the result Schema admits some and refuses others.
 */
export const constantBodies = ({ pick }: Random): ReadonlyArray<readonly [string, FnBody]> => {
  const [c, d, e] = [pick(numberConstants), pick(numberConstants), pick(numberConstants)]
  const bound = pick([0, 1, 5])
  return [
    [`${c}`, () => Expr.lit(c)],
    [
      `if a > ${bound} then ${c} else ${d}`,
      p => Expr.when(Ord.gt(p.a, bound), { then: c, else: d }),
    ],
    [
      `if a < b then ${c} else a`,
      p => Expr.when(Ord.lt(p.a, p.b), { then: Expr.lit(c), else: p.a }),
    ],
    [
      `if a > ${bound} then ${c} else if b > ${bound} then ${d} else ${e}`,
      p =>
        Expr.when(Ord.gt(p.a, bound), {
          then: c,
          else: Expr.when(Ord.gt(p.b, bound), { then: d, else: e }),
        }),
    ],
  ]
}

/** `count` functions of two numbers drawn by `seed`, each with a body drawn from `bodiesOf`, a result Schema and, often, a where. */
export const generateFns = (
  seed: number,
  count: number,
  bodiesOf: (random: Random) => ReadonlyArray<readonly [string, FnBody]> = expressionBodies,
): ReadonlyArray<GeneratedFn> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    const a = pick(numberSchemas)
    const b = pick(numberSchemas)
    const result = pick(numberSchemas)
    const shape = random.random()
    const [bodyLabel, body] = pick(bodiesOf(random))
    const bound = pick([0, 5, 100])
    const where = shape < 0.4
    const made = Fn.make({ a: a.schema, b: b.schema }, body)
    const fn = (where ? made.where(p => Ord.lt(p.a, bound)) : made).returns(result.schema)
    const label = [
      `#${index}`,
      `a: ${a.label}, b: ${b.label}`,
      `body ${bodyLabel}`,
      ...(where ? [`where a < ${bound}`] : []),
      `returns ${result.label}`,
    ].join('\n')
    const as = admitted(a.schema, awkwardNumbers)
    const bs = admitted(b.schema, awkwardNumbers)
    const runs = [
      ...as.map(value => ({ a: value, b: pick(bs) })),
      ...bs.map(value => ({ a: pick(as), b: value })),
    ]
    return { index, fn, label, runs }
  })
}

type FnParams = { readonly a: Schema.Codec<number>; readonly b: Schema.Codec<number> }

type Grid = ReadonlyArray<ReadonlyArray<number>>
type ShapeFnParams = {
  readonly a: Schema.Codec<number>
  readonly n: Schema.Codec<number | null>
  readonly t: Schema.Codec<string>
  readonly grid: Schema.Codec<Grid>
  readonly xs: Schema.Codec<ReadonlyArray<string> | null>
  readonly [dotted]: Schema.Codec<number>
  readonly w: Schema.Codec<Range>
}
type ShapeFnValues = Fn.ParamValues<ShapeFnParams>

export interface GeneratedShapeFn {
  readonly index: number
  readonly fn: Fn.Fn<ShapeFnParams, number>
  readonly label: string
  /** Parameters the parameter Schemas admit: every admitted value of each, the others drawn. */
  readonly runs: ReadonlyArray<ShapeFnValues>
  /** The shapes of row 78 it drew. */
  readonly shapes: ReadonlySet<Shape>
}

const days: ReadonlyArray<number> = shapes.calendarEnds.days
const monthCounts: ReadonlyArray<number> = shapes.calendarEnds.months
const grids: ReadonlyArray<Grid> = shapes.listOfLists.values
const nulElements: ReadonlyArray<string> = shapes.nullContainer.elements
const Grid = Schema.Array(Schema.Array(Schema.Int))
const Texts = Schema.NullOr(Schema.Array(Schema.String))

/**
 * `count` functions drawn by `seed` over a number `a`, a nullable `n`, a text
 * `t`, a list of lists, a nullable list of texts, the key `"p.q"` and a
 * record `w`, each body built round one of row 78's shapes: the delimiter key, a control
 * character, a branch past the safe range under a null condition, a constant
 * the result Schema may refuse, a month step from a day at the calendar's
 * ends, a count of a list of lists, an element holding a NUL put into a
 * list that may be null, and a record `w` returned whole as one whose fields
 * check more. One `a` in ten has a Schema past the safe range.
 */
export const generateShapeFns = (seed: number, count: number): ReadonlyArray<GeneratedShapeFn> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    const { taken } = counting()
    const past = random.random() < 0.1
    const a = pick(past ? pastSafeSchemas : numberSchemas)
    mark(shapes.pastSafeRange, past)
    const n = pick(nullableSchemas)
    const t = pick(textSchemas)
    const keyed = pick(numberSchemas.slice(0, 5))
    const result = pick(numberSchemas)
    const c = pick(numberConstants)
    const bodies: ReadonlyArray<
      readonly [
        string,
        Shape,
        (p: Fn.ParamPaths<ShapeFnParams>) => Expr.Expr<ShapeFnValues, number>,
      ]
    > = [
      [`a + "${dotted}"`, shapes.delimiterKey, p => Num.add(p.a, p[dotted])],
      [
        'if t is a control character',
        shapes.controlText,
        p => Expr.when(Eq.is(p.t, pick(controls)), { then: c, else: 0 }),
      ],
      [
        'a branch past the safe range under n > 0',
        shapes.untakenBranch,
        p =>
          Null.coalesce(
            Expr.when(Ord.gt(p.n, 0), { then: pick(pastSafe), else: pick(pastSafe) }),
            pick([0, 1]),
          ),
      ],
      [`${c}`, shapes.schemaRule, () => Expr.lit(c)],
      [
        'addMonths(a, n ?? 0)',
        shapes.calendarEnds,
        p => Null.coalesce(Time.addMonths(p.a, Null.coalesce(p.n, 0)), 0),
      ],
      ['count(grid)', shapes.listOfLists, p => Arr.count(p.grid)],
      [
        'count(include(xs, a NUL))',
        shapes.nullContainer,
        p => Null.coalesce(Arr.count(Sets.include(p.xs, pick(nulElements))), -1),
      ],
      ['w.lo, of w returned as Struct(Literals(0, 1), Int)', shapes.structCopy, p => p.w.lo],
    ]
    const [bodyLabel, shape, body] = pick(bodies)
    // A constant the result Schema admits draws no rule broken.
    mark(shape, shape !== shapes.schemaRule || !Schema.is(result.schema)(c))
    if (shape === shapes.untakenBranch) mark(shapes.pastSafeRange)
    const bound = pick([0, 5, 100])
    const where = random.random() < 0.3
    const params = {
      a: a.schema,
      n: n.schema,
      t: t.schema,
      grid: Grid,
      xs: Texts,
      [dotted]: keyed.schema,
      w: IntRange,
    }
    const made = Fn.make(params, body)
    const scoped = where ? made.where(p => Ord.lt(p.a, bound)) : made
    // `map` keeps a mapped function's result Schema as an obligation: here, of w returned whole.
    const copy = Fn.make(params, p => p.w)
    const copied: Schema.Codec<Range> = shapes.structCopy.target
    const fn =
      shape === shapes.structCopy
        ? Fn.map(
            (where ? copy.where(p => Ord.lt(p.a, bound)) : copy).returns(copied),
            (_, p) => p.w.lo,
          ).returns(result.schema)
        : scoped.returns(result.schema)
    const label = [
      `#${index}`,
      `a: ${a.label}, n: ${n.label}, t: ${t.label}, "${dotted}": ${keyed.label}`,
      `body ${bodyLabel}`,
      ...(where ? [`where a < ${bound}`] : []),
      `returns ${result.label}`,
    ].join('\n')
    const pools = {
      a: admitted(a.schema, [...stateNumbers, ...days, ...monthCounts]),
      n: admitted(n.schema, [null, ...awkwardNumbers, ...monthCounts]),
      t: admitted(t.schema, stateTexts),
      grid: [...grids, [[1, 2, 3]]],
      xs: [null, [], ['a'], ['ab', 'a\u0000b']],
      [dotted]: admitted(keyed.schema, awkwardNumbers),
      w: admitted(IntRange, ranges),
    }
    const draw = (): ShapeFnValues => ({
      a: pick(pools.a),
      n: pick(pools.n),
      t: pick(pools.t),
      grid: pick(pools.grid),
      xs: pick(pools.xs),
      [dotted]: pick(pools[dotted]),
      w: pick(pools.w),
    })
    const keys = ['a', 'n', 't', 'grid', 'xs', dotted, 'w'] as const
    const runs = keys.flatMap(key =>
      pools[key].map((value): ShapeFnValues => ({ ...draw(), [key]: value })),
    )
    return { index, fn, label, runs, shapes: taken() }
  })
}
