import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Ord, Rec } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'
import { entriesOfTable } from '../src/keptPositions.js'

// Row 205: a composite key in `Kept.join`, a kept distinct projection, and the
// threshold case, each held to a reference written here without kept code.

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const valueOf = <A>(outcome: Kept.KeptOutcome<A>): A => {
  if (outcome._tag !== 'Value') throw new Error(`expected a value, got ${outcome._tag}`)
  return outcome.value
}

describe('Kept.join over a composite key', () => {
  const Room = Schema.Struct({
    id: Schema.String,
    tenant: Schema.NullOr(Schema.String),
    code: Schema.Int,
  })
  type Room = typeof Room.Type
  const Booking = Schema.Struct({
    id: Schema.String,
    tenant: Schema.NullOr(Schema.String),
    room: Schema.Int,
    hours: Schema.Int,
  })
  type Booking = typeof Booking.Type
  const BookingsOf = Relation.define({
    name: 'Booking.room',
    parent: Room,
    child: Booking,
    foreignKey: b => [b.tenant, b.room],
    parentKey: r => [r.tenant, r.code],
  })

  it('keeps the key and row of each caller entry together across initializers', () => {
    const room = { id: 'r', tenant: 'Acme', code: 7 }
    const booking = { id: 'b', tenant: 'Acme', room: 7, hours: 3 }
    const entries = <A extends { readonly id: string }>(row: A) => {
      let reads = 0
      const pair = [row.id, row] as const
      return new Proxy([pair], {
        get(target, name, receiver) {
          if (name === Symbol.iterator || name === 'map') throw new Error('called a caller method')
          if (name === '0' && ++reads > 1) throw new Error('read an entry twice')
          return Reflect.get(target, name, receiver)
        },
      })
    }
    const hours = Kept.map(Booking, b => b.hours)
    const total = Kept.sum(Booking, b => b.hours)
    const list = Schema.Array(Booking)
    const pipeline = Kept.pipe(list, hours)
    const join = Kept.join<Room, Booking>(BookingsOf)
    expect(Kept.evaluateOperator(list, hours, entries(booking))).toEqual(Kept.keptValue([['b', 3]]))
    expect(Kept.evaluatePipeline(pipeline, entries(booking))).toEqual(Kept.keptValue([3]))
    expect(Kept.evaluateJoin(join, entries(room), entries(booking))).toEqual(
      Kept.keptValue([['r', { parent: room, children: [booking] }]]),
    )
    expect(Kept.tableGet(Kept.tableFromEntries('id', entries(booking)), 'b')).toEqual(
      Option.some(booking),
    )
    expect(Kept.foldOutcome(Kept.initFold(total, entries(booking)))).toEqual(Kept.keptValue(3))
    expect(Kept.operatorEntries(Kept.initOperator(list, hours, entries(booking)))).toEqual(
      Kept.keptValue([['b', 3]]),
    )
    expect(Kept.pipelineOutcome(Kept.initPipeline(pipeline, entries(booking)))).toEqual(
      Kept.keptValue([3]),
    )
    expect(Kept.joinEntries(Kept.initJoin(join, entries(room), entries(booking)))).toEqual(
      Kept.keptValue([['r', { parent: room, children: [booking] }]]),
    )
  })

  /** Each room with the bookings whose every key part equals its own, in booking order. */
  const reference = (rooms: ReadonlyArray<Room>, bookings: ReadonlyArray<Booking>) =>
    rooms.map(room => ({
      parent: room,
      // A null part pairs with nothing, a null on the other side included.
      children: bookings.filter(
        b => b.tenant !== null && b.tenant === room.tenant && b.room === room.code,
      ),
    }))

  it('joins by every part of the key after every change of a generated trace', () => {
    const draw = prng(205)
    const tenants = ['acme', 'beta', null] as const
    let rooms: Array<Room> = []
    let bookings: Array<Booking> = []
    for (let i = 0; i < 12; i++) {
      rooms.push({ id: `r${i}`, tenant: tenants[draw(3)]!, code: draw(4) })
    }
    for (let i = 0; i < 40; i++) {
      bookings.push({ id: `b${i}`, tenant: tenants[draw(3)]!, room: draw(4), hours: draw(9) })
    }
    const raw = Kept.join<Room, Booking>(BookingsOf)
    const summed = Kept.join<Room, Booking, Kept.KeptSumSpec<Booking>>(
      BookingsOf,
      Kept.sum(Booking, $ => $.hours),
    )
    const entries = <R extends { readonly id: string }>(rows: ReadonlyArray<R>) =>
      rows.map(r => [r.id, r] as const)
    let rawState = Kept.initJoin(raw, entries(rooms), entries(bookings))
    let sumState = Kept.initJoin(summed, entries(rooms), entries(bookings))
    let crossSteps = 0

    for (let step = 0; step < 300; step++) {
      const nextRooms = rooms.slice()
      const nextBookings = bookings.slice()
      // One commit may change a room and a booking pointing at it: the join's cross term.
      const touchRoom = draw(3) === 0
      const touchBooking = draw(4) !== 0
      if (touchRoom && nextRooms.length > 0) {
        const at = draw(nextRooms.length)
        nextRooms[at] = { ...nextRooms[at]!, tenant: tenants[draw(3)]!, code: draw(4) }
      }
      if (touchBooking) {
        const action = draw(3)
        if (action === 0 && nextBookings.length > 0)
          nextBookings.splice(draw(nextBookings.length), 1)
        else if (action === 1) {
          nextBookings.splice(draw(nextBookings.length + 1), 0, {
            id: `n${step}`,
            tenant: tenants[draw(3)]!,
            room: draw(4),
            hours: draw(9),
          })
        } else if (nextBookings.length > 0) {
          const at = draw(nextBookings.length)
          nextBookings[at] = { ...nextBookings[at]!, room: draw(4), hours: draw(9) }
        }
      }
      if (touchRoom && touchBooking) crossSteps++
      const roomDeltas = Kept.diffTables(
        Kept.tableFromEntries('id', entries(rooms)),
        Kept.tableFromEntries('id', entries(nextRooms)),
      )
      const bookingDeltas = Kept.diffTables(
        Kept.tableFromEntries('id', entries(bookings)),
        Kept.tableFromEntries('id', entries(nextBookings)),
      )
      rooms = nextRooms
      bookings = nextBookings
      rawState = Kept.stepJoin(rawState, roomDeltas, bookingDeltas).state
      sumState = Kept.stepJoin(sumState, roomDeltas, bookingDeltas).state

      const expected = reference(rooms, bookings)
      expect(valueOf(Kept.joinEntries(rawState)).map(([, out]) => out)).toEqual(expected)
      expect(valueOf(Kept.joinEntries(sumState)).map(([, out]) => out)).toEqual(
        expected.map(({ parent, children }) => ({
          parent,
          value: children.reduce((total, b) => total + b.hours, 0),
        })),
      )
    }
    expect(crossSteps).toBeGreaterThan(30)
  })

  it('matches no row by a key with a null part, as SQL does', () => {
    // Null on both sides: SQL's `=` is not true for null = null, so they do not pair.
    const room: Room = { id: 'r', tenant: null, code: 1 }
    const nullTenant: Booking = { id: 'b', tenant: null, room: 1, hours: 2 }
    const state = Kept.initJoin(
      Kept.join<Room, Booking>(BookingsOf),
      [['r', room]],
      [['b', nullTenant]],
    )
    expect(valueOf(Kept.joinEntries(state))).toEqual([['r', { parent: room, children: [] }]])
  })

  it('tells a number part from a text part', () => {
    const Loose = Schema.Struct({ id: Schema.String, a: Schema.String, b: Schema.Unknown })
    const rel = Relation.define({
      name: 'Loose.ab',
      parent: Loose,
      child: Loose,
      foreignKey: x => [x.a, x.b],
      parentKey: x => [x.a, x.b],
    })
    const parent = { id: 'p', a: 'x', b: 1 }
    const textChild = { id: 'c', a: 'x', b: '1' }
    const numberChild = { id: 'd', a: 'x', b: 1 }
    const state = Kept.initJoin(
      Kept.join(rel),
      [['p', parent]],
      [
        ['c', textChild],
        ['d', numberChild],
      ],
    )
    expect(valueOf(Kept.joinEntries(state))).toEqual([['p', { parent, children: [numberChild] }]])
  })

  it('reads a key part held as an Option as its value, and a none as null', () => {
    // A keyed list holds a `Schema.Option` field as an Effect Option; every other reader
    // reads `Some(x)` as x and `None` as null, and null pairs with nothing.
    const Desk = Schema.Struct({ id: Schema.String, tenant: Schema.String, code: Schema.Int })
    const Seat = Schema.Struct({
      id: Schema.String,
      tenant: Schema.Option(Schema.String),
      desk: Schema.Int,
    })
    type Seat = typeof Seat.Type
    const composite = Relation.define({
      name: 'Seat.desk',
      parent: Desk,
      child: Seat,
      foreignKey: s => [s.tenant, s.desk],
      parentKey: d => [d.tenant, d.code],
    })
    const single = Relation.define({
      name: 'Seat.tenant',
      parent: Desk,
      child: Seat,
      foreignKey: s => s.tenant,
    })
    const desk = { id: 'acme', tenant: 'acme', code: 1 }
    const held: Seat = { id: 's1', tenant: Option.some('acme'), desk: 1 }
    const none: Seat = { id: 's2', tenant: Option.none(), desk: 1 }
    const seats = [
      ['s1', held],
      ['s2', none],
    ] as const
    for (const rel of [composite, single]) {
      const op = Kept.join<typeof Desk.Type, Seat>(rel)
      expect(valueOf(Kept.evaluateJoin(op, [['d', desk]], seats))).toEqual([
        ['d', { parent: desk, children: [held] }],
      ])
      const state = Kept.initJoin(op, [['d', desk]], seats)
      expect(valueOf(Kept.joinEntries(state))).toEqual([['d', { parent: desk, children: [held] }]])
      // Kept: the held seat's tenant becomes none and the other's becomes the desk's.
      const cleared: Seat = { ...held, tenant: Option.none() }
      const claimed: Seat = { ...none, tenant: Option.some('acme') }
      const stepped = Kept.stepJoin(
        state,
        [],
        [Kept.updatedDelta('s1', held, cleared), Kept.updatedDelta('s2', none, claimed)],
      )
      expect(valueOf(Kept.joinEntries(stepped.state))).toEqual([
        ['d', { parent: desk, children: [claimed] }],
      ])
    }
    // The same field through `Kept.distinct`: the value, and null for a none.
    expect(
      valueOf(
        Kept.evaluateOperator(
          Schema.Array(Seat),
          Kept.distinct(Seat, $ => $.tenant),
          seats,
        ),
      ).map(([, value]) => value),
    ).toEqual([null, 'acme'])
  })

  it('refuses by name a relation whose key parts do not pair up', () => {
    const Child = Schema.Struct({ id: Schema.String, a: Schema.String, b: Schema.String })
    const made = Relation.make('Child.ab', Child, { foreignKey: c => [c.a, c.b] })
    expect(() => Kept.join(made)).toThrow(/Kept.join: relation "Child.ab" points by 2 fields/)
  })
})

