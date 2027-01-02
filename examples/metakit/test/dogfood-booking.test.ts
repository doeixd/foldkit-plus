import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Equal, Hash, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import { CalendarDay, Id, Money } from '@doeixd/metakit/domain'
import * as History from '@doeixd/metakit/history'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredStructured from '@doeixd/metakit/lowered/structured'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as Store from '@doeixd/metakit/store'
import * as StoreCheck from '@doeixd/metakit/store/check'
import * as Temporal from '@doeixd/metakit/temporal'
import * as Time from '@doeixd/metakit/time'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import * as Transition from '@doeixd/metakit/transition'
import { matchers } from '@doeixd/metakit/vitest'
import {
  Booking,
  BookingKeySchema,
  BookingList,
  BookingMachine,
  BookingRefs,
  BookingRow,
  BookingStatus,
  BoundedDay,
  CalendarBookMachine,
  ClientBookingMachine,
  CompiledBookingList,
  PatchBookingStatus,
  PostImplementationDefinitions,
  PreImplementationDefinitions,
  RescheduleSlot,
  RescheduleSlotContract,
  ReserveSlot,
  SqlReserveSlot,
  ReserveSlotContract,
  Resource,
  ResourceBookings,
  ResourceId,
  ResourceWindow,
  SlotId,
  Usd,
  bookingConflictHistory,
  bookingExtendedEnd,
  bookingHappyHistory,
  bookingMonthStart,
  bookingNights,
  eventualStore,
  initialWindow,
  readCommittedStore,
  rescheduleSlotContractHistory,
  reserveSlotContractHistory,
  resourceActiveBookingCount,
  resourceAllIntervalsValid,
  resourceHasAnyConfirmed,
  resourceHasOverlapFor,
  serializableStore,
  windowHasGapBetweenSlots,
  windowNonOverlapping,
  windowTotalBookedDays,
  windowTotalBookedDaysCompiled,
} from '../src/dogfood-booking/index.js'

expect.extend(matchers)

const day = (iso: string) => Schema.decodeUnknownSync(BoundedDay)(CalendarDay.parseIsoUnsafe(iso))

const roomA = Id.value(ResourceId, 'res_room_a')
const roomB = Id.value(ResourceId, 'res_room_b')
const slot1 = Id.value(SlotId, 'slot_1')
const slot2 = Id.value(SlotId, 'slot_2')
const slot3 = Id.value(SlotId, 'slot_3')

const sampleResources: ReadonlyArray<Resource> = [
  { id: roomA, name: 'Boardroom A', capacity: 12, dailyRate: Money.minor(Usd, 250_00) },
  { id: roomB, name: 'Focus Pod B', capacity: 4, dailyRate: Money.minor(Usd, 80_00) },
]

const sampleBookings: ReadonlyArray<BookingRow> = [
  {
    resourceId: roomA,
    slotId: slot1,
    startDay: day('2026-06-01'),
    endDay: day('2026-06-05'),
    guests: 8,
    status: 'confirmed',
  },
  {
    resourceId: roomA,
    slotId: slot2,
    startDay: day('2026-06-10'),
    endDay: day('2026-06-12'),
    guests: 6,
    status: 'pending',
  },
  {
    resourceId: roomB,
    slotId: slot3,
    startDay: day('2026-06-03'),
    endDay: day('2026-06-06'),
    guests: 2,
    status: 'cancelled',
  },
]

const sampleWindows: ReadonlyArray<ResourceWindow> = [
  initialWindow,
  {
    resourceId: roomB,
    primaryStart: day('2026-06-01'),
    primaryEnd: day('2026-06-05'),
    secondaryStart: day('2026-06-05'),
    secondaryEnd: day('2026-06-08'),
    revision: 3,
  },
]

const snakeColumn = (segments: ReadonlyArray<string>) =>
  segments
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

