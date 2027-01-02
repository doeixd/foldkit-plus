import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { checkOf } from '../src/checkOf.js'
import { holdKeyed, isTable } from '../src/lowered.js'
import { heldBefore } from '../src/placeBefore.js'
import { portableCheck } from '../src/valueCheck.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const Loc = Schema.Struct({ id: Schema.Int })

it('takes the prior absence from the stored key after a reorder and closing nested fields', () => {
  const Row = Schema.Struct({ loc: Loc, note: Schema.optionalKey(Schema.NullOr(Schema.String)) })
  const Rows = Arr.keyed(
    Row,
    Key.by(r => r.loc),
  )
  const State = Schema.Struct({ rows: Rows })
  const prior = { rows: Keyed.make(Rows, [{ loc: { id: 1 } }, { loc: { id: 2 }, note: null }]) }
  const rows = [2, 1, 3].map(id => ({ loc: { id, extra: 2 }, note: null }))
  const expected = [
    { loc: { id: 2 }, note: null },
    { loc: { id: 1 } },
    { loc: { id: 3 }, note: null },
  ]
  const step = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.rows, rows)],
  })
  expect(Path.set(Path.forSchema(State).rows, prior, rows).rows.toArray()).toStrictEqual(expected)
  const reference = Result.getOrThrow(Transition.step(step, prior, {}))
  expect(reference.state.rows.toArray()).toStrictEqual(expected)
  const compiled = Compile.transition(step)(prior, {})
  if (!compiled.ok) throw Error('expected a compiled write')
  expect(compiled.state.rows.toArray()).toStrictEqual(expected)

  // Compiling a literal can close its fields before the page writer sees them.
  const written = holdKeyed(
    rows,
    {
      _tag: 'Keyed',
      field: {
        selector: { field: 'loc' },
        admission: Option.getOrThrow(portableCheck(checkOf(Loc))),
      },
      row: {
        _tag: 'Fields',
        fields: [
          ['loc', { _tag: 'Fields', fields: [], known: ['id'], closed: true }],
          ['note', { _tag: 'Absence', write: 'null', forms: ['omitted', 'null'] }],
        ],
      },
    },
    prior.rows,
  )
  if (!isTable(written)) throw Error('expected a keyed write')
  expect(written.toArray()).toStrictEqual(expected)
})

it('does not invoke a later key accessor before refusing an earlier field', () => {
  // loc is declared and supplied first. Placement must still refuse body first.
  const Row = Schema.Struct({ loc: Loc, body: Schema.String })
  const Rows = Arr.keyed(
    Row,
    Key.by(r => r.loc),
  )
  const prior = Keyed.make(Rows, [{ loc: { id: 1 }, body: 'old' }])
  const plan = Option.getOrThrow(writePlanOf(Rows.ast, [])).writeHolds
  const loc = {
    get id() {
      throw Error('read out of order')
    },
  }
  expect(plan.hold([{ loc, body: null }], heldBefore(prior))).toMatchObject({
    at: 'write',
    reason: 'ill-typed',
  })
})
