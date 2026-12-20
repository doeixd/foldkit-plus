/**
 * A path node built by hand takes its read forms from the makers (#896): the
 * forms `readForms` gives are the ones `Path.make` writes, and
 * `joinedReadForms` gives the ones `Path.compose` writes, over Schemas whose
 * end is read as an `Option`, as a value an `Option` could be, and exactly.
 *
 * Mutations: `pnpm mutate packages/metakit/test/read-forms-makers.mutations.ts`.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import { joinedReadForms, readForms } from '@doeixd/metakit/build'

const ends = [
  ['an Option', Schema.Option(Schema.Number)],
  ['a record an Option could be', Schema.Struct({ value: Schema.optionalKey(Schema.Number) })],
  ['a number', Schema.Number],
] as const

describe('the read forms of a path node built by hand (#896)', () => {
  it.each(ends)('readForms over %s is what Path.make writes', (_, schema) => {
    const segments = ['a', 'b']
    const ast = Option.some(schema.ast)
    expect(readForms(segments, ast).forms).toEqual(Path.make(segments, ast).node.forms)
  })

  it('readForms with no Schema carries none, which reads as storage', () => {
    expect(readForms(['a'], Option.none())).toEqual({})
    expect(Path.make(['a']).node.forms).toBeUndefined()
  })

  it.each(ends)('joinedReadForms under %s is what Path.compose writes', (_, schema) => {
    const Outer = Schema.Struct({ place: Schema.Option(Schema.Struct({ x: schema })) })
    const outer = Path.make<unknown, unknown>(['place'], Option.some(Outer.fields.place.ast))
    const inner = Path.make<unknown, unknown>(['x'], Option.some(schema.ast))
    const composed = Path.compose(outer, inner)
    expect(joinedReadForms(outer.node, ['x'], Option.some(schema.ast)).forms).toEqual(
      composed.node.forms,
    )
  })
})
