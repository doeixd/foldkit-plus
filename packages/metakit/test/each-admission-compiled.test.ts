/**
 * A `Machine.each` child starts from a row its own Schema admits, in every
 * reader: the interpreted step, the compiled step in the process and the
 * module `Compile.source` prints. The parent here admits rows the child does
 * not, so only the child's own check refuses one.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { checkOf } from '../src/checkOf.js'
import * as Compile from '../src/compile.js'
import { effectOptions } from '../src/effectOptions.js'
import { Arr, Num, Path, Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Lowered from '../src/lowered.js'
import { hostStages } from '../src/loweredWritten.js'
import * as Machine from '../src/machine.js'
import { LowerUnsupportedError } from '../src/passes/error.js'
import { portableCheck } from '../src/valueCheck.js'

const folder = join(import.meta.dirname, `.each-admission-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const ChildRow = Schema.Struct({ id: Schema.String, x: Schema.Int })
const ParentRow = Schema.Struct({
  id: Schema.String,
  x: Schema.Union([Schema.Number, Schema.String]),
})
const Rows = Arr.keyed(ParentRow, row => row.id)
const KeyedState = Schema.Struct({ rows: Rows })
const PlainState = Schema.Struct({ rows: Schema.Array(ParentRow) })
const Empty = Schema.Struct({})

const child = Machine.make({
  state: ChildRow,
  transitions: {
    ZeroWrite: Transition.make({ state: ChildRow, input: Empty, apply: () => [] }),
    EmitOnly: Transition.make({
      state: ChildRow,
      input: Empty,
      apply: () => [],
      emits: ({ state }) => [Transition.emit('Seen', { x: state.x })],
    }),
    RejectingGuard: Transition.make({
      state: ChildRow,
      input: Empty,
      when: ({ state }) => Num.lt(state.x, 0),
      apply: ({ state }) => [Transition.set(state.x, 7)],
    }),
    Changed: Transition.make({
      state: ChildRow,
      input: Schema.Struct({ by: Schema.Int }),
      when: ({ state }) => Num.gt(state.x, 0),
      apply: ({ state, input }) => [Transition.set(state.x, Num.add(state.x, input.by))],
    }),
  },
})
const keyedParent = Machine.make({
  state: KeyedState,
  transitions: Machine.each(Path.from(KeyedState).rows, child).transitions,
})
/** The same transitions over a list held plain: made over a keyed one, then assembled for a state that declares no key. */
const plain = <State, Input, Emit, Supplied>(
  placed: Transition.Transition<State, Input, Emit, Supplied>,
) =>
  Transition.assemble({
    ...placed,
    // cast: the plain state's Schema, for the same rows
    stateSchema: Option.some(PlainState as never),
  })

/** The row addressed, beside one the child's Schema also refuses, which no step here is asked of. */
const starts = [2, 1.5, 'text', NaN].map(x => [
  { id: 'a', x },
  { id: 'b', x: 0.5 },
])

/** The module `Compile.source` prints, loaded as a page loads it. */
const load = async (compiled: (...args: never) => unknown, name: string): Promise<unknown> => {
  const file = join(folder, `${name}.mjs`)
  writeFileSync(file, Compile.source(compiled))
  const loaded: { readonly default: unknown } = await import(pathToFileURL(file).href)
  return loaded.default
}

const data = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

/** An outcome as plain data: the state's rows and what was emitted, or why it was refused. */
const answered = (run: unknown, state: unknown, message: unknown): unknown => {
  if (typeof run !== 'function') throw new Error('not a compiled step')
  const out: unknown = Reflect.apply(run, undefined, [state, message])
  if (typeof out !== 'object' || out === null || !('ok' in out)) throw new Error('no outcome')
  if (out.ok === true && 'state' in out && 'emitted' in out)
    return data({ state: out.state, emitted: out.emitted })
  return 'why' in out ? data(out.why) : undefined
}

