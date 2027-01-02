/**
 * Torture: random steps over a random row Schema, run as `UPDATE`s on
 * Postgres (PGlite) and SQLite (`node:sqlite`) through `Sql.toUpdate`,
 * `Drizzle.toUpdate` and the stored statement. After each step every column
 * of every row holds what `Transition.step` leaves: the next state where the
 * step answers, the state as it was where it refuses or its guard is not
 * met. The steps of one table follow each other on the same rows, so a
 * value a step stored in another form than evaluation holds it in is met by
 * the ones after it. A step a door declines by name is left out for all, and
 * the doors that decline are compared.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * draws. Broken in turn:
 * `pnpm mutate packages/metakit-drizzle/test/torture-steps.mutations.ts`.
 */
import { Cause, Effect, Exit, Option, Result, Schema } from 'effect'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import { Num, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as Drizzle from '../src/index.js'
import { dialects, shown, shrink } from '../../metakit/test/support/sqlStress.js'
import { drizzleQuery } from './support/drizzleQuery.js'
import {
  clash,
  createTable,
  drawRow,
  declinedOperations,
  drawStatedTable,
  drawTable,
  drizzleTable,
  insertInto,
  open,
  binder,
  formsOf,
  givenBefore,
  partsOf,
  readsBound,
  reasonOf,
  reportCounts,
  tally,
  seedOf,
  seeded,
  tableOf,
  termsOver,
  times,
  type Database,
  type Dialect,
  type Given,
  type Row,
  type Table_,
} from './support/tortureRows.js'
import {
  boundStep,
  drawStep,
  termsOf,
  heldBy,
  readColumns,
  shownStep,
  smallerStep,
  transitionOf,
  type Step,
  type StepTransition,
} from './support/tortureSteps.js'

const SEED = seedOf(20261225)
const TABLES = times(24)
const ROWS = 12
const STEPS = 30
const BOUND = { any: 20, stated: 50 }

const doors = ['Sql.toUpdate', 'Drizzle.toUpdate', 'stored toUpdate'] as const
type Door = (typeof doors)[number]

type Said =
  | { readonly _tag: 'sql'; readonly text: string; readonly params: ReadonlyArray<unknown> }
  | { readonly _tag: 'refused'; readonly message: string }
  | { readonly _tag: 'threw'; readonly message: string }

const ask = async (
  door: Door,
  dialect: Dialect,
  table: Table_,
  name: string,
  transition: StepTransition,
  input: Given,
): Promise<Said> => {
  type Lowered = Result.Result<
    { readonly text: string; readonly params: ReadonlyArray<unknown> },
    { readonly message: string }
  >
  const said = (lowered: Lowered): Said =>
    Result.isSuccess(lowered)
      ? { _tag: 'sql', text: lowered.success.text, params: lowered.success.params }
      : { _tag: 'refused', message: lowered.failure.message }
  try {
    switch (door) {
      case 'Sql.toUpdate':
        return said(Sql.toUpdate(name, transition, input, { dialect }))
      case 'Drizzle.toUpdate': {
        const into = drizzleTable(table, dialect, name)
        return said(
          Result.map(Drizzle.toUpdate(transition, input, into, { dialect }), ({ set, where }) => {
            const sets = Object.entries(set).map(
              ([key, value]) => sql`${sql.identifier(key)} = ${value}`,
            )
            return drizzleQuery(
              dialect,
              sql`UPDATE ${into} SET ${sql.join(sets, sql`, `)} WHERE ${where}`,
            )
          }),
        )
      }
      case 'stored toUpdate': {
        const lower = (under: Given) => SqlStored.toUpdate(name, transition, under, { dialect })
        const kept = await Effect.runPromiseExit(
          Effect.result(lower(givenBefore)).pipe(
            Effect.andThen(Effect.result(lower(input))),
            Effect.provide(Artifact.EvidenceStore.layerMemory),
          ),
        )
        return Exit.match(kept, {
          onFailure: cause => ({ _tag: 'threw', message: Cause.pretty(cause) }),
          onSuccess: answer => said(Result.map(answer, each => each.sql)),
        })
      }
    }
  } catch (error) {
    return { _tag: 'threw', message: String(error) }
  }
}

const made = (table: Table_, step: Step): StepTransition | undefined => {
  try {
    return transitionOf(table, step)
  } catch {
    return undefined
  }
}

const next = (transition: StepTransition, state: Row, input: Given): Row => {
  const stepped = Transition.step(transition, state, input)
  return Result.isSuccess(stepped) ? stepped.success.state : state
}

/**
 * Open (#951, lowering 28, PLACES). Postgres works out a value made of parameters alone while it
 * plans, before the WHERE that refuses it is asked, so it raises where evaluation refuses, and
 * writes nothing. The walk lets this one fault by. The case below by name is `it.fails` for it:
 * when the lowering holds, that case goes red, and both go.
 */
const raisesInPlan = (
  dialect: Dialect,
  door: Door,
  step: Step,
  got: unknown,
  said: ReturnType<typeof Transition.step>,
): boolean =>
  dialect === 'postgres' &&
  door === 'stored toUpdate' &&
  got === 'raised error: bigint out of range' &&
  Result.isFailure(said) &&
  step.writes.some(({ value }) =>
    termsOf(value).some(spec => spec.k === 'op' && partsOf(spec).every(({ k }) => k !== 'place')),
  )

const same = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>) => shown(a) === shown(b)

