/**
 * A migration gives back the form of absence its source held (#932). A row's
 * null, none, left-out key and held undefined are read as the same null, so a
 * migration that carries a field could store another of them and change data
 * nobody asked it to. The table is generated: every field that admits an
 * absence as the source, every one as the target, each form held, and each way
 * a term carries a place. The oracle is `docs/semantics.md`, "No value": the
 * form held where the target admits it, else the first form it admits.
 * `pnpm mutate packages/metakit/test/migration-carried-forms.mutations.ts`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Expr, Opt, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import {
  fields,
  formOf,
  order,
  rowIn,
  rowSchema as freshRowSchema,
  type Field,
  type Form,
} from './support/absenceFields.js'
import { toHeldOptions } from './support/smallAgreement.js'

/** Each field's one row Schema: a chain's hops must meet at the same one. */
const rowSchemas = new Map(fields.map(field => [field, freshRowSchema(field)]))
const rowSchema = (field: Field) => rowSchemas.get(field)!

/** What the document says a target stores of a carried absence. */
const keeps = (to: Field, held: Form): Form =>
  to.admits.includes(held) ? held : order.find(form => to.admits.includes(form))!

interface Case {
  readonly from: Field
  readonly to: Field
  readonly held: Form
}
/** A field that declares all four forms, and which `Compile` takes. */
const declaresEvery = fields.find(
  ({ admits, label, takesItself }) =>
    !takesItself && admits.length === order.length && !label.includes('Union('),
)
/**
 * Which fields are crossed. Those that declare their absences: each with each.
 * One whose own Schema takes an absence (`Unknown`, `Json`): with itself, and,
 * once as the source and once as the target, with the field that declares all
 * four forms. So every way to carry a place meets every such field at both
 * ends, and as the target with each form held. All pairs would be nine times
 * as many.
 */
const isCrossed = (from: Field, to: Field) =>
  (!from.takesItself && !to.takesItself) ||
  from === to ||
  from === declaresEvery ||
  to === declaresEvery
const cases: ReadonlyArray<Case> = fields.flatMap(from =>
  fields
    .filter(to => isCrossed(from, to))
    .flatMap(to => from.admits.map(held => ({ from, to, held }))),
)
/** The cases `Compile` takes: no union of an `Option` and another member, and no check without a plain form. */
const plain = cases.filter(({ from, to }) =>
  [from, to].every(({ label, unprinted }) => !unprinted && !label.includes('Union(')),
)

const wrong = (
  asked: ReadonlyArray<Case>,
  answer: (each: Case) => unknown,
): ReadonlyArray<string> =>
  asked.flatMap(each => {
    const got = answer(each)
    const form = typeof got === 'string' ? got : formOf(got)
    const right = keeps(each.to, each.held)
    return form === right
      ? []
      : [`${each.from.label} -> ${each.to.label}, ${each.held}: ${form}, not ${right}`]
  })

/** What a migration gave of its row, or its refusal by name. */
const given = <A, E extends { readonly message: string }>(
  ran: Result.Result<A, E>,
  rowOf: (value: A) => unknown,
): unknown =>
  Result.match(ran, { onFailure: ({ message }) => `refused: ${message}`, onSuccess: rowOf })

/**
 * What `Migration.run` gave of the row, where the function `Compile` made of
 * it gives the same form. `Compile` declines, by name, a target that holds a
 * union of an `Option` and another member, and a check without a plain form.
 */
const agreed = <A, B, E extends { readonly message: string }>(
  { from, to }: { readonly from: Field; readonly to: Field },
  ran: Result.Result<A, E>,
  compile: () => Compile.MigrationStepOutcome<B>,
  rowOf: (after: A | Compile.Held<B>) => unknown,
): unknown => {
  const row = given(ran, rowOf)
  if (from.unprinted || to.unprinted || to.label.includes('Union(')) {
    expect(compile).toThrow(LowerUnsupportedError)
    return row
  }
  const compiled = compile()
  const paged = compiled.ok ? rowOf(compiled.value) : `refused: ${JSON.stringify(compiled.why)}`
  const [one, other] = [row, paged].map(each => (typeof each === 'string' ? each : formOf(each)))
  return one === other ? row : `run: ${one}, compiled: ${other}`
}

