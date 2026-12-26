/**
 * A write of a union's tag alone (#715): `phase._tag := 'Editing'` on
 * `{ _tag: 'Closed' }` would leave `{ _tag: 'Editing' }` with no `draft`, and
 * on `{ _tag: 'Editing', draft }` written to `Closed` it would leave a `draft`
 * `Closed` does not declare. Changing the variant is a write of the whole
 * union, so `Transition.run` refuses a tag write that changes the variant,
 * naming the union and both tags, and takes one that keeps it. The prover
 * takes the refusal as no counterexample and still finds a witness where the
 * variant is kept; SQL leaves a row whose tag column holds another tag as it
 * was.
 * `pnpm mutate packages/metakit/test/union-tag-write-715.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Num, Path, Transition, Verdict } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

const Letters = Schema.Literals(['a', 'b', 'c'])
const Dialog = Schema.Struct({
  id: Schema.Int,
  phase: Schema.Union([
    Schema.TaggedStruct('Closed', {}),
    Schema.TaggedStruct('Editing', { draft: Letters }),
    Schema.TaggedStruct('Confirming', { draft: Letters }),
  ]),
})
type DialogState = typeof Dialog.Type
const Input = Schema.Struct({
  value: Schema.String,
  tag: Schema.Literals(['Closed', 'Editing', 'Confirming']),
})
type InputValue = typeof Input.Type
type Env = Transition.TransitionEnv<DialogState, InputValue, NoSupplied>

const closed: DialogState = { id: 1, phase: { _tag: 'Closed' } }
const editing: DialogState = { id: 2, phase: { _tag: 'Editing', draft: 'a' } }
const confirming: DialogState = { id: 3, phase: { _tag: 'Confirming', draft: 'b' } }
const input: InputValue = { value: 'a', tag: 'Editing' }

/** `phase._tag := tag`, and `id := id + 10` beside it, so SQL shows which rows it wrote. */
const writeTag = (tag: 'Closed' | 'Editing') =>
  Transition.make({
    state: Dialog,
    input: Input,
    apply: ({ state }) => [
      Transition.set(state.phase._tag, tag),
      Transition.set(state.id, Num.add(state.id, 10)),
    ],
  })
const toEditing = writeTag('Editing')
const toClosed = writeTag('Closed')
const fromInput = Transition.make({
  state: Dialog,
  input: Input,
  apply: ({ state, input: given }) => [Transition.set(state.phase._tag, given.tag)],
})

/** Whether `schema` takes `value` with no key it does not declare, which `Schema.is` ignores. */
const accepts = (schema: Schema.Top) => (value: unknown) =>
  Result.isSuccess(
    Schema.decodeUnknownResult(Schema.toType(schema))(value, { onExcessProperty: 'error' }),
  )

const refusal = (transition: Transition.Transition<DialogState, InputValue>, state: DialogState) =>
  Result.match(Transition.run(transition, state, input), {
    onSuccess: next => `ran to ${JSON.stringify(next)}`,
    onFailure: refused => refused.reason,
  })

describe('Transition.run', () => {
  it('refuses a tag written alone that changes the variant, naming the union and both tags', () => {
    expect(refusal(toEditing, closed)).toContain(
      '"phase._tag" changes the variant of "phase" from "Closed" to "Editing"',
    )
    expect(refusal(toEditing, confirming)).toContain('from "Confirming" to "Editing"')
  })

  it('refuses a change to a variant with fewer fields, which would leave the old ones behind', () => {
    expect(refusal(toClosed, editing)).toContain('from "Editing" to "Closed"')
  })

  it('takes a tag write that keeps the variant', () => {
    expect(Result.getOrThrow(Transition.run(toEditing, editing, input))).toEqual({
      id: 12,
      phase: { _tag: 'Editing', draft: 'a' },
    })
    expect(Result.getOrThrow(Transition.run(toClosed, closed, input))).toEqual({
      id: 11,
      phase: { _tag: 'Closed' },
    })
  })

  it('compares a computed tag with the one held', () => {
    expect(Result.isSuccess(Transition.run(fromInput, editing, input))).toBe(true)
    expect(Result.isFailure(Transition.run(fromInput, closed, input))).toBe(true)
    expect(Result.isSuccess(Transition.run(fromInput, closed, { value: 'a', tag: 'Closed' }))).toBe(
      true,
    )
  })

  it('takes a change of variant written as the whole union', () => {
    const open = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state }) => [Transition.set(state.phase, { _tag: 'Editing', draft: 'a' })],
    })
    expect(Result.getOrThrow(Transition.run(open, closed, input)).phase).toEqual({
      _tag: 'Editing',
      draft: 'a',
    })
  })
})

describe('Transition.footprint', () => {
  it('reads the tag a write of the tag compares with', () => {
    // The step reads it to refuse a change of variant, so on every step it takes.
    expect(Transition.footprint(fromInput).reads.must).toContainEqual(['state', 'phase', '_tag'])
  })
})

