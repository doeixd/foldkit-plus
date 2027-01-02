/**
 * The second half of the congruence law (row 319 A): a stored value swapped
 * for one the kernel calls equal, both admitted by the Schema of its place,
 * leaves every reader's answer the same, refusals included. The first half
 * (`support/smallEquality.ts`) swaps one operand of one operator, so it cannot
 * see a form that one operator hands on and the next one opens.
 *
 * - **Terms.** Every term of two steps (`swapTerms`) over each place
 *   (`swapPlaces`), at each pair of the place. The reference is asked of every
 *   term, the other readers of the sampled ones.
 * - **Steps.** The value sits in the state, the input or the supplied values;
 *   it is written, compared with what is stored, emitted, and read by a guard
 *   of two operators.
 *
 * Each reader is held to itself, not to the reference: this law needs none.
 *
 * Outside the law, each for its reason:
 * - an opaque body, which may ask what the kernel does not (whether a zero is
 *   negative), so no term here has one;
 * - what a step stores: a write keeps the forms of what it carried, so two next
 *   states are compared as they read. `storedSame` and a state's own hash
 *   answer about the stored form and are not asked;
 * - SQL and the provers, which take no stored value: a column or a solver has
 *   one form of each.
 */
import { Option, Result, Schema } from 'effect'
import { Eq, Expr, Node, Path, Transition, Verdict } from '@doeixd/metakit'
import { same } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { sameAnswer } from '../../src/ops/sameAnswer.js'
import { answerOf, swapTerms, type SwapTerm } from './swapTerms.js'
import { pairsAt, readAt, stateOf, type SwapPlace } from './swapPlaces.js'
import { loadedFrom } from './loadedSteps.js'
import { pathAt, prepareReaders, readerNames } from './smallEquality.js'
import {
  answered,
  attempt,
  bump,
  tally,
  toHeldOptions,
  type Answer,
  type Tally,
} from './smallAgreement.js'

const value = (each: unknown): Answer => ({ kind: 'value', value: each })

/** Two answers are one: equal values by the kernel, or one refusal by its reason and place. */
const oneAnswer = (left: Answer, right: Answer): boolean => {
  if (left.kind !== 'value' || right.kind !== 'value')
    return left.kind === 'refused' && right.kind === 'refused' && left.why === right.why
  return Node.isRefusal(left.value) || Node.isRefusal(right.value)
    ? sameAnswer(left.value, right.value)
    : same(left.value, right.value)
}

/** Holds a reader's two answers to each other; two declines are none. */
const hold = (
  result: Tally,
  reader: string,
  label: string,
  at: unknown,
  want: Answer,
  got: Answer,
): void => {
  if (want.kind === 'declined' && got.kind === 'declined') return bump(result.declines, reader)
  // A refusal is held to the other, but two of them say little: only a value counts as an answer.
  if (want.kind === 'value' && !Node.isRefusal(want.value)) bump(result.answers, reader)
  if (!oneAnswer(want, got)) result.found.push({ reader, label, at, admitted: true, want, got })
}

const verdictOf = (node: Node.Node, env: { readonly x: unknown }): Answer => {
  const verdict = Expr.judge(Expr.fromNode<{ readonly x: unknown }, boolean | null>(node), env)
  if (Verdict.isUnknown(verdict)) return { kind: 'declined', why: 'Unknown' }
  if (Verdict.isTrue(verdict)) return value(true)
  return value(Option.getOrElse(verdict.witness, () => false))
}

/** The readers of a term, and those of a step, each by the name its findings carry. */
export const swapReaders: ReadonlyArray<string> = [
  ...readerNames.map(name => `term: ${name}`),
  'term: judge',
  'step: Transition.step',
  'step: Compile.transition',
  'step: loaded',
]

