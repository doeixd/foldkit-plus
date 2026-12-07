/**
 * Which pairs of a machine's transitions need a test (`@doeixd/metakit/pairs`).
 *
 * For each pair whose footprints overlap, `commutes` asks whether either
 * order gives the same outcome. `True` needs no test, and
 * `pairs` says which rule decided it; `Unknown` is an obligation of the kind
 * `walk`. `walkPair` runs both orders from states and inputs generated from
 * the machine's Schemas and compares what they leave: the state, the records
 * emitted, and which of the two steps were refused. `settle` walks all of a
 * machine's pairs and returns them as `Temporal.Evidence`: the pairs
 * `commutes` decided too, so a rule that decides wrongly turns a walk red.
 *
 * It is a development and test tool: it carries the checker and the
 * generators, and no page imports it. The pairs come from the machine's own
 * footprints, the overlap `@doeixd/metakit/temporal` already names, not from
 * `@doeixd/metakit/graph`: a machine's footprints are paths of its own state, and the
 * graph adds only the bridges between rows and Model paths that none has.
 */
import { Arbitrary, Effect, Option, Result, Schema } from 'effect'
import type { ReaderOptions } from './expr.js'
import type { ArmOf, Machine } from './machine.js'
import { dispatch as dispatchMessage } from './machineRun.js'
import { memberName } from './member.js'
import * as Path from './path.js'
import { writeProperties, type CommuteCondition } from './properties.js'
import * as Temporal from './temporal.js'
import * as Transition from './transition.js'
import { commutes } from './transitionCommutes.js'
import { wayOf } from './transitionWay.js'
import * as Verdict from './verdict.js'

export { commutes, idempotent } from './transitionCommutes.js'

type Segments = ReadonlyArray<string>
type AnyTransition = Transition.Transition<unknown, unknown, unknown, unknown>

/** One pair of transitions whose footprints overlap, and what `Pairs.commutes` says of it. */
export interface Pair<Tag extends string = string> {
  readonly name: `${Tag}/${Tag}`
  readonly over: readonly [Tag, Tag]
  readonly verdict: Verdict.Verdict<never>
  /** For a `True` pair the rule that decided it; for an `Unknown` one, why it does not decide. */
  readonly why: string
}

const conditions: { readonly [Condition in CommuteCondition]: string } = {
  always: 'the two ways always commute',
  'one-kind': 'both write values of one kind',
  'same-literal': 'both write one literal',
  'different-literals': 'the two literals differ',
  'in-range':
    'integer amounts, and every total either order passes through stays in the safe range',
  'same-operation': 'both combine with one commutative and associative operation',
  'disjoint-fields': 'they set different fields and neither reads a field the other sets',
  steady: 'no element can refuse either',
  'reads-no-set-field': 'the removal reads no field the patch sets',
}

const ofWay = (tag: string): string => (/^[aeiou]/.test(tag) ? `an ${tag}` : `a ${tag}`)

/** The rule behind a `True` pair: each pair of writes that meet, the way of each and the condition that held. */
const ruleOf = (first: AnyTransition, second: AnyTransition): string => {
  const rules = first.writes.flatMap(a => {
    const left = wayOf(a)._tag
    return second.writes
      .filter(b => Path.meets(a.target, b.target))
      .map(b => {
        const right = wayOf(b)._tag
        const condition = writeProperties[left].commutes[right] ?? 'always'
        return `${ofWay(left)} and ${ofWay(right)} of "${Path.format(a.target)}": ${conditions[condition]}`
      })
  })
  return rules.length === 0 ? 'neither reads what the other writes' : rules.join('; ')
}

/**
 * Every pair of `machine`'s transitions whose footprints overlap (a
 * transition that writes pairs with itself), each with `Pairs.commutes`'
 * answer. A pair on disjoint state is left out: it commutes by construction.
 * An opaque transition is `Unknown` against every pair that overlaps its
 * declared reads and writes. `options` are what `Pairs.commutes` takes:
 * without a rewrite policy no operation's claims decide a pair.
 */
