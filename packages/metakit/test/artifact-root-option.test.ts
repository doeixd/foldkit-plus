import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'

const wrapped = Schema.Option(Schema.Int)
const some = Schema.TaggedStruct('Some', { value: Schema.Int })
const none = Schema.TaggedStruct('None', {})
const tagged = 'a union mixing Option with a struct tagged Some or None'
const open = 'a union mixing Option with Unknown or Any'

it.each([
  ['Some', some, tagged],
  ['None', none, tagged],
  ['Unknown', Schema.Unknown, open],
  ['Any', Schema.Any, open],
] as const)('refuses a root Option beside %s in either order', async (_, other, detail) => {
  for (const schema of [Schema.Union([wrapped, other]), Schema.Union([other, wrapped])]) {
    // No Schema-aware constructor can author this path. Give the receiver
    // the exact interface it would see from a wire producer.
    const read = await Effect.runPromise(Artifact.schemaInterface(schema))
    for (const claim of [
      { read, forms: ['option'] },
      { read: null, forms: ['storage'] },
    ]) {
      const wire = {
        codecVersion: Artifact.CODEC_VERSION,
        nodes: [{ _tag: 'Path', segments: [], ...claim }],
      }
      const error = await Effect.runPromise(
        Effect.flip(
          Artifact.decodeForSchema(JSON.parse(JSON.stringify(wire)), {
            schema,
            result: Schema.Unknown,
            allowUntypedReads: true,
          }),
        ),
      )
      expect(error).toMatchObject({
        _tag: 'ArtifactDecodeError',
        phase: 'scope',
        path: '$',
        detail,
      })
    }
  }
})

it('opens a declared root Option and preserves a plain root Some', async () => {
  const optionWire = await Effect.runPromise(Artifact.encodeExpr(Path.forSchema(wrapped)))
  const opened = await Effect.runPromise(
    Artifact.decodeForSchema(optionWire, { schema: wrapped, result: Schema.NullOr(Schema.Int) }),
  )
  expect(Expr.evaluate(opened, Option.some(7))).toBe(7)
  expect(Expr.evaluate(opened, Option.none())).toBeNull()

  const plainWire = await Effect.runPromise(Artifact.encodeExpr(Path.forSchema(some)))
  const plain = await Effect.runPromise(
    Artifact.decodeForSchema(plainWire, { schema: some, result: some }),
  )
  const record = some.make({ value: 7 })
  expect(Expr.evaluate(plain, record)).toStrictEqual({ _tag: 'Some', value: 7 })
})

it('decodeExpr resolves the whole environment before selecting a slice', async () => {
  const env = { n: Schema.Int }
  const result = Schema.Struct(env)
  const wire = await Effect.runPromise(Artifact.encodeExpr(Path.forSchema(result)))
  const root = await Effect.runPromise(Artifact.decodeExpr(wire, { env, result }))
  expect(Expr.evaluate(root, { n: 5 })).toStrictEqual({ n: 5 })
})