/** Every term over `place`, at each of its pairs. */
const swapInTerms = async (
  result: Tally,
  place: SwapPlace,
  pairs: ReturnType<typeof pairsAt>,
): Promise<ReadonlyArray<SwapTerm>> => {
  const state = stateOf(place)
  const x = Path.nodeOf(Path.forSchema(state).x)
  const terms = swapTerms(x, place.values)
  const firsts = new Set<string>()
  const refusals = new Set<string>()
  for (const term of terms) {
    const node = term.over(x)
    const label = `${place.name}: ${term.label}`
    result.steps++
    let sampleRefusal = false
    for (const [a, b] of pairs) {
      result.runs++
      const left = answerOf(node, { x: a })
      // A later pair can refuse where the first gave a value. Sample each reason at each operation.
      if (Node.isRefusal(left)) {
        const key = JSON.stringify([left.at, left.reason])
        // Some readers cannot prepare the first expression to expose a refusal. Vary its input too.
        if (!refusals.has(key) || !firsts.has(term.first)) {
          firsts.add(term.first)
          refusals.add(key)
          sampleRefusal = true
        }
      }
      hold(result, 'term: reference', label, [a, b], value(left), value(answerOf(node, { x: b })))
    }
    if (!term.sampled && !sampleRefusal) continue
    for (const { name, eval: made } of await prepareReaders(state, paths =>
      term.over(Path.nodeOf(pathAt(paths, ['x']))),
    )) {
      if (name === 'reference') continue
      if (Result.isFailure(made)) {
        bump(result.declines, `term: ${name}`)
        continue
      }
      const ask = (stored: unknown) => answered(() => value(made.success({ x: stored })))
      const reader = `term: ${name}`
      for (const [a, b] of pairs) {
        const answer = ask(a)
        hold(result, reader, label, [a, b], answer, ask(b))
        // Transition readers can refuse the state before reaching the term.
        if (
          sampleRefusal &&
          answer.kind === 'value' &&
          Node.isRefusal(answer.value) &&
          answer.value.at !== 'step'
        ) {
          const gave = result.gave.get(reader) ?? new Map<string, number>()
          bump(gave, `refused ${answer.value.reason}`)
          result.gave.set(reader, gave)
        }
      }
    }
    for (const [a, b] of pairs)
      hold(
        result,
        'term: judge',
        label,
        [a, b],
        verdictOf(node, { x: a }),
        verdictOf(node, { x: b }),
      )
  }
  return terms
}

// ---------------------------------------------------------------------------
// Steps

interface Held {
  readonly x: unknown
  readonly y: unknown
  readonly ok: boolean
}
interface Given {
  readonly v: unknown
}
interface By {
  readonly w: unknown
}
interface Start {
  readonly state: Held
  readonly input: Given
  readonly supplied: By
}
type SwapStep = Transition.Transition<Held, Given, unknown, By>

/** Where a value read by a step sits, and the start that holds it there. */
const seats = [
  {
    name: 'state.x',
    node: ($: Paths) => Path.nodeOf($.state.x),
    start: (at: unknown, y: unknown): Start => startOf(at, y, y, y),
  },
  {
    name: 'input.v',
    node: ($: Paths) => Path.nodeOf($.input.v),
    start: (at: unknown, y: unknown): Start => startOf(y, y, at, y),
  },
  {
    name: 'supplied.w',
    node: ($: Paths) => Path.nodeOf($.supplied.w),
    start: (at: unknown, y: unknown): Start => startOf(y, y, y, at),
  },
] as const

interface Paths {
  readonly state: { readonly x: Expr.Expr<never, unknown> }
  readonly input: { readonly v: Expr.Expr<never, unknown> }
  readonly supplied: { readonly w: Expr.Expr<never, unknown> }
}

const startOf = (x: unknown, y: unknown, v: unknown, w: unknown): Start => ({
  state: { x, y, ok: false },
  input: { v },
  supplied: { w },
})

/** A refusal by its kind, its place, a guard's answer, and a refused term's reason and place. */
const refusedAs = (why: {
  readonly _tag: string
  readonly at?: unknown
  readonly answer?: unknown
  readonly refusal?: { readonly reason: string; readonly at: string }
}): Answer => ({
  kind: 'refused',
  why: JSON.stringify([
    why._tag,
    why.at ?? null,
    why.answer ?? null,
    why.refusal?.reason ?? null,
    why.refusal?.at ?? null,
  ]),
})

/** What a step left, as its Schema reads it, and what it emitted. */
const left = (place: SwapPlace, state: unknown, emitted: unknown): Answer => {
  const at = (field: string): unknown =>
    typeof state === 'object' && state !== null ? Reflect.get(state, field) : undefined
  // An open place may hold what no term reads, which leaves its refusal's reason.
  const read = (field: string): unknown => {
    const answer = readAt(place, at(field))
    return Node.isRefusal(answer) ? `refused ${answer.reason}` : answer
  }
  return value({ x: read('x'), y: read('y'), ok: at('ok'), emitted })
}