export const pairs = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options?: ReaderOptions,
): ReadonlyArray<Pair<keyof Transitions & string>> =>
  Temporal.obligations(machine).map(({ over }) => {
    const [first, second] = over as readonly [
      keyof Transitions & string,
      keyof Transitions & string,
    ]
    const a = machine.transitions[first] as AnyTransition
    const b = machine.transitions[second] as AnyTransition
    const verdict = commutes(a, b, options)
    return {
      name: `${first}/${second}` as const,
      over: [first, second] as const,
      verdict,
      why: Verdict.match(verdict, {
        True: () => ruleOf(a, b),
        False: () => 'a witness shows it does not',
        Unknown: ({ reason }) => reason,
      }),
    }
  })

/** The pairs `Pairs.commutes` left to a walk, as obligations. */
export const owed = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options?: ReaderOptions,
): ReadonlyArray<
  Temporal.WalkObligation<
    `${keyof Transitions & string}/${keyof Transitions & string}`,
    keyof Transitions & string
  >
> => owedOf(pairs(machine, options))

const owedOf = <Tag extends string>(
  all: ReadonlyArray<Pair<Tag>>,
): ReadonlyArray<Temporal.WalkObligation<`${Tag}/${Tag}`, Tag>> =>
  all.flatMap(pair =>
    Verdict.isTrue(pair.verdict)
      ? []
      : [
          {
            kind: 'walk' as const,
            name: pair.name,
            detail: `the order of ${pair.over[0]} and ${pair.over[1]} is undecided: ${pair.why}`,
            over: pair.over,
          },
        ],
  )

/** Sorted keys, so two states that are equal print alike. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, inner: unknown) =>
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
      : inner,
  )

const isPlain = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** The strings and numbers inside `value`, through plain objects, arrays and an `Option`'s value. */
const leavesOf = (value: unknown): ReadonlyArray<string | number> => {
  if (typeof value === 'string' || typeof value === 'number') return [value]
  if (Option.isOption(value)) return Option.isSome(value) ? leavesOf(value.value) : []
  if (Path.isHeldList(value)) return value.toArray().flatMap(leavesOf)
  if (Array.isArray(value)) return value.flatMap(leavesOf)
  return isPlain(value) ? Object.values(value).flatMap(leavesOf) : []
}

/** `value` with the `at`th string or number (in `leavesOf`'s order) replaced. */
const withLeaf = (value: unknown, at: number, next: string | number): unknown => {
  let seen = -1
  const go = (inner: unknown): unknown => {
    if (typeof inner === 'string' || typeof inner === 'number') {
      seen++
      return seen === at ? next : inner
    }
    if (Array.isArray(inner)) return inner.map(go)
    if (isPlain(inner)) return Object.fromEntries(Object.entries(inner).map(([k, v]) => [k, go(v)]))
    return inner
  }
  return go(value)
}

/**
 * `input` with some of its strings and numbers replaced by ones the state
 * holds, so a generated Message meets the rows the state has (a random id
 * would name none). A replacement the input's Schema refuses is dropped.
 */
const meeting = (
  input: unknown,
  state: unknown,
  schema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
  next: () => number,
): unknown => {
  const pool = leavesOf(state)
  const accepts = Option.match(schema, {
    onNone: () => () => true,
    onSome: codec => Schema.is(codec),
  })
  let current = input
  for (const [at, leaf] of leavesOf(input).entries()) {
    const pick = pool.filter(candidate => typeof candidate === typeof leaf)
    if (pick.length === 0 || next() > 0.75) continue
    const candidate = withLeaf(current, at, pick[Math.floor(next() * pick.length)]!)
    if (accepts(candidate)) current = candidate
  }
  return current
}

interface Outcome {
  readonly state: unknown
  readonly emitted: ReadonlyArray<string>
  readonly refused: ReadonlyArray<string>
}

const clip = (text: string): string => (text.length > 60 ? `${text.slice(0, 59)}…` : text)

