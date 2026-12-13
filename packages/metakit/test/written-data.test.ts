/**
 * Row 233: a state is data, read once. An accessor anywhere in a state is
 * refused at its place before any part of it is read, by the oracle, the
 * step and the lowered check alike; a `Set` a check read must hold the same
 * once the check is done. Each case is a probe of the fourth soundness
 * review of the lowered `Written` check.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Sets, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { keyed } from '@doeixd/metakit/lowered'
import { checkOf } from '../src/checkOf.js'
import type { KeyedTable } from '../src/keyedTable.js'
import { written } from '../src/loweredWritten.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

const Positive = Schema.Int.check(Schema.isGreaterThan(0))

/** The lowered check of `schema` on `after`, from `before`: its refusal, or undefined. */
const lowered = (schema: Schema.Top, before: unknown, after: unknown) =>
  written([[Option.getOrThrow(portableCheck(checkOf(schema))), []]], before, after, [])

/** `owner` with `key` a getter that counts its runs and runs `effect` once it is armed. */
const getter = (
  owner: object,
  key: string,
  value: unknown,
  effect: () => void,
): { armed: boolean; runs: number } => {
  const probe = { armed: false, runs: 0 }
  Object.defineProperty(owner, key, {
    configurable: true,
    enumerable: true,
    get() {
      probe.runs++
      if (probe.armed) effect()
      return value
    },
  })
  return probe
}

describe('a row read by a getter cannot change a row the check read (row 233, H2)', () => {
  const Line = Schema.Struct({ id: Schema.String, qty: Positive })
  const Cart = Schema.Struct({ lines: Arr.keyed(Line, each => each.id), total: Schema.Int })

  it('a table built by hand around a row holding a getter', () => {
    const made = keyed('id', [{ id: 'a', qty: 1 }])
    const b = { id: 'b', qty: 1 }
    const c = { id: 'c', qty: 1 }
    const probe = getter(c, 'id', 'c', () => {
      b.qty = -1
    })
    probe.armed = true
    const tree = {
      leaf: true,
      ords: [0, 1, 2],
      keys: ['a', 'b', 'c'],
      rows: [{ id: 'a', qty: 1 }, b, c],
      size: 3,
    }
    const forged: KeyedTable = Reflect.construct(made.constructor, ['id', made.index, tree])
    const why = lowered(Cart, { lines: made, total: 0 }, { lines: forged, total: 0 })
    expect(why).toEqual({
      _tag: 'Invalid',
      origin: { _tag: 'Selection', place: [] },
      at: [
        { _tag: 'Field', name: 'lines' },
        { _tag: 'Key', key: undefined },
        { _tag: 'Field', name: 'id' },
      ],
    })
    expect(probe.runs).toBe(0)
    expect(b.qty).toBe(1)
    expect(Result.isFailure(checkerOf(Cart)({ lines: Keyed.fromTable(forged), total: 0 }))).toBe(
      true,
    )
    expect(probe.runs).toBe(0)
  })

  it('a table a page made, whose first row does not seal, with a getter in a later row', () => {
    const Row = Schema.Struct({ id: Schema.String, qty: Positive, meta: Schema.Unknown })
    const State = Schema.Struct({ rows: Arr.keyed(Row, each => each.id) })
    const r1 = { id: 'b', qty: 1, meta: 0 }
    const r2 = { id: 'c', qty: 1, meta: 0 }
    const probe = getter(r2, 'id', 'c', () => {
      r1.qty = -1
    })
    const table = keyed('id', [{ id: 'a', qty: 1, meta: () => 0 }, r1, r2])
    probe.armed = true
    const runs = probe.runs
    expect(lowered(State, undefined, { rows: table })?._tag).toBe('Invalid')
    expect(probe.runs).toBe(runs)
    // Every row was sealed before any was read: the row the getter would change is frozen.
    expect(Object.isFrozen(r1)).toBe(true)
    expect(r1.qty).toBe(1)
  })
})