/** Serialized in-memory store adapter with mutex-protected transactions and parent row lock. */
const makeSerializedAdapter = (): StoreCheck.StoreAdapter => {
  const rows = new Map<string, StoreCheck.StoreRow>()
  const children = new Map<string, Array<StoreCheck.StoreRow>>()
  let chain: Promise<void> = Promise.resolve()

  const withLock = <A>(fn: () => Promise<A>): Promise<A> => {
    const next = chain.then(fn, fn)
    chain = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  return {
    seed: async ({ parent, children: kids }) => {
      rows.clear()
      children.clear()
      rows.set(parent.id, parent)
      children.set(parent.id, [...kids])
    },
    connect: async () => ({
      read: async id => rows.get(id),
      write: async (id, balance) => {
        const cur = rows.get(id)
        if (cur) rows.set(id, { ...cur, balance })
      },
      transaction: run =>
        withLock(() =>
          run({
            read: async id => rows.get(id),
            write: async (id, balance) => {
              const cur = rows.get(id)
              if (cur) rows.set(id, { ...cur, balance })
            },
            lockParent: async () => undefined,
            listChildren: async parentId => [...(children.get(parentId) ?? [])],
            addChild: async row => {
              const pid = row.parentId ?? ''
              const list = children.get(pid) ?? []
              list.push(row)
              children.set(pid, list)
            },
          }),
        ),
    }),
  }
}

/** Racy in-memory store adapter with no transaction isolation and no parent lock. */
const makeRacyAdapter = (): StoreCheck.StoreAdapter => {
  const rows = new Map<string, StoreCheck.StoreRow>()
  const children = new Map<string, Array<StoreCheck.StoreRow>>()

  return {
    seed: async ({ parent, children: kids }) => {
      rows.clear()
      children.clear()
      rows.set(parent.id, parent)
      children.set(parent.id, [...kids])
    },
    connect: async () => ({
      read: async id => rows.get(id),
      write: async (id, balance) => {
        const cur = rows.get(id)
        if (cur) rows.set(id, { ...cur, balance })
      },
      transaction: async run =>
        run({
          read: async id => rows.get(id),
          write: async (id, balance) => {
            const cur = rows.get(id)
            if (cur) rows.set(id, { ...cur, balance })
          },
          lockParent: async () => undefined,
          listChildren: async parentId => [...(children.get(parentId) ?? [])],
          addChild: async row => {
            const pid = row.parentId ?? ''
            const list = children.get(pid) ?? []
            list.push(row)
            children.set(pid, list)
          },
        }),
    }),
  }
}

describe('W11 Cold Build 6 — Booking Calendar', () => {
  describe('1. Domain Schemas, Time arithmetic, Composite Structured Keys & Relations', () => {
    it('evaluates CalendarDay, Time operators, OrderedEnum, and Money domain types', () => {
      expect(Schema.is(Booking)(sampleBookings[0]!)).toBe(true)
      expect(
        Schema.is(Booking)({
          ...sampleBookings[0]!,
          startDay: day('2026-06-10'),
          endDay: day('2026-06-05'),
        }),
      ).toBe(false)

      expect(Expr.eval(bookingNights, { booking: sampleBookings[0]! })).toBe(4)
      expect(Expr.eval(bookingMonthStart, { booking: sampleBookings[0]! })).toBe(day('2026-06-01'))
      expect(Expr.eval(bookingExtendedEnd, { booking: sampleBookings[0]! })).toBe(day('2026-06-06'))
      expect(Money.format(Usd, sampleResources[0]!.dailyRate)).toBe('250.00 USD')
      expect(Expr.eval(BookingStatus.rank('pending'), {})).toBeLessThan(
        Expr.eval(BookingStatus.rank('confirmed'), {}),
      )
      expect(Time.addMonthsInt(day('2026-06-01'), 1)).toBe(day('2026-07-01'))
    })

    it('derives composite (resourceId, slotId) key admission, codecs, order, hash, and Keyed lookups', () => {
      expect(Result.isSuccess(Key.admit(BookingKeySchema))).toBe(true)

      const encode = Key.encode(BookingKeySchema)
      const decode = Key.decode(BookingKeySchema)
      const encodeJson = Key.encodeJson(BookingKeySchema)
      const decodeJson = Key.decodeJson(BookingKeySchema)
      const encodeSegs = Key.encodeSegments(BookingKeySchema)
      const decodeSegs = Key.decodeSegments(BookingKeySchema)
      const eqKey = Key.equivalence(BookingKeySchema)
      const ordKey = Key.order(BookingKeySchema)
      const hashKey = Key.hash(BookingKeySchema)

      const k1 = [roomA, slot1] as const
      const k2 = [roomA, slot2] as const
      const k1Copy = [roomA, slot1] as const

      expect(Result.getOrThrow(decode(encode(k1)))).toEqual(k1)
      expect(Result.getOrThrow(decodeJson(encodeJson(k1)))).toEqual(k1)
      expect(Result.getOrThrow(decodeSegs(encodeSegs(k1)))).toEqual(k1)
      expect(eqKey(k1, k1Copy)).toBe(true)
      expect(eqKey(k1, k2)).toBe(false)
      expect(ordKey(k1, k2)).toBe(-1)
      expect(hashKey(k1)).toBe(hashKey(k1Copy))
      expect(Equal.equals(encode(k1), encode(k1Copy))).toBe(true)
      expect(Hash.string(encode(k1))).toBe(Hash.string(encode(k1Copy)))

      const held = Keyed.make(BookingList, sampleBookings)
      expect(Keyed.has(held, k1)).toBe(true)
      expect(Option.getOrThrow(Keyed.get(held, k1)).guests).toBe(8)
      expect(Option.isNone(Keyed.get(held, [roomB, slot1]))).toBe(true)
      expect(Keyed.toArray(held)).toHaveLength(3)
    })

    it('evaluates ResourceBookings relation folds in memory with Relation.withRows', () => {
      const roomARows = sampleBookings.filter(b => b.resourceId === roomA)
      const roomBRows = sampleBookings.filter(b => b.resourceId === roomB)

      const roomAEnv = Relation.withRows(sampleResources[0]!, ResourceBookings, roomARows)
      const roomBEnv = Relation.withRows(sampleResources[1]!, ResourceBookings, roomBRows)

      expect(Expr.eval(resourceActiveBookingCount, roomAEnv)).toBe(2)
      expect(Expr.eval(resourceActiveBookingCount, roomBEnv)).toBe(0)
      expect(Expr.eval(resourceHasAnyConfirmed, roomAEnv)).toBe(true)
      expect(Expr.eval(resourceHasAnyConfirmed, roomBEnv)).toBe(false)
      expect(Expr.eval(resourceAllIntervalsValid, roomAEnv)).toBe(true)

      // Overlaps slot1 [2026-06-01, 2026-06-05)
      expect(Expr.eval(resourceHasOverlapFor(day('2026-06-04'), day('2026-06-07')), roomAEnv)).toBe(
        true,
      )
      // Adjacent [2026-06-05, 2026-06-10) does NOT overlap half-open intervals
      expect(Expr.eval(resourceHasOverlapFor(day('2026-06-05'), day('2026-06-10')), roomAEnv)).toBe(
        false,
      )
    })
  })

  describe('2. Contract-First Transitions & Authored Histories', () => {
    it('rejects stepping unimplemented contracts at compile time and verifies authored histories', async () => {
      const _unimplementedCannotStep = () => {
        // @ts-expect-error — unimplemented TransitionContract cannot be passed to Transition.step
        return Transition.step(ReserveSlotContract, initialWindow, {
          startDay: day('2026-06-05'),
          endDay: day('2026-06-08'),
        })
      }
      void _unimplementedCannotStep

      await expect(
        History.verifyContract(ReserveSlotContract, ReserveSlot, reserveSlotContractHistory),
      ).toPass()
      await expect(
        History.verifyContract(
          RescheduleSlotContract,
          RescheduleSlot,
          rescheduleSlotContractHistory,
        ),
      ).toPass()
      await expect(History.verify(BookingMachine, bookingHappyHistory, History.runner)).toPass()
      await expect(History.verify(BookingMachine, bookingConflictHistory, History.runner)).toPass()

      // A history that expects the wrong revision fails with the step and the predicate it broke.
      const wrongRevision = History.author(BookingMachine, initialWindow)
        .send(
          BookingMachine.transitions.ReserveSlot,
          { startDay: day('2026-06-05'), endDay: day('2026-06-09') },
          History.Expect.admitted(({ next }) => Eq.is(next.revision, 7)),
        )
        .done()
      const failed = History.verify(BookingMachine, wrongRevision, History.runner)
      await expect(failed).toDiffer()
      await expect(expect(failed).toPass()).rejects.toThrow(
        [
          'History.verify: the history did not pass.',
          '  Step 1 differs.',
          '',
          '  predicate  (1) is not true',
        ].join('\n'),
      )

      const aff = Machine.affordances(BookingMachine, initialWindow)
      expect(aff.pending).toContain('ReserveSlot')
      expect(aff.pending).toContain('RescheduleSlot')
    })
  })

  describe('3. Temporal Obligations, Store Capabilities & StoreCheck Concurrency Races', () => {
    it('matches Temporal.requirements against StoreCapabilities and discharges Temporal.obligations', () => {
      const reqs = Temporal.requirements({ machine: BookingMachine })
      expect(reqs.length).toBeGreaterThanOrEqual(2)
      expect(reqs.every(r => r.needs === 'row-atomic')).toBe(true)

      // Eventual store refuses all requirements
      expect(() => Store.mount(eventualStore, reqs)).toThrow(Store.StoreRefused)
      expect(Store.refused(eventualStore, reqs)).toHaveLength(reqs.length)

      // Read-committed store refuses read-first, but accepts in-statement row-atomic rules
      expect(Store.refused(readCommittedStore, reqs)).toHaveLength(reqs.length)
      const inStatementReqs = reqs.map(r => ({ ...r, judged: 'in-statement' as const }))
      expect(() => Store.mount(readCommittedStore, inStatementReqs)).not.toThrow()
      expect(Store.gives(readCommittedStore, 'row-atomic', 'in-statement')).toBe(true)
      expect(Store.gives(readCommittedStore, 'parent-serialized', 'read-first')).toBe(false)

      // Serializable store with parentRowLock accepts read-first & parent-serialized
      expect(() => Store.mount(serializableStore, reqs)).not.toThrow()
      expect(Store.gives(serializableStore, 'parent-serialized', 'read-first')).toBe(true)

      // Temporal obligations for overlapping transitions in BookingMachine
      const obligations = Temporal.obligations(BookingMachine)
      const names = obligations.map(o => o.name)
      expect(names).toContain('ReserveSlot/ReserveSlot')
      expect(names).toContain('ReserveSlot/RescheduleSlot')
      expect(names).toContain('RescheduleSlot/RescheduleSlot')

      // Discharge each obligation with a revision-guarded client scenario
      interface BookingView {
        readonly state: ResourceWindow
        readonly latestRev: number
      }

      const applyReply =
        (rev: number, next: ResourceWindow) =>
        (view: BookingView): BookingView =>
          rev < view.latestRev ? view : { state: next, latestRev: rev }

      const afterReserve1 = Result.getOrThrow(
        Transition.step(ReserveSlot, initialWindow, {
          startDay: day('2026-06-05'),
          endDay: day('2026-06-08'),
        }),
      ).state
      const afterReserve2 = Result.getOrThrow(
        Transition.step(ReserveSlot, afterReserve1, {
          startDay: day('2026-06-06'),
          endDay: day('2026-06-09'),
        }),
      ).state
      const afterReschedule = Result.getOrThrow(
        Transition.step(RescheduleSlot, afterReserve1, {
          startDay: day('2026-06-01'),
          endDay: day('2026-06-04'),
        }),
      ).state

      const discharges = obligations.map(ob => {
        const [firstTag, secondTag] = ob.over
        if (!firstTag || !secondTag) throw new Error(`unexpected obligation ${ob.name}`)
        const send1: Temporal.Step<BookingView, string> = { name: 'send-1', run: v => v }
        const send2: Temporal.Step<BookingView, string> = {
          name: 'send-2',
          after: [send1],
          run: v => v,
        }
        const finalState = secondTag === 'RescheduleSlot' ? afterReschedule : afterReserve2
        const scenario: Temporal.Scenario<BookingView, string, 'ReserveSlot' | 'RescheduleSlot'> = {
          initial: () => ({ state: initialWindow, latestRev: 0 }),
          steps: [
            send1,
            send2,
            {
              name: 'reply-1',
              of: firstTag,
              after: [send1],
              run: applyReply(1, afterReserve1),
            },
            {
              name: 'reply-2',
              of: secondTag,
              after: [send2],
              run: applyReply(2, finalState),
            },
          ],
          holds: (view, ran) =>
            ran.includes('reply-2') && view.latestRev !== 2
              ? Option.some(`regressed to revision ${view.latestRev}`)
              : Option.none(),
        }
        return Temporal.discharge(ob, scenario, { seed: 1, runs: 25 })
      })

      expect(Temporal.undischarged(obligations, discharges)).toEqual([])
      const ev = Temporal.evidence(
        { owner: 'dogfood-booking' },
        { owed: obligations, discharges, decided: [] },
      )
      const rep = Temporal.report(ev)
      expect(rep.ok).toBe(true)
      expect(rep.open).toEqual([])
      expect(rep.refuted).toEqual([])
    })

    it('verifies store concurrency via StoreCheck (passing serialized store, failing racy store)', async () => {
      const goodReport = await StoreCheck.checkStore(serializableStore, makeSerializedAdapter(), {
        runs: 5,
      })
      expect(goodReport.passed).toBe(true)
      expect(goodReport.failures).toEqual([])

      const badReport = await StoreCheck.checkStore(serializableStore, makeRacyAdapter(), {
        runs: 5,
      })
      expect(badReport.passed).toBe(false)
      expect(badReport.failures.length).toBeGreaterThan(0)
    })
  })

  describe('4. SQL Parity on PGlite and node:sqlite (CHECK, WHERE, VALUE, UPDATE, Relations, Keyed Table)', () => {
    it('matches reference evaluation on PGlite and node:sqlite for ResourceWindow, Relations, and Composite Keyed Tables', async () => {
      // Exact Sql.toCheck succeeds on ResourceWindow (Text.schema + BoundedDay + Time.overlaps),
      // while Sql.toCheck refuses Booking's Id.make checks by name (handled by Sql.toCheckPartial).
      const pgCheck = Result.getOrThrow(
        Sql.toCheck(ResourceWindow, { dialect: 'postgres', column: snakeColumn }),
      )
      const sqCheck = Result.getOrThrow(Sql.toCheck(ResourceWindow, { dialect: 'sqlite' }))
      expect(Result.isFailure(Sql.toCheck(Booking, { dialect: 'postgres' }))).toBe(true)
      const bookingPartial = Result.getOrThrow(
        Sql.toCheckPartial(Booking, { dialect: 'postgres', column: snakeColumn }),
      )
      expect(bookingPartial.omitted.length).toBeGreaterThan(0)

      // 1. PGlite setup
      const pglite = new PGlite()
      await pglite.exec(`
        CREATE TABLE resources (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          capacity INTEGER NOT NULL,
          daily_rate INTEGER NOT NULL
        );
        CREATE TABLE slots (
          id TEXT PRIMARY KEY
        );
        CREATE TABLE bookings (
          resource_id TEXT NOT NULL REFERENCES resources(id),
          slot_id TEXT NOT NULL REFERENCES slots(id),
          start_day INTEGER NOT NULL,
          end_day INTEGER NOT NULL,
          guests INTEGER NOT NULL,
          status TEXT NOT NULL,
          PRIMARY KEY (resource_id, slot_id)
        );
        CREATE TABLE resource_windows (
          resource_id TEXT PRIMARY KEY,
          primary_start INTEGER NOT NULL,
          primary_end INTEGER NOT NULL,
          secondary_start INTEGER NOT NULL,
          secondary_end INTEGER NOT NULL,
          revision INTEGER NOT NULL,
          ${pgCheck}
        );
      `)

      for (const r of sampleResources) {
        await pglite.query(
          `INSERT INTO resources (id, name, capacity, daily_rate) VALUES ($1, $2, $3, $4)`,
          [r.id, r.name, r.capacity, r.dailyRate],
        )
      }
      for (const sid of [slot1, slot2, slot3]) {
        await pglite.query(`INSERT INTO slots (id) VALUES ($1)`, [sid])
      }
      for (const b of sampleBookings) {
        await pglite.query(
          `INSERT INTO bookings (resource_id, slot_id, start_day, end_day, guests, status) VALUES ($1, $2, $3, $4, $5, $6)`,
          [b.resourceId, b.slotId, b.startDay, b.endDay, b.guests, b.status],
        )
      }
      for (const w of sampleWindows) {
        await pglite.query(
          `INSERT INTO resource_windows (resource_id, primary_start, primary_end, secondary_start, secondary_end, revision)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            w.resourceId,
            w.primaryStart,
            w.primaryEnd,
            w.secondaryStart,
            w.secondaryEnd,
            w.revision,
          ],
        )
      }

      // Overlapping slots must be rejected by Postgres CHECK
      await expect(
        pglite.query(
          `INSERT INTO resource_windows (resource_id, primary_start, primary_end, secondary_start, secondary_end, revision)
           VALUES ('res_bad', $1, $2, $3, $4, 0)`,
          [day('2026-06-01'), day('2026-06-06'), day('2026-06-04'), day('2026-06-09')],
        ),
      ).rejects.toThrow()

      // 2. node:sqlite setup
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`
        CREATE TABLE resources (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          capacity INTEGER NOT NULL,
          dailyRate INTEGER NOT NULL
        );
        CREATE TABLE slots (
          id TEXT PRIMARY KEY
        );
        CREATE TABLE bookings (
          resourceId TEXT NOT NULL REFERENCES resources(id),
          slotId TEXT NOT NULL REFERENCES slots(id),
          startDay INTEGER NOT NULL,
          endDay INTEGER NOT NULL,
          guests INTEGER NOT NULL,
          status TEXT NOT NULL,
          PRIMARY KEY (resourceId, slotId)
        );
        CREATE TABLE resource_windows (
          resourceId TEXT PRIMARY KEY,
          primaryStart INTEGER NOT NULL,
          primaryEnd INTEGER NOT NULL,
          secondaryStart INTEGER NOT NULL,
          secondaryEnd INTEGER NOT NULL,
          revision INTEGER NOT NULL,
          ${sqCheck}
        );
      `)

      const insRes = sqlite.prepare(
        `INSERT INTO resources (id, name, capacity, dailyRate) VALUES (?, ?, ?, ?)`,
      )
      for (const r of sampleResources) insRes.run(r.id, r.name, r.capacity, r.dailyRate)

      const insSlot = sqlite.prepare(`INSERT INTO slots (id) VALUES (?)`)
      for (const sid of [slot1, slot2, slot3]) insSlot.run(sid)

      const insBook = sqlite.prepare(
        `INSERT INTO bookings (resourceId, slotId, startDay, endDay, guests, status) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      for (const b of sampleBookings) {
        insBook.run(b.resourceId, b.slotId, b.startDay, b.endDay, b.guests, b.status)
      }

      const insWin = sqlite.prepare(
        `INSERT INTO resource_windows (resourceId, primaryStart, primaryEnd, secondaryStart, secondaryEnd, revision)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      for (const w of sampleWindows) {
        insWin.run(
          w.resourceId,
          w.primaryStart,
          w.primaryEnd,
          w.secondaryStart,
          w.secondaryEnd,
          w.revision,
        )
      }

      // Overlapping slots must be rejected by SQLite CHECK
      expect(() =>
        insWin.run(
          'res_bad',
          day('2026-06-01'),
          day('2026-06-06'),
          day('2026-06-04'),
          day('2026-06-09'),
          0,
        ),
      ).toThrow()

      // 3. Sql.toWhere parity on windowHasGapBetweenSlots
      const expectedGapIds = sampleWindows
        .filter(w => Result.getOrThrow(Expr.evalResult(windowHasGapBetweenSlots, w)) === true)
        .map(w => w.resourceId)
        .sort()

      const pgGapWhere = Result.getOrThrow(
        Sql.toWhere(windowHasGapBetweenSlots, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgGapRows = await pglite.query<{ resource_id: string }>(
        `SELECT resource_id FROM resource_windows WHERE ${pgGapWhere.text} ORDER BY resource_id`,
        [...pgGapWhere.params],
      )
      expect(pgGapRows.rows.map(r => r.resource_id)).toEqual(expectedGapIds)

      const sqGapWhere = Result.getOrThrow(
        Sql.toWhere(windowHasGapBetweenSlots, { dialect: 'sqlite', rowPrefix: Path.root() }),
      )
      const sqGapRows = Schema.decodeUnknownSync(
        Schema.Array(Schema.Struct({ resourceId: Schema.String })),
      )(
        sqlite
          .prepare(
            `SELECT resourceId FROM resource_windows WHERE ${sqGapWhere.text} ORDER BY resourceId`,
          )
          .all(...sqGapWhere.params),
      )
      expect(sqGapRows.map(r => r.resourceId)).toEqual(expectedGapIds)

      // 4. Sql.toValue parity on windowTotalBookedDays
      const pgTotalVal = Result.getOrThrow(
        Sql.toValue(windowTotalBookedDays, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgTotals = await pglite.query<{ resource_id: string; total: number }>(
        `SELECT resource_id, (${pgTotalVal.text}) AS total FROM resource_windows ORDER BY resource_id`,
        [...pgTotalVal.params],
      )
      for (const row of pgTotals.rows) {
        const win = sampleWindows.find(w => w.resourceId === row.resource_id)!
        expect(Number(row.total)).toBe(
          Result.getOrThrow(Expr.evalResult(windowTotalBookedDays, win)),
        )
      }

      const sqTotalVal = Result.getOrThrow(
        Sql.toValue(windowTotalBookedDays, { dialect: 'sqlite', rowPrefix: Path.root() }),
      )
      const sqTotals = Schema.decodeUnknownSync(
        Schema.Array(Schema.Struct({ resourceId: Schema.String, total: Schema.Number })),
      )(
        sqlite
          .prepare(
            `SELECT resourceId, (${sqTotalVal.text}) AS total FROM resource_windows ORDER BY resourceId`,
          )
          .all(...sqTotalVal.params),
      )
      for (const row of sqTotals) {
        const win = sampleWindows.find(w => w.resourceId === row.resourceId)!
        expect(row.total).toBe(Result.getOrThrow(Expr.evalResult(windowTotalBookedDays, win)))
      }

      // 5. Sql.toWhere with ResourceBookings correlated subquery (overlap detection)
      const probeOverlap = resourceHasOverlapFor(day('2026-06-04'), day('2026-06-07'))
      const expectedConflictingResources = sampleResources
        .filter(r => {
          const env = Relation.withRows(
            r,
            ResourceBookings,
            sampleBookings.filter(b => b.resourceId === r.id),
          )
          return Result.getOrThrow(Expr.evalResult(probeOverlap, env)) === true
        })
        .map(r => r.id)
        .sort()

      const pgRelWhere = Result.getOrThrow(
        Sql.toWhere(probeOverlap, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          table: 'resources',
          column: snakeColumn,
          relations: [[ResourceBookings, { table: 'bookings', foreignKey: 'resource_id' }]],
        }),
      )
      const pgRelRows = await pglite.query<{ id: string }>(
        `SELECT id FROM resources WHERE ${pgRelWhere.text} ORDER BY id`,
        [...pgRelWhere.params],
      )
      expect(pgRelRows.rows.map(r => r.id)).toEqual(expectedConflictingResources)

      const sqRelWhere = Result.getOrThrow(
        Sql.toWhere(probeOverlap, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
          table: 'resources',
          relations: [[ResourceBookings, { table: 'bookings', foreignKey: 'resourceId' }]],
        }),
      )
      const sqRelRows = Schema.decodeUnknownSync(
        Schema.Array(Schema.Struct({ id: Schema.String })),
      )(
        sqlite
          .prepare(`SELECT id FROM resources WHERE ${sqRelWhere.text} ORDER BY id`)
          .all(...sqRelWhere.params),
      )
      expect(sqRelRows.map(r => r.id)).toEqual(expectedConflictingResources)

      // 6. Sql.toUpdate parity for ReserveSlot (admitted & conflict-refused)
      const validReserveInput = { startDay: day('2026-06-06'), endDay: day('2026-06-09') }
      const expectedReserved = Result.getOrThrow(
        Transition.step(ReserveSlot, initialWindow, validReserveInput),
      ).state

      const declaredReserveSlot = Sql.toUpdate('resource_windows', ReserveSlot, validReserveInput, {
        dialect: 'postgres',
      })
      expect(Result.isFailure(declaredReserveSlot)).toBe(true)
      if (Result.isFailure(declaredReserveSlot))
        expect(declaredReserveSlot.failure.message).toContain(
          'the emit of "SlotReserved": SQL cannot check placement',
        )
      const pgUpd = Result.getOrThrow(
        Sql.toUpdate('resource_windows', SqlReserveSlot, validReserveInput, {
          dialect: 'postgres',
          column: snakeColumn,
          whereId: { field: s => s.resourceId, value: roomA },
        }),
      )
      await pglite.query(pgUpd.text, [...pgUpd.params])
      const pgAfter = await pglite.query<{
        secondary_start: number
        secondary_end: number
        revision: number
      }>(
        `SELECT secondary_start, secondary_end, revision FROM resource_windows WHERE resource_id = $1`,
        [roomA],
      )
      expect(pgAfter.rows[0]).toEqual({
        secondary_start: expectedReserved.secondaryStart,
        secondary_end: expectedReserved.secondaryEnd,
        revision: expectedReserved.revision,
      })

      const sqUpd = Result.getOrThrow(
        Sql.toUpdate('resource_windows', SqlReserveSlot, validReserveInput, {
          dialect: 'sqlite',
          whereId: { field: s => s.resourceId, value: roomA },
        }),
      )
      sqlite.prepare(sqUpd.text).run(...sqUpd.params)
      const sqAfter = Schema.decodeUnknownSync(
        Schema.Struct({
          secondaryStart: Schema.Number,
          secondaryEnd: Schema.Number,
          revision: Schema.Number,
        }),
      )(
        sqlite
          .prepare(
            `SELECT secondaryStart, secondaryEnd, revision FROM resource_windows WHERE resourceId = ?`,
          )
          .get(roomA),
      )
      expect(sqAfter).toEqual({
        secondaryStart: expectedReserved.secondaryStart,
        secondaryEnd: expectedReserved.secondaryEnd,
        revision: expectedReserved.revision,
      })

      // Conflicting update must leave row untouched on both dialects
      const conflictInput = { startDay: day('2026-06-02'), endDay: day('2026-06-04') }
      expect(Result.isFailure(Transition.step(ReserveSlot, expectedReserved, conflictInput))).toBe(
        true,
      )
      const pgNoop = Result.getOrThrow(
        Sql.toUpdate('resource_windows', SqlReserveSlot, conflictInput, {
          dialect: 'postgres',
          column: snakeColumn,
          whereId: { field: s => s.resourceId, value: roomA },
        }),
      )
      await pglite.query(pgNoop.text, [...pgNoop.params])
      const pgStill = await pglite.query<{ revision: number }>(
        `SELECT revision FROM resource_windows WHERE resource_id = $1`,
        [roomA],
      )
      expect(pgStill.rows[0]?.revision).toBe(expectedReserved.revision)

      // 7. Composite structured keyed table: Sql.toKeyedTable, Sql.toKeyWhere
      const pgKeyedTable = Result.getOrThrow(
        Sql.toKeyedTable('bookings_keyed', BookingList, {
          dialect: 'postgres',
          references: [
            [ResourceId, { table: 'resources' }],
            [SlotId, { table: 'slots' }],
          ],
        }),
      )
      await pglite.exec(pgKeyedTable.create)
      for (const b of sampleBookings) {
        await pglite.query(
          `INSERT INTO "bookings_keyed" ("resourceId", "slotId", "startDay", "endDay", "guests", "status")
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [b.resourceId, b.slotId, b.startDay, b.endDay, b.guests, b.status],
        )
      }
      const pgKeyWhere = Result.getOrThrow(Sql.toKeyWhere(pgKeyedTable, [roomA, slot2]))
      const pgKeyedRow = await pglite.query<{ status: string }>(
        `SELECT "status" FROM "bookings_keyed" WHERE ${pgKeyWhere.text}`,
        [...pgKeyWhere.params],
      )
      expect(pgKeyedRow.rows[0]?.status).toBe('pending')

      const sqKeyedTable = Result.getOrThrow(
        Sql.toKeyedTable('bookings_keyed', BookingList, {
          dialect: 'sqlite',
          references: [
            [ResourceId, { table: 'resources' }],
            [SlotId, { table: 'slots' }],
          ],
        }),
      )
      sqlite.exec(sqKeyedTable.create)
      const insSqKeyed = sqlite.prepare(
        `INSERT INTO "bookings_keyed" ("resourceId", "slotId", "startDay", "endDay", "guests", "status")
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      for (const b of sampleBookings) {
        insSqKeyed.run(b.resourceId, b.slotId, b.startDay, b.endDay, b.guests, b.status)
      }
      const sqKeyWhere = Result.getOrThrow(Sql.toKeyWhere(sqKeyedTable, [roomA, slot2]))
      const sqKeyedRow = Schema.decodeUnknownSync(Schema.Struct({ status: Schema.String }))(
        sqlite
          .prepare(`SELECT "status" FROM "bookings_keyed" WHERE ${sqKeyWhere.text}`)
          .get(...sqKeyWhere.params),
      )
      expect(sqKeyedRow.status).toBe('pending')

      // Sql.toKeyedUpdate accepts Transition.make(...) cleanly under exactOptionalPropertyTypes.
      const keyedUpdate = Result.getOrThrow(
        Sql.toKeyedUpdate(pgKeyedTable, PatchBookingStatus, {
          resourceId: roomA,
          slotId: slot2,
          status: 'confirmed',
        }),
      )
      expect(keyedUpdate.text).toContain('UPDATE')

      sqlite.close()
      await pglite.close()
    }, 60_000)
  })

  describe('5. Compile, /lowered & /lowered/structured for Composite (resourceId, slotId) Keys', () => {
    it('lowers expressions, scalar calendar machine, and composite-keyed machine with parity', () => {
      // Compile refuses time.daysBetween / time.overlaps by name; CalendarDay.diffDays lowers cleanly
      expect(() => Compile.expr(windowTotalBookedDays)).toThrow(/time\.daysBetween/)
      expect(() => Compile.expr(windowNonOverlapping)).toThrow(/time\.overlaps/)

      const compiledGap = Compile.expr(windowHasGapBetweenSlots)
      const compiledTotal = Compile.expr(windowTotalBookedDaysCompiled)

      for (const w of sampleWindows) {
        expect(compiledGap(w)).toEqual({
          ok: true,
          value: Result.getOrThrow(Expr.evalResult(windowHasGapBetweenSlots, w)),
        })
        expect(compiledTotal(w)).toEqual({
          ok: true,
          value: Result.getOrThrow(Expr.evalResult(windowTotalBookedDaysCompiled, w)),
        })
      }

      // Unrefined scalar machine parity
      const compiledClient = Compile.machine(ClientBookingMachine)
      const okStep = compiledClient(initialWindow, {
        _tag: 'ReserveSlot',
        input: { startDay: day('2026-06-05'), endDay: day('2026-06-08') },
      })
      const refStep = Result.getOrThrow(
        Machine.dispatch(ClientBookingMachine, initialWindow, {
          _tag: 'ReserveSlot',
          input: { startDay: day('2026-06-05'), endDay: day('2026-06-08') },
        }),
      )
      expect(okStep.ok).toBe(true)
      if (okStep.ok) expect(okStep.state).toEqual(refStep.state)

      const badStep = compiledClient(initialWindow, {
        _tag: 'ReserveSlot',
        input: { startDay: day('2026-06-03'), endDay: day('2026-06-06') },
      })
      expect(badStep.ok).toBe(false)

      // Compile refuses Id.make checks with LowerUnsupportedError
      expect(() => Compile.transition(PatchBookingStatus)).toThrow(/no plain form/)

      // Composite structured keyed machine: Compile.machine + /lowered/structured
      const compiledKeyedMachine = Compile.machine(CalendarBookMachine)
      const source = Compile.source(compiledKeyedMachine)
      expect(source).toContain('@doeixd/metakit/lowered')
      expect(source).toContain('@doeixd/metakit/lowered/structured')

      const startBookings = Keyed.make(CompiledBookingList, sampleBookings)
      const startState = { bookings: startBookings }

      // 1. Reserve non-overlapping slot on roomA
      const newSlotId = Id.value(SlotId, 'slot_4')
      const reserveMsg = {
        _tag: 'ReserveKeyedSlot' as const,
        input: {
          resourceId: roomA,
          slotId: newSlotId,
          startDay: day('2026-06-05'),
          endDay: day('2026-06-09'),
          guests: 4,
        },
      }
      const refReserve = Result.getOrThrow(
        Machine.dispatch(CalendarBookMachine, startState, reserveMsg),
      )
      const compReserve = compiledKeyedMachine(startState, reserveMsg)
      expect(compReserve.ok).toBe(true)
      if (compReserve.ok) {
        expect(Lowered.isTable(compReserve.state.bookings)).toBe(true)
        expect(typeof LoweredStructured.rows).toBe('function')
        expect(Keyed.toArray(Keyed.fromTable(compReserve.state.bookings))).toEqual(
          Keyed.toArray(refReserve.state.bookings),
        )
        expect(Keyed.toArray(Keyed.fromTable(compReserve.state.bookings))).toHaveLength(4)

        // 2. Conflicting booking on roomA must be refused by both reference and compiled
        const conflictMsg = {
          _tag: 'ReserveKeyedSlot' as const,
          input: {
            resourceId: roomA,
            slotId: Id.value(SlotId, 'slot_5'),
            startDay: day('2026-06-07'),
            endDay: day('2026-06-11'),
            guests: 2,
          },
        }
        expect(
          Result.isFailure(Machine.dispatch(CalendarBookMachine, refReserve.state, conflictMsg)),
        ).toBe(true)
        expect(compiledKeyedMachine(compReserve.state, conflictMsg).ok).toBe(false)

        // 3. Reschedule composite-keyed slot (full-key patch)
        const rescheduleMsg = {
          _tag: 'RescheduleKeyedSlot' as const,
          input: {
            resourceId: roomA,
            slotId: newSlotId,
            startDay: day('2026-06-06'),
            endDay: day('2026-06-10'),
          },
        }
        const refResched = Result.getOrThrow(
          Machine.dispatch(CalendarBookMachine, refReserve.state, rescheduleMsg),
        )
        const compResched = compiledKeyedMachine(compReserve.state, rescheduleMsg)
        expect(compResched.ok).toBe(true)
        if (compResched.ok) {
          expect(Keyed.toArray(Keyed.fromTable(compResched.state.bookings))).toEqual(
            Keyed.toArray(refResched.state.bookings),
          )

          // 4. Cancel composite-keyed slot (full-key remove)
          const cancelMsg = {
            _tag: 'CancelKeyedSlot' as const,
            input: { resourceId: roomA, slotId: newSlotId },
          }
          const refCancel = Result.getOrThrow(
            Machine.dispatch(CalendarBookMachine, refResched.state, cancelMsg),
          )
          const compCancel = compiledKeyedMachine(compResched.state, cancelMsg)
          expect(compCancel.ok).toBe(true)
          if (compCancel.ok) {
            expect(Keyed.toArray(Keyed.fromTable(compCancel.state.bookings))).toEqual(
              Keyed.toArray(refCancel.state.bookings),
            )
            expect(Keyed.toArray(Keyed.fromTable(compCancel.state.bookings))).toHaveLength(3)
          }
        }
      }
    })
  })

  describe('6. Abstract Checker, Z3 Prover & Tooling (Pre- and Post-Implementation)', () => {
    it('checks non-overlap with Abstract and proves BookingMachine + contracts with Prove', async () => {
      // Abstract synchronous check
      const facts = Abstract.facts(ResourceWindow)
      const invVerdict = Abstract.checkInvariant(ResourceWindow, windowNonOverlapping)
      const transVerdict = Abstract.checkTransition(ResourceWindow, ReserveSlot)
      expect(facts).toBeDefined()
      expect(Verdict.isFalse(invVerdict)).toBe(false)
      expect(Verdict.isFalse(transVerdict)).toBe(false)

      // Prove.machine proves non-overlap invariant for both ReserveSlot & RescheduleSlot
      const machineProof = await Effect.runPromise(Prove.machine(BookingMachine))
      expect(machineProof.ok).toBe(true)
      expect(machineProof.startChecked).toBe(true)

      // Prove.implements proves both implementations satisfy their Transition.contract
      const reserveImpl = await Effect.runPromise(
        Prove.implements(ReserveSlotContract, ReserveSlot),
      )
      expect(Verdict.isTrue(reserveImpl)).toBe(true)

      const rescheduleImpl = await Effect.runPromise(
        Prove.implements(RescheduleSlotContract, RescheduleSlot),
      )
      expect(Verdict.isTrue(rescheduleImpl)).toBe(true)
    })

    it('reports open MK005 obligations pre-implementation and verifies cleanly post-implementation', async () => {
      // Pre-implementation: contracts have no implementations -> Unimplemented + MK005
      const preIndex = await Effect.runPromise(Tooling.makeIndex(PreImplementationDefinitions))
      const preObligations = await Effect.runPromise(Tooling.obligations(preIndex))
      const preUnimplemented = preObligations.claims.filter(c => c.status._tag === 'Unimplemented')
      expect(preUnimplemented.length).toBeGreaterThanOrEqual(2)
      const preDiags = await Effect.runPromise(preIndex.diagnostics())
      const preMk005 = preDiags.filter(d => d.code === 'MK005')
      expect(preMk005.length).toBeGreaterThanOrEqual(2)

      // Post-implementation: context, zero Unimplemented obligations, ToolingVerify.verify passes
      const postIndex = await Effect.runPromise(Tooling.makeIndex(PostImplementationDefinitions))
      const reserveCtx = await Effect.runPromise(
        Tooling.context(postIndex, BookingRefs.ReserveSlot),
      )
      expect(reserveCtx.id).toBeTruthy()
      const machineCtx = await Effect.runPromise(
        Tooling.context(postIndex, BookingRefs.BookingMachine),
      )
      expect(machineCtx.id).toBeTruthy()

      const postObligations = await Effect.runPromise(Tooling.obligations(postIndex))
      expect(postObligations.claims.filter(c => c.status._tag === 'Unimplemented')).toEqual([])

      const verifyReport = await Effect.runPromise(ToolingVerify.verify(postIndex))
      expect(verifyReport.ok).toBe(true)
      expect(verifyReport.exitCode).toBe(0)
    })
  })
})
