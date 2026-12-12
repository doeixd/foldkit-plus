import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Transition, Verdict } from '../src/index.js'
import { isIntCheck } from '../src/intCheck.js'
import * as Operation from '../src/operation.js'
import { describeSchema } from '../src/operationSchema.js'
import * as Prove from '../src/prove.js'

describe('schemaChecks readers', () => {
  it('Prove.transition returns Verdict.Unknown naming effect/schema/isPattern instead of throwing or answering True', async () => {
    const State = Schema.Struct({
      slug: Schema.String.check(Schema.isPattern(/^[a-z]+$/)),
    })
    const Input = Schema.Struct({ next: Schema.String })
    const tr = Transition.make({
      state: State,
      input: Input,
      when: () => Expr.lit(true),
      apply: ({ state, input }) => [Transition.set(state.slug, input.next)],
    })

    const verdict = await Effect.runPromise(Prove.transition(State, tr))
    expect(Verdict.isUnknown(verdict)).toBe(true)
    if (Verdict.isUnknown(verdict)) {
      expect(verdict.reason).toContain('effect/schema/isPattern')
    }
  })

  it('Operation.define with bounded Schema.Int checks works identically and describes checks cleanly', () => {
    const BoundedInt = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
    const clamp = Operation.define({
      id: 'readers.boundedAdd',
      version: 1,
      args: [BoundedInt, BoundedInt],
      returns: BoundedInt,
      nulls: 'strict',
      claims: {
        identity: { value: 0, side: 'both' },
        absorbing: { value: 100, result: 100, side: 'both' },
      },
    })
    expect(Operation.validate(clamp).descriptor.id).toBe('readers.boundedAdd')

    expect(() =>
      Operation.validate(
        Operation.define({
          id: 'readers.badAbs',
          version: 1,
          args: [BoundedInt, BoundedInt],
          returns: BoundedInt,
          nulls: 'strict',
          claims: {
            absorbing: { value: -1, result: -1, side: 'both' },
          },
        }),
      ),
    ).toThrow(
      '[metakit] Operation.define: the absorbing value of "readers.badAbs" is -1, which its first argument Schema does not admit (an integer, a value between 0 and 100).',
    )

    expect(describeSchema(Schema.Number.check(Schema.isGreaterThan(0)))).toBe('a value > 0')
    expect(describeSchema(Schema.Number.check(Schema.isGreaterThanOrEqualTo(1)))).toBe(
      'a value >= 1',
    )
    expect(describeSchema(Schema.Number.check(Schema.isLessThan(10)))).toBe('a value < 10')
    expect(describeSchema(Schema.Number.check(Schema.isLessThanOrEqualTo(9)))).toBe('a value <= 9')
    expect(describeSchema(Schema.Finite)).toBe('a finite number')
  })

  it('isIntCheck recognizes isInt directly and inside FilterGroups', () => {
    const hasInt = (schema: Schema.Top): boolean => (schema.ast.checks ?? []).some(isIntCheck)
    expect(hasInt(Schema.Number.check(Schema.isInt()))).toBe(true)
    expect(hasInt(Schema.Number.check(Schema.isInt32()))).toBe(true)
    expect(hasInt(Schema.Int)).toBe(true)
    expect(hasInt(Schema.Finite)).toBe(false)
    expect(hasInt(Schema.Number.check(Schema.isGreaterThan(0)))).toBe(false)
  })
})
