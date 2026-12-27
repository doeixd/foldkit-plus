/**
 * `Path.get` on a path of a Schema gives what evaluation gives of that path,
 * at every kind of place and of the parts inside it: the same value to every
 * depth, a throw where evaluation refuses, and none where the place is missing,
 * which evaluation reads as null.
 */
import { Option, Result, Schema } from 'effect'
import { inspect } from 'node:util'
import { expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import { places } from './support/placeAnswers.js'

const text = (value: unknown): string => inspect(value, { depth: 12, breakLength: Infinity })

const parts: Readonly<Record<string, ReadonlyArray<string>>> = {
  itself: ['at'],
  'its v': ['at', 'v'],
  'its w': ['at', 'w'],
  'its v.v': ['at', 'v', 'v'],
}

/** The path of a Schema at `segments`, or none where it declares no such place. */
const pathOf = (schema: Schema.Top, segments: ReadonlyArray<string>) =>
  Result.getSuccess(
    Result.try(() => {
      let at: Path.Path<{ readonly at: unknown }, unknown> = Path.from(
        Schema.Struct({ at: schema }),
      )
      for (const segment of segments) at = Path.at(at, segment)
      return at
    }),
  )

it('gives what evaluation gives, of every kind of place and its parts', () => {
  const apart: Array<string> = []
  const compared = { given: 0, missing: 0, refused: 0 }
  for (const [kind, { schema, values }] of Object.entries(places))
    for (const [part, segments] of Object.entries(parts)) {
      const path = pathOf(schema, segments)
      if (Option.isNone(path)) continue
      for (const value of values) {
        const env = { at: value }
        const evaluated = Expr.evalResult(path.value, env)
        const got = Result.try(() => Path.get(path.value, env))
        const name = `${part} of ${kind}, of ${text(value)}`
        if (Result.isFailure(evaluated)) {
          compared.refused++
          if (Result.isSuccess(got)) apart.push(`${name}: refused, and got ${text(got.success)}`)
        } else if (Result.isFailure(got)) {
          apart.push(`${name}: ${text(evaluated.success)}, and ${String(got.failure)}`)
        } else if (Option.isNone(got.success)) {
          compared.missing++
          if (evaluated.success !== null)
            apart.push(`${name}: ${text(evaluated.success)}, and got none`)
        } else {
          compared.given++
          if (text(got.success.value) !== text(evaluated.success))
            apart.push(`${name}: ${text(evaluated.success)}, and got ${text(got.success.value)}`)
        }
      }
    }
  expect(apart).toEqual([])
  expect(compared.given).toBeGreaterThan(100)
  expect(compared.missing).toBeGreaterThan(5)
  expect(compared.refused).toBeGreaterThan(5)
})

it('reads what is stored at a path made of segments alone', () => {
  const held = { v: Option.some(-0) }
  const env = { at: held }
  expect(Option.getOrThrow(Path.get(Path.make<typeof env, unknown>(['at']), env))).toBe(held)
})
