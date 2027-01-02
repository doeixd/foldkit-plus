/** A table at a place with no declaration must cross every step reader the same way. */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Machine from '@doeixd/metakit/machine'
import { printed } from './support/stepReaders.js'

const state = Schema.Struct({ n: Schema.Int, x: Schema.Unknown })
const input = Schema.Struct({ x: Schema.Unknown })
const env = { state, input, supplied: input }
const profile = Language.safeIntK3
const step = Transition.make({
  state,
  input,
  supplied: input.fields,
  apply: ({ state }) => [Transition.set(state.n, 2)],
})
const rows = [{ id: 'x' }]
const Rows = Arr.keyed(Schema.Struct({ id: Schema.String }), r => r.id)
const host = Keyed.make(Rows, rows)
const page = () => Lowered.keyed('id', rows)

describe('a table at an Unknown place', () => {
  it('preserves the write at all three stages, for both load paths and both compiled forms', async () => {
    const written = await Effect.runPromise(Artifact.encodeLoadable(step, { profile }))
    const received = await Effect.runPromise(
      Artifact.decodeLoadable(JSON.parse(JSON.stringify(written.bundle)), { env, profile }),
    )
    const operators = Object.values(coreOps)
    const built: typeof written = JSON.parse(JSON.stringify(written))
    const readers = [
      step,
      Result.getOrThrow(Interpreter.load(built, operators)),
      Result.getOrThrow(Interpreter.load(received, operators)),
    ]
    const compiled = Compile.transition(step)
    const module = await printed(compiled)
    for (const make of [
      () => host,
      page,
      () => ({ lines: [host, page()] }),
      () => Option.some({ lines: [page()] }),
    ]) {
      for (const key of ['input', 'state', 'supplied']) {
        const at = (stage: string) => ({ x: key === stage ? make() : 1 })
        const args = () => [{ ...at('state'), n: 1 }, at('input'), at('supplied')] as const
        for (const reader of readers)
          expect(Result.getOrThrow(Transition.step(reader, ...args())).state).toMatchObject({
            n: 2,
          })
        expect(compiled(...args())).toMatchObject({ ok: true, state: { n: 2 } })
        // A printed page has no Effect Option prototypes.
        const printedArgs = args()
        if (printedArgs.some(({ x }) => Option.isOption(x))) {
          expect(module(...printedArgs)).toMatchObject({ ok: false, why: { _tag: 'Unreadable' } })
        } else {
          expect(module(...printedArgs)).toMatchObject({ ok: true, state: { n: 2 } })
        }
      }
    }
  })

  it('keeps the page representation and freezes its rows before the write', async () => {
    const Run = Transition.make({
      state,
      input,
      apply: ({ state }) => [Transition.set(state.n, 2)],
    })
    const machine = Machine.make({ state, transitions: { Run } })
    const compiled = Compile.machine(machine)
    const module = await printed(compiled)
    const message = { _tag: 'Run', input: { x: page() } } as const
    const before = { n: 1, x: page() }
    const after = Result.getOrThrow(Machine.dispatch(machine, before, message)).state
    expect(after.n).toBe(2)
    expect(Lowered.isTable(after.x)).toBe(true)
    expect(Keyed.isKeyed(after.x)).toBe(false)
    if (!Lowered.isTable(after.x)) throw new Error('lost table')
    const copied = after.x.toArray()[0]
    expect(copied).toEqual(rows[0])
    expect(copied).not.toBe(rows[0])
    expect(Object.isFrozen(copied)).toBe(true)
    for (const run of [compiled, module]) {
      const next = run(after, message)
      expect(next).toMatchObject({ ok: true, state: { n: 2 } })
      if (next.ok) {
        if (!Schema.is(state)(next.state)) throw new Error('invalid machine state')
        expect(Result.isSuccess(Machine.dispatch(machine, next.state, message))).toBe(true)
      }
    }
  })

  it('does not grant a proxy or a forged prototype the authority of its table', () => {
    const table = page()
    const compiled = Compile.transition(step)
    for (const x of [new Proxy(table, {}), Object.create(Object.getPrototypeOf(table))]) {
      const refused = Transition.step(step, { n: 1, x }, { x: 1 }, { x: 1 })
      if (Result.isSuccess(refused)) throw new Error('accepted a table impersonator')
      expect(refused.failure.why).toMatchObject({ _tag: 'Unreadable', stage: 'State' })
      expect(compiled({ n: 1, x }, { x: 1 }, { x: 1 })).toMatchObject({
        ok: false,
        why: refused.failure.why,
      })
    }
  })
  it('checks the rows, even when the table itself is trusted', () => {
    const x = Lowered.keyed('id', [{ id: 'x', f: () => 1 }])
    const args = [{ n: 1, x }, { x: 1 }, { x: 1 }] as const
    const why = { _tag: 'Unreadable', stage: 'State', kind: 'a function' }
    expect(Transition.step(step, ...args)).toMatchObject({ failure: { why } })
    expect(Compile.transition(step)(...args)).toMatchObject({ ok: false, why })
  })

  it('keeps explicit entry keys distinct from a field with the same name', () => {
    const x = Kept.tableFromEntries('id', [['k', { id: 'x' }]])
    const copied = Result.getOrThrow(Transition.step(step, { n: 1, x }, { x: 1 }, { x: 1 })).state.x
    if (!Lowered.isTable(copied)) throw new Error('lost table')
    expect(Kept.tableGet(copied, 'k')).toEqual(Option.some({ id: 'x' }))
    expect(Kept.tableGet(copied, 'x')).toEqual(Option.none())
  })
  it('keeps a partially known list out of state', () => {
    const partial = { n: 1, x: Keyed.partial(Rows, rows) }
    expect(Transition.step(step, partial, { x: 1 }, { x: 1 })).toMatchObject({
      failure: { why: { _tag: 'State' } },
    })
    expect(Compile.transition(step)(partial, { x: 1 }, { x: 1 })).toMatchObject({
      ok: false,
      why: { _tag: 'State' },
    })
  })
})
