/**
 * W12 item 67, #792: what a write of `null` stores is one decision
 * (`absenceShape.heldAbsence`), taken by both write interpreters: the light
 * `holdOptionAst`, which a page that holds no keyed list or set keeps, and the
 * hold plan's `Absence` step, which every plan-driven write runs (`rec.make`,
 * a step's write, `Arr.with`, `Path.set` on a keyed or set Schema). The two
 * are held to one answer here over Schemas of every absence form, at every
 * depth, with and without a previous value.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { holdOptionAst, leftOut } from '../src/absenceShape.js'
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

/** What a write gives, as both are compared: a refusal by its reason, a left-out key by name. */
const outcome = (held: unknown): unknown =>
  held === leftOut ? 'left out' : isRefusal(held) ? { refused: held.reason } : held

describe('#792: one decision for what a write of null stores', () => {
  it.each(schemas)('the light write and the hold plan agree, %s', (_, schema) => {
    const ast: SchemaAST.AST = schema.ast
    const plan = writePlanOf(ast, [])
    let compared = 0
    for (const value of values)
      for (const [, prior, hasPrior] of previous) {
        const light = outcome(holdOptionAst(value, ast, prior, hasPrior))
        const planned = outcome(
          Option.isSome(plan)
            ? plan.value.writeHolds.hold(value, prior, undefined, !hasPrior)
            : value,
        )
        expect(planned, `${JSON.stringify(value)} over ${String(prior)}`).toStrictEqual(light)
        compared++
      }
    expect(compared).toBe(values.length * previous.length)
  })

  it('stores a null as each place holds absence, in the plan', () => {
    const plan = writePlanOf(Row.ast, [])
    const hold = (value: unknown) =>
      Option.getOrThrow(
        Option.map(plan, each => each.writeHolds.hold(value, undefined, undefined, false)),
      )
    expect(hold({ k: null, u: null, n: null, i: 1 })).toStrictEqual({ u: undefined, n: null, i: 1 })
    expect(outcome(hold({ u: 1, n: 2, i: null }))).toEqual({ refused: 'ill-typed' })
  })
})
