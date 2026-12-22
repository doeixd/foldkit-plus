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
import { isEffectOption } from './effectValue.js'
import { covers } from './abstract/readers.js'
import { claimOf } from './comparedCases.js'
import type { ReaderOptions } from './expr.js'
import type { ArmOf, Machine } from './machine.js'
import { dispatch as dispatchMessage } from './machineRun.js'
import { memberName } from './member.js'
import { differences, show, type Outcome } from './pairsOutcome.js'
import { settleWalk } from './pairsWalk.js'
import * as Path from './path.js'
import { isPlainObject } from './plain.js'
import { writeProperties } from './properties.js'
import * as Temporal from './temporal.js'
import { pairName, type PairName } from './temporalObligations.js'
import { heldOver } from './temporalWalk.js'
import type * as Transition from './transition.js'
import { commuteConditions, commutes as rawCommutes } from './transitionCommutes.js'
import { wayOf } from './transitionWay.js'
import * as Verdict from './verdict.js'

export { idempotent } from './transitionCommutes.js'

type AnyTransition = Transition.Transition<unknown, unknown, unknown, unknown>

const recordedStateReason =
  'a transition carries recorded state admission that static pair analysis cannot read'

const hasOpaqueStateAdmission = (transition: AnyTransition): boolean =>
  Option.isSome(transition.keeps.recorded.state) ||
  (Option.isNone(transition.stateSchema) && transition.carried.length === 0)

const snapshotReaderOptions = (options?: ReaderOptions): ReaderOptions | undefined => {
  if (options === undefined) return undefined
  const foreign = options.foreign
  const rewritePolicy = options.rewritePolicy
  return {
    ...(foreign === undefined ? {} : { foreign }),
    ...(rewritePolicy === undefined ? {} : { rewritePolicy }),
  }
}

/**
 * Whether `a` and `b` give one state, the same emitted records (in any order,
 * each counted) and the same refused steps in either order. Returns `Unknown`
 * whenever either transition carries recorded state admission that static
 * analysis does not read.
 */
export const commutes = <State, InputA, EmitA, SuppliedA, InputB, EmitB, SuppliedB>(
  a: Transition.Transition<State, InputA, EmitA, SuppliedA>,
  b: Transition.Transition<State, InputB, EmitB, SuppliedB>,
  options?: ReaderOptions,
): Verdict.Verdict<never> => {
  // cast: erased read of transition admission records before delegating to the static analyzer
  const [x, y] = [a as unknown as AnyTransition, b as unknown as AnyTransition]
  if (hasOpaqueStateAdmission(x) || hasOpaqueStateAdmission(y)) {
    return Verdict.Unknown(
      recordedStateReason,
      Option.some({ kind: 'walk', detail: recordedStateReason }),
    )
  }
  return rawCommutes(a, b, snapshotReaderOptions(options))
}

/** One pair of transitions whose footprints overlap, and what `Pairs.commutes` says of it. */
export interface Pair<Tag extends string = string> {
  /** The two tags separated by a slash, escaping `~` as `~0` and `/` as `~1`. `over` holds the original tags. */
  readonly name: PairName<Tag>
  readonly over: readonly [Tag, Tag]
  readonly verdict: Verdict.Verdict<never>
  /** For a `True` pair the rule that decided it; for an `Unknown` one, why it does not decide. */
  readonly why: string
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
        return `${ofWay(left)} and ${ofWay(right)} of "${Path.format(a.target)}": ${commuteConditions[condition]}`
      })
  })
  return rules.length === 0 ? 'neither reads what the other writes' : rules.join('; ')
}

/**
 * Every pair of `machine`'s transitions whose footprints overlap (a
 * transition that writes pairs with itself), plus any disjoint pair that
 * `Pairs.commutes` does not decide `True` (such as two writers under a shared
 * Schema check, or an opaque read). A pair on disjoint state is left out only
 * when `Pairs.commutes` decides it `True`. `options` are what `Pairs.commutes`
 * takes: without a rewrite policy no operation's claims decide a pair.
 */
export const pairs = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options?: ReaderOptions,
): ReadonlyArray<Pair<keyof Transitions & string>> => {
  type Tag = keyof Transitions & string
  const readerOptions = snapshotReaderOptions(options)
  const overlapping = new Set<string>(Temporal.obligations(machine).map(({ name }) => name))
  const entries = Object.entries(machine.transitions) as ReadonlyArray<
    readonly [Tag, AnyTransition]
  >
  return entries.flatMap(([first, a], at) =>
    entries.slice(at).flatMap(([second, b]) => {
      const name = pairName(first, second)
      const verdict = commutes(a, b, readerOptions)
      if (!overlapping.has(name) && Verdict.isTrue(verdict)) return []
      return [
        {
          name,
          over: [first, second] as const,
          verdict,
          why: Verdict.match(verdict, {
            True: () => ruleOf(a, b),
            False: () => 'a witness shows it does not',
            Unknown: ({ reason }) => reason,
          }),
        },
      ]
    }),
  )
}