describe.each(dialects)('%s', dialect => {
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
  }, 60_000)
  afterAll(() => db.close())

  const refill = async (table: Table_, name: string, states: ReadonlyArray<Row>) => {
    await db.exec(`DELETE FROM "${name}"`)
    const stored = await insertInto(db, table, name, states)
    const lost = stored.find(Result.isFailure)
    if (lost !== undefined) throw new Error(`storing a row of ${table.label}: ${lost.failure}`)
  }

  /** What `step` by `door` leaves of `state` alone, where it is not what evaluation leaves. */
  const onRow = async (door: Door, table: Table_, step: Step, state: Row, input: Given) => {
    const transition = made(table, step)
    if (transition === undefined) return undefined
    const asked = await ask(door, dialect, table, 'one', transition, input)
    if (asked._tag === 'refused') return undefined
    const want = heldBy(table, next(transition, state, input))
    if (asked._tag === 'threw') return { sql: '', want, got: asked.message }
    await refill(table, 'one', [state])
    const ran = await db.run(asked.text, asked.params)
    const [got = []] = await readColumns(db, table, 'one')
    return Result.isSuccess(ran) && same(got, want)
      ? undefined
      : {
          sql: `${asked.text} -- ${shown(asked.params)}`,
          want,
          got: Result.isFailure(ran) ? `raised ${ran.failure}` : got,
        }
  }

  // The first mix draws whatever a row declares, which keeps the refusals honest; the second only
  // what an UPDATE takes, so that most of its steps are compared.
  it.each(['any', 'stated'] as const)(
    'each UPDATE leaves every row as Transition.step does, one step after another: %s Schemas',
    async mix => {
      const draw = seeded(SEED + (dialect === 'postgres' ? 11 : 12) + (mix === 'any' ? 0 : 20))
      const found: Array<string> = []
      const lowered = tally()
      const declined = tally()
      const drew = tally()
      const forms = tally()
      let asks = 0
      let compared = 0
      let changed = 0
      let refused = 0
      let unbuilt = 0
      let raisedInPlan = 0
      const walk = walkUntil(TABLES, () => ({
        changed: [changed, 101],
        refused: [refused, 101],
        ...Object.fromEntries(doors.map(door => [door, [lowered.of(door), 21]])),
        // Counted as they ran: a statement refused by name holds no parameter to a database.
        ...Object.fromEntries(
          ['a guard of a parameter', 'a write of a parameter'].map(kind => [
            kind,
            [lowered.of(kind), BOUND[mix]],
          ]),
        ),
      }))
      for (const _ of walk) {
        const table =
          mix === 'any' ? drawTable(draw, dialect, true) : drawStatedTable(draw, dialect)
        if (clash(table, dialect) !== 'none') continue
        let states: ReadonlyArray<Row> = Array.from({ length: ROWS }, () => drawRow(table, draw))
        for (const name of ['s0', 's1', 's2', 'one']) {
          await db.exec(`DROP TABLE IF EXISTS "${name}"`)
          await db.exec(createTable(table, dialect, name))
          await refill(table, name, states)
        }
        for (let at = 0; at < STEPS; at++) {
          const terms = termsOver(
            table,
            draw,
            dialect,
            states,
            mix === 'any' ? undefined : declinedOperations,
          )
          const drawn = drawStep(table, draw, terms)
          const beside = terms.given()
          // Half of the steps take their own literals as parameters: only a stored statement binds one.
          const bound = binder(beside)
          const step = at % 2 === 0 ? drawn : boundStep(bound.bind, drawn)
          const input = at % 2 === 0 ? beside : bound.given()
          const transition = made(table, step)
          if (transition === undefined || step.writes.length === 0) {
            unbuilt++
            continue
          }
          const after = states.map(state => next(transition, state, input))
          for (const state of states) for (const form of formsOf(table, state)) forms.add(form)
          const answers = states.map(state => Transition.step(transition, state, input))
          const behind: Array<string> = []
          let ran = 0
          for (const [index, door] of doors.entries()) {
            const name = `s${index}`
            const asked = await ask(door, dialect, table, name, transition, input)
            asks++
            if (asked._tag !== 'refused') compared++
            if (asked._tag === 'refused') {
              declined.add(reasonOf(asked.message))
              behind.push(name)
              continue
            }
            ran++
            lowered.add(door)
            if (door === 'stored toUpdate') {
              if (Option.exists(step.when, readsBound)) lowered.add('a guard of a parameter')
              if (step.writes.some(({ value }) => termsOf(value).some(readsBound)))
                lowered.add('a write of a parameter')
            }
            let wrong = -1
            let raised = ''
            if (asked._tag === 'sql') {
              const done = await db.run(asked.text, asked.params)
              const got = await readColumns(db, table, name)
              if (Result.isFailure(done)) raised = done.failure
              wrong = after.findIndex((state, row) => !same(got[row]!, heldBy(table, state)))
              if (wrong < 0 && raised === '') continue
            }
            behind.push(name)
            // One row at a time says which row it is, and then how small the step can be.
            const rows = [...states.keys()]
            const order = wrong < 0 ? rows : [wrong, ...rows.filter(row => row !== wrong)]
            let row = -1
            for (const each of order) {
              if ((await onRow(door, table, step, states[each]!, input)) === undefined) continue
              row = each
              break
            }
            if (row < 0) {
              found.push(
                `seed ${SEED} ${dialect} ${door} over the table alone: ${raised}; ${shownStep(step)}`,
              )
              continue
            }
            const small = await shrink(
              step,
              smallerStep,
              async each => (await onRow(door, table, each, states[row]!, input)) !== undefined,
            )
            const fault = (await onRow(door, table, small, states[row]!, input))!
            const said = Transition.step(transitionOf(table, small), states[row]!, input)
            if (raisesInPlan(dialect, door, small, fault.got, said)) {
              raisedInPlan++
              continue
            }
            const names = new Set([
              ...small.writes.map(each => each.at[0]),
              ...[...JSON.stringify(small).matchAll(/"path":\["((?:[^"\\]|\\.)*)"/g)].map(
                each => JSON.parse(`"${each[1]!}"`) as unknown,
              ),
            ])
            found.push(
              [
                `seed ${SEED} ${dialect} ${door}`,
                `schema ${tableOf(table.fields.filter(([name]) => names.has(name))).label}`,
                `state ${shown(Object.fromEntries(Object.entries(states[row]!).filter(([name]) => names.has(name)))).slice(0, 500)}`,
                `step ${shownStep(small).slice(0, 700)}`,
                `input ${shown(input)}`,
                `sql ${fault.sql.slice(0, 1200)}`,
                `evaluation ${Result.isSuccess(said) ? 'answers' : `refuses (${said.failure.message})`}`,
                ...(typeof fault.got === 'string'
                  ? [`database ${fault.got}`]
                  : table.places.flatMap(({ path }, column) =>
                      shown(fault.got[column]) === shown(fault.want[column])
                        ? []
                        : [
                            `  ${JSON.stringify(path)}: evaluation ${shown(fault.want[column]).slice(0, 200)}, database ${shown(fault.got[column]).slice(0, 200)}`,
                          ],
                    )),
              ].join('\n  '),
            )
          }
          if (ran > 0) {
            refused += answers.filter(Result.isFailure).length
            changed += after.filter((state, row) => state !== states[row]).length
            for (const { by, value } of step.writes) drew.add(`${by} ${value.k}`)
            states = after
            for (const name of behind) await refill(table, name, states)
          }
        }
      }
      reportCounts({
        file: `steps ${mix}`,
        share: compared / asks,
        dialect,
        seed: SEED,
        changed,
        refused,
        unbuilt,
        raisedInPlan,
        lowered: lowered.all(),
        drew: drew.all(),
        forms: forms.all(),
        declined: declined.all(),
      })
      expect(found.length === 0 ? '' : `${found.length} faults\n${found.join('\n')}`).toBe('')
      // Six deviations under the mean of eight seeds at a quarter of the size: 0.846, and 0.019 each.
      if (mix === 'stated') expect(compared / asks).toBeGreaterThan(0.73)
      expect(walk.short()).toEqual([])
    },
    600_000,
  )

  it('an undefined copied into a required place is refused, as the step refuses it', async () => {
    const copy = Transition.make({
      state: Schema.Struct({ from: Schema.UndefinedOr(Schema.Boolean), to: Schema.Boolean }),
      input: Schema.Struct({}),
      // cast: the type refuses the copy, which a drawn or stored step may still make.
      apply: ({ state }) => [Transition.set(state.to, state.from as never)],
    })
    expect(Result.isFailure(Transition.step(copy, { from: undefined, to: true }, {}))).toBe(true)
    await db.exec('DROP TABLE IF EXISTS "st6"')
    await db.exec('CREATE TABLE "st6" ("from" boolean, "to" boolean)')
    await db.exec('INSERT INTO "st6" VALUES (NULL, TRUE)')
    const lowered = Sql.toUpdate('st6', copy, {}, { dialect })
    if (Result.isSuccess(lowered)) await db.run(lowered.success.text, lowered.success.params)
    const left = await db.run('SELECT count(*) AS "n" FROM "st6" WHERE "to" IS NOT NULL')
    expect(Result.map(left, rows => rows.map(each => Number(each['n'])))).toEqual(
      Result.succeed([1]),
    )
  })

  it('a null in a required struct of nullable fields is refused, as the step refuses it', async () => {
    const Inner = Schema.Struct({ x: Schema.NullOr(Schema.String) })
    const Outer = Schema.Struct({ inner: Inner, n: Schema.Int })
    const replace = Transition.make({
      state: Schema.Struct({ outer: Outer, n: Schema.Int }),
      input: Schema.Struct({}),
      apply: ({ state }) => [
        // cast: the type refuses the null, which a value read from outside may still be.
        Transition.replace(state.outer, Outer, { inner: null as never, n: state.n }),
      ],
    })
    expect(
      Result.isFailure(Transition.step(replace, { outer: { inner: { x: 'k' }, n: 1 }, n: 2 }, {})),
    ).toBe(true)
    await db.exec('DROP TABLE IF EXISTS "st2"')
    await db.exec('CREATE TABLE "st2" ("outer_inner_x" text, "outer_n" integer, "n" integer)')
    await db.exec(`INSERT INTO "st2" VALUES ('k', 1, 2)`)
    const lowered = Sql.toUpdate('st2', replace, {}, { dialect })
    if (Result.isSuccess(lowered)) await db.run(lowered.success.text, lowered.success.params)
    const left = await db.run('SELECT "outer_inner_x" AS "x" FROM "st2"')
    expect(left).toEqual(Result.succeed([{ x: 'k' }]))
  })

  // The walk's own of the kind: seeds 117970191 and 87511803 of the long run (`raisesInPlan`).
  const planned = dialect === 'postgres' ? it.fails : it
  planned('a product of two inputs too large to hold is refused, not raised', async () => {
    const scale = Transition.make({
      state: Schema.Struct({ order: Schema.Int }),
      input: Schema.Struct({ by: Schema.Int, times: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.set(state.order, Num.add(state.order, Num.mul(input.by, input.times))),
      ],
    })
    const given = { by: 3002, times: -9007199254740989 }
    expect(Result.isFailure(Transition.step(scale, { order: 0 }, given))).toBe(true)
    await db.exec('DROP TABLE IF EXISTS "st8"')
    await db.exec('CREATE TABLE "st8" ("order" bigint)')
    await db.exec('INSERT INTO "st8" VALUES (0)')
    // A stored statement keeps its inputs as parameters; `Sql.toUpdate` knows them, and refuses by name.
    const { sql: kept } = await Effect.runPromise(
      SqlStored.toUpdate('st8', scale, given, { dialect }).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    expect(await db.run(kept.text, kept.params)).toEqual(Result.succeed([]))
    const left = await db.run('SELECT "order" FROM "st8"')
    expect(Result.map(left, rows => rows.map(each => Number(each['order'])))).toEqual(
      Result.succeed([0]),
    )
  })

  it('text holding a NUL is written where the place asks only that it is not empty', async () => {
    // Postgres text cannot hold a NUL.
    const text = dialect === 'sqlite' ? 'a\u0000' : 'a'
    const copy = Transition.make({
      state: Schema.Struct({ $: Schema.String, TRUE: Schema.NullOr(Schema.NonEmptyString) }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.TRUE, state.$)],
    })
    expect(Transition.step(copy, { $: text, TRUE: null }, {})).toMatchObject(
      Result.succeed({ state: { TRUE: text } }),
    )
    await db.exec('DROP TABLE IF EXISTS "st7"')
    await db.exec('CREATE TABLE "st7" ("$" text, "TRUE" text)')
    await db.run(
      `INSERT INTO "st7" VALUES (${dialect === 'sqlite' ? "'a' || char(0)" : "'a'"}, NULL)`,
      [],
    )
    const lowered = Result.getOrThrow(Sql.toUpdate('st7', copy, {}, { dialect }))
    expect(Result.isSuccess(await db.run(lowered.text, lowered.params))).toBe(true)
    const left = await db.run('SELECT count(*) AS "n" FROM "st7" WHERE "TRUE" = "$"')
    expect(Result.map(left, rows => rows.map(each => Number(each['n'])))).toEqual(
      Result.succeed([1]),
    )
  })
})
