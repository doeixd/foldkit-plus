import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { mutantsOfTransition, proveTransitionEquivalent } from '@doeixd/metakit/conformance'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import type { EmitSpec } from '../src/transitionShape.js'

const state = Schema.Struct({ n: Schema.Int })
const input = Schema.Struct({})
const start = { n: 0 }
const base = Transition.contract({ state, input })
const literal = Transition.emit('Sent', { at: null })
const send = { apply: () => [], emits: () => [literal] }
const ordinary = base.implement(send)
const declared = base
  .emits(Schema.TaggedStruct('Sent', { at: Schema.Option(Schema.Int) }))
  .implement(send)
const omitted = base
  .emits(Schema.TaggedStruct('Sent', { at: Schema.optionalKey(Schema.Int) }))
  .implement(send)
const option = declared.emits[0]!
const optional = omitted.emits[0]!
const assemble = (...emits: ReadonlyArray<EmitSpec>) => Transition.assemble({ ...ordinary, emits })
const emitted = (step: ReturnType<typeof assemble>) =>
  Result.getOrThrow(Transition.step(step, start, {})).emitted
const absent = { _tag: 'Sent', at: Option.none() }
const missing = { _tag: 'Sent' }
const raw = { _tag: 'Sent', at: null }

it('keeps destinations separate across same-tag records built from one emit', () => {
  const joined = assemble(option, literal, optional)
  const compiled = Compile.transition(joined)
  expect(emitted(assemble(optional, literal, option))).toStrictEqual([missing, raw, absent])
  expect(emitted(joined)).toStrictEqual([absent, raw, missing])
  const result = compiled(start, {})
  expect(result.ok).toBe(true)
  if (result.ok) expect(result.emitted).toStrictEqual(emitted(joined))
})

it('takes an own destination once and rebuilds the record from the final terms', () => {
  let reads = 0
  const changed = {
    ...option,
    fields: Transition.emit('Sent', { at: 7 }).fields,
    get destination() {
      return ++reads === 1 ? option.destination : optional.destination
    },
  }
  const inherited = Object.setPrototypeOf({ ...literal }, option)
  expect(emitted(assemble(changed, inherited))).toStrictEqual([
    { _tag: 'Sent', at: Option.some(7) },
    raw,
  ])
  expect(reads).toBe(1)
})

it('refuses a forged destination or a genuine destination attached to an invalid record', () => {
  expect(() => assemble(Object.create(option))).toThrow(/must own/)
  const destination = option.destination!
  expect(() => assemble({ ...option, destination: new Proxy(destination, {}) })).toThrow(
    /forged emit destination/,
  )
  expect(() => assemble({ ...option, tag: 'Other' })).toThrow(/expected emit tag/)
  expect(() => assemble({ ...option, fields: [] })).toThrow(/missing required field/)
  expect(() => assemble({ ...option, fields: [...option.fields, ...option.fields] })).toThrow(
    /twice/,
  )
})

it('retains both drop mutants with identical terms and different destinations', () => {
  const { mutants } = mutantsOfTransition(assemble(option, optional), { kinds: ['drop-emit'] })
  expect(mutants.flatMap(m => ('definition' in m ? emitted(m.definition) : []))).toStrictEqual([
    missing,
    absent,
  ])
})

it('does not prove equal terms with different destinations equivalent', async () => {
  const first = assemble(option)
  const second = assemble(optional)
  expect(emitted(first)).not.toStrictEqual(emitted(second))
  const proof = await Effect.runPromise(proveTransitionEquivalent(state, first, second))
  expect(proof).toMatchObject({ _tag: 'Unknown', reason: 'declared emit placement differs' })
})

it('includes emit refusal when comparing only the state', async () => {
  const positive = Schema.Int.check(Schema.isGreaterThan(0))
  const entry = base.emits(Schema.TaggedStruct('Sent', { at: positive })).implement({
    apply: send.apply,
    emits: () => [Transition.emit('Sent', { at: 0 })],
  }).emits[0]!
  const first = assemble(entry)
  const second = assemble(Transition.emit('Sent', { at: 0 }))
  expect(Result.isFailure(Transition.step(first, start, {}))).toBe(true)
  expect(Result.isSuccess(Transition.step(second, start, {}))).toBe(true)
  const proof = await Effect.runPromise(
    proveTransitionEquivalent(state, first, second, { fidelity: 'state-only' }),
  )
  expect(proof).toMatchObject({ _tag: 'Unknown', reason: 'declared emits may differ in admission' })
})

it('checks a placed emit before a missing parent refuses a Machine.each write', () => {
  const row = Schema.Struct({ id: Schema.String, meta: Schema.NullOr(state) })
  const rows = Arr.keyed(row, item => item.id)
  const positive = Schema.Int.check(Schema.isGreaterThan(0))
  const child = Transition.contract({ state: row, input })
    .emits(Schema.TaggedStruct('Sent', { at: positive }))
    .implement({
      apply: ({ state }) => [Transition.set(state.meta.n, 1)],
      emits: () => [Transition.emit('Sent', { at: 0 })],
    })
  const outer = Machine.each(
    Path.from(Schema.Struct({ rows })).rows,
    Machine.make({ state: row, transitions: { Send: child } }),
  ).transitions.Send
  const item = { id: 'x', meta: null }
  const expected = { _tag: 'Evaluation', refusal: { at: 'emit', reason: 'ill-typed' } }
  const direct = Transition.step(child, item, {})
  const placed = Transition.step(outer, { rows: Keyed.make(rows, [item]) }, { id: 'x' })
  for (const result of [direct, placed])
    expect(result).toMatchObject({ _tag: 'Failure', failure: { why: expected } })
  expect(Compile.transition(child)(item, {})).toMatchObject({ ok: false, why: expected })
})
