/**
 * Reproducible transitions and machines over a state holding what the state
 * of `generateTransitions.ts` does not: a day and a count of months, a list
 * of lists and a list of texts that may be null. They draw row 78's shapes
 * that need one: the calendar's ends (days and month counts at and past
 * them, stepped by `Time`), a list of lists (empty, ragged, of empty lists,
 * counted, tested for emptiness and appended to), a null container (a NUL
 * put into the list that may be null), a literal evaluation refuses to read
 * back written into a field the step reads, and constants a field's rule
 * refuses (a list longer than its bound, text longer than its bound).
 */
import { Arr, Bool, Eq, Expr, Node, Null, Num, Ord, Sets, Time, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Option, Schema } from 'effect'
import {
  admitted,
  choice,
  machineOf,
  randomOf,
  Small,
  type Choice,
  type GeneratedMachine,
  type GeneratedTransition,
  type Random,
} from './generateTransitions.js'
import { fieldsRead, shapes, type Shape } from './shapes.js'

type Grid = ReadonlyArray<ReadonlyArray<number>>

export interface DayState {
  readonly day: number
  readonly months: number
  readonly n: number
  readonly grid: Grid
  readonly xs: ReadonlyArray<string> | null
  readonly t: string
}

export interface DayInput {
  readonly i: number
}

type Paths = Transition.TransitionPaths<DayState, DayInput, NoSupplied>
type Env = Transition.TransitionEnv<DayState, DayInput, NoSupplied>
type Numeric = Expr.Expr<Env, number | null>
type Predicate = Expr.Expr<Env, boolean | null>
type Write = Transition.WriteEquation<DayState, DayInput, unknown, NoSupplied>

const [, FIRST, LAST] = shapes.calendarEnds.days
const days: ReadonlyArray<number> = shapes.calendarEnds.days
const months: ReadonlyArray<number> = shapes.calendarEnds.months
const grids: ReadonlyArray<Grid> = shapes.listOfLists.values
const nulElements: ReadonlyArray<string> = shapes.nullContainer.elements
const readBack: ReadonlyArray<string> = shapes.refusedReadBack.values
const Short = Schema.String.check(Schema.isMaxLength(2))
const IntGrid = Schema.Array(Schema.Array(Schema.Int))

const daySchemas: ReadonlyArray<Choice<number>> = [
  choice('Int', Schema.Int),
  choice(
    'a day of the calendar',
    Schema.Int.check(Schema.isBetween({ minimum: FIRST, maximum: LAST })),
  ),
  choice('Int 0..10', Small),
]
const monthSchemas: ReadonlyArray<Choice<number>> = [
  choice('Int', Schema.Int),
  choice('Int -12..12', Schema.Int.check(Schema.isBetween({ minimum: -12, maximum: 12 }))),
]
const nSchemas: ReadonlyArray<Choice<number>> = [
  choice('Int', Schema.Int),
  choice('Int 0..10', Small),
  choice('Finite', Schema.Finite),
]
const gridSchemas: ReadonlyArray<Choice<Grid>> = [
  choice('Array(Array(Int))', IntGrid),
  choice('Array(Array(Int)) of at most 2', IntGrid.check(Schema.isMaxLength(2))),
  choice('Array(Array(Int 0..10))', Schema.Array(Schema.Array(Small))),
]
const xsSchemas: ReadonlyArray<Choice<ReadonlyArray<string> | null>> = [
  choice('NullOr(Array(String))', Schema.NullOr(Schema.Array(Schema.String))),
  choice('NullOr(Array(maxLength 2))', Schema.NullOr(Schema.Array(Short))),
]
const tSchemas: ReadonlyArray<Choice<string>> = [
  choice('String', Schema.String),
  choice('String maxLength 2', Short),
  choice<string>('Literals(a, b)', shapes.schemaRule.rules[0].schema),
]
const inputSchemas: ReadonlyArray<Choice<number>> = [
  choice('Int', Schema.Int),
  choice('Int 0..10', Small),
  choice('Finite', Schema.Finite),
  choice('Number', Schema.Number),
]