describe('a keyed list read whole is looked through row by row (row 233)', () => {
  const Line = Schema.Struct({ id: Schema.String, qty: Positive })
  const State = Schema.Struct({
    lines: Arr.keyed(Line, each => each.id).check(Schema.isMinLength(1)),
    n: Schema.Int,
  })
  /** A row whose quantity reads 1 once, then holds -1 as data. */
  const turning = () => {
    const row = { id: 'a', qty: 1 }
    Object.defineProperty(row, 'qty', {
      configurable: true,
      enumerable: true,
      get() {
        Object.defineProperty(row, 'qty', { value: -1, writable: true, enumerable: true })
        return 1
      },
    })
    return row
  }

  it("by the step's check, whose list is held whole under a rule", () => {
    const lines = Keyed.make(State.fields.lines, [{ id: 'b', qty: 1 }, turning()])
    expect(Result.isFailure(stepCheckOf(State)(undefined, { lines, n: 0 }))).toBe(true)
  })

  it('by the lowered check', () => {
    const page = keyed('id', [{ id: 'b', qty: 1 }, turning()])
    expect(lowered(State, undefined, { lines: page, n: 0 })?._tag).toBe('Invalid')
  })
})

describe('an accessor is refused alike by the oracle, the step and the lowered check (row 233)', () => {
  const State = Schema.Struct({ u: Schema.Unknown, n: Schema.Int })
  const SetN = Transition.make({
    state: State,
    input: Schema.Struct({ n: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })

  it('a getter inside a field read as anything, never run', () => {
    const inner = {}
    const probe = getter(inner, 'x', 1, () => {})
    const state = { u: { deep: [inner] }, n: 0 }
    const at = [
      { _tag: 'Field', name: 'u' },
      { _tag: 'Key', key: 'deep' },
      { _tag: 'Index', index: 0 },
      { _tag: 'Key', key: 'x' },
    ]
    const oracle = checkerOf(State)(state)
    expect(
      Result.isFailure(oracle) && oracle.failure._tag === 'Invalid' && oracle.failure.at,
    ).toEqual(at)
    const stepped = Transition.step(SetN, state, { n: 1 })
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Invalid')
    expect(lowered(State, undefined, state)).toEqual({
      _tag: 'Invalid',
      origin: { _tag: 'Selection', place: [] },
      at,
    })
    expect(probe.runs).toBe(0)
  })
})

describe('a set read before a proxy changed it refuses the state (row 233, H3)', () => {
  const State = Schema.Struct({ tags: Sets.of(Schema.Int), p: Schema.Struct({ x: Schema.Int }) })
  /** A state whose struct's read of `x` adds an element the Schema refuses to its set, once. */
  const trapped = () => {
    const tags = new Set([1])
    let armed = true
    const p = new Proxy(Object.freeze({ x: 1 }), {
      get: (target, key, receiver) => {
        if (armed && key === 'x') {
          armed = false
          tags.add(1.5)
        }
        return Reflect.get(target, key, receiver)
      },
    })
    return { tags, p }
  }

  it("by the lowered check, the oracle and the step's check", () => {
    expect(lowered(State, undefined, trapped())?._tag).toBe('Invalid')
    expect(Result.isFailure(checkerOf(State)(trapped()))).toBe(true)
    expect(Result.isFailure(stepCheckOf(State)(undefined, trapped()))).toBe(true)
  })

  it('a set a proxy empties of a failing element before it is read, and fills again after, is read as the check first saw it', () => {
    // Under a union the struct is read whole, so the set is looked at before either proxy is read.
    const Three = Schema.Union([
      Schema.Struct({
        p: Schema.Struct({ x: Schema.Int }),
        tags: Sets.of(Schema.Int),
        q: Schema.Struct({ x: Schema.Int }),
      }),
      Schema.Null,
    ])
    const tags = new Set([1, 1.5])
    const reading = (effect: () => void) =>
      new Proxy(Object.freeze({ x: 1 }), {
        get: (target, key, receiver) => {
          if (key === 'x') effect()
          return Reflect.get(target, key, receiver)
        },
      })
    const state = {
      p: reading(() => tags.delete(1.5)),
      tags,
      q: reading(() => tags.add(1.5)),
    }
    expect(lowered(Three, undefined, state)?._tag).toBe('Invalid')
  })

  it('a set that holds the same once the check is done is read as it was', () => {
    expect(lowered(State, undefined, { tags: new Set([1]), p: { x: 1 } })).toBeUndefined()
  })
})
