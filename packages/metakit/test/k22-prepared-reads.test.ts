/**
 * The prepared interpreter reads a path and formats a refusal as evaluation
 * does (#676): W1's K11 (a `-0` read reads as `0`) and K13 (an `unmatched`
 * refusal formats a subject no JSON writes) had reached evaluation only.
 */
import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Node, Path } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'

const prepare = <E, A>(expr: Expr.Expr<E, A>) => Effect.runPromise(Interpreter.prepare(expr))

it('reads a -0 from the environment as 0, as evaluation does', async () => {
  const { x } = Path.forSchema(Schema.Struct({ x: Schema.Finite }))
  const prepared = await prepare(x)
  expect(Object.is(Expr.evaluate(x, { x: -0 }), 0)).toBe(true)
  expect(Object.is(prepared.evaluateSync({ x: -0 }), 0)).toBe(true)
})

it('refuses a Match over a BigInt subject as unmatched instead of throwing', async () => {
  const { x } = Path.forSchema(Schema.Struct({ x: Schema.Unknown }))
  const match = Expr.fromNode(
    Node.Match({
      on: Path.nodeOf(x),
      cases: [['yes', Path.nodeOf(Expr.lit(true))]],
      otherwise: Option.none(),
    }),
  )
  const prepared = await prepare(match)
  expect(prepared.evaluateSync({ x: 2n })).toMatchObject({ reason: 'unmatched', at: 'match' })
})