const rowTo = (from: Field, to: Field) => {
  const From = rowSchema(from)
  const To = rowSchema(to)
  return Migration.make({
    from: From,
    to: To,
    transform: ({ from: row }) => Rec.make(To, { id: row.id, a: row.a }),
  })
}
const inRecord = (field: Field) => Schema.Struct({ on: Schema.Boolean, r: rowSchema(field) })

const recordTo = (from: Field, to: Field) => {
  const To = inRecord(to)
  const Row = rowSchema(to)
  return Migration.make({
    from: inRecord(from),
    to: To,
    transform: ({ from: state }) =>
      Rec.make(To, { on: state.on, r: Rec.make(Row, { id: state.r.id, a: state.r.a }) }),
  })
}

/** A carry refuses a target field whose key may be left out and which declares a null, and says to use `Rec.make`. */
const carries = (to: Field) => !(to.admits.includes('left out') && to.label.includes('NullOr('))

/** Each way a term carries the row's field, from a source row to the target's. */
const ways: Readonly<Record<string, (each: Case) => unknown>> = {
  'Rec.make': ({ from, to, held }) =>
    agreed(
      { from, to },
      Migration.run(rowTo(from, to), rowIn[held]),
      () => Compile.migration(rowTo(from, to))(rowIn[held]),
      row => row,
    ),
  'Migration.carry': ({ from, to, held }) => {
    if (!carries(to)) return keeps(to, held)
    const To = rowSchema(to)
    const migration = Migration.make({
      from: rowSchema(from),
      to: To,
      transform: ({ from: row }) => Migration.carry(row, To, {}),
    })
    return agreed(
      { from, to },
      Migration.run(migration, rowIn[held]),
      () => Compile.migration(migration)(rowIn[held]),
      row => row,
    )
  },
  'a record in a record': ({ from, to, held }) =>
    agreed(
      { from, to },
      Migration.run(recordTo(from, to), { on: true, r: rowIn[held] }),
      () => Compile.migration(recordTo(from, to))({ on: true, r: rowIn[held] }),
      state => state.r,
    ),
  'a record an Option holds': ({ from, to, held }) => {
    const To = Schema.Struct({ r: Schema.Option(rowSchema(to)) })
    const Row = rowSchema(to)
    const migration = Migration.make({
      from: Schema.Struct({ r: Schema.Option(rowSchema(from)) }),
      to: To,
      transform: ({ from: state }) =>
        Rec.make(To, { r: Rec.make(Row, { id: Opt.getOrElse(state.r.id, ''), a: state.r.a }) }),
    })
    const state = { r: Option.some(rowIn[held]) }
    return agreed(
      { from, to },
      Migration.run(migration, state),
      () => Compile.migration(migration)(state),
      ({ r }) => (Option.isOption(r) ? Option.getOrNull(r) : 'a plain Option'),
    )
  },
  'under a condition': ({ from, to, held }) => {
    const To = inRecord(to)
    const Row = rowSchema(to)
    const migration = Migration.make({
      from: inRecord(from),
      to: To,
      transform: ({ from: state }) =>
        Rec.make(To, {
          on: state.on,
          r: Expr.when(state.on, {
            then: Rec.make(Row, {
              id: state.r.id,
              a: Expr.when(state.on, { then: state.r.a, else: null }),
            }),
            else: Rec.make(Row, { id: 'other', a: null }),
          }),
        }),
    })
    return agreed(
      { from, to },
      Migration.run(migration, { on: true, r: rowIn[held] }),
      () => Compile.migration(migration)({ on: true, r: rowIn[held] }),
      state => state.r,
    )
  },
  'a position of a tuple': ({ from, to, held }) => {
    const To = Schema.Struct({ pair: Schema.Tuple([Schema.Boolean, rowSchema(to)]) })
    const Row = rowSchema(to)
    const migration = Migration.make({
      from: inRecord(from),
      to: To,
      transform: ({ from: state }) =>
        Rec.make(To, {
          pair: Arr.make(Schema.Tuple([Schema.Boolean, Row]), [
            state.on,
            Rec.make(Row, { id: state.r.id, a: state.r.a }),
          ]),
        }),
    })
    const state = { on: true, r: rowIn[held] }
    return agreed(
      { from, to },
      Migration.run(migration, state),
      () => Compile.migration(migration)(state),
      ({ pair }) => pair[1],
    )
  },
  'a row of a keyed list built': ({ from, to, held }) => {
    const Row = rowSchema(to)
    const To = Schema.Struct({ rows: Arr.keyed(Row, row => row.id) })
    const migration = Migration.make({
      from: rowSchema(from),
      to: To,
      transform: ({ from: row }) =>
        Rec.make(To, {
          rows: Arr.make(Schema.Array(Row), [Rec.make(Row, { id: row.id, a: row.a })]),
        }),
    })
    return agreed(
      { from, to },
      Migration.run(migration, rowIn[held]),
      () => Compile.migration(migration)(rowIn[held]),
      ({ rows }) => rows.toArray()[0],
    )
  },
  'a supplied value': ({ from, to, held }) => {
    const To = rowSchema(to)
    const migration = Migration.make({
      from: Schema.Struct({}),
      to: To,
      supplied: { row: rowSchema(from) },
      transform: ({ supplied }) => Rec.make(To, { id: supplied.row.id, a: supplied.row.a }),
    })
    return agreed(
      { from, to },
      Migration.run(migration, {}, { row: rowIn[held] }),
      () => Compile.migration(migration)({}, { row: rowIn[held] }),
      row => row,
    )
  },
  'Migration.chain': ({ from, to, held }) =>
    given(
      Migration.runChain(Migration.chain(rowTo(from, to), rowTo(to, to)), rowIn[held]),
      row => row,
    ),
  // A composed migration is one from the first Schema to the last: it holds nothing in the middle one's forms.
  'Migration.compose': ({ from, to, held }) =>
    given(Migration.run(Migration.compose(rowTo(from, to), rowTo(to, from)), rowIn[held]), row =>
      formOf(row) === held ? keeps(to, held) : formOf(row),
    ),
  'Migration.rollback': ({ from, to, held }) => {
    const both = Migration.reversible({ up: rowTo(to, from), down: rowTo(from, to) })
    return given(Migration.rollback(both, rowIn[held]), row => row)
  },
}