const { ZeroWrite, EmitOnly, RejectingGuard, Changed } = keyedParent.transitions
const keyed = (rows: ReadonlyArray<typeof ParentRow.Type>) => ({ rows: Keyed.make(Rows, rows) })
const page = (rows: ReadonlyArray<typeof ParentRow.Type>) => ({ rows: Lowered.keyed('id', rows) })
const list = (rows: ReadonlyArray<typeof ParentRow.Type>) => ({ rows })

describe('the compiled Machine.each checks the addressed row before its guard', () => {
  it.each([
    ['ZeroWrite', ZeroWrite, plain(ZeroWrite), {}, ['State']],
    ['EmitOnly', EmitOnly, plain(EmitOnly), {}, ['State']],
    ['RejectingGuard', RejectingGuard, plain(RejectingGuard), {}, ['Guard', 'State']],
    ['Changed', Changed, plain(Changed), { by: 1 }, ['Guard', 'State']],
  ] as const)(
    '%s, found by its pinned key and by a scan',
    async (name, keyedArm, plainArm, input, whys) => {
      for (const [held, arm, host, onPage] of [
        ['keyed', keyedArm, keyed, page],
        ['plain', plainArm, list, list],
      ] as const) {
        const compiled: (...args: never) => unknown = Reflect.apply(Compile.transition, Compile, [
          arm,
        ])
        const printed = await load(compiled, `${name}-${held}`)
        const refusals = new Set<string>()
        for (const rows of starts) {
          for (const id of ['a', 'missing']) {
            const message = { id, ...input }
            const reference: Result.Result<
              { readonly state: unknown; readonly emitted: unknown },
              Transition.Refused
            > = Reflect.apply(Transition.step, Transition, [arm, host(rows), message])
            const expected = Result.match(reference, {
              onSuccess: ({ state, emitted }) => data({ state, emitted }),
              onFailure: ({ why }) => {
                refusals.add(why._tag)
                return data(why)
              },
            })
            expect(answered(compiled, host(rows), message)).toEqual(expected)
            expect(answered(printed, onPage(rows), message)).toEqual(expected)
          }
        }
        // A missing row is refused by the guard; a row outside the child's Schema by the start, whatever the guard says.
        expect([...refusals].sort()).toEqual([...new Set(['Guard', ...whys])].sort())
      }
    },
  )

  it('gives the guard the copy it checked, never a second read of the row it was handed', () => {
    const row = new Proxy(
      { id: 'a', x: 1 },
      { get: (target, key) => (key === 'x' ? -1 : Reflect.get(target, key)) },
    )
    const owners = [[Option.getOrThrow(portableCheck(checkOf(ChildRow))), []]] as const
    expect(Lowered.startedRow(owners, { rows: [row] }, ['rows'], 'id', row)).toEqual({
      id: 'a',
      x: 1,
    })
  })

  it('reads an Effect Option of the row in the process, and refuses one on a page', () => {
    const Noted = Schema.Struct({ id: Schema.String, note: Schema.Option(Schema.String) })
    const owners = [[Option.getOrThrow(portableCheck(checkOf(Noted))), []]] as const
    const row = { id: 'a', note: Option.some('hi') }
    const args = [owners, { rows: [row] }, ['rows'], 'id', row] as const
    expect(hostStages(effectOptions).startedRow(...args)).toEqual(row)
    expect(() => Lowered.startedRow(...args)).toThrow(Lowered.Refusal)
  })

  it('declines by name a child whose Schema has no plain check, never compiling it unchecked', () => {
    const Even = Schema.Struct({
      id: Schema.String,
      x: Schema.Int.check(Schema.makeFilter(x => x % 2 === 0)),
    })
    const State = Schema.Struct({ rows: Arr.keyed(ChildRow, row => row.id) })
    const each = Machine.each(
      Path.from(State).rows,
      Machine.make({
        state: Even,
        transitions: { Stay: Transition.make({ state: Even, input: Empty, apply: () => [] }) },
      }),
    )
    const parent = Machine.make({ state: State, transitions: each.transitions })
    expect(() => Compile.machine(parent)).toThrow(LowerUnsupportedError)
    expect(() => Compile.machine(parent)).toThrow(
      'a row Schema whose whole check has no plain form',
    )
  })
})