const MAX = Number.MAX_SAFE_INTEGER
const pools = {
  day: [...days, 0, 31, -1, 10],
  months: [...months, 0, 1, -1, 12],
  n: [0, 1, -1, 2, 10, 11, 0.5, MAX, -MAX],
  grid: [...grids, [[1, 2, 3]], [[11]]],
  xs: [null, [], ['a'], ['ab', 'c'], ['a\u0000b'], ['abc']],
  t: ['', 'a', 'b', 'ab', 'abc', 'a\u0000b'],
  i: [0, 1, -1, 12, 0.5, NaN, Infinity, ...months],
}

interface DaySchemas {
  readonly day: Choice<number>
  readonly months: Choice<number>
  readonly n: Choice<number>
  readonly grid: Choice<Grid>
  readonly xs: Choice<ReadonlyArray<string> | null>
  readonly t: Choice<string>
}

const keys = ['day', 'months', 'n', 'grid', 'xs', 't'] as const

const stateSchemaOf = (chosen: DaySchemas): Schema.Codec<DayState> =>
  Schema.Struct({
    day: chosen.day.schema,
    months: chosen.months.schema,
    n: chosen.n.schema,
    grid: chosen.grid.schema,
    xs: chosen.xs.schema,
    t: chosen.t.schema,
  })

const drawSchemas = ({ pick }: Random): DaySchemas => ({
  day: pick(daySchemas),
  months: pick(monthSchemas),
  n: pick(nSchemas),
  grid: pick(gridSchemas),
  xs: pick(xsSchemas),
  t: pick(tSchemas),
})

const describeSchemas = (chosen: DaySchemas): string =>
  keys.map(key => `${key}: ${chosen[key].label}`).join(', ')

/** What a term reads that a shape needs the state to hold: a `Time` step, the list of lists, a NUL put into `xs`. */
interface Reads {
  time: boolean
  grid: boolean
  nulIntoXs: boolean
}

const termsOf = ({ pick }: Random, $: Paths, reads: Reads) => {
  const time = (term: Numeric): Numeric => {
    reads.time = true
    return term
  }
  const count = (): Numeric => {
    reads.grid = true
    return Arr.count($.state.grid)
  }
  const withNul = () => {
    reads.nulIntoXs = true
    return Sets.include($.state.xs, pick(nulElements))
  }
  const numeric = (depth: number): Numeric => {
    const leaf = (): Numeric =>
      pick<() => Numeric>([
        () => $.state.day,
        () => $.state.months,
        () => $.state.n,
        () => $.input.i,
        count,
        () => Expr.lit(pick([0, 1, -1, 12])),
      ])()
    if (depth <= 0) return leaf()
    const child = () => numeric(depth - 1)
    return pick<() => Numeric>([
      leaf,
      () => time(Time.addMonths($.state.day, pick([$.state.months, $.input.i, child()]))),
      () => time(Time.addDays($.state.day, child())),
      () => time(Time.startOfMonth($.state.day)),
      () => time(Time.daysBetween($.state.day, child())),
      () => Num.add(child(), child()),
      () => Null.coalesce(Arr.count(withNul()), -1),
    ])()
  }
  const predicate = (depth: number): Predicate =>
    pick<() => Predicate>([
      () => {
        reads.grid = true
        return Arr.isEmpty($.state.grid)
      },
      () => Null.isNull(withNul()),
      () => {
        reads.nulIntoXs = true
        return Arr.has($.state.xs, pick(nulElements))
      },
      () => Ord.gt(time(Time.addMonths($.state.day, $.state.months)), 0),
      () => Ord.gt(numeric(depth), pick([0, 1, 5])),
      () => Ord.lt(numeric(depth), numeric(depth)),
      () => Eq.is($.state.t, pick(['ab', 'a'])),
      () => Bool.not(Eq.equals($.state.t, pick(['abc', 'b']))),
      () => Bool.not(Ord.lt(numeric(depth), 0)),
      () => Bool.and(Ord.gt(numeric(depth), 0), Arr.isEmpty($.state.grid)),
    ])()
  return { numeric, predicate, count, withNul, time }
}

type Target = (typeof keys)[number]

