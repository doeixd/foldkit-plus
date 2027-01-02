import { Effect, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Opt, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Graph from '@doeixd/metakit/graph'

const Box = Schema.Struct({ x: Schema.optionalKey(Schema.Int) })
const Env = Schema.Struct({ box: Box })
it('lowers a decoded nested read relative to the receiving state or slice', async () => {
  const term = Opt.isSome(Path.from(Env).box.x)
  const wire = JSON.parse(JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term))))
  const state = await Effect.runPromise(
    Artifact.decodeForSchema(wire, { result: Schema.Boolean, schema: Env }),
  )
  const slices = { box: Box }
  const sliced = await Effect.runPromise(
    Artifact.decodeExpr(wire, { result: Schema.Boolean, env: slices }),
  )
  expect(Graph.readsOf(state, Env).root).toBe('state')
  expect(Graph.readsOf(sliced, slices).root).toBe('env')
  for (const decoded of [state, sliced]) {
    const run = Compile.expr(decoded)
    for (const [env, answer] of [
      [{ box: { x: 0 } }, true],
      [{ box: {} }, false],
    ] as const) {
      expect(Expr.evaluate(term, env)).toBe(answer)
      expect(Expr.evaluate(decoded, env)).toBe(answer)
      expect(run(env)).toEqual({ ok: true, value: answer })
    }
  }
})
