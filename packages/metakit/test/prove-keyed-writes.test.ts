/**
 * What the prover knows of a keyed list's key, held against the step. The state
 * holds a list declared with `Arr.keyed` as a `Keyed`, so every state a step
 * leaves holds each key once and a write that would give two rows one key is
 * refused (`duplicate-key`). The prover does not read the key as a check of the
 * state (`schemaChecks.ts`): the step holds it, and the prover answers only where
 * the Schema's own form decides a write (a literal list, a copy of a keyed list,
 * an append of a row of the list's own Schema, a patch checked row by row) and
 * leaves any other `Unknown`. A list with a greatest length is in
 * `arr-keyed-bound.test.ts`, a patch in `arr-keyed-patch.test.ts`. Each case runs
 * the step on drawn states and inputs and asks of the prover's verdict:
 *
 * - `True` where no drawn step leaves a state the Schema refuses, and where
 *   every state a step leaves holds each key once;
 * - never `False` for a transition whose steps are refused or valid: a
 *   counterexample is a step that succeeds and leaves a state the Schema
 *   refuses, which the step cannot do to a keyed list.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Node, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Prove from '@doeixd/metakit/prove'
import { fieldsOf } from '../src/abstract/fields.js'
import { AbstractState } from '../src/abstract/state.js'
import { valuesForSchema } from '../src/conformanceValues.js'

// Four keys, so that a drawn row meets a row the state holds.
const Sku = Schema.Literals(['A', 'B', 'C', 'D'])
const Item = Schema.Struct({ sku: Sku, qty: Schema.Int })
const Items = Arr.keyed(Item, each => each.sku)
const State = Schema.Struct({ items: Items })
type State = typeof State.Type

const apple = { sku: 'A', qty: 1 } as const
const banana = { sku: 'B', qty: 2 } as const

/** The step on drawn states and inputs: how many it took, how many it refused and why, and what it left. */
const run = <I, E>(transition: Transition.Transition<State, I>, input: Schema.Codec<I, E>) => {
  const states = valuesForSchema(State, { seed: 11, count: 24, size: 5 }).values
  const inputs = valuesForSchema(input, { seed: 13, count: 12, size: 5 }).values
  const refusals: Record<string, number> = {}
  let taken = 0
  let invalid = 0
  let repeated = 0
  for (const state of states) {
    for (const given of inputs) {
      const stepped = Transition.run(transition, state, given)
      if (Result.isFailure(stepped)) {
        const why = stepped.failure.why
        const reason = why._tag === 'Evaluation' ? why.refusal.reason : why._tag
        refusals[reason] = (refusals[reason] ?? 0) + 1
        continue
      }
      taken += 1
      if (!Schema.is(State)(stepped.success)) invalid += 1
      const keys = Keyed.toArray(stepped.success.items).map(row => row.sku)
      if (new Set(keys).size !== keys.length) repeated += 1
    }
  }
  return { refusals, taken, invalid, repeated }
}

/**
 * That every drawn step leaves a state of each key once; that the draw reaches a
 * refusal by `refused`, or none by a key; that the prover's verdict is `expected`.
 */
const holds =
  <I, E>(
    transition: Transition.Transition<State, I>,
    input: Schema.Codec<I, E>,
    expected: 'True' | 'Unknown',
    refused: 'duplicate-key' | undefined,
  ) =>
  async (): Promise<void> => {
    const drawn = run(transition, input)
    expect(drawn.invalid).toBe(0)
    expect(drawn.repeated).toBe(0)
    if (refused === undefined) {
      expect(drawn.refusals['duplicate-key']).toBeUndefined()
      expect(drawn.taken).toBeGreaterThan(0)
    } else {
      expect(drawn.refusals[refused]).toBeGreaterThan(0)
    }
    const verdict = await Effect.runPromise(
      Prove.transition(State, transition, { timeoutMs: 20_000 }),
    )
    expect(verdict._tag).toBe(expected)
  }

const Nothing = Schema.Struct({})

describe('the prover and the key of a keyed list', () => {
  it('checks a literal before the step has built the keyed list', () => {
    const state = new AbstractState([], fieldsOf([[[], State]]))
    const field = Option.getOrThrow(state.fieldOf(Path.nodeOf(Path.from(State).items)))
    expect(state.fits(Node.Lit({ value: [apple, banana] }), field)._tag).toBe('True')
    expect(state.fits(Node.Lit({ value: [apple, apple] }), field)._tag).toBe('Unknown')
  })

  const cases: Readonly<Record<string, () => Promise<void>>> = {
    'a literal list of unique keys': holdsOf(() =>
      holds(
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.set(state.items, [apple, banana])],
        }),
        Nothing,
        'True',
        undefined,
      ),
    ),
    // The step refuses it every time, so no state results; the prover does not call that a proof.
    'a literal list that repeats a key': holdsOf(() =>
      holds(
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.set(state.items, [apple, apple])],
        }),
        Nothing,
        'Unknown',
        'duplicate-key',
      ),
    ),
    'a copy of a keyed list': holdsOf(() => {
      const Copy = Schema.Struct({ items: Items })
      return holds(
        Transition.make({
          state: State,
          input: Copy,
          apply: ({ state, input }) => [Transition.set(state.items, input.items)],
        }),
        Copy,
        'True',
        undefined,
      )
    }),
    'a copy of a plain list': holdsOf(() => {
      const Copy = Schema.Struct({ items: Schema.Array(Item) })
      return holds(
        Transition.make({
          state: State,
          input: Copy,
          apply: ({ state, input }) => [Transition.set(state.items, input.items)],
        }),
        Copy,
        'Unknown',
        'duplicate-key',
      )
    }),
    // An element that has a row's key leaves the list as it was, so no step is refused.
    'an insert of a row': holdsOf(() =>
      holds(
        Transition.make({
          state: State,
          input: Item,
          apply: ({ state, input }) => [Transition.insert(state.items, input)],
        }),
        Item,
        'Unknown',
        undefined,
      ),
    ),
    'an append of a row': holdsOf(() =>
      holds(
        Transition.make({
          state: State,
          input: Item,
          apply: ({ state, input }) => [Transition.append(state.items, input)],
        }),
        Item,
        'True',
        'duplicate-key',
      ),
    ),
    'a rename of a row to another key': holdsOf(() => {
      const Rename = Schema.Struct({ sku: Sku, to: Sku })
      return holds(
        Transition.make({
          state: State,
          input: Rename,
          apply: ({ state, input }) => [
            Transition.patch(state.items, input.sku, () => ({ sku: input.to })),
          ],
        }),
        Rename,
        'True',
        'duplicate-key',
      )
    }),
  }

  it.each(Object.entries(cases))(
    '%s',
    async (_name, check) => {
      await check()
    },
    60_000,
  )
})

/** A case built when it runs, so a definition that throws fails that case alone. */
function holdsOf(build: () => () => Promise<void>): () => Promise<void> {
  return () => build()()
}
