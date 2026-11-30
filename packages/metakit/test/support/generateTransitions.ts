/**
 * Reproducible transitions over generated state Schemas, and the admitted
 * states and inputs to run them on, for the transition conformance sweep.
 *
 * The state has one shape (its TypeScript type), and each field's Schema is
 * drawn from a pool of Schemas of that type: ranges, `Finite`, a bare
 * `Number` (NaN and the infinities), filters no reader reads (`makeFilter`,
 * `isMultipleOf`), unions whose first member differs from the rest, a check
 * on a union, on a struct and on the whole state, `NullOr` and an optional key.
 */
import { Bool, Eq, Expr, Null, Num, Ord, Str, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Machine from '@doeixd/metakit/machine'
import { Option, Schema } from 'effect'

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

export const textSchemas: ReadonlyArray<Choice<string>> = [
  choice('String', Schema.String),
  choice('String minLength 3', Long),
  choice('Union(minLength 3, String)', Schema.Union([Long, Schema.String])),
  choice('Union(minLength 3, maxLength 2)', Schema.Union([Long, Short])),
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
  readonly whole: boolean
}

const stateSchemaOf = (chosen: StateSchemas): Schema.Codec<State> => {
  const struct = Schema.Struct({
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
      () => Null.coalesce($.state.nn, 0),
      () => Null.coalesce($.state.o, 1),
      () => Expr.lit(pick([0, 1, 2, -1, 3, 0.5])),
    ])()
  const predicate = (depth: number): Predicate => {
    const number = () => numeric(depth - 1)
    return pick<() => Predicate>([
      () => Ord.gt(number(), pick([0, 1, 5])),
      () => Ord.lt(number(), number()),
      () => Ord.gte(number(), 0),
      () => Eq.equals(number(), number()),
      () => Null.isNull($.state.nn),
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

type Target = 'n0' | 'n1' | 'x' | 't' | 's' | 'mix' | 'nn' | 'r.lo' | 'r' | 'o'
const targets: ReadonlyArray<Target> = ['n0', 'n1', 'x', 't', 's', 'mix', 'nn', 'r.lo', 'r', 'o']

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
    case 'o':
      return Transition.set($.state.o, number())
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
const numberConstants = [0, 1, 2, 3, 5, 6, 7, 11, -1, 0.5, 1.5]
const textConstants = ['', 'ab', 'abc', 'abcd']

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
    case 'o':
      return Transition.set($.state.o, number())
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

export interface GeneratedTransition {
  readonly index: number
  readonly stateSchema: Schema.Codec<State>
  readonly inputSchema: Schema.Codec<Input>
  readonly transition: Transition.Transition<State, Input, never, NoSupplied>
  /** The Schemas, the guard and the writes, for a diagnostic. */
  readonly label: string
  /** Admitted states and inputs: every admitted value of each field, the rest drawn. */
  readonly runs: ReadonlyArray<readonly [State, Input]>
}

const drawSchemas = ({ random, pick }: Random): StateSchemas => ({
  n0: pick(numberSchemas),
  n1: pick(numberSchemas),
  x: pick(numberSchemas),
  t: pick(textSchemas),
  s: pick(textSchemas),
  mix: pick(mixSchemas),
  nn: pick(nullableSchemas),
  r: pick(rangeSchemas),
  r2: pick(rangeSchemas),
  o: pick(optionalSchemas),
  whole: random() < 0.25,
})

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
    x: admitted(chosen.x.schema, awkwardNumbers),
    t: admitted(chosen.t.schema, texts),
    s: admitted(chosen.s.schema, texts),
    mix: admitted(chosen.mix.schema, [...awkwardNumbers, ...texts]),
    nn: admitted(chosen.nn.schema, [null, ...awkwardNumbers]),
    r: admitted(chosen.r.schema, ranges),
    r2: admitted(chosen.r2.schema, ranges),
    o: admitted(chosen.o.schema, awkwardNumbers),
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
    }
    return random() < 0.3 ? rest : { ...rest, o }
  }
  const states: Array<State> = []
  for (const key of ['n0', 'n1', 'x', 't', 's', 'mix', 'nn', 'r', 'r2', 'o'] as const) {
    for (const value of pools[key]) states.push({ ...draw(), [key]: value })
  }
  for (let n = 0; n < extra; n++) states.push(draw())
  return states.filter(Schema.is(stateSchema))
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
      when: $ => (guarded ? numericOf(random, $).predicate(1) : Expr.lit(true)),
      apply: $ => written.map(target => writes(random, $, target, depth)),
    })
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

export interface GeneratedArm {
  readonly tag: string
  readonly transition: Transition.Transition<State, Input, never, NoSupplied>
  readonly inputSchema: Schema.Codec<Input>
  /** Inputs the input Schema admits. */
  readonly inputs: ReadonlyArray<Input>
}

const machineOf = (
  state: Schema.Codec<State>,
  transitions: Readonly<Record<string, Transition.Transition<State, Input, never, NoSupplied>>>,
  start: Option.Option<State>,
) =>
  Option.match(start, {
    onNone: () => Machine.make({ state, transitions }),
    onSome: value => Machine.make({ state, transitions, start: value }),
  })

export interface GeneratedMachine {
  readonly index: number
  readonly stateSchema: Schema.Codec<State>
  readonly machine: ReturnType<typeof machineOf>
  readonly arms: ReadonlyArray<GeneratedArm>
  /** The Schemas, and each arm's guard and writes, for a diagnostic. */
  readonly label: string
  /** States the state Schema admits: every admitted value of each field, the rest drawn. */
  readonly states: ReadonlyArray<State>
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
        when: $ => (guarded ? numericOf(random, $).predicate(1) : Expr.lit(true)),
        apply: $ => written.map(target => writes(random, $, target, depth)),
      })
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
    return { index, stateSchema, machine, arms, label, states }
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
