/**
 * #916: at a union of an `Option` and members that hold none (or of several
 * `Option`s), a written value is read the same whether it is stored inside
 * the `Option` or as it is, so neither its form nor the previous value's
 * decides; the member that admits it does (`absenceWrite.storedInside`,
 * `docs/semantics.md`, "Reading what was written"). Held here in the writer's
 * plan and in every door that writes: a step, `Path.set` and `Rec.make`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Path, Rec, Transition } from '@doeixd/metakit'
import { heldBefore } from '../src/placeBefore.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const Beside = Schema.Union([Schema.Option(Schema.Int), Schema.String])
const Twin = Schema.Union([Schema.Option(Schema.Int), Schema.Option(Schema.String)])
const Same = Schema.Union([Schema.Option(Schema.String), Schema.String])
const State = Schema.Struct({ a: Beside })
const starts: ReadonlyArray<typeof Beside.Type> = [Option.none(), Option.some(3), 'y']

// [union, value written, the place before, what it stores]
const cases: ReadonlyArray<readonly [string, Schema.Top, unknown, unknown, unknown]> = [
  ...starts.map(start => ['beside', Beside, 'x', start, 'x'] as const),
  ...starts.map(start => ['beside', Beside, 1, start, Option.some(1)] as const),
  ['two Options', Twin, 'x', Option.some(3), Option.some('x')],
  ['two Options', Twin, 1, Option.none(), Option.some(1)],
  // Both members admit it: the form the place holds now, so writing back what was read keeps it.
  ['both admit', Same, 'z', Option.some('y'), Option.some('z')],
  ['both admit', Same, 'z', Option.none(), Option.some('z')],
  ['both admit', Same, 'z', 'y', 'z'],
]

describe('#916: a union holding an Option beside other members stores a value in the member that admits it', () => {
  it.each(cases)('%s, case %#', (_, union, value, start, stored) => {
    const plan = Option.getOrThrow(writePlanOf(union.ast, []))
    const a = Path.forSchema(Schema.Struct({ a: union })).a
    expect(Path.set(a, { a: start }, value)).toStrictEqual({ a: stored })
    expect(plan.writeHolds.hold(value, heldBefore(start))).toStrictEqual(stored)
    expect(Schema.is(union)(stored)).toBe(true)
  })

  it('a step stores it so, from every start, and the state stays in its Schema', () => {
    const copy = Transition.make({
      state: State,
      input: Schema.Struct({ v: Beside }),
      apply: ({ state, input }) => [Transition.set(state.a, input.v)],
    })
    const stepped = (start: typeof Beside.Type, v: typeof Beside.Type) =>
      Result.map(Transition.step(copy, { a: start }, { v }), next => next.state.a)
    for (const start of starts) {
      expect(stepped(start, 'x')).toStrictEqual(Result.succeed('x'))
      expect(stepped(start, Option.some(1))).toStrictEqual(Result.succeed(Option.some(1)))
    }
  })

  it('Path.set stores it so, and Rec.make gives the value a term reads', () => {
    const a = Path.forSchema(State).a
    expect(Path.set(a, { a: 'y' }, 4)).toStrictEqual({ a: Option.some(4) })
    expect(Path.set(a, { a: Option.none() }, 'x')).toStrictEqual({ a: 'x' })
    expect(Expr.evalResult(Rec.make(State, { a: 1 }), {})).toStrictEqual(Result.succeed({ a: 1 }))
  })
})
