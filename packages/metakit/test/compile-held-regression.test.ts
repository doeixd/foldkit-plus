import { Eq, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Migration from '@doeixd/metakit/migration'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const patchOf = (payload: typeof Schema.String | Schema.NullOr<typeof Schema.String>) => {
  const Row = Schema.Struct({
    id: Schema.String,
    note: Schema.optionalKey(Schema.Option(payload)),
  })
  return Transition.make({
    state: Schema.Struct({ rows: Schema.Array(Row) }),
    input: Schema.Struct({ note: Schema.NullOr(Schema.String) }),
    apply: ({ state, input }) => [
      Transition.patchWhere(
        state.rows,
        row => Eq.is(row.id, 'a'),
        () => ({ note: input.note }),
      ),
    ],
  })
}

it('a missing row field cannot disambiguate None and Some(null) for a patch', () => {
  const Patch = patchOf(Schema.NullOr(Schema.String))
  const state = { rows: [{ id: 'a' }] }
  const input = { note: null }
  const compiled = Compile.transition(Patch)
  const { why } = Result.getOrThrow(Result.flip(Transition.step(Patch, state, input)))
  if (why._tag !== 'Evaluation') throw new Error('expected an evaluation refusal')
  const { reason, at, detail } = why.refusal
  expect(reason).toBe('ill-typed')
  expect(at).toBe('write of null to "note"')
  expect(detail).toContain('"note": the place written is an Option')
  expect(compiled(state, input)).toMatchObject({
    ok: false,
    why: { _tag: 'Evaluation', refusal: { reason, at, detail } },
  })
})

it('a null patch preserves an ordinary omitted Option field', () => {
  const Patch = patchOf(Schema.String)
  const state = { rows: [{ id: 'a' }] }
  const input = { note: null }
  const compiled = Compile.transition(Patch)(state, input)
  expect(Result.getOrThrow(Transition.step(Patch, state, input)).state).toStrictEqual(state)
  expect(compiled.ok && compiled.state).toStrictEqual(state)
})

it('rewraps a carried record in an Effect Option when restoring a missing key', () => {
  const Row = Schema.Struct({ note: Schema.optionalKey(Schema.NullOr(Schema.String)) })
  const To = Schema.Struct({ row: Schema.Option(Row) })
  const migration = Migration.make({
    from: Row,
    to: To,
    transform: ({ from }) => Rec.make(To, { row: Rec.make(Row, { note: from.note }) }),
  })
  const reference = Result.getOrThrow(Migration.run(migration, {}))
  const compiled = Compile.migration(migration)({})
  expect(reference.row).toEqual(Option.some({}))
  expect(compiled.ok && Option.isOption(compiled.value.row)).toBe(true)
  expect(compiled.ok && compiled.value).toEqual(reference)
})
