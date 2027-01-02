/**
 * `Transition.replace`, the way of writing a struct or a union's variant
 * whole (plan §5.2, W5 step 5.3), and each reader's answer: evaluation
 * builds the value and drops the old variant's fields; the checker and the
 * prover hold each field to the member it is a value of and read a rule
 * through the record; SQL writes every column under the target, nulling those
 * of other variants; footprints and Pairs see one write of the whole; a
 * bundle refuses it by name; the codec and the hashes carry it.
 * `pnpm mutate packages/metakit/test/machine-payload-phases.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Transition, Verdict, writeProperties } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Graph from '@doeixd/metakit/graph'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { reasonOf } from './support/refusal.js'
import { under } from './support/witness.js'
import { refusedInvalid } from './support/refusedInvalid.js'

const Closed = Schema.TaggedStruct('Closed', {})
const Editing = Schema.TaggedStruct('Editing', { draft: Schema.String })
const Confirming = Schema.TaggedStruct('Confirming', { draft: Schema.String })
const Dialog = Schema.Struct({
  id: Schema.Int,
  saved: Schema.String,
  phase: Schema.Union([Closed, Editing, Confirming]),
})
type Dialog = typeof Dialog.Type
const Input = Schema.Struct({ value: Schema.String })

/** A size its variant takes only from 0 to 9, so a write of any integer can break it. */
const Picky = Schema.TaggedStruct('Picky', {
  size: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
})
const PickyDialog = Schema.Struct({
  id: Schema.Int,
  saved: Schema.String,
  phase: Schema.Union([Closed, Picky]),
})

const open = Transition.make({
  state: Dialog,
  input: Input,
  when: ({ state }) => Eq.is(state.phase._tag, 'Closed'),
  apply: ({ state }) => [Transition.replace(state.phase, Editing, { draft: state.saved })],
})
const ask = Transition.make({
  state: Dialog,
  input: Input,
  apply: ({ state, input }) => [
    Transition.replace(state.phase, Confirming, { draft: input.value }),
  ],
})
const close = Transition.make({
  state: Dialog,
  input: Input,
  apply: ({ state }) => [Transition.replace(state.phase, Closed, {})],
})

const closed: Dialog = { id: 1, saved: 's', phase: { _tag: 'Closed' } }
const editing: Dialog = { id: 2, saved: 's', phase: { _tag: 'Editing', draft: 'e' } }
const confirming: Dialog = { id: 3, saved: 's', phase: { _tag: 'Confirming', draft: 'c' } }
const rows = [closed, editing, confirming]

/** Whether `schema` takes `value` with no key it does not declare, which `Schema.is` ignores. */
const takes = (schema: Schema.Top) => (value: unknown) =>
  Result.isSuccess(
    Schema.decodeUnknownResult(Schema.toType(schema))(value, { onExcessProperty: 'error' }),
  )

const prove = <S extends Schema.Top>(
  schema: S,
  transition: Transition.Transition<S['Type'], typeof Input.Type>,
) => Effect.runPromise(Prove.transition(schema, transition, { timeoutMs: 10_000 }))