/** Each way a term moves a whole value that holds the row: given back unchanged where the Schemas agree. */
const wholes: Readonly<Record<string, (field: Field, held: Form) => unknown>> = {
  'the whole state': (field, held) => {
    const Row = rowSchema(field)
    const same = Migration.make({ from: Row, to: Row, transform: ({ from }) => from })
    return agreed(
      { from: field, to: field },
      Migration.run(same, rowIn[held]),
      () => Compile.migration(same)(rowIn[held]),
      row => row,
    )
  },
  'a record': (field, held) => {
    const S = inRecord(field)
    const same = Migration.make({
      from: S,
      to: S,
      transform: ({ from }) => Rec.make(S, { on: from.on, r: from.r }),
    })
    return agreed(
      { from: field, to: field },
      Migration.run(same, { on: true, r: rowIn[held] }),
      () => Compile.migration(same)({ on: true, r: rowIn[held] }),
      state => state.r,
    )
  },
  'a list': (field, held) => {
    const S = Schema.Struct({ rows: Schema.Array(rowSchema(field)) })
    const same = Migration.make({
      from: S,
      to: S,
      transform: ({ from }) => Rec.make(S, { rows: from.rows }),
    })
    return agreed(
      { from: field, to: field },
      Migration.run(same, { rows: [rowIn[held]] }),
      () => Compile.migration(same)({ rows: [rowIn[held]] }),
      state => state.rows[0],
    )
  },
  'a keyed list': (field, held) => {
    const Rows = Arr.keyed(rowSchema(field), row => row.id)
    const S = Schema.Struct({ rows: Rows })
    const same = Migration.make({
      from: S,
      to: S,
      transform: ({ from }) => Rec.make(S, { rows: from.rows }),
    })
    return agreed(
      { from: field, to: field },
      Migration.run(same, { rows: Keyed.make(Rows, [rowIn[held]]) }),
      () => Compile.migration(same)({ rows: Keyed.make(Rows, [rowIn[held]]) }),
      state => state.rows.toArray()[0],
    )
  },
}
const alone: ReadonlyArray<Case> = fields.flatMap(from =>
  from.admits.map(held => ({ from, to: from, held })),
)