describe('Kept.distinct', () => {
  const Edge = Schema.Struct({
    id: Schema.String,
    person: Schema.String,
    company: Schema.Int,
    title: Schema.String,
  })
  type Edge = typeof Edge.Type
  const Edges = Schema.Array(Edge)
  const Pair = Schema.Struct({ person: Schema.String, company: Schema.Int })
  const pairs = Kept.distinct(Edge, $ => Rec.make(Pair, { person: $.person, company: $.company }))

  /** The distinct pairs, ordered by person (code point), then company (number). */
  const reference = (edges: ReadonlyArray<Edge>) => {
    const seen = new Map<string, { readonly person: string; readonly company: number }>()
    for (const e of edges)
      seen.set(`${e.person}\u0000${e.company}`, { person: e.person, company: e.company })
    return [...seen.values()].sort((x, y) =>
      x.person < y.person ? -1 : x.person > y.person ? 1 : x.company - y.company,
    )
  }

  it('keeps each pair until its last edge goes, after every change of a generated trace', () => {
    const draw = prng(753)
    // Companies 2 and 10 order differently as text; "Z" and "a" by code point.
    const people = ['a', 'Z', 'ab'] as const
    const companies = [2, 10, -1] as const
    let edges: Array<Edge> = []
    let state = Kept.initOperator(Edges, pairs, [])
    let shadow = Kept.tableFromEntries('id', [])
    let silentSteps = 0
    for (let step = 0; step < 400; step++) {
      const next = edges.slice()
      const action = draw(4)
      if (action === 0 && next.length > 0) next.splice(draw(next.length), 1)
      else if (action === 1 && next.length > 1) {
        const [moved] = next.splice(draw(next.length), 1)
        next.splice(draw(next.length + 1), 0, moved!)
      } else if (action === 2 && next.length > 0) {
        const at = draw(next.length)
        next[at] = { ...next[at]!, title: `t${draw(5)}`, company: companies[draw(3)]! }
      } else {
        next.splice(draw(next.length + 1), 0, {
          id: `e${step}`,
          person: people[draw(3)]!,
          company: companies[draw(3)]!,
          title: `t${draw(5)}`,
        })
      }
      const deltas = Kept.diffTables(
        Kept.tableFromEntries(
          'id',
          edges.map(e => [e.id, e] as const),
        ),
        Kept.tableFromEntries(
          'id',
          next.map(e => [e.id, e] as const),
        ),
      )
      edges = next
      const stepped = Kept.stepOperator(state, deltas)
      state = stepped.state
      if (deltas.length > 0 && stepped.deltas.length === 0) silentSteps++
      for (const d of stepped.deltas) expect(['Added', 'Removed']).toContain(d._tag)
      shadow = Kept.applyDeltas(shadow, stepped.deltas)
      const expected = reference(edges)
      expect(Kept.operatorOutcome(state)).toEqual(Kept.keptValue(expected))
      const fresh = Kept.evaluateOperator(
        Edges,
        pairs,
        edges.map(e => [e.id, e] as const),
      )
      expect(fresh).toEqual(Kept.operatorEntries(state))
      // The change it gives, applied to its last output, is its new output, in order.
      expect(entriesOfTable(shadow)).toEqual(valueOf(fresh))
    }
    expect(silentSteps).toBeGreaterThan(50)
  })

  it('gives no change while a second edge holds the pair, and one when the last goes', () => {
    const first: Edge = { id: 'e1', person: 'ann', company: 7, title: 'engineer' }
    const second: Edge = { id: 'e2', person: 'ann', company: 7, title: 'advisor' }
    let state = Kept.initOperator(Edges, pairs, [
      ['e1', first],
      ['e2', second],
    ])
    expect(Kept.operatorOutcome(state)).toEqual(Kept.keptValue([{ person: 'ann', company: 7 }]))
    const once = Kept.stepOperator(state, [Kept.removedDelta('e1', first, 0)])
    expect(once.deltas).toEqual([])
    state = once.state
    // The last edge changes its title and keeps its pair: still no change.
    const retitled: Edge = { ...second, title: 'founder' }
    const kept = Kept.stepOperator(state, [Kept.updatedDelta('e2', second, retitled)])
    expect(kept.deltas).toEqual([])
    state = kept.state
    const last = Kept.stepOperator(state, [Kept.removedDelta('e2', retitled, 0)])
    expect(last.deltas.map(d => d._tag)).toEqual(['Removed'])
    expect(Kept.operatorOutcome(last.state)).toEqual(Kept.keptValue([]))
  })

  it('orders scalar values part by part, never by their text', () => {
    const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
    const ns = Kept.distinct(Row, $ => $.n)
    const rows = [10, 2, -1, 2, -10].map((n, i) => [`r${i}`, { id: `r${i}`, n }] as const)
    expect(Kept.operatorOutcome(Kept.initOperator(Schema.Array(Row), ns, rows))).toEqual(
      Kept.keptValue([-10, -1, 2, 10]),
    )
  })

  it('refuses as evaluating does: a NaN projection, first refusal in source order', () => {
    const Row = Schema.Struct({ id: Schema.String, x: Schema.Number })
    const xs = Kept.distinct(Row, $ => $.x)
    const rows = [1, Number.NaN, 1].map((x, i) => [`r${i}`, { id: `r${i}`, x }] as const)
    let state = Kept.initOperator(Schema.Array(Row), xs, rows)
    expect(Kept.operatorOutcome(state)._tag).toBe('Refused')
    state = Kept.stepOperator(state, [Kept.removedDelta('r1', rows[1]![1], 1)]).state
    expect(Kept.operatorOutcome(state)).toEqual(Kept.keptValue([1]))
  })

  it('refuses text holding NUL, as equality does, inside a record too', () => {
    const Row = Schema.Struct({ id: Schema.String, s: Schema.String })
    const Wrapped = Schema.Struct({ s: Schema.String })
    const reason = <Out>(op: Kept.DistinctOp<typeof Row.Type, Out>) => {
      const outcome = Kept.operatorOutcome(
        Kept.initOperator(Schema.Array(Row), op, [['r', { id: 'r', s: 'a\u0000b' }]]),
      )
      return outcome._tag === 'Refused' && outcome.refusal.reason
    }
    expect(reason(Kept.distinct(Row, $ => $.s))).toBe('unportable')
    expect(reason(Kept.distinct(Row, $ => Rec.make(Wrapped, { s: $.s })))).toBe('unportable')
  })

  it('counts distinct values downstream (a distinct count)', () => {
    const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
    const distinctCount = Kept.pipeFold(
      Kept.pipe(
        Schema.Array(Row),
        Kept.distinct(Row, $ => $.n),
      ),
      Kept.count(),
    )
    const rows = [3, 3, 4].map((n, i) => [`r${i}`, { id: `r${i}`, n }] as const)
    let state = Kept.initPipeline(distinctCount, rows)
    expect(Kept.pipelineOutcome(state)).toEqual(Kept.keptValue(2))
    state = Kept.stepPipeline(state, [Kept.removedDelta('r0', rows[0]![1], 0)]).state
    expect(Kept.pipelineOutcome(state)).toEqual(Kept.keptValue(2))
    state = Kept.stepPipeline(state, [Kept.removedDelta('r1', rows[1]![1], 0)]).state
    expect(Kept.pipelineOutcome(state)).toEqual(Kept.keptValue(1))
  })
})

