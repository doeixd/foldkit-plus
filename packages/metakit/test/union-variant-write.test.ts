/**
 * A write to a field of a union's variant that is not the one the state
 * holds (#712): `phase.draft` written where `phase` is `{ _tag: 'Closed' }`
 * and only `Editing` declares `draft`. The typed accessor cannot say it; data
 * from the wire can, so the writes here are built through an untyped path.
 * `Transition.run` refuses it naming the field and the variant; the prover
 * takes the refusal as no counterexample and proves only what the Schema
 * takes; SQL leaves a row of another variant unchanged; the checker does not
 * answer `True`. A guard on the tag is proved and lowered. The prover
 * reads a variant's field only where it carries no check of its own (a set
 * of literals, a bare `String`): a check inside a union's member is one no
 * rule states, so it leaves the proof `Unknown`.
 * `pnpm mutate packages/metakit/test/union-variant-write.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Opt, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

/** A set of literals: the solver says it of a written value, and it is no check a union hides. */
const Letters = Schema.Literals(['a', 'b', 'c'])

const phaseOf = <D extends Schema.Top>(draft: D) =>
  Schema.Union([
    Schema.TaggedStruct('Closed', {}),
    Schema.TaggedStruct('Editing', { draft }),
    Schema.TaggedStruct('Confirming', { draft }),
  ])

const Dialog = Schema.Struct({ id: Schema.Int, phase: phaseOf(Schema.String) })
const LettersDialog = Schema.Struct({ id: Schema.Int, phase: phaseOf(Letters) })
/** `draft` is on `Editing` with one Schema and on `Confirming` with another. */
const MixedDialog = Schema.Struct({
  id: Schema.Int,
  phase: Schema.Union([
    Schema.TaggedStruct('Closed', {}),
    Schema.TaggedStruct('Editing', { draft: Letters }),
    Schema.TaggedStruct('Confirming', { draft: Schema.String }),
  ]),
})
/** Two records no literal field tells apart. */
const Untagged = Schema.Struct({
  id: Schema.Int,
  phase: Schema.Union([
    Schema.Struct({ open: Schema.Boolean }),
    Schema.Struct({ draft: Schema.String }),
  ]),
})
type DialogState = typeof Dialog.Type
const Input = Schema.Struct({ value: Schema.String })
type InputValue = typeof Input.Type
type Env<S = DialogState> = Transition.TransitionEnv<S, InputValue, NoSupplied>

/**
 * `phase.draft` reached through the accessor's untyped side, as a Proxy reads
 * any name: the cast is the subject of this file, a path the types refuse.
 */
const draftOf = <S = DialogState>(phase: unknown): Path.StatePath<Env<S>, string | null> =>
  (phase as { readonly draft: Path.StatePath<Env<S>, string | null> }).draft

/** Whether `schema` takes `value` with no key it does not declare, which `Schema.is` ignores. */
const accepts = (schema: Schema.Top) => (value: unknown) =>
  Result.isSuccess(
    Schema.decodeUnknownResult(Schema.toType(schema))(value, { onExcessProperty: 'error' }),
  )

const untaggedWrite = Transition.make({
  state: Untagged,
  input: Input,
  apply: ({ state, input }) => [
    Transition.set(draftOf<typeof Untagged.Type>(state.phase), input.value),
  ],
})

const closed: DialogState = { id: 1, phase: { _tag: 'Closed' } }
const editing: DialogState = { id: 2, phase: { _tag: 'Editing', draft: 'old' } }
const confirming: DialogState = { id: 3, phase: { _tag: 'Confirming', draft: 'old' } }

const writeDraft = (
  state: Schema.Codec<DialogState>,
  when?: (
    paths: Transition.TransitionPaths<DialogState, InputValue, NoSupplied>,
  ) => Expr.Expr<Env, boolean>,
) =>
  Transition.make({
    state,
    input: Input,
    ...(when === undefined ? {} : { when }),
    apply: ({ state: s, input }) => [Transition.set(draftOf(s.phase), input.value)],
  })