describe('Transition.replace', () => {
  it('writes the variant whole: the old variant’s fields are gone', () => {
    expect(Result.getOrThrow(Transition.run(ask, editing, { value: 'x' }))).toEqual({
      ...editing,
      phase: { _tag: 'Confirming', draft: 'x' },
    })
    const done = Result.getOrThrow(Transition.run(close, confirming, { value: '' }))
    expect(done.phase).toEqual({ _tag: 'Closed' })
    expect(takes(Dialog)(done)).toBe(true)
  })

  it('takes a field from the state before the step', () => {
    expect(Result.getOrThrow(Transition.run(open, closed, { value: '' })).phase).toEqual({
      _tag: 'Editing',
      draft: 's',
    })
  })

  it('is refused where a field’s value is', () => {
    const Counted = Schema.Struct({
      n: Schema.Int,
      pair: Schema.Struct({ x: Schema.Int, y: Schema.Int }),
    })
    const overflow = Transition.make({
      state: Counted,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.replace(state.pair, Counted.fields.pair, {
          x: Num.add(state.n, Number.MAX_SAFE_INTEGER),
          y: 0,
        }),
      ],
    })
    const stepped = Transition.run(overflow, { n: 1, pair: { x: 0, y: 0 } }, {})
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Evaluation')
  })

  it('holds a field its member keeps as an Option as one', () => {
    const Held = Schema.Struct({
      pair: Schema.Struct({ x: Schema.Int, note: Schema.Option(Schema.String) }),
    })
    const write = (note: string | null) =>
      Transition.make({
        state: Held,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.replace(state.pair, Held.fields.pair, { x: 1, note })],
      })
    const before = { pair: { x: 0, note: Option.none() } }
    expect(Result.getOrThrow(Transition.run(write('n'), before, {})).pair.note).toEqual(
      Option.some('n'),
    )
    expect(Result.getOrThrow(Transition.run(write(null), before, {})).pair.note).toEqual(
      Option.none(),
    )
  })

  it('leaves out an optional key it is not given', () => {
    const Tagged = Schema.Struct({
      pair: Schema.Struct({ x: Schema.Int, note: Schema.optionalKey(Schema.String) }),
    })
    const write = Transition.make({
      state: Tagged,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.replace(state.pair, Tagged.fields.pair, { x: 2 })],
    })
    const after = Result.getOrThrow(Transition.run(write, { pair: { x: 0, note: 'n' } }, {}))
    expect(after.pair).toEqual({ x: 2 })
    expect(Object.hasOwn(after.pair, 'note')).toBe(false)
  })

  it('throws where it is defined for a Schema that is not the target’s, a field missing or one extra', () => {
    const Other = Schema.TaggedStruct('Editing', { draft: Schema.String })
    expect(() =>
      Transition.make({
        state: Dialog,
        input: Input,
        apply: ({ state }) => [Transition.replace(state.phase, Other, { draft: '' })],
      }),
    ).toThrow(/not a member of the union "phase" holds/)
    const fields = { draft: 'x', extra: 1 }
    expect(() =>
      Transition.make({
        state: Dialog,
        input: Input,
        apply: ({ state }) => [Transition.replace(state.phase, Editing, fields)],
      }),
    ).toThrow(/"extra" is not a field of the value "phase" takes/)
    const none = {}
    expect(() =>
      Transition.make({
        state: Dialog,
        input: Input,
        // @ts-expect-error an Editing variant needs its draft
        apply: ({ state }) => [Transition.replace(state.phase, Editing, none)],
      }),
    ).toThrow(/the value of "phase" needs its "draft"/)
  })

  it('is the replace way, which twice is once and commutes with nothing', () => {
    expect(Transition.wayOf(ask.writes[0]!)._tag).toBe('replace')
    expect(Transition.wayOf(close.writes[0]!)._tag).toBe('replace')
    expect(writeProperties.replace).toEqual({ commutes: {}, idempotent: 'always' })
  })
})