/** The steps that read the value at each seat: they write it, compare it with what is stored, emit it, and are guarded by it. */
const stepsOver = (
  place: SwapPlace,
  terms: ReadonlyArray<SwapTerm>,
): ReadonlyArray<{
  readonly label: string
  readonly seat: (typeof seats)[number]
  readonly step: SwapStep
}> => {
  const state: Schema.Codec<Held> = Schema.Struct({
    x: place.schema,
    y: place.schema,
    ok: Schema.Boolean,
  })
  const input: Schema.Codec<Given> = Schema.Struct({ v: place.schema })
  const supplied = { w: place.schema }
  const x = Path.nodeOf(Path.forSchema(stateOf(place)).x)
  const guards = terms
    .filter(
      term => term.sampled && typeof answerOf(term.over(x), { x: place.values[0] }) === 'boolean',
    )
    .slice(0, 4)
  return seats.flatMap(seat => {
    const read = ($: Paths) => Expr.fromNode<unknown, unknown>(seat.node($))
    return [
      {
        label: 'written, emitted and compared',
        step: Transition.make({
          state,
          input,
          supplied,
          apply: $ => [Transition.set($.state.y, read($))],
          emits: $ => [Transition.emit('Set', { out: read($), was: Eq.is(read($), $.state.y) })],
        }),
      },
      {
        label: 'written where it differs',
        step: Transition.make({
          state,
          input,
          supplied,
          when: $ => Eq.isNot(read($), $.state.y),
          apply: $ => [Transition.set($.state.y, read($)), Transition.set($.state.ok, true)],
        }),
      },
      {
        // Writes no place of the Schema, so a page that writes none answers it.
        label: 'where it is the stored one',
        step: Transition.make({
          state,
          input,
          supplied,
          when: $ => Eq.is(read($), $.state.y),
          apply: $ => [Transition.set($.state.ok, true)],
        }),
      },
      ...guards.map(guard => ({
        label: `guarded by ${guard.label}`,
        step: Transition.make({
          state,
          input,
          supplied,
          when: $ => Expr.fromNode<unknown, boolean | null>(guard.over(seat.node($))),
          apply: $ => [Transition.set($.state.ok, true)],
        }),
      })),
    ].map(({ label, step }) => ({ label: `${place.name} at ${seat.name}, ${label}`, seat, step }))
  })
}

/** Every step over `place`, the value at its seat swapped, beside each value stored at `y`; and that stored value swapped. */
const swapInSteps = async (
  result: Tally,
  place: SwapPlace,
  pairs: ReturnType<typeof pairsAt>,
  terms: ReadonlyArray<SwapTerm>,
): Promise<void> => {
  for (const { label, seat, step } of stepsOver(place, terms)) {
    result.steps++
    const stepped = (made: SwapStep) => (start: Start) =>
      Result.match(Transition.step(made, start.state, start.input, start.supplied), {
        onSuccess: ({ state, emitted }) => left(place, state, emitted),
        onFailure: ({ why }) => refusedAs(why),
      })
    const compiled = attempt(() => Compile.transition(step))
    const loaded = await loadedFrom(step)
    const readers: ReadonlyArray<readonly [string, Option.Option<(start: Start) => Answer>]> = [
      ['step: Transition.step', Option.some(stepped(step))],
      [
        'step: Compile.transition',
        Option.map(Result.getSuccess(compiled), run => (start: Start) => {
          const outcome = run(
            heldState(start.state),
            { v: toHeldOptions(start.input.v) },
            { w: toHeldOptions(start.supplied.w) },
          )
          return outcome.ok ? left(place, outcome.state, outcome.emitted) : refusedAs(outcome.why)
        }),
      ],
      ['step: loaded', Option.map(loaded, stepped)],
    ]
    for (const [reader, made] of readers) {
      if (Option.isNone(made)) {
        bump(result.declines, reader)
        continue
      }
      const ask = (start: Start) => answered(() => made.value(start))
      for (const [a, b] of pairs)
        for (const other of place.values) {
          result.runs++
          const [at, y] = [seat.start(a, other), seat.start(other, a)]
          hold(result, reader, label, [a, b, other], ask(at), ask(seat.start(b, other)))
          hold(
            result,
            reader,
            `${label}, y swapped`,
            [a, b, other],
            ask(y),
            ask(seat.start(other, b)),
          )
        }
    }
  }
}

const heldState = ({ x, y, ok }: Held): Held => ({ x: toHeldOptions(x), y: toHeldOptions(y), ok })

/** Asks the law of `place`: its terms, then its steps. */
export const askSwaps = async (place: SwapPlace): Promise<Tally> => {
  const result = tally()
  const pairs = pairsAt(place)
  await swapInSteps(result, place, pairs, await swapInTerms(result, place, pairs))
  return result
}