type LettersState = typeof LettersDialog.Type
/** `phase.draft := input.value` over `LettersDialog`: a draft the Schema may refuse. */
const lettersWrite = Transition.make({
  state: LettersDialog,
  input: Input,
  apply: ({ state, input }) => [Transition.set(draftOf<LettersState>(state.phase), input.value)],
})

const unguarded = writeDraft(Dialog)
const editingOnly = writeDraft(Dialog, ({ state }) => Eq.is(state.phase._tag, 'Editing'))
const closedOnly = writeDraft(Dialog, ({ state }) => Eq.is(state.phase._tag, 'Closed'))

describe('Transition.run', () => {
  it('checks the addressed variant when the unguarded write is placed on a row', () => {
    const rows = Arr.keyed(Dialog, row => row.id)
    const path = Path.from(Schema.Struct({ rows }))
    const child = Machine.make({ state: Dialog, transitions: { edit: unguarded } })
    const edit = Machine.each(path.rows, child).transitions.edit
    const state = { rows: Keyed.make(rows, [editing, closed]) }
    const run = (id: number) => Transition.run(edit, state, { id, value: 'new' })
    const denied = run(closed.id)
    if (Result.isSuccess(denied)) throw Error('wrote a draft on a closed row')
    expect(denied.failure.reason).toContain('Closed')
    const accepted = Result.getOrThrow(run(editing.id))
    expect(Keyed.toArray(accepted.rows)).toEqual([
      { id: editing.id, phase: { _tag: 'Editing', draft: 'new' } },
      closed,
    ])
  })

  it('refuses a write to a field the variant held does not declare, naming both', () => {
    const stepped = Transition.run(unguarded, closed, { value: 'x' })
    expect(Result.isFailure(stepped)).toBe(true)
    if (Result.isSuccess(stepped)) return
    expect(stepped.failure.why._tag).toBe('Unwritable')
    expect(stepped.failure.reason).toBe(
      '"phase.draft" is a field of the variants "Editing", "Confirming" only, and "phase" holds the variant "Closed": write the whole value',
    )
  })

  it('writes it where the variant declares it', () => {
    for (const state of [editing, confirming]) {
      const stepped = Transition.run(unguarded, state, { value: 'x' })
      expect(Result.getOrThrow(stepped)).toEqual({
        ...state,
        phase: { ...state.phase, draft: 'x' },
      })
    }
  })

  it('refuses a write under a union no literal field tells apart', () => {
    const stepped = Transition.run(untaggedWrite, { id: 1, phase: { draft: 'a' } }, { value: 'x' })
    expect(Result.isFailure(stepped) && stepped.failure.reason).toBe(
      '"phase.draft" is a field of only some members of the union at "phase", which no literal field tells apart: write the whole value',
    )
  })

  it('takes the variant from the state before the step, so a tag written beside it does not admit it', () => {
    const both = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state, input }) => [
        Transition.set(state.phase._tag, 'Editing'),
        Transition.set(draftOf(state.phase), input.value),
      ],
    })
    expect(Result.isFailure(Transition.run(both, closed, { value: 'x' }))).toBe(true)
  })
})

const prove = <S extends Schema.Top>(
  schema: S,
  transition: Transition.Transition<S['Type'], InputValue>,
) => Effect.runPromise(Prove.transition(schema, transition, { timeoutMs: 10_000 }))