/** Where two outcomes differ: each state field, the records emitted, the steps refused. */
const differences = (forward: Outcome, backward: Outcome): string => {
  const [x, y] = [forward.state, backward.state]
  const fields =
    isPlain(x) && isPlain(y)
      ? [...new Set([...Object.keys(x), ...Object.keys(y)])]
          .filter(key => canonical(x[key]) !== canonical(y[key]))
          .map(key => `${key} (${clip(canonical(x[key]))} or ${clip(canonical(y[key]))})`)
      : canonical(x) === canonical(y)
        ? []
        : ['the state']
  return [
    ...fields,
    ...(canonical(forward.emitted) === canonical(backward.emitted) ? [] : ['the records emitted']),
    ...(canonical(forward.refused) === canonical(backward.refused)
      ? []
      : ['which step was refused']),
  ].join(', ')
}

interface WalkStep {
  readonly message: { readonly _tag: string; readonly input: unknown }
  readonly supplied: unknown
}

type Dispatch = (
  state: unknown,
  message: { readonly _tag: string; readonly input: unknown },
  options: { readonly supplied: unknown },
) => Result.Result<{ readonly state: unknown; readonly emitted: ReadonlyArray<unknown> }, unknown>

/**
 * Run `a` and `b` from generated states in both orders and compare what each
 * order leaves: the state, the records emitted (as a set) and which steps were
 * refused. Run `n` is made from seed `first + n`, so a `Broken` seed with
 * `runs: 1` runs the same case again. `interleaving` is the order that
 * differed from `a` then `b`, and `minimal` the same: a pair has no shorter one.
 *
 * Throws for an arm that is not one of `machine.transitions`.
 */
export const walkPair = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  over: readonly [NoInfer<ArmOf<Transitions>>, NoInfer<ArmOf<Transitions>>],
  options?: Temporal.WalkOptions,
): Temporal.WalkResult<keyof Transitions & string> => {
  const [first, second] = over.map(arm =>
    memberName(machine.transitions, arm, 'Pairs.walkPair', 'transition'),
  ) as [keyof Transitions & string, keyof Transitions & string]
  const a = machine.transitions[first] as AnyTransition
  const b = machine.transitions[second] as AnyTransition
  const slice = (schema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>) =>
    Option.match(schema, {
      onNone: () => Arbitrary.Constant<unknown>({}),
      onSome: codec => Arbitrary.schema(codec) as Arbitrary.Arbitrary<unknown>,
    })
  const arbitrary = Arbitrary.all({
    state: Arbitrary.schema(machine.stateSchema) as Arbitrary.Arbitrary<unknown>,
    inputA: slice(a.inputSchema),
    suppliedA: slice(a.suppliedSchema),
    inputB: slice(b.inputSchema),
    suppliedB: slice(b.suppliedSchema),
  })
  // cast: Machine types dispatch by its own State and Transitions; the walk drives it with unknown values it generated from the schemas
  const dispatch = ((state, message, options) =>
    dispatchMessage(machine, state as never, message as never, options as never)) as Dispatch

  /** What running `steps` in order leaves: the state, the records emitted and the steps refused. */
  const outcome = (state: unknown, steps: ReadonlyArray<WalkStep>): Outcome => {
    let at = state
    const emitted: Array<string> = []
    const refused: Array<string> = []
    for (const step of steps) {
      const result = dispatch(at, step.message, { supplied: step.supplied })
      if (Result.isSuccess(result)) {
        at = result.success.state
        emitted.push(...result.success.emitted.map(canonical))
      } else {
        // By the Message and supplied values, not its place: two equal steps swap without a trace.
        refused.push(canonical(step))
      }
    }
    return { state: at, emitted: emitted.sort(), refused: refused.sort() }
  }

  const firstSeed = options?.seed ?? 1
  const runs = options?.runs ?? 100
  if (!Number.isInteger(runs) || runs <= 0) {
    throw new Error(`[metakit] walkPair: runs must be a positive integer, got ${runs}`)
  }
  let sampled = 0
  for (let run = 0; run < runs; run++) {
    const seed = firstSeed + run
    const [drawn] = Effect.runSync(Arbitrary.sampleEffect(arbitrary, { count: 1, seed, size: 8 }))
    if (drawn === undefined) continue
    sampled += 1
    const next = Temporal.generator(seed)
    const stepA: WalkStep = {
      message: {
        _tag: first,
        input: meeting(drawn.inputA, drawn.state, a.inputSchema, next),
      },
      supplied: meeting(drawn.suppliedA, drawn.state, a.suppliedSchema, next),
    }
    const stepB: WalkStep = {
      message: {
        _tag: second,
        input: meeting(drawn.inputB, drawn.state, b.inputSchema, next),
      },
      supplied: meeting(drawn.suppliedB, drawn.state, b.suppliedSchema, next),
    }
    const [forward, backward] = [
      outcome(drawn.state, [stepA, stepB]),
      outcome(drawn.state, [stepB, stepA]),
    ]
    if (canonical(forward) !== canonical(backward)) {
      return Temporal.WalkResult.Broken({
        seed,
        interleaving: [second, first],
        minimal: [second, first],
        reason: `with ${first} ${clip(canonical(stepA.message.input))} and ${second} ${clip(canonical(stepB.message.input))}, ${first} first and ${second} first differ in ${differences(forward, backward)}`,
      })
    }
  }
  if (sampled === 0) {
    return Temporal.WalkResult.Broken({
      seed: firstSeed,
      interleaving: [first, second],
      minimal: [first, second],
      reason: unsampled,
    })
  }
  return Temporal.WalkResult.Held({ seed: firstSeed, runs })
}

