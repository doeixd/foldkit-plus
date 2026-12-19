import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Transition, Verdict } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { Dialog, DialogMachine, Phase, from, phase } from '../src/dialogVariants/index.js'

type State = typeof Dialog.Type
type Message = Machine.MessageOf<typeof DialogMachine.transitions>

const closed: State = { saved: 'hello', phase: Phase.cases.Closed.make({}) }
const run = (state: State, ...messages: ReadonlyArray<Message>) =>
  messages.reduce((current, message) => Machine.update(DialogMachine, current, message)[0], state)
const open: Message = { _tag: 'Open', input: {} }
const edit = (value: string): Message => ({ _tag: 'Edit', input: { value } })
const requestClose: Message = { _tag: 'RequestClose', input: {} }

describe('the dialog of plan §5.2 with phases that carry their fields', () => {
  it('closes at once when nothing changed, and asks first when the draft did', () => {
    expect(run(closed, open)).toEqual({
      saved: 'hello',
      phase: Phase.cases.Editing.make({ draft: 'hello' }),
    })
    expect(run(closed, open, requestClose)).toEqual(closed)
    const asking = run(closed, open, edit('hello, world'), requestClose)
    expect(asking).toEqual({
      saved: 'hello',
      phase: Phase.cases.Confirming.make({ draft: 'hello, world' }),
    })
    // Leaving a phase drops its draft: nothing resets it by hand.
    expect(run(asking, { _tag: 'Discard', input: {} })).toEqual(closed)
    expect(run(asking, { _tag: 'Save', input: {} })).toEqual({
      saved: 'hello, world',
      phase: Phase.cases.Closed.make({}),
    })
    expect(run(asking, { _tag: 'KeepEditing', input: {} }).phase).toEqual(
      Phase.cases.Editing.make({ draft: 'hello, world' }),
    )
  })

  it('refuses a message its phase does not take', () => {
    const refused = Machine.dispatch(DialogMachine, closed, { _tag: 'Discard', input: {} })
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Guard')
  })

  it('holds its phase-scoped invariant: a dialog asks only of a draft that differs', () => {
    expect(
      Schema.is(Dialog)({ saved: 'a', phase: Phase.cases.Confirming.make({ draft: 'b' }) }),
    ).toBe(true)
    expect(
      Schema.is(Dialog)({ saved: 'a', phase: Phase.cases.Confirming.make({ draft: 'a' }) }),
    ).toBe(false)
    expect(Schema.is(Dialog)({ saved: 'a', phase: Phase.cases.Editing.make({ draft: 'a' }) })).toBe(
      true,
    )
  })

  it('generates its state diagram', () => {
    expect(Machine.diagram(DialogMachine)).toBe(
      [
        'stateDiagram-v2',
        '  Closed',
        '  Editing',
        '  Confirming',
        '  [*] --> Closed',
        '  Closed --> Editing: Open',
        '  Editing --> Editing: Edit',
        '  Editing --> Closed: RequestClose when (state.phase.draft == state.saved)',
        '  Editing --> Confirming: RequestClose otherwise',
        '  Confirming --> Editing: KeepEditing',
        '  Confirming --> Closed: Discard',
        '  Editing --> Closed: Save',
        '  Confirming --> Closed: Save',
      ].join('\n'),
    )
    expect(Machine.reachability(DialogMachine)).toEqual({
      start: [phase.Closed],
      unreachable: [],
      deadEnds: [],
      children: [],
    })
  })

  it('generates its phase-by-message table', () => {
    expect(Machine.phaseTable(DialogMachine).format()).toBe(
      [
        '| phase | Open | Edit | RequestClose | KeepEditing | Discard | Save |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| Closed | Editing | refused | refused | refused | refused | refused |',
        '| Editing | refused | Editing | Closed or Confirming | refused | refused | Closed |',
        '| Confirming | refused | refused | refused | Editing | Closed | Closed |',
      ].join('\n'),
    )
  })

  it('proves the start holds the phase-scoped invariant and every transition keeps it', async () => {
    const report = await Effect.runPromise(Prove.machine(DialogMachine))
    expect(report.startChecked).toBe(true)
    expect(report.entries.map(entry => [entry.tag, entry.status])).toEqual([
      ['Open', 'proved'],
      ['Edit', 'proved'],
      ['RequestClose', 'proved'],
      ['KeepEditing', 'proved'],
      ['Discard', 'proved'],
      ['Save', 'proved'],
    ])
    expect(report.ok).toBe(true)
  })

  it('refutes a transition that asks without checking the draft changed', async () => {
    const AskAlways = from(phase.Editing).to(phase.Confirming, ({ variant }) => ({
      with: { draft: variant.draft },
    }))
    const verdict = await Effect.runPromise(Prove.transition(Dialog, AskAlways))
    expect(Verdict.isFalse(verdict)).toBe(true)
  })
})