describe('Prove.transition', () => {
  it('proves a write that fits where the variant declares it, the refusal elsewhere being no counterexample', async () => {
    expect(Verdict.isTrue(await prove(Dialog, unguarded))).toBe(true)
  })

  it('refutes a draft the Schema refuses, with a witness that replays', async () => {
    const verdict = await prove(LettersDialog, lettersWrite)
    if (!Verdict.isFalse(verdict) || Option.isNone(verdict.witness)) {
      throw new Error(`expected a witness, got ${JSON.stringify(verdict)}`)
    }
    const before = under(verdict.witness.value, 'state')
    const input = under(verdict.witness.value, 'input')
    expect(accepts(LettersDialog)(before)).toBe(true)
    expect(accepts(Input)(input)).toBe(true)
    const stepped = Transition.step(
      lettersWrite,
      Schema.decodeUnknownSync(LettersDialog)(before),
      Schema.decodeUnknownSync(Input)(input),
    )
    // The step refuses the state its write would leave (W12 item 66).
    expect(refusedInvalid(stepped)).toBe(true)
  })

  it('proves a write behind a guard on the tag, and refutes one that does not fit', async () => {
    const guarded = (value: string) =>
      Transition.make({
        state: LettersDialog,
        input: Input,
        when: ({ state }) => Eq.is(state.phase._tag, 'Editing'),
        apply: ({ state }) => [Transition.set(draftOf<LettersState>(state.phase), value)],
      })
    expect(Verdict.isTrue(await prove(LettersDialog, guarded('a')))).toBe(true)
    expect(Verdict.isFalse(await prove(LettersDialog, guarded('z')))).toBe(true)
  })

  it('reads a variant field behind its guard', async () => {
    const next = Transition.make({
      state: LettersDialog,
      input: Input,
      when: ({ state }) => Eq.is(state.phase._tag, 'Editing'),
      apply: ({ state }) => [
        Transition.set(
          draftOf<LettersState>(state.phase),
          Expr.when(Eq.is(draftOf<LettersState>(state.phase), 'a'), { then: 'b', else: 'a' }),
        ),
      ],
    })
    expect(Verdict.isTrue(await prove(LettersDialog, next))).toBe(true)
  })

  it('leaves a field with a check of its own inside a variant Unknown', async () => {
    const Short = Schema.Struct({
      id: Schema.Int,
      phase: phaseOf(Schema.String.check(Schema.isMaxLength(3))),
    })
    const write = Transition.make({
      state: Short,
      input: Input,
      when: ({ state }) => Eq.is(state.phase._tag, 'Editing'),
      apply: ({ state }) => [Transition.set(draftOf(state.phase), 'ab')],
    })
    expect(Verdict.isUnknown(await prove(Short, write))).toBe(true)
  })

  it('reads a field the variant lacks as null', async () => {
    const Flagged = Schema.Struct({
      id: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      phase: phaseOf(Letters),
    })
    const mark = Transition.make({
      state: Flagged,
      input: Input,
      when: ({ state }) => Eq.is(state.phase._tag, 'Closed'),
      apply: ({ state }) => [
        Transition.set(
          state.id,
          Expr.when(Opt.isNone(draftOf<typeof Flagged.Type>(state.phase)), { then: 1, else: 2 }),
        ),
      ],
    })
    expect(Verdict.isTrue(await prove(Flagged, mark))).toBe(true)
  })

  it('stores a variant written whole without a key it does not declare (#915)', async () => {
    const closedWithDraft = { _tag: 'Closed' as const, draft: 'x' }
    const close = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state }) => [Transition.set(state.phase, closedWithDraft)],
    })
    const stepped = Result.getOrThrow(Transition.run(close, editing, { value: '' }))
    expect(stepped.phase).toStrictEqual({ _tag: 'Closed' })
    expect(accepts(Dialog)(stepped)).toBe(true)
    // Each reader asks what the write stores (`storesExactly`), which the Schema takes.
    expect(Verdict.isTrue(Abstract.checkTransition(Dialog, close))).toBe(true)
    expect(Verdict.isTrue(await prove(Dialog, close))).toBe(true)
  })

  it('does not prove a write into a field its variants give different Schemas', async () => {
    const write = Transition.make({
      state: MixedDialog,
      input: Input,
      apply: ({ state, input }) => [
        Transition.set(draftOf<typeof MixedDialog.Type>(state.phase), input.value),
      ],
    })
    expect(Verdict.isTrue(await prove(MixedDialog, write))).toBe(false)
  })

  it('does not prove a write under a union no literal field tells apart', async () => {
    expect(Verdict.isTrue(await prove(Untagged, untaggedWrite))).toBe(false)
  })
})

