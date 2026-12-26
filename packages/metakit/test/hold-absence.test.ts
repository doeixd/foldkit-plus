/**
 * W12 item 67, #792: what a write of `null` stores is one decision
 * (`absenceShape.heldAbsence`), taken by the writer's plan's `Absence` step,
 * which every door that writes runs (`rec.make`, a step's write, `Arr.with`,
 * `Path.set`). `Path.set` ran a light interpreter of its own on a Schema with
 * no keyed list or set, which kept a key the plan leaves out (#915); it runs
 * the plan now, and the two are held to one answer here over Schemas of every
 * absence form, at every depth, with and without a previous value.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import { heldBefore, KeyLeftOut } from '../src/placeBefore.js'
import { leftOut } from '../src/absenceShape.js'
import { isRefusal } from '../src/nodeOps.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const Row = Schema.Struct({
  k: Schema.optionalKey(Schema.Int),
  u: Schema.UndefinedOr(Schema.Int),
  n: Schema.NullOr(Schema.Int),
  i: Schema.Int,
})

const schemas: ReadonlyArray<readonly [string, Schema.Top]> = [
  ['UndefinedOr', Schema.UndefinedOr(Schema.Int)],
  ['NullOr', Schema.NullOr(Schema.Int)],
  ['Int', Schema.Int],
  ['null | undefined', Schema.Union([Schema.Null, Schema.Undefined, Schema.Int])],
  ['Option', Schema.Option(Schema.Int)],
  ['Unknown', Schema.Unknown],
  ['a record of each form', Row],
  ['a list of records', Schema.Array(Row)],
  ['a list of UndefinedOr', Schema.Array(Schema.UndefinedOr(Schema.Int))],
  ['a record holding a record', Schema.Struct({ r: Row, o: Schema.optional(Row) })],
]

const values: ReadonlyArray<unknown> = [
  null,
  1,
  undefined,
  { k: null, u: null, n: null, i: 1 },
  { k: 1, u: null, n: 2, i: null },
  [{ k: null, u: 1, n: null, i: 2 }],
  [null, 1],
  { r: { k: null, u: null, n: null, i: 1 }, o: null },
]

const previous: ReadonlyArray<readonly [string, unknown, boolean]> = [
  ['no previous', undefined, false],
  ['undefined', undefined, true],
  ['null', null, true],
  ['a none', Option.none(), true],
  ['a value', 7, true],
  ['a record', { k: 1, u: undefined, n: null, i: 3 }, true],
  ['a list', [{ k: 1, u: 2, n: 3, i: 4 }], true],
]

/** What the plan gives, as `Path.set` shows it: a refusal as a throw, a left-out key by name. */
const outcome = (held: unknown): unknown =>
  held === leftOut ? 'left out' : isRefusal(held) ? 'refused' : held

/** What `write` stores at `v`, as the plan's outcome reads: a throw as a refusal, `v` gone as left out. */
const stored = (write: () => Readonly<Record<string, unknown>>): unknown => {
  try {
    const after = write()
    return Object.hasOwn(after, 'v') ? after['v'] : 'left out'
  } catch {
    return 'refused'
  }
}

/**
 * What `Path.set` stores at `v` of a record holding `prior` there, and what the
 * writer's plan of that place gives. With no previous value `v` is an optional
 * key, as a place whose key is missing is one.
 */
const both = (schema: Schema.Top, value: unknown, prior: unknown, hasPrior: boolean) => {
  const Holder = hasPrior
    ? Schema.Struct({ v: schema })
    : Schema.Struct({ v: Schema.optionalKey(schema) })
  const plan = writePlanOf(Holder.ast, ['v'])
  return {
    set: hasPrior
      ? stored(() => Path.set(Path.from(Schema.Struct({ v: schema })).v, { v: prior }, value))
      : stored(() =>
          Path.set(Path.from(Schema.Struct({ v: Schema.optionalKey(schema) })).v, {}, value),
        ),
    planned: outcome(
      Option.isSome(plan)
        ? plan.value.writeHolds.hold(value, hasPrior ? heldBefore(prior) : KeyLeftOut)
        : value,
    ),
  }
}

describe('#792: one decision for what a write of null stores', () => {
  it.each(schemas)('Path.set and the writer`s plan agree, %s', (_, schema) => {
    let compared = 0
    for (const value of values)
      for (const [, prior, hasPrior] of previous) {
        const { set, planned } = both(schema, value, prior, hasPrior)
        expect(set, `${JSON.stringify(value)} over ${String(prior)}`).toStrictEqual(planned)
        compared++
      }
    expect(compared).toBe(values.length * previous.length)
  })

  it('stores a null as each place holds absence, in the plan', () => {
    const plan = writePlanOf(Row.ast, [])
    const hold = (value: unknown) =>
      Option.getOrThrow(
        Option.map(plan, each => each.writeHolds.hold(value, heldBefore(undefined))),
      )
    expect(hold({ k: null, u: null, n: null, i: 1 })).toStrictEqual({ u: undefined, n: null, i: 1 })
    expect(outcome(hold({ u: 1, n: 2, i: null }))).toEqual('refused')
  })
})