/** The pairs `Pairs.commutes` left to a walk, as obligations. */
export const owed = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options?: ReaderOptions,
): ReadonlyArray<
  Temporal.WalkObligation<PairName<keyof Transitions & string>, keyof Transitions & string>
> => owedOf(pairs(machine, options))

const owedOf = <Tag extends string>(
  all: ReadonlyArray<Pair<Tag>>,
): ReadonlyArray<Temporal.WalkObligation<PairName<Tag>, Tag>> =>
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

/** Single shared traversal over plain objects, arrays, held lists and `Option`s. */
const walkLeaves = (
  value: unknown,
  onLeaf: (leaf: string | number) => string | number,
  options: { readonly includeHeld: boolean; readonly rebuild: boolean },
): unknown => {
  if (typeof value === 'string' || typeof value === 'number') return onLeaf(value)
  if (isEffectOption(value)) {
    if (!Option.isSome(value)) return value
    const next = walkLeaves(value.value, onLeaf, options)
    return options.rebuild ? Option.some(next) : value
  }
  if (options.includeHeld && Path.isHeldList(value)) {
    for (const row of value.toArray()) walkLeaves(row, onLeaf, options)
    return value
  }
  if (Array.isArray(value)) {
    if (!options.rebuild) {
      for (const item of value) walkLeaves(item, onLeaf, options)
      return value
    }
    return value.map(item => walkLeaves(item, onLeaf, options))
  }
  if (isPlainObject(value)) {
    if (!options.rebuild) {
      for (const item of Object.values(value)) walkLeaves(item, onLeaf, options)
      return value
    }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      Object.defineProperty(out, k, {
        value: walkLeaves(v, onLeaf, options),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return out
  }
  return value
}

/** The strings and numbers inside `value`, through plain objects, arrays, held lists and `Option`s. */
const leavesOf = (value: unknown): ReadonlyArray<string | number> => {
  const out: Array<string | number> = []
  walkLeaves(
    value,
    leaf => {
      out.push(leaf)
      return leaf
    },
    { includeHeld: true, rebuild: false },
  )
  return out
}

/** The replaceable strings and numbers inside an input, matching `withLeaf`'s traversal. */
const inputLeavesOf = (value: unknown): ReadonlyArray<string | number> => {
  const out: Array<string | number> = []
  walkLeaves(
    value,
    leaf => {
      out.push(leaf)
      return leaf
    },
    { includeHeld: false, rebuild: false },
  )
  return out
}

/** `value` with the `at`th string or number (in `inputLeavesOf`'s order) replaced. */
const withLeaf = (value: unknown, at: number, next: string | number): unknown => {
  let seen = -1
  return walkLeaves(value, leaf => (++seen === at ? next : leaf), {
    includeHeld: false,
    rebuild: true,
  })
}

/**
 * `input` with some of its strings and numbers replaced by ones the state
 * holds, so a generated Message meets the rows the state has (a random id
 * would name none). A replacement outside the input's domain (`covers`) is dropped.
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
    onSome: codec => covers(codec),
  })
  let current = input
  for (const [at, leaf] of inputLeavesOf(input).entries()) {
    const pick = pool.filter(candidate => typeof candidate === typeof leaf)
    if (pick.length === 0 || next() > 0.75) continue
    const candidate = withLeaf(current, at, pick[Math.floor(next() * pick.length)]!)
    if (accepts(candidate)) current = candidate
  }
  return current
}

interface WalkStep {
  readonly message: { readonly _tag: string; readonly input: unknown }
  readonly supplied: unknown
}

type Dispatch = (
  state: unknown,
  message: { readonly _tag: string; readonly input: unknown },
  options: { readonly supplied: unknown } & Pick<ReaderOptions, 'foreign'>,
) => Result.Result<{ readonly state: unknown; readonly emitted: ReadonlyArray<unknown> }, unknown>

/**
 * Run `a` and `b` from generated states in both orders and compare what each
 * order leaves: the state, the records emitted (in any order, each counted) and
 * which steps were refused. Run `n` is made from seed `first + n`, so a `Broken` seed with
 * `runs: 1` runs the same case again. `interleaving` is the order that
 * differed from `a` then `b`, and `minimal` the same: a pair has no shorter one.
 *
 * A case both of whose steps were refused in both orders ran nothing, so
 * `Held` counts the other cases only. A walk in which `a` or `b` never ran
 * says nothing of their order and is `Unwitnessed`, naming which.
 *
 * Pass `foreign` to run custom operations in both orders. Without it those calls refuse.
 * Throws for an arm that is not one of `machine.transitions`.
 */
export const walkPair = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  over: readonly [NoInfer<ArmOf<Transitions>>, NoInfer<ArmOf<Transitions>>],
  options?: Temporal.WalkOptions & Pick<ReaderOptions, 'foreign'>,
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

  const foreign = options?.foreign
  const firstSeed = options?.seed ?? 1
  const runs = options?.runs ?? 100
  if (!Number.isInteger(runs) || runs <= 0) {
    throw new Error(`[metakit] walkPair: runs must be a positive integer, got ${runs}`)
  }

  /** What running `steps` in order leaves: the state, the records emitted and the steps refused. */
  const outcome = (state: unknown, steps: ReadonlyArray<WalkStep>): Outcome => {
    let at = state
    const emitted: Array<unknown> = []
    const refused: Array<WalkStep> = []
    for (const step of steps) {
      const result = dispatch(at, step.message, {
        supplied: step.supplied,
        foreign,
      })
      if (Result.isSuccess(result)) {
        at = result.success.state
        emitted.push(...result.success.emitted)
      } else {
        // By the Message and supplied values, not its place: two equal steps swap without a trace.
        refused.push(step)
      }
    }
    return { state: at, emitted, refused }
  }
  let sampled = 0
  let ran = 0
  // Two steps, by place: a pair of one transition is two steps of it, and each must run.
  const arms = claimOf([first, second])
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
    const stepped = [stepA, stepB].filter(
      step => !forward.refused.includes(step) || !backward.refused.includes(step),
    )
    if (stepped.length > 0) ran += 1
    if (stepped.includes(stepA)) arms.compared(0)
    if (stepped.includes(stepB)) arms.compared(1)
    const difference = differences(forward, backward)
    if (difference.length > 0) {
      return Temporal.WalkResult.Broken({
        seed,
        interleaving: [second, first],
        minimal: [second, first],
        reason: `with ${first} ${show(stepA.message.input)} and ${second} ${show(stepB.message.input)}, ${first} first and ${second} first differ in ${difference}`,
      })
    }
  }
  return heldOver(firstSeed, ran, arms, idle => {
    if (sampled === 0) return 'no state was sampled for this pair'
    const [only] = idle
    const names =
      idle.length === 1 && only !== undefined && first === second
        ? `the ${only.at === 0 ? 'first' : 'second'} ${only.part}`
        : [...new Set(idle.map(({ part }) => part))].join(' and ')
    return `${names} refused every one of the ${sampled} cases drawn`
  })
}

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
  const readerOptions = snapshotReaderOptions(options)
  const all = pairs(machine, readerOptions)
  return Temporal.evidence(options, {
    owed: owedOf(all),
    decided: all
      .filter(({ verdict }) => Verdict.isTrue(verdict))
      .map(({ name, why }) => ({ name, reason: why })),
  })
}