describe('the dialog in SQL', () => {
  let pg: PGlite
  let lite: DatabaseSync
  const dialects = ['postgres', 'sqlite'] as const
  const rows: ReadonlyArray<readonly [number, State]> = [
    [1, closed],
    [2, { saved: 'hello', phase: Phase.cases.Editing.make({ draft: 'hello' }) }],
    [3, { saved: 'hello', phase: Phase.cases.Editing.make({ draft: 'changed' }) }],
    [4, { saved: 'hello', phase: Phase.cases.Confirming.make({ draft: 'changed' }) }],
  ]
  const exec = async (
    dialect: Sql.SqlDialect,
    text: string,
    params: ReadonlyArray<SQLInputValue> = [],
  ) =>
    dialect === 'postgres'
      ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
      : lite.prepare(text).all(...params)
  const insert = (dialect: Sql.SqlDialect, id: number, state: State) =>
    exec(
      dialect,
      'INSERT INTO "dialogs" VALUES ($1, $2, $3, $4)'.replace(/\$\d/g, m =>
        dialect === 'sqlite' ? '?' : m,
      ),
      [id, state.saved, state.phase._tag, 'draft' in state.phase ? state.phase.draft : null],
    )
  const reset = async (dialect: Sql.SqlDialect) => {
    await exec(dialect, 'DELETE FROM "dialogs"')
    for (const [id, state] of rows) await insert(dialect, id, state)
  }
  const read = async (dialect: Sql.SqlDialect) =>
    (
      await exec(
        dialect,
        'SELECT "saved", "phase__tag", "phase_draft" FROM "dialogs" ORDER BY "id"',
      )
    ).map(row => [row['saved'], row['phase__tag'], row['phase_draft']])
  const flat = (state: State) => [
    state.saved,
    state.phase._tag,
    'draft' in state.phase ? state.phase.draft : null,
  ]

  beforeAll(async () => {
    pg = await PGlite.create()
    lite = new DatabaseSync(':memory:')
    for (const dialect of dialects) {
      const { sql: check } = Result.getOrThrow(Sql.toCheckPartial(Dialog, { dialect }))
      await exec(
        dialect,
        `CREATE TABLE "dialogs" ("id" INTEGER PRIMARY KEY, "saved" TEXT NOT NULL, "phase__tag" TEXT NOT NULL, "phase_draft" TEXT, ${check})`,
      )
    }
  }, 60_000)
  afterAll(async () => {
    await pg?.close()
    lite?.close()
  })

  // A CHECK does not state the checks inside the phase union (its tag's literals, the draft's
  // Text check), so `toCheck` refuses the Dialog and the partial CHECK names them.
  it('emits the phase-scoped invariant as a CHECK constraint, naming the union checks it leaves out', () => {
    expect(Result.isFailure(Sql.toCheck(Dialog, { dialect: 'sqlite' }))).toBe(true)
    const { sql, omitted } = Result.getOrThrow(Sql.toCheckPartial(Dialog, { dialect: 'sqlite' }))
    expect(sql).toContain('"phase_draft"')
    expect(omitted.map(each => each.at)).toEqual([['phase'], ['phase']])
  })

  it.each(dialects)(
    '%s: the CHECK refuses a dialog that asks of an unchanged draft',
    async dialect => {
      await reset(dialect)
      await expect(
        insert(dialect, 9, {
          saved: 'same',
          phase: Phase.cases.Confirming.make({ draft: 'same' }),
        }),
      ).rejects.toThrow()
      expect(await read(dialect)).toHaveLength(rows.length)
    },
  )

  /** What `transition`'s UPDATE leaves of each row, beside what evaluation leaves. */
  const agree = async <I>(
    dialect: Sql.SqlDialect,
    transition: Transition.Transition<State, I>,
    input: I,
  ) => {
    await reset(dialect)
    if (dialect === 'sqlite') {
      const update = Result.getOrThrow(Sql.toUpdate('dialogs', transition, input, { dialect }))
      lite.prepare(update.text).run(...update.params)
    } else {
      const update = Result.getOrThrow(Sql.toUpdate('dialogs', transition, input, { dialect }))
      await pg.query(update.text, [...update.params])
    }
    const expected = rows.map(([, state]) =>
      flat(Result.getOrElse(Transition.run(transition, state, input), () => state)),
    )
    return [await read(dialect), expected]
  }

  it.each(dialects)('%s: each transition’s UPDATE leaves what evaluation leaves', async dialect => {
    const { Open, Edit, RequestClose, KeepEditing, Discard, Save } = DialogMachine.transitions
    for (const [written, expected] of [
      await agree(dialect, Open, {}),
      await agree(dialect, Edit, { value: 'typed' }),
      await agree(dialect, RequestClose, {}),
      await agree(dialect, KeepEditing, {}),
      await agree(dialect, Discard, {}),
      await agree(dialect, Save, {}),
    ]) {
      expect(written).toEqual(expected)
    }
  })
})
