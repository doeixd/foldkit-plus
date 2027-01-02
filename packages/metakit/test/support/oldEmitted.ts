/** One arm each: what a step emits, and the state it reads it from. Each writes `n` alone, so only the emitted record can part two logs. */
import { Option, Redacted, Schema } from 'effect'
import { Sets, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Row = Schema.Struct({ id: Schema.Int, note: Schema.Option(Schema.Int) })
const Held = Schema.Struct({ tags: Sets.of(Schema.String), a: Schema.Int })
const Spare = Schema.Struct({ a: Schema.Int, spare: Schema.optionalKey(Schema.Int) })
const Loose = Schema.Struct({ a: Schema.Int, spare: Schema.optional(Schema.Int) })
const Flat = Schema.Struct({ a: Schema.Int, b: Schema.NullOr(Schema.String) })

export const State = Schema.Struct({
  n: Schema.Int,
  note: Schema.Option(Schema.Int),
  none: Schema.Option(Schema.Int),
  tags: Sets.of(Schema.String),
  row: Row,
  empty: Row,
  list: Schema.Array(Row),
  held: Held,
  spare: Spare,
  spareSet: Spare,
  loose: Loose,
  flat: Flat,
  zero: Schema.Struct({ z: Schema.Number }),
})
const some = { id: 1, note: Option.some(5) }
const none = { id: 2, note: Option.none<number>() }
export const state: typeof State.Type = {
  n: 0,
  note: Option.some(5),
  none: Option.none(),
  tags: new Set(['b', 'a']),
  row: some,
  empty: none,
  list: [some, none],
  held: { tags: new Set(['b', 'a']), a: 1 },
  spare: { a: 1 },
  spareSet: { a: 1, spare: 2 },
  loose: { a: 1, spare: undefined },
  flat: { a: 1, b: null },
  zero: { z: -0 },
}
const of = (field: keyof typeof state) =>
  Machine.make({
    state: State,
    transitions: {
      Go: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state: s }) => [Transition.set(s.n, 1)],
        emits: ({ state: s }) => [Transition.emit('Told', { out: s[field] })],
      }),
    },
  })

export const cases = {
  'a number': () => of('n'),
  'an Option, some': () => of('note'),
  'an Option, none': () => of('none'),
  'a set': () => of('tags'),
  'a record of plain fields': () => of('flat'),
  'a record holding a some': () => of('row'),
  'a record holding a none': () => of('empty'),
  'a list of such records': () => of('list'),
  'a record holding a set': () => of('held'),
  'a record, its optional key left out': () => of('spare'),
  'a record, its optional key held': () => of('spareSet'),
  'a record, its optional field held undefined': () => of('loose'),
  'a record holding -0': () => of('zero'),
}
