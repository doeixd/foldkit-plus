import { Bool, Expr, Num, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { Effect, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { drawBelow } from './support/keys.js'

it('evaluates twenty thousand conjuncts without exhausting the stack', () => {
  expect(Expr.evaluate(Expr.all(...Array.from({ length: 20_000 }, () => true)), {})).toBe(true)
})

it.each([
  { name: 'all', join: Expr.all },
  { name: 'any', join: Expr.any },
])('encodes and reads a 66-term $name', async ({ join }) => {
  const { allowed } = Path.forEnv({ allowed: Schema.Boolean })
  const expr = join(...Array.from({ length: 66 }, () => allowed))

  await Effect.runPromise(Artifact.encodeExpr(expr))
  expect(Expr.judge(expr, { allowed: true })).toEqual(Expr.judge(allowed, { allowed: true }))
  expect(Expr.evaluate(Expr.residualize(expr, {}), { allowed: false })).toBe(false)
})

it.each([
  { name: 'all', join: Expr.all, binary: Bool.and, identity: true },
  { name: 'any', join: Expr.any, binary: Bool.or, identity: false },
])('preserves left-deep $name values and the first refusal', ({ join, binary, identity }) => {
  const firstRefusal = Num.gt(Num.add(Number.MAX_SAFE_INTEGER, 1), 0)
  const secondRefusal = Num.gt(Num.mul(Number.MAX_SAFE_INTEGER, 2), 0)
  const operands: ReadonlyArray<Expr.Expr<unknown, boolean | null>> = [
    Expr.lit(true),
    Expr.lit(false),
    Expr.lit(null),
    firstRefusal,
    secondRefusal,
  ]
  const cases = [operands]
  const draw = drawBelow(1)
  for (let row = 0; row < 100; row++) {
    cases.push(
      // Mostly the identity: one refusing operand refuses the whole list, and two of the five refuse.
      Array.from({ length: row % 12 }, () =>
        draw(4) > 0 ? Expr.lit(identity) : operands[draw(operands.length)]!,
      ),
    )
  }

  expect(Expr.evaluate(join(), {})).toBe(identity)
  const first = Expr.evalResult(firstRefusal, {})
  expect(Result.isFailure(first)).toBe(true)
  expect(Expr.evalResult(join(firstRefusal, true, false, secondRefusal), {})).toEqual(first)
  const gave = { true: 0, false: 0, null: 0, refused: 0 }
  for (const terms of cases) {
    const [first, ...rest] = terms
    const leftDeep =
      first === undefined
        ? Expr.lit(identity)
        : rest.reduce((acc, term) => binary(acc, term), first)
    const balanced = join(...terms)
    const expected = Expr.evalResult(leftDeep, {})
    const kind = Result.match(expected, {
      onFailure: () => 'refused' as const,
      onSuccess: answer => (answer === null ? 'null' : answer ? 'true' : 'false'),
    })
    gave[kind]++
    expect(Expr.evalResult(balanced, {})).toEqual(expected)
    expect(Expr.evalResult(Expr.residualize(balanced, {}), {})).toEqual(expected)
    expect(Expr.judge(balanced, {})).toEqual(Expr.judge(leftDeep, {}))
  }
  // Each a little under what this seed draws.
  const least = { [String(identity)]: 34, [String(!identity)]: 11, null: 6, refused: 36 }
  for (const [kind, floor] of Object.entries(least))
    expect(Reflect.get(gave, kind), `${kind} of ${JSON.stringify(gave)}`).toBeGreaterThanOrEqual(
      floor,
    )
})