/** A command of `from`'s row sent on as one of `to`'s, its input read from the input or the state it was sent in. */
const upcast = (read: 'input' | 'state' | 'supplied') => (each: Case) => {
  const { from, to, held } = each
  const machineOf = (field: Field) => {
    const state = Schema.Struct({ r: rowSchema(field) })
    return Machine.make({
      state,
      transitions: {
        Send: Transition.make({
          state,
          input: rowSchema(field),
          supplied: { row: rowSchema(field) },
          apply: $ => [Transition.set($.state.r.id, 'k')],
        }),
      },
    })
  }
  const before = machineOf(from)
  const after = machineOf(to)
  const ToRow = rowSchema(to)
  const ToState = after.stateSchema
  const Supplied = Schema.Struct({ row: ToRow })
  const migrated = Migration.machine({
    from: before,
    to: after,
    state: Migration.make({
      from: before.stateSchema,
      to: ToState,
      transform: ({ from: state }) =>
        Rec.make(ToState, { r: Rec.make(ToRow, { id: state.r.id, a: state.r.a }) }),
    }),
    commands: arms => [
      Migration.upcast(arms.from.Send, arms.to.Send, {
        input: $ => {
          const row = read === 'state' ? $.state.r : $.input
          return Rec.make(ToRow, { id: row.id, a: row.a })
        },
        supplied: $ =>
          Rec.make(Supplied, {
            row: Rec.make(ToRow, { id: $.supplied.row.id, a: $.supplied.row.a }),
          }),
      }),
    ],
  })
  const row = rowIn[held]
  const sent = { _tag: 'Sent', arm: 'Send', input: row, supplied: { row } } as const
  return given(History.upcastCommand(migrated, { r: row }, sent), command =>
    read === 'supplied' ? command.supplied.row : command.input,
  )
}