describe('the checker and the prover', () => {
  it('prove a variant written whole from fields that fit it', async () => {
    for (const transition of [open, ask, close]) {
      expect(Verdict.isTrue(Abstract.checkTransition(Dialog, transition))).toBe(true)
      expect(Verdict.isTrue(await prove(Dialog, transition))).toBe(true)
    }
  })

  it('refute a field its member refuses, with a witness that replays', async () => {
    const write = Transition.make({
      state: PickyDialog,
      input: Input,
      apply: ({ state, input }) => [Transition.replace(state.phase, Picky, { size: state.id })],
    })
    expect(Verdict.isTrue(Abstract.checkTransition(PickyDialog, write))).toBe(false)
    const verdict = await prove(PickyDialog, write)
    if (!Verdict.isFalse(verdict) || Option.isNone(verdict.witness)) {
      throw new Error(`expected a witness, got ${JSON.stringify(verdict)}`)
    }
    const stepped = Transition.run(
      write,
      Schema.decodeUnknownSync(PickyDialog)(under(verdict.witness.value, 'state')),
      Schema.decodeUnknownSync(Input)(under(verdict.witness.value, 'input')),
    )
    expect(refusedInvalid(stepped)).toBe(true)
    // A literal its member takes is proved.
    const fits = Transition.make({
      state: PickyDialog,
      input: Input,
      apply: ({ state }) => [Transition.replace(state.phase, Picky, { size: 9 })],
    })
    expect(Verdict.isTrue(Abstract.checkTransition(PickyDialog, fits))).toBe(true)
    expect(Verdict.isTrue(await prove(PickyDialog, fits))).toBe(true)
  })

  it('the checker does not prove a field given a value its Schema may refuse', () => {
    const Given = Schema.Struct({
      number: Schema.Finite,
      text: Schema.String,
      none: Schema.NullOr(Schema.Int),
    })
    const Held = Schema.TaggedStruct('Held', {
      number: Schema.Int,
      text: Schema.String.check(Schema.isMinLength(3)),
      none: Schema.Int,
    })
    const State = Schema.Struct({ held: Schema.Union([Closed, Held]) })
    const fits = { number: 1, text: 'abc', none: 1 }
    const verdictOf = (field?: keyof typeof fits) =>
      Abstract.checkTransition(
        State,
        Transition.make({
          state: State,
          input: Given,
          apply: ({ state, input }) => [
            Transition.replace(
              state.held,
              Held,
              (field === undefined ? fits : { ...fits, [field]: input[field] }) as typeof fits,
            ),
          ],
        }),
      )
    expect(Verdict.isTrue(verdictOf())).toBe(true)
    for (const field of ['number', 'text', 'none'] as const)
      expect([field, Verdict.isTrue(verdictOf(field))]).toEqual([field, false])
  })

  it('do not prove an arbitrary integer is even', async () => {
    const Even = Schema.TaggedStruct('Even', { n: Schema.Int.check(Schema.isMultipleOf(2)) })
    const EvenDialog = Schema.Struct({
      id: Schema.Int,
      saved: Schema.String,
      phase: Schema.Union([Closed, Even]),
    })
    const write = Transition.make({
      state: EvenDialog,
      input: Input,
      apply: ({ state }) => [Transition.replace(state.phase, Even, { n: state.id })],
    })
    expect(Verdict.isTrue(Abstract.checkTransition(EvenDialog, write))).toBe(false)
    expect(Verdict.isTrue(await prove(EvenDialog, write))).toBe(false)
  })

  it('report the field whose pattern no goal checks in a whole replacement', async () => {
    const Named = Schema.TaggedStruct('Named', {
      name: Schema.String.check(Schema.isPattern(/^user-/)),
    })
    const State = Schema.Struct({ phase: Schema.Union([Closed, Named]) })
    const write = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.replace(state.phase, Named, { name: input.value })],
    })
    const stepped = Transition.run(write, { phase: { _tag: 'Closed' } }, { value: 'guest' })
    expect(refusedInvalid(stepped)).toBe(true)
    expect(await prove(State, write)).toMatchObject({
      _tag: 'Unknown',
      reason: 'a write to "phase.name" no goal says, written whole',
    })
  })

  it('read a rule through the record: a field the variant written lacks is null', async () => {
    // Confirming holds a draft other than the saved text.
    const { phase, within } = Machine.phases(Dialog, state => state.phase)
    const Asking = Dialog.pipe(
      Expr.refine($ => within(phase.Confirming, asking => Bool.not(Eq.is(asking.draft, $.saved))), {
        message: 'asks only of a changed draft',
      }),
    )
    const askAlways = Transition.make({
      state: Asking,
      input: Input,
      apply: ({ state, input }) => [
        Transition.replace(state.phase, Confirming, { draft: input.value }),
      ],
    })
    const askChanged = Transition.make({
      state: Asking,
      input: Input,
      when: ({ state, input }) => Bool.not(Eq.is(input.value, state.saved)),
      apply: ({ state, input }) => [
        Transition.replace(state.phase, Confirming, { draft: input.value }),
      ],
    })
    const closeAlways = Transition.make({
      state: Asking,
      input: Input,
      apply: ({ state }) => [Transition.replace(state.phase, Closed, {})],
    })
    expect(Verdict.isFalse(await prove(Asking, askAlways))).toBe(true)
    expect(Verdict.isTrue(await prove(Asking, askChanged))).toBe(true)
    expect(Verdict.isTrue(await prove(Asking, closeAlways))).toBe(true)
  })

  it('hold a conditional to the branch it takes', async () => {
    const choose = (otherwise: number) =>
      Transition.make({
        state: PickyDialog,
        input: Input,
        apply: ({ state, input }) => [
          Transition.set(
            state.phase,
            Expr.when(Eq.is(input.value, 'a'), {
              then: Transition.replace(state.phase, Picky, { size: 1 }).value,
              else: Transition.replace(state.phase, Picky, { size: otherwise }).value,
            }),
          ),
        ],
      })
    expect(Verdict.isTrue(await prove(PickyDialog, choose(5)))).toBe(true)
    expect(Verdict.isFalse(await prove(PickyDialog, choose(12)))).toBe(true)
    // The checker does not refute a branch it cannot tell is taken.
    expect(Verdict.isFalse(Abstract.checkTransition(PickyDialog, choose(12)))).toBe(false)
  })
})