const writeOf = (random: Random, $: Paths, target: Target, reads: Reads, depth: number): Write => {
  const { pick } = random
  const { numeric, count, withNul, time } = termsOf(random, $, reads)
  const nonNull = (term: Numeric, fallback: number) => Null.coalesce(term, fallback)
  switch (target) {
    case 'day':
      return Transition.set(
        $.state.day,
        nonNull(
          pick<() => Numeric>([
            () => time(Time.addMonths($.state.day, $.state.months)),
            () => time(Time.addMonths($.state.day, $.input.i)),
            () => time(Time.addDays($.state.day, $.state.n)),
            () => time(Time.startOfMonth($.state.day)),
            () => numeric(depth),
          ])(),
          0,
        ),
      )
    case 'months':
      return Transition.set(
        $.state.months,
        nonNull(pick([Num.add($.state.months, $.input.i), count(), numeric(depth)]), 0),
      )
    case 'n':
      return Transition.set(
        $.state.n,
        nonNull(
          pick<() => Numeric>([
            count,
            () => time(Time.daysBetween($.state.day, $.state.n)),
            () => numeric(depth),
            () => Arr.count(withNul()),
          ])(),
          0,
        ),
      )
    case 'grid':
      reads.grid = true
      return pick<() => Write>([
        () => Transition.append($.state.grid, pick<ReadonlyArray<number>>([[], [1], [11]])),
        () => Transition.set($.state.grid, Expr.lit(pick(pools.grid))),
        () => Transition.set($.state.grid, Expr.lit([[1], [2], [3]])),
      ])()
    case 'xs':
      return pick<() => Write>([
        () => Transition.set($.state.xs, withNul()),
        () => Transition.set($.state.xs, Sets.include($.state.xs, 'c')),
        () => Transition.set($.state.xs, Expr.lit(null)),
      ])()
    case 't':
      return Transition.set($.state.t, Expr.lit(pick([...readBack, 'ab', 'abc', 'c'])))
  }
}

/** States the state Schema admits: one per admitted value of each field, the others drawn, then `extra` drawn. */
const statesOf = (
  { pick }: Random,
  chosen: DaySchemas,
  stateSchema: Schema.Codec<DayState>,
  extra: number,
): ReadonlyArray<DayState> => {
  const fieldPools = {
    day: admitted(chosen.day.schema, pools.day),
    months: admitted(chosen.months.schema, pools.months),
    n: admitted(chosen.n.schema, pools.n),
    grid: admitted(chosen.grid.schema, pools.grid),
    xs: admitted(chosen.xs.schema, pools.xs),
    t: admitted(chosen.t.schema, pools.t),
  }
  const draw = (): DayState => ({
    day: pick(fieldPools.day),
    months: pick(fieldPools.months),
    n: pick(fieldPools.n),
    grid: pick(fieldPools.grid),
    xs: pick(fieldPools.xs),
    t: pick(fieldPools.t),
  })
  const states: Array<DayState> = []
  for (const key of keys) {
    for (const value of fieldPools[key]) states.push({ ...draw(), [key]: value })
  }
  for (let n = 0; n < extra; n++) states.push(draw())
  return states.filter(Schema.is(stateSchema))
}

/** The shapes `transitions` hold over `states` and the field Schemas. */
const shapesOf = (
  chosen: DaySchemas,
  transitions: ReadonlyArray<Transition.Transition<DayState, DayInput, never, NoSupplied>>,
  reads: Reads,
  states: ReadonlyArray<DayState>,
): Set<Shape> => {
  const held = new Set<Shape>()
  const add = (shape: Shape, when: boolean) => {
    if (when) held.add(shape)
  }
  add(
    shapes.calendarEnds,
    reads.time && states.some(s => days.includes(s.day) || months.includes(s.months)),
  )
  add(shapes.listOfLists, reads.grid && states.some(s => s.grid.length > 0))
  add(shapes.nullContainer, reads.nulIntoXs && states.some(s => s.xs === null))
  for (const transition of transitions) {
    const read = [
      ...fieldsRead(transition.when.node),
      ...transition.writes.flatMap(write => fieldsRead(write.value.node)),
    ]
    for (const write of transition.writes) {
      const [key] = write.target
      const node = write.value.node
      if (!Node.$is('Lit')(node)) continue
      add(
        shapes.refusedReadBack,
        key === 't' && readBack.includes(String(node.value)) && read.includes('t'),
      )
      const field = keys.find(each => each === key)
      if (field !== undefined) add(shapes.schemaRule, !Schema.is(chosen[field].schema)(node.value))
    }
  }
  return held
}