const folder = join(import.meta.dirname, `.carried-forms-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))
let printed = 0

/** What the printed page of `migration` gives for `state`, held as a page holds it. */
const onPage = async (
  migration: Parameters<typeof Compile.source>[0],
  state: object,
): Promise<unknown> => {
  const file = join(folder, `migration${printed++}.mjs`)
  writeFileSync(file, Compile.source(migration))
  const page: { readonly default: (from: unknown) => Compile.MigrationStepOutcome<unknown> } =
    await import(pathToFileURL(file).href)
  const out = page.default(toHeldOptions(state))
  return out.ok ? out.value : `refused: ${JSON.stringify(out.why)}`
}

describe('a migration keeps the form of absence its source held (#932)', () => {
  it.each(Object.entries(ways))(
    '%s',
    (_way, answer) => {
      expect(cases.length).toBeGreaterThan(500)
      expect(wrong(cases, answer)).toEqual([])
    },
    60_000,
  )
  it('crosses each field that takes an absence itself with the one that declares every form', () => {
    const taking = fields.filter(({ takesItself }) => takesItself)
    const met = (from: Field | undefined, to: Field | undefined) =>
      cases.filter(each => each.from === from && each.to === to).length
    expect(taking.length).toBeGreaterThan(40)
    expect(taking.filter(field => met(declaresEvery, field) !== order.length)).toEqual([])
    expect(taking.filter(field => met(field, declaresEvery) !== field.admits.length)).toEqual([])
  })
  it.each(Object.entries(wholes))('%s given back whole', (_whole, answer) => {
    expect(wrong(alone, ({ from, held }) => answer(from, held))).toEqual([])
  })
  it.each(['input', 'state', 'supplied'] as const)('an upcast reading the %s', read => {
    expect(wrong(plain, upcast(read))).toEqual([])
  })
  it('only keeps a carried undefined when all overlapping declarations allow it', () => {
    const value = Schema.NullOr(Schema.UndefinedOr(Schema.String))
    const From = Schema.Struct({ a: value })
    const nullable = Schema.NullOr(Schema.String)
    const key = Schema.TemplateLiteral(['a', Schema.String])
    const narrow = Schema.StructWithRest(From, [Schema.Record(key, nullable)])
    const wide = Schema.StructWithRest(From, [Schema.Record(key, value)])
    for (const [to, expected] of [
      [narrow, null],
      [wide, undefined],
    ] as const) {
      const move = Migration.make({
        from: From,
        to,
        transform: ({ from }) => Rec.make(Schema.Struct({ a: nullable }), { a: from.a }),
      })
      expect(Result.getOrThrow(Migration.run(move, { a: undefined }))).toStrictEqual({
        a: expected,
      })
      expect(() => Compile.migration(move)).toThrow(LowerUnsupportedError)
    }
  })
  it('keeps omission when the overlapping declarations share only null and omission', () => {
    const nullable = Schema.NullOr(Schema.String)
    const From = Schema.Struct({ a: Schema.optionalKey(Schema.UndefinedOr(nullable)) })
    const To = Schema.StructWithRest(From, [
      Schema.Record(Schema.TemplateLiteral(['a', Schema.String]), nullable),
    ])
    const move = Migration.make({
      from: From,
      to: To,
      transform: ({ from }) => Rec.make(Schema.Struct({ a: nullable }), { a: from.a }),
    })
    expect(Result.getOrThrow(Migration.run(move, {}))).toStrictEqual({})
    expect(Result.getOrThrow(Migration.run(move, { a: undefined }))).toStrictEqual({ a: null })
  })
  it('a whole value that may be absent', () => {
    // A whole value has no key to leave out.
    const asked = cases.filter(({ from, to }) =>
      [from, to].every(({ admits }) => !admits.includes('left out')),
    )
    const answer = (carries: boolean) => (each: Case) => {
      const { from, to, held } = each
      const migration = Migration.make({
        from: from.schema,
        to: to.schema,
        transform: ({ from: whole }) => (carries ? whole : null),
      })
      const state = rowIn[held].a
      return agreed(
        { from, to },
        Migration.run(migration, state),
        () => Compile.migration(migration)(state),
        a => ({ id: 'k', a }),
      )
    }
    expect(asked.length).toBeGreaterThan(50)
    expect(wrong(asked, answer(true))).toEqual([])
    const first = ({ to }: Case) => order.find(form => to.admits.includes(form))!
    expect(asked.filter(each => formOf(answer(false)(each)) !== first(each))).toEqual([])
  })
  it('a value written, not carried, takes the first form', () => {
    const written = ({ from, to, held }: Case) => {
      const To = rowSchema(to)
      const cleared = Migration.make({
        from: rowSchema(from),
        to: To,
        transform: ({ from: row }) => Rec.make(To, { id: row.id, a: null }),
      })
      return formOf(given(Migration.run(cleared, rowIn[held]), row => row))
    }
    const first = ({ to }: Case) => order.find(form => to.admits.includes(form))!
    expect(plain.filter(each => written(each) !== first(each))).toEqual([])
  })
  it('a compiled migration, in this process and on a page', async () => {
    const found: Array<string> = []
    for (const each of plain) {
      const { from, to, held } = each
      const row = rowIn[held]
      const compiled = Compile.migration(recordTo(from, to))
      const out = compiled({ on: true, r: row })
      const page = await onPage(compiled, { on: true, r: row })
      const pageRow = typeof page === 'object' && page !== null && 'r' in page ? page.r : page
      found.push(
        ...wrong([each], () => (out.ok ? out.value.r : JSON.stringify(out.why))),
        ...wrong([each], () => pageRow),
      )
    }
    expect(found).toEqual([])
  }, 60_000)
})