describe('Transition.footprint and Pairs', () => {
  // A tag written alone cannot change the variant (#715): opening writes the whole union.
  const open = Transition.make({
    state: Dialog,
    input: Input,
    apply: ({ state }) => [Transition.set(state.phase, { _tag: 'Editing', draft: '' })],
  })

  it('reads the tag of the union a write goes under', () => {
    expect(Transition.footprint(unguarded).reads.must).toContainEqual(['state', 'phase', '_tag'])
    // Replacing the whole union also overlaps the draft. Only the read identifies
    // the tag that decides whether the edit can run.
    const verdict = Pairs.commutes(unguarded, open)
    if (!Verdict.isUnknown(verdict)) throw Error('expected a read conflict')
    expect(verdict.reason).toContain('phase._tag')
  })

  it('pairs a change of variant with a write the variant decides, which do not commute', () => {
    const dialogs = Machine.make({ state: Dialog, transitions: { open, edit: unguarded } })
    const pair = Pairs.pairs(dialogs).find(each => each.name === 'open/edit')
    expect(pair !== undefined && Verdict.isTrue(pair.verdict)).toBe(false)
    expect(pair).toBeDefined()
    // From Closed, editing first is refused and opening first is not.
    const openThenEdit = Result.flatMap(Transition.run(open, closed, { value: 'x' }), next =>
      Transition.run(unguarded, next, { value: 'x' }),
    )
    expect(Result.isSuccess(openThenEdit)).toBe(true)
    expect(Result.isFailure(Transition.run(unguarded, closed, { value: 'x' }))).toBe(true)
  })
})

describe('Abstract.checkTransition', () => {
  it('does not answer True for a write under a union', () => {
    for (const transition of [unguarded, editingOnly]) {
      expect(Verdict.isTrue(Abstract.checkTransition(Dialog, transition))).toBe(false)
    }
    expect(Verdict.isTrue(Abstract.checkTransition(LettersDialog, lettersWrite))).toBe(false)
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
  /** What `Transition.run` leaves of each row: its draft, or the old one where it refuses. */
  const expected = (transition: Transition.Transition<DialogState, typeof Input.Type>) =>
    rows.map(row => {
      const next = Result.getOrElse(Transition.run(transition, row, { value: 'x' }), () => row)
      return [next.id, next.phase._tag, 'draft' in next.phase ? next.phase.draft : null]
    })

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
    '%s: leaves a row of another variant as it was, and writes the others',
    async dialect => {
      for (const transition of [unguarded, editingOnly, closedOnly]) {
        await reset(dialect)
        const update = Result.getOrThrow(
          Sql.toUpdate('dialogs', transition, { value: 'x' }, { dialect }),
        )
        await run(dialect, update.text, update.params)
        expect(await read(dialect)).toEqual(expected(transition))
      }
      expect(expected(unguarded).map(row => row[2])).toEqual([null, 'x', 'x'])
      expect(expected(editingOnly).map(row => row[2])).toEqual([null, 'x', 'old'])
    },
  )

  it('refuses a write under a union no literal field tells apart', () => {
    const lowered = Sql.toUpdate('dialogs', untaggedWrite, { value: 'x' }, { dialect: 'sqlite' })
    expect(Result.isFailure(lowered) && lowered.failure.message).toContain(
      'no literal field tells apart',
    )
  })

  it('lowers a guard on the tag as a comparison of its column', () => {
    const guarded = Transition.make({
      state: Dialog,
      input: Input,
      when: ({ state }) => Bool.and(Eq.is(state.phase._tag, 'Editing'), Ord.gt(state.id, 0)),
      apply: ({ state }) => [Transition.set(state.id, 0)],
    })
    const update = Result.getOrThrow(
      Sql.toUpdate('dialogs', guarded, { value: 'x' }, { dialect: 'sqlite' }),
    )
    expect(update.text).toContain('"phase__tag"')
  })
})