describe('footprints, Pairs, bundles and the codec', () => {
  it('see one write of the whole, which reads its fields’ values', () => {
    const footprint = Transition.footprint(open)
    expect(footprint.writes).toEqual({ root: Graph.Root.Env, must: [['state', 'phase']], may: [] })
    expect(Graph.ofState(footprint).reads.must).toContainEqual(['saved'])
  })

  it('do not take two replaces of one path to commute', () => {
    const dialogs = Machine.make({ state: Dialog, transitions: { ask, close } })
    for (const pair of Pairs.pairs(dialogs)) {
      if (pair.name === 'ask/close') expect(Verdict.isTrue(pair.verdict)).toBe(false)
    }
    // Asking then closing leaves a closed dialog, closing then asking an asking one.
    const either = (first: typeof ask, second: typeof ask) =>
      Result.flatMap(Transition.run(first, editing, { value: 'x' }), next =>
        Transition.run(second, next, { value: 'x' }),
      )
    expect(either(ask, close)).not.toEqual(either(close, ask))
  })

  it('refuses it by name in a bundle', async () => {
    const encoded = await Effect.runPromise(
      Effect.result(Artifact.encodeTransitionBundle(open, { profile: Language.safeIntK3 })),
    )
    expect(Result.isFailure(encoded)).toBe(true)
    expect(JSON.stringify(encoded)).toContain(
      'a write by way of \\"replace\\" is outside the profile',
    )
  })

  it('carries it through the codec and the hashes', async () => {
    const value = open.writes[0]!.value
    const decoded = await Effect.runPromise(
      Artifact.encodeExpr(value).pipe(
        Effect.flatMap(encoded =>
          Artifact.decodeExpr(encoded, {
            env: { state: Dialog, input: Input },
            result: Dialog.fields.phase,
          }),
        ),
      ),
    )
    expect(Expr.evaluate(decoded, { state: closed, input: { value: '' } })).toEqual({
      _tag: 'Editing',
      draft: 's',
    })
    const hashes = await Effect.runPromise(Artifact.transitionHashes(open))
    expect(hashes.executable).toMatch(/^sha256:/)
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
  const reset = async (dialect: Sql.SqlDialect) => {
    await run(dialect, 'DELETE FROM "dialogs"')
    for (const row of rows) {
      await run(
        dialect,
        'INSERT INTO "dialogs" VALUES ($1, $2, $3, $4)'.replace(/\$\d/g, m =>
          dialect === 'sqlite' ? '?' : m,
        ),
        [row.id, row.saved, row.phase._tag, 'draft' in row.phase ? row.phase.draft : null],
      )
    }
  }
  const read = async (dialect: Sql.SqlDialect) =>
    (
      await run(dialect, 'SELECT "id", "phase__tag", "phase_draft" FROM "dialogs" ORDER BY "id"')
    ).map(row => [row['id'], row['phase__tag'], row['phase_draft']])
  /** What `Transition.run` leaves of each row: its variant, or the old one where it refuses. */
  const expected = (transition: Transition.Transition<Dialog, typeof Input.Type>) =>
    rows.map(row => {
      const next = Result.getOrElse(Transition.run(transition, row, { value: 'x' }), () => row)
      return [next.id, next.phase._tag, 'draft' in next.phase ? next.phase.draft : null]
    })

  beforeAll(async () => {
    pg = await PGlite.create()
    lite = new DatabaseSync(':memory:')
    const ddl =
      'CREATE TABLE "dialogs" ("id" INTEGER PRIMARY KEY, "saved" TEXT NOT NULL, "phase__tag" TEXT NOT NULL, "phase_draft" TEXT)'
    await run('postgres', ddl)
    await run('sqlite', ddl)
  }, 60_000)
  afterAll(async () => {
    await pg?.close()
    lite?.close()
  })

  it.each(dialects)(
    '%s: writes every column of the variant and nulls the others’',
    async dialect => {
      for (const transition of [open, ask, close]) {
        await reset(dialect)
        const update = Result.getOrThrow(
          Sql.toUpdate('dialogs', transition, { value: 'x' }, { dialect }),
        )
        await run(dialect, update.text, update.params)
        expect(await read(dialect)).toEqual(expected(transition))
      }
      expect(expected(close).map(row => row[2])).toEqual([null, null, null])
      expect(expected(open).map(row => row[1])).toEqual(['Editing', 'Editing', 'Confirming'])
    },
  )

  it.each(dialects)(
    '%s: nulls a column the variant written lacks, where a field is computed',
    async dialect => {
      const Timer = Schema.Struct({
        n: Schema.Int,
        ph: Schema.Union([
          Schema.TaggedStruct('Running', { ticks: Schema.Int }),
          Schema.TaggedStruct('Paused', { ticks: Schema.Int, note: Schema.String }),
        ]),
      })
      const [Running] = Timer.fields.ph.members
      const resume = Transition.make({
        state: Timer,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.replace(state.ph, Running, { ticks: state.n })],
      })
      await run(dialect, 'DROP TABLE IF EXISTS "timers"')
      await run(
        dialect,
        'CREATE TABLE "timers" ("n" INTEGER, "ph__tag" TEXT, "ph_ticks" INTEGER, "ph_note" TEXT)',
      )
      await run(dialect, `INSERT INTO "timers" VALUES (7, 'Paused', 2, 'why')`)
      const update = Result.getOrThrow(Sql.toUpdate('timers', resume, {}, { dialect }))
      await run(dialect, update.text, update.params)
      const [row] = await run(dialect, 'SELECT "ph__tag", "ph_ticks", "ph_note" FROM "timers"')
      expect([row?.['ph__tag'], row?.['ph_ticks'], row?.['ph_note']]).toEqual(['Running', 7, null])
      const stepped = Result.getOrThrow(
        Transition.run(resume, { n: 7, ph: { _tag: 'Paused', ticks: 2, note: 'why' } }, {}),
      )
      expect(stepped.ph).toEqual({ _tag: 'Running', ticks: 7 })
    },
  )

  it.each(dialects)(
    '%s: leaves unwritten a row whose variant written would break its check (W12 item 66)',
    async dialect => {
      const Timer = Schema.Struct({
        n: Schema.Int,
        ph: Schema.Union([
          Schema.TaggedStruct('Running', {
            ticks: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
          }),
          Schema.TaggedStruct('Paused', { ticks: Schema.Int, note: Schema.String }),
        ]),
      })
      const [Running] = Timer.fields.ph.members
      const resume = Transition.make({
        state: Timer,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.replace(state.ph, Running, { ticks: state.n })],
      })
      const seeds = [7, 12].map(n => ({
        n,
        ph: { _tag: 'Paused' as const, ticks: 2, note: 'why' },
      }))
      expect(seeds.map(seed => refusedInvalid(Transition.run(resume, seed, {})))).toEqual([
        false,
        true,
      ])
      await run(dialect, 'DROP TABLE IF EXISTS "timers"')
      await run(
        dialect,
        'CREATE TABLE "timers" ("n" INTEGER, "ph__tag" TEXT, "ph_ticks" INTEGER, "ph_note" TEXT)',
      )
      await run(
        dialect,
        `INSERT INTO "timers" VALUES (7, 'Paused', 2, 'why'), (12, 'Paused', 2, 'why')`,
      )
      const update = Result.getOrThrow(Sql.toUpdate('timers', resume, {}, { dialect }))
      await run(dialect, update.text, update.params)
      const rows = await run(
        dialect,
        'SELECT "n", "ph__tag", "ph_ticks", "ph_note" FROM "timers" ORDER BY "n"',
      )
      expect(rows.map(row => [row['ph__tag'], row['ph_ticks'], row['ph_note']])).toEqual([
        ['Running', 7, null],
        ['Paused', 2, 'why'],
      ])
    },
  )

  it('refuses a struct copied whole by name', () => {
    const copy = Transition.make({
      state: Schema.Struct({
        a: Schema.Struct({ x: Schema.Int }),
        b: Schema.Struct({ x: Schema.Int }),
      }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, state.b)],
    })
    const lowered = Sql.toUpdate('t', copy, {}, { dialect: 'sqlite' })
    expect(reasonOf(lowered)).toBe(
      'the write of a: "state.b" is copied whole, and a struct read whole has no column',
    )
  })
})