/** Why a walk that drew no state is `Broken`: it ran no case, so it answers nothing about the order. */
const unsampled = 'no state was sampled for this pair'

/** Whose pairs they are, and what `Pairs.commutes` reads claims under (`ReaderOptions`). */
export interface DeclareOptions extends Temporal.Scope, ReaderOptions {}

/** Whose pairs they are, what claims are read under, and how hard to walk them. */
export interface SettleOptions extends DeclareOptions {
  /** The first seed of every walk. `1` unless given. */
  readonly seed?: number
  /** How many cases a walk of an undecided pair tries. `100` unless given. */
  readonly runs?: number
  /** How many cases the walk that checks a decided pair tries. `40` unless given. */
  readonly checks?: number
}

/**
 * `machine`'s pairs as evidence with no walk: each `Unknown` pair is an
 * obligation, open until a walk covers it, and each `True` pair is decided by
 * the rule that decided it.
 */
export const declare = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options: DeclareOptions,
): Temporal.Evidence => {
  const all = pairs(machine, options)
  return Temporal.evidence(options, {
    owed: owedOf(all),
    decided: all
      .filter(({ verdict }) => Verdict.isTrue(verdict))
      .map(({ name, why }) => ({ name, reason: why })),
  })
}

/**
 * `machine`'s pairs as evidence, every pair walked. An `Unknown` pair is
 * discharged by its walk when it sampled a state: held, the pair commutes over
 * the cases tried; broken, the order matters and the discharge carries a seed
 * and the case. A walk that sampled no state discharges nothing and the pair
 * stays open. A `True` pair is walked too, and a walk that breaks is a
 * decision the report refutes.
 */
export const settle = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options: SettleOptions,
): Temporal.Evidence => {
  const walking = { seed: options.seed ?? 1 }
  const armsAt = (over: readonly [string, string]) =>
    // cast: map over a tuple returns an array and the record index is the wide Transitions member type; the tags were checked by the caller
    over.map(tag => machine.transitions[tag]) as unknown as readonly [
      ArmOf<Transitions>,
      ArmOf<Transitions>,
    ]
  const all = pairs(machine, options)
  return Temporal.evidence(options, {
    owed: owedOf(all),
    discharges: all
      .filter(({ verdict }) => !Verdict.isTrue(verdict))
      .map(({ name, over }) => {
        const result = walkPair(machine, armsAt(over), { ...walking, runs: options.runs ?? 100 })
        // A walk that sampled nothing answers nothing: it stays open.
        const answers = Temporal.WalkResult.$is('Broken')(result) && result.reason !== unsampled
        return {
          obligation: name,
          result,
          ...(answers ? { answer: 'order-matters' as const } : {}),
        }
      }),
    decided: all
      .filter(({ verdict }) => Verdict.isTrue(verdict))
      .map(({ name, why, over }) => ({
        name,
        reason: why,
        checked: walkPair(machine, armsAt(over), { ...walking, runs: options.checks ?? 40 }),
      })),
  })
}