describe('a threshold kept over a grouped count (#752 §6)', () => {
  it('gives no change in membership from 5 to 4, and one from 3 to 2', () => {
    const Account = Schema.Struct({ id: Schema.String, customer: Schema.String })
    type Account = typeof Account.Type
    const CountEntry = Schema.Struct({ key: Schema.String, value: Schema.Int })
    const premium = Kept.pipe(
      Schema.Array(Account),
      Kept.group(Account, $ => $.customer, Kept.count()),
      Kept.filter(CountEntry, $ => Ord.gte($.value, 3)),
      Kept.map(CountEntry, $ => $.key),
    )
    const accounts: Array<Account> = Array.from({ length: 5 }, (_, i) => ({
      id: `a${i}`,
      customer: 'c1',
    }))
    let state = Kept.initPipeline(
      premium,
      accounts.map(a => [a.id, a] as const),
    )
    expect(Kept.pipelineOutcome(state)).toEqual(Kept.keptValue(['c1']))
    const drop = (at: number) => {
      const stepped = Kept.stepPipeline(state, [Kept.removedDelta(accounts[at]!.id, accounts[at]!)])
      state = stepped.state
      return stepped.deltas
    }
    expect(drop(4)).toEqual([]) // 5 -> 4
    expect(drop(3)).toEqual([]) // 4 -> 3
    expect(drop(2).map(d => d._tag)).toEqual(['Removed']) // 3 -> 2
    expect(Kept.pipelineOutcome(state)).toEqual(Kept.keptValue([]))
  })
})
