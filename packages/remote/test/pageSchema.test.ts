/**
 * Query page reads and Maintained values scope their memos by the Selection's
 * Schema, so two Selections over the same entity and field names with different
 * Schemas never share decoded rows (#761).
 */
import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import {
  Entity,
  Query,
  Remote,
  Selection,
  entityKey,
  terminal,
  type RemoteMessage,
} from '../src/index.js'
import { Maintained } from '../src/maintained/index.js'

const Item = Entity.make('Item', Schema.Struct({ id: Schema.String, n: Schema.String }))
const Items = Query.make('Items', { Input: {}, Result: Item })
const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({ model: App.model.remote, entities: [Item], queries: [Items] })

const asText = Selection.make(Item, { n: true })
// Same entity and field names, decoded by another Schema: stored text read as a number.
const asNumber = { ...asText, schema: Schema.Struct({ n: Schema.NumberFromString }) }

let fresh = 0
const loaded = (): Model =>
  [
    {
      _tag: 'ReadReceived',
      requests: [{ entity: 'Item', id: 'i1', fields: ['n'] }],
      result: { settled: [], entities: [{ entity: 'Item', id: 'i1', values: { n: '5' } }] },
      now: 1,
    },
    // A row of its own each call, so no earlier test's memo holds this store.
    {
      _tag: 'ReadReceived',
      requests: [{ entity: 'Item', id: `x${fresh}`, fields: ['n'] }],
      result: {
        settled: [],
        entities: [{ entity: 'Item', id: `x${fresh++}`, values: { n: 'x' } }],
      },
      now: 1,
    },
    {
      _tag: 'ConnectionMerged',
      connection: Data.query(Items, {}, { select: asText, first: 10 }).ref.identity,
      page: {
        edges: [{ key: entityKey('Item', 'i1'), ref: { entity: 'Item', id: 'i1' } }],
        start: terminal,
        end: terminal,
      },
    },
  ].reduce<Model>((model, message) => Data.reduce(model, message as RemoteMessage), {
    remote: Remote.initial,
  })

describe('query page memo scopes by Selection Schema (#761)', () => {
  it('control: the number Selection read alone decodes a number', () => {
    const model = loaded()
    const page = Data.query(Items, {}, { select: asNumber, first: 10 }).read(model)
    expect(page).toMatchObject({ _tag: 'Ready', value: { items: [{ n: 5 }] } })
  })

  it('the number Selection read after the text one decodes a number', () => {
    const model = loaded()
    const textPage = Data.query(Items, {}, { select: asText, first: 10 }).read(model)
    expect(textPage).toMatchObject({ _tag: 'Ready', value: { items: [{ n: '5' }] } })
    const numberPage = Data.query(Items, {}, { select: asNumber, first: 10 }).read(model)
    expect(numberPage).toMatchObject({ _tag: 'Ready', value: { items: [{ n: 5 }] } })
    expect(Data.query(Items, {}, { select: asText, first: 10 }).read(model)).toBe(textPage)
  })

  it('keeps each Schema page identity across an unrelated write', () => {
    const model = loaded()
    const textPage = Data.query(Items, {}, { select: asText, first: 10 }).read(model)
    Data.query(Items, {}, { select: asNumber, first: 10 }).read(model)
    const afterUnrelated = Data.reduce(model, {
      _tag: 'ReadReceived',
      requests: [{ entity: 'Item', id: 'other', fields: ['n'] }],
      result: { settled: [], entities: [{ entity: 'Item', id: 'other', values: { n: '9' } }] },
      now: 2,
    } as RemoteMessage)
    expect(Data.query(Items, {}, { select: asText, first: 10 }).read(afterUnrelated)).toBe(textPage)
  })
})

describe('Maintained state scopes by Selection Schema (#761)', () => {
  it('the number Selection after the text one keeps numbers and both advance cleanly', () => {
    const model = loaded()
    const text = Maintained.value(
      Data,
      model,
      Data.query(Items, {}, { select: asText, first: 10 }),
      Maintained.list,
    )
    expect(text.value).toEqual([{ n: '5' }])
    const numbers = Maintained.value(
      Data,
      model,
      Data.query(Items, {}, { select: asNumber, first: 10 }),
      Maintained.list,
    )
    expect(numbers.value).toEqual([{ n: 5 }])

    const updated = Data.reduce(model, {
      _tag: 'ReadReceived',
      requests: [{ entity: 'Item', id: 'i1', fields: ['n'] }],
      result: { settled: [], entities: [{ entity: 'Item', id: 'i1', values: { n: '7' } }] },
      now: 2,
    } as RemoteMessage)
    const textNext = Maintained.value(
      Data,
      updated,
      Data.query(Items, {}, { select: asText, first: 10 }),
      Maintained.list,
    )
    const numbersNext = Maintained.value(
      Data,
      updated,
      Data.query(Items, {}, { select: asNumber, first: 10 }),
      Maintained.list,
    )
    expect(textNext.value).toEqual([{ n: '7' }])
    expect(numbersNext.value).toEqual([{ n: 7 }])
  })
})
