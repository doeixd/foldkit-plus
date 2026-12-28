import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Rec, Transition } from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'
import { covers } from '../src/abstract/domain.js'
import { expectedLogical, oracleEqual, Place } from './support/logicalOracle.js'

const Flag = Schema.Struct({ flag: Schema.Boolean })
const Plain = Schema.TaggedStruct('Some', { value: Schema.Int })
const Other = Schema.TaggedStruct('Other', { value: Schema.Int })
const Wrapped = Schema.Option(Schema.Int)
const Box = Schema.Union([Schema.Struct({ a: Wrapped }), Schema.Struct({ a: Plain })])
const Indexed = Schema.Struct({
  items: Schema.Array(Schema.Union([Wrapped, Plain])),
  at: Schema.Int,
})
const Disjoint = Schema.Struct({ a: Schema.Union([Wrapped, Other]), n: Schema.Int })

const wrapped = Place.option(Place.scalar())
const member = (tag: string) =>
  Place.struct({ _tag: { place: Place.literal(tag) }, value: { place: Place.scalar() } })
const either = (tag: string) =>
  Place.union([
    { admits: Option.isOption, place: wrapped },
    { admits: value => !Option.isOption(value), place: member(tag) },
  ])
const disjoint = Place.struct({ a: { place: either('Other') }, n: { place: Place.scalar() } })

const pair = <S extends Schema.Top>(
  example: { readonly label: string; readonly equal: boolean },
  schema: S,
  place: Place,
  left: NoInfer<S['Type']>,
  right: NoInfer<S['Type']>,
  build: <E>(input: Path.PathAccessor<E, S['Type']>) => Expr.Expr<E, boolean>,
) =>
  Effect.gen(function* () {
    const admitted = Schema.is(schema)
    const covered = covers(schema)
    const both = Expr.in({ left: schema, right: schema }, ({ left, right }) => Eq.is(left, right))
    const eq = () => Expr.evaluate(both, { left, right })
    const term = Expr.in({ input: schema }, ({ input }) => build(input))
    const prepared = yield* Interpreter.prepare(term)
    const residual = Expr.residualize(term, {})
    const step = Transition.make({
      state: Flag,
      input: schema,
      apply: ({ state, input }) => [Transition.set(state.flag, build(input))],
      emits: ({ input }) => [Transition.emit('Seen', { flag: build(input) })],
    })
    const project = (input: S['Type']) => {
      const logical = expectedLogical(input, place)
      if (!logical.ok) throw new Error(example.label + ': ' + logical.reason)
      return logical.value
    }
    const run = (input: S['Type']) => {
      const { state, emitted } = Result.getOrThrow(Transition.step(step, { flag: false }, input))
      return {
        admitted: admitted(input),
        covered: covered(input),
        eval: Expr.evaluate(term, { input }),
        prepared: prepared.evaluateSync({ input }),
        residual: Expr.evaluate(residual, { input }),
        state,
        emitted,
      }
    }
    return {
      ...example,
      eq,
      oracle: oracleEqual(project(left), project(right)),
      first: () => run(left),
      second: () => run(right),
    }
  })

const substitutions = (n: number) => {
  const held = Option.some(n)
  const other = Other.make({ value: n })
  return Effect.all([
    pair(
      { label: 'disjoint equal key order', equal: true },
      Disjoint,
      disjoint,
      { a: held, n },
      { n, a: held },
      p =>
        Eq.is(
          Rec.get(p, x => x.a),
          p.n,
        ),
    ),
    pair(
      { label: 'disjoint unequal tag', equal: false },
      Disjoint,
      disjoint,
      { a: held, n },
      { a: other, n },
      p =>
        Eq.is(
          Rec.get(p, x => x.a),
          p.n,
        ),
    ),
  ])
}

// A page holds an Option as a plain record, so where a place may hold an Option or a record like
// one no reader can say which a value is.
it('refuses to read a place that may hold an Option or a record tagged as one', () => {
  const alike = <S extends Schema.Top>(
    schema: S,
    left: NoInfer<S['Type']>,
    right: NoInfer<S['Type']>,
  ) =>
    Expr.evalResult(
      Expr.in({ left: schema, right: schema }, ({ left, right }) => Eq.is(left, right)),
      { left, right },
    )
  const refused = Result.fail(
    expect.objectContaining({
      reason: 'unsupported',
      detail: 'a union mixing Option with a struct tagged Some or None',
    }),
  )
  const both = [Option.some(1), Plain.make({ value: 1 })] as const
  for (const a of both)
    expect(alike(Indexed, { items: [a], at: 0 }, { items: [a], at: 0 })).toEqual(refused)
  // Two records of one field each: evaluation tells which record it holds, and a path to the field cannot.
  expect(alike(Box, { a: both[0] }, { a: both[1] })).toEqual(Result.succeed(false))
  expect(() => Path.from(Box).a).toThrow('mixing Option')
})

for (const n of [-1, 0, 1, 7]) {
  const rows = await Effect.runPromise(substitutions(n))
  for (const row of rows) {
    describe(row.label + ' at ' + n, () => {
      it('projects each admitted value consistently through a term and a whole step', () => {
        const { first, second, oracle } = row
        expect(oracle).toBe(row.equal)
        for (const [answer, flag] of [
          [first(), true],
          [second(), oracle],
        ] as const) {
          expect(answer.admitted).toBe(true)
          expect(answer.covered).toBe(true)
          expect(answer.eval).toBe(flag)
          expect(answer.prepared).toBe(flag)
          expect(answer.residual).toBe(flag)
          expect(answer.state).toStrictEqual({ flag })
          expect(answer.emitted).toStrictEqual([{ _tag: 'Seen', flag }])
        }
      })

      it('compares the whole input by its declared logical value', () => {
        expect(row.eq()).toBe(row.oracle)
      })
    })
  }
}