const prove = (transition: Transition.Transition<DialogState, InputValue>) =>
  Effect.runPromise(Prove.transition(Dialog, transition, { timeoutMs: 10_000 }))

describe('Prove.transition', () => {
  it('proves a tag write, the change of variant being refused and so no counterexample', async () => {
    for (const transition of [toEditing, toClosed, fromInput]) {
      expect(Verdict.isTrue(await prove(transition))).toBe(true)
    }
  })

  it('proves the variant is kept, as only a step that keeps it goes', async () => {
    const kept = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state, input: given }) => [Transition.set(state.phase._tag, given.tag)],
      ensures: ({ state, next }) => Eq.is(next.phase._tag, state.phase._tag),
    })
    expect(Verdict.isTrue(await prove(kept))).toBe(true)
  })

  it('refutes a step beside the tag write where the variant is kept, with a witness that replays', async () => {
    /** `draft` reached through the accessor's untyped side: only some variants declare it. */
    const draftOf = (phase: unknown): Path.StatePath<Env, string | null> =>
      (phase as { readonly draft: Path.StatePath<Env, string | null> }).draft
    const edit = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state, input: given }) => [
        Transition.set(state.phase._tag, 'Editing'),
        Transition.set(draftOf(state.phase), given.value),
      ],
    })
    const verdict = await prove(edit)
    if (!Verdict.isFalse(verdict) || Option.isNone(verdict.witness)) {
      throw new Error(`expected a witness, got ${JSON.stringify(verdict)}`)
    }
    const before = Schema.decodeUnknownSync(Dialog)(under(verdict.witness.value, 'state'))
    const given = Schema.decodeUnknownSync(Input)(under(verdict.witness.value, 'input'))
    expect(before.phase._tag).toBe('Editing')
    // The step refuses the state its writes would leave (W12 item 66).
    expect(refusedInvalid(Transition.step(edit, before, given))).toBe(true)
  })
})

describe('Sql.toUpdate', () => {
  let pg: PGlite
  let lite: DatabaseSync
  const dialects = ['postgres', 'sqlite'] as const

  const run = async (
    dialect: Sql.SqlDialect,
    text: string,
    params: ReadonlyArray<unknown> = [],
  ): Promise<ReadonlyArray<Record<string, unknown>>> =>
    dialect === 'postgres'
      ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
      : lite.prepare(text).all(...(params as Array<SQLInputValue>))

  const rows = [closed, editing, confirming]
  const reset = async (dialect: Sql.SqlDialect) => {
    await run(dialect, 'DELETE FROM "dialogs"')
    for (const row of rows) {
      await run(
        dialect,
        'INSERT INTO "dialogs" VALUES ($1, $2, $3)'.replace(/\$\d/g, m =>
          dialect === 'sqlite' ? '?' : m,
        ),
        [row.id, row.phase._tag, 'draft' in row.phase ? row.phase.draft : null],
      )
    }
  }
  const read = async (dialect: Sql.SqlDialect) =>
    (
      await run(dialect, 'SELECT "id", "phase__tag", "phase_draft" FROM "dialogs" ORDER BY "id"')
    ).map(row => [row['id'], row['phase__tag'], row['phase_draft']])
  /** What `Transition.run` leaves of each row, or the row where it refuses. */
  const expected = (transition: Transition.Transition<DialogState, InputValue>) =>
    rows
      .map(row => {
        const next = Result.getOrElse(Transition.run(transition, row, input), () => row)
        return [next.id, next.phase._tag, 'draft' in next.phase ? next.phase.draft : null]
      })
      .sort((a, b) => Number(a[0]) - Number(b[0]))

  beforeAll(async () => {
    pg = await PGlite.create()
    lite = new DatabaseSync(':memory:')
    const ddl =
      'CREATE TABLE "dialogs" ("id" INTEGER PRIMARY KEY, "phase__tag" TEXT NOT NULL, "phase_draft" TEXT)'
    await run('postgres', ddl)
    await run('sqlite', ddl)
  }, 60_000)
  afterAll(async () => {
    await pg?.close()
    lite?.close()
  })

  it.each(dialects)(
    '%s: writes only the rows whose tag the write keeps, as the step does',
    async dialect => {
      for (const transition of [toEditing, toClosed, fromInput]) {
        await reset(dialect)
        const update = Result.getOrThrow(Sql.toUpdate('dialogs', transition, input, { dialect }))
        await run(dialect, update.text, update.params)
        expect(await read(dialect)).toEqual(expected(transition))
      }
      expect(expected(toEditing)).toEqual([
        [1, 'Closed', null],
        [3, 'Confirming', 'b'],
        [12, 'Editing', 'a'],
      ])
    },
    60_000,
  )
})
