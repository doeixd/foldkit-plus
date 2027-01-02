/** The evaluators' part of the read-forms sweep (`support/readFormsSweep.ts`). */
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import { UNDECLARED_OPTION } from '../src/portable.js'
import { sweepReadForms } from './support/readFormsSweep.js'

sweepReadForms('evaluators')

// The sweep's reference and its prepared reader share the last step of a path.
it.each([
  { held: Option.none<number>(), value: null },
  { held: Option.some(2), value: 2 },
])('only opens $held at an Option or a schema-free leaf', ({ held, value }) => {
  const env = { p: { a: held } }
  const declared = Path.forSchema(
    Schema.Struct({ p: Schema.Struct({ a: Schema.Option(Schema.Int) }) }),
  )
  const unknown = Path.forSchema(Schema.Struct({ p: Schema.Struct({ a: Schema.Unknown }) }))
  expect(Expr.evalResult(declared.p.a, env)).toEqual(Result.succeed(value))
  expect(Expr.evalResult(Path.of<typeof env>().p.a, env)).toEqual(Result.succeed(value))
  expect(Expr.evalResult(unknown.p.a, env)).toMatchObject({
    failure: { reason: 'unsupported', at: 'path', detail: UNDECLARED_OPTION },
  })
})
