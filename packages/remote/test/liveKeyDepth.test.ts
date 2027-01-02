/**
 * A list read live whose input nests as deep as a query input may (its identity
 * encodes): the live stream's key wrapped the request around that input, which
 * pushed it past the encoder's depth, so the live entry threw while deriving
 * its dependencies and its subscription ended with only a logged error.
 */
import { Option, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity, Order } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { Query, Remote } from '../src/index.js'
import { liveQuery, liveStatus } from '../src/live.js'
import { liveStreamKey } from '../src/liveState.js'

const Item = Entity.define('Item', Schema.Struct({ id: Schema.String, name: Schema.String }))
const All = Query.define('All', { deep: Schema.Json }, () =>
  Query.from(Item).pipe(Query.orderBy(Order.asc(Item.fields.id))),
)
const Row = Entity.select(Item, { name: true })
const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({ model: App.model.remote, entities: [Item], queries: [All] })
const initial: Model = { remote: Remote.initial }

const nested = (levels: number): Schema.Json => {
  let value: Schema.Json = 'leaf'
  for (let level = 0; level < levels; level++) value = [value]
  return value
}

/** The deepest `deep` whose request, wrapped around it, the encoder still took: one more tipped it over. */
const DEEPEST = 254

const listed = (levels: number) =>
  Data.active(`Deep ${levels}`, () =>
    Option.some(liveQuery(Data, All, { deep: nested(levels) }, { select: Row, first: 10 })),
  )

describe.each([DEEPEST - 1, DEEPEST, DEEPEST + 1])(
  'a live list whose input nests %d deep',
  levels => {
    const active = listed(levels)
    const entries = Data.subscriptions({ active })

    it('derives its dependencies and reports its status', () => {
      expect(entries['active.live'].modelToDependencies(initial)).toMatchObject({
        queries: [{ query: 'All' }],
      })
      expect(liveStatus(Data, initial, active)).toEqual({ _tag: 'Live' })
    })
  },
)

describe('a live stream key', () => {
  const request = { query: 'All', input: { deep: 'a' }, window: { first: 10 } }
  const key = (...queries: ReadonlyArray<typeof request>) =>
    liveStreamKey({ requirements: [], queries })

  it('tells lists apart by query, input and window, in any order', () => {
    const keys = [
      key(request),
      key({ ...request, query: 'Other' }),
      key({ ...request, input: { deep: 'b' } }),
      key({ ...request, window: { first: 5 } }),
    ]
    expect(new Set(keys).size).toBe(keys.length)
    expect(key(request, { ...request, input: { deep: 'b' } })).toBe(
      key({ ...request, input: { deep: 'b' } }, request),
    )
  })
})