/**
 * `machine`'s pairs as evidence, every pair walked. An `Unknown` pair is
 * discharged by its walk: held, the pair commutes over the cases tried;
 * broken, the order matters and the discharge carries a seed and the case. A
 * walk that ran no case of a step (`Unwitnessed`) discharges nothing and the
 * pair stays open. A `True` pair is walked too, and a walk that breaks is a
 * decision the report refutes.
 */
export const settle = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options: SettleOptions,
): Temporal.Evidence => {
  const readerOptions = snapshotReaderOptions(options)
  const walking = settleWalk(options)
  const armsAt = (over: readonly [string, string]) =>
    // cast: map over a tuple returns an array and the record index is the wide Transitions member type; the tags were checked by the caller
    over.map(tag => machine.transitions[tag]) as unknown as readonly [
      ArmOf<Transitions>,
      ArmOf<Transitions>,
    ]
  const all = pairs(machine, readerOptions)
  const check = (pair: Pair<keyof Transitions & string>) =>
    walkPair(machine, armsAt(pair.over), { ...walking(pair), foreign: readerOptions?.foreign })
  return Temporal.evidence(options, {
    owed: owedOf(all),
    discharges: all
      .filter(({ verdict }) => !Verdict.isTrue(verdict))
      .map(pair => {
        const result = check(pair)
        return {
          obligation: pair.name,
          result,
          ...(Temporal.WalkResult.$is('Broken')(result)
            ? { answer: 'order-matters' as const }
            : {}),
        }
      }),
    decided: all
      .filter(({ verdict }) => Verdict.isTrue(verdict))
      .map(pair => ({
        name: pair.name,
        reason: pair.why,
        checked: check(pair),
      })),
  })
}
