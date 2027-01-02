// @vitest-environment node
/**
 * `RemoteServer.memoryWriter` holds the row a write would leave to each
 * field's stored Schema, as `transitionOf(write)`'s state Schema does: a
 * decrement below a `Count`'s minimum is refused, and over seeded writes the
 * writer and the transition land and refuse alike and leave the same row.
 */
import { Effect, Result, Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import { Entity, Write } from 'foldkit-entity'
import { transitionOf } from 'foldkit-entity/transition'
import { Mutation, Remote } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer, type MemoryStore } from '../src/index.js'

const MAX = 1_000_000
const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX }))

const Item = Entity.define(
  'Item',
  Schema.Struct({ id: Schema.String, stock: Count, revision: Count }),
)

const input = Entity.input(
  Item,
  Schema.Struct({ id: Schema.String, revision: Schema.Int, quantity: Schema.Int }),
  { quantity: Entity.unmapped },
)
const take = Write.update(input, { id: 'id', expect: 'revision', decrement: { stock: 'quantity' } })
const restock = Write.update(input, {
  id: 'id',
  expect: 'revision',
  increment: { stock: 'quantity' },
})
const setStock = Write.update(
  Entity.input(Item, Schema.Struct({ id: Schema.String, revision: Schema.Int, stock: Schema.Int })),
  { id: 'id', expect: 'revision' },
)
const Take = Mutation.write('Take', take)
const Restock = Mutation.write('Restock', restock)
const SetStock = Mutation.write('SetStock', setStock)
const mutations = [Take, Restock, SetStock] as const
const writes = { Take: take, Restock: restock, SetStock: setStock }

const fresh = (stock: number) => {
  const backend = RemoteServer.memory({
    domain: Remote.define({ entities: [Item], mutations: [...mutations] }),
    rows: { Item: [{ id: 'i1', stock, revision: 1 }] },
    mutations: (store: MemoryStore) => [
      RemoteServer.write(Take, RemoteServer.memoryWriter(store, Item)),
      RemoteServer.write(Restock, RemoteServer.memoryWriter(store, Item)),
      RemoteServer.write(SetStock, RemoteServer.memoryWriter(store, Item)),
    ],
  })
  const handlers = RemoteServer.handlers(backend.server, undefined)
  const send = (mutation: string, body: unknown) =>
    Effect.runPromise(
      handlers
        .FoldkitRemoteMutate({ requestId: `r${mutation}`, mutation, input: body })
        .pipe(Effect.result),
    )
  return { send, row: () => backend.rows('Item').find(each => each['id'] === 'i1') }
}

describe('a memory writer holds the row it would leave to its fields’ Schemas', () => {
  it('refuses a decrement below a Count’s minimum, and writes nothing', async () => {
    const { send, row } = fresh(3)
    const answer = await send('Take', { id: 'i1', revision: 1, quantity: 4 })
    expect(answer).toMatchObject({
      _tag: 'Failure',
      failure: { refusal: { _tag: 'Invalid', path: ['stock'] } },
    })
    expect(row()).toEqual({ id: 'i1', stock: 3, revision: 1 })
    expect(await send('Take', { id: 'i1', revision: 1, quantity: 3 })).toMatchObject({
      _tag: 'Success',
    })
    expect(row()).toEqual({ id: 'i1', stock: 0, revision: 2 })
  })

  it('refuses an increment above its maximum', async () => {
    const { send, row } = fresh(MAX)
    expect(await send('Restock', { id: 'i1', revision: 1, quantity: 1 })).toMatchObject({
      failure: { refusal: { _tag: 'Invalid', path: ['stock'] } },
    })
    expect(row()).toEqual({ id: 'i1', stock: MAX, revision: 1 })
  })
})

/** mulberry32: a seed's stream, the same on every machine. */
const rngOf = (seed: number): (() => number) => {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const STOCKS = [0, 1, 2, 10, 999_999, MAX]
const AMOUNTS = [-MAX - 1, -MAX, -11, -3, -1, 0, 1, 3, 10, 11, MAX, MAX + 1]

describe('a memory writer and transitionOf, over seeded writes', () => {
  it('land and refuse alike, and leave the same row', async () => {
    const tally = { landed: 0, refused: 0 }
    for (let seed = 1; seed <= 150; seed++) {
      const rng = rngOf(seed)
      const pick = <A>(from: ReadonlyArray<A>): A => from[Math.floor(rng() * from.length)]!
      const mutation = pick(['Take', 'Restock', 'SetStock'] as const)
      const stock = pick(STOCKS)
      const amount = pick(AMOUNTS)
      const body =
        mutation === 'SetStock'
          ? { id: 'i1', revision: 1, stock: amount }
          : { id: 'i1', revision: 1, quantity: amount }
      const label = `${mutation} ${JSON.stringify(body)} over stock ${stock}`

      const { send, row } = fresh(stock)
      const answer = await send(mutation, body)
      const stepped = Transition.step(
        transitionOf(writes[mutation]),
        { present: true, row: { id: 'i1', stock, revision: 1 } },
        body,
        {},
      )
      expect(Result.isSuccess(stepped), label).toBe(answer._tag === 'Success')
      if (Result.isSuccess(stepped)) {
        // The transition moves its revision on by an opaque step; the writer's is checked above.
        expect(row()?.['stock'], label).toBe(stepped.success.state.row['stock'])
        tally.landed++
      } else {
        expect(row(), label).toEqual({ id: 'i1', stock, revision: 1 })
        tally.refused++
      }
    }
    // Both outcomes occur, so the comparison can fail either way.
    expect(tally.landed).toBeGreaterThan(10)
    expect(tally.refused).toBeGreaterThan(10)
  })
})