const inputsOf = (schema: Schema.Codec<DayInput>): ReadonlyArray<DayInput> =>
  admitted(
    schema,
    pools.i.map(i => ({ i })),
  )

/** One transition over `chosen`'s state: one or two writes and, mostly, a guard; `reads` gathers what it reads. */
const transitionOf = (
  random: Random,
  stateSchema: Schema.Codec<DayState>,
  inputSchema: Schema.Codec<DayInput>,
  reads: Reads,
  guardReads: Reads,
) => {
  const { pick } = random
  const first = pick(keys)
  const written = random.random() < 0.4 ? [first, pick(keys.filter(k => k !== first))] : [first]
  const guarded = random.random() < 0.7
  const depth = pick([0, 1, 2])
  return Transition.make({
    state: stateSchema,
    input: inputSchema,
    when: $ => (guarded ? termsOf(random, $, guardReads).predicate(1) : Expr.lit(true)),
    apply: $ => written.map(target => writeOf(random, $, target, reads, depth)),
  })
}

const labelOf = (transition: Transition.Transition<DayState, DayInput, never, NoSupplied>) => [
  `when ${Expr.show(transition.when)}`,
  ...transition.writes.map(write => `  ${write.target.join('.')} := ${Expr.show(write.value)}`),
]

const noReads = (): Reads => ({ time: false, grid: false, nulIntoXs: false })
const either = (a: Reads, b: Reads): Reads => ({
  time: a.time || b.time,
  grid: a.grid || b.grid,
  nulIntoXs: a.nulIntoXs || b.nulIntoXs,
})

/** `count` transitions over day, list and null-list states, drawn by `seed`. */
export const generateDayTransitions = (
  seed: number,
  count: number,
): ReadonlyArray<GeneratedTransition<DayState, DayInput>> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    const chosen = drawSchemas(random)
    const stateSchema = stateSchemaOf(chosen)
    const inputChoice = pick(inputSchemas)
    const inputSchema: Schema.Codec<DayInput> = Schema.Struct({ i: inputChoice.schema })
    const [reads, guardReads] = [noReads(), noReads()]
    const transition = transitionOf(random, stateSchema, inputSchema, reads, guardReads)
    const states = statesOf(random, chosen, stateSchema, 20)
    const inputs = inputsOf(inputSchema)
    const label = [
      `#${index}`,
      `state { ${describeSchemas(chosen)} }`,
      `input { i: ${inputChoice.label} }`,
      ...labelOf(transition),
    ].join('\n')
    return {
      index,
      stateSchema,
      inputSchema,
      transition,
      label,
      runs: states.map((state, n) => [state, inputs[n % inputs.length]!] as const),
      shapes: shapesOf(chosen, [transition], either(reads, guardReads), states),
      guardShapes: shapesOf(chosen, [], guardReads, states),
    }
  })
}

/** `count` machines of two to four such arms over one state Schema, half with a start, drawn by `seed`. */
export const generateDayMachines = (
  seed: number,
  count: number,
): ReadonlyArray<GeneratedMachine<DayState, DayInput>> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    const chosen = drawSchemas(random)
    const stateSchema = stateSchemaOf(chosen)
    const reads = noReads()
    const arms = Array.from({ length: pick([2, 3, 4]) }, (_, n) => {
      const inputSchema: Schema.Codec<DayInput> = Schema.Struct({ i: pick(inputSchemas).schema })
      const transition = transitionOf(random, stateSchema, inputSchema, reads, reads)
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
      ...arms.flatMap(({ tag, transition }) => [`${tag}:`, ...labelOf(transition)]),
    ].join('\n')
    return {
      index,
      stateSchema,
      machine,
      arms,
      label,
      states,
      shapes: shapesOf(
        chosen,
        arms.map(arm => arm.transition),
        reads,
        states,
      ),
    }
  })
}
