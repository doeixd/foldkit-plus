/**
 * A page that guessed a field no read of the row shows (#946), end to end: the
 * answer leaves the field out, the guess ends with the write, and what the page
 * holds of the row stays.
 */
import { Effect, Schema, Stream } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import type * as Update from 'foldkit/update'
import { Entity } from 'foldkit-entity'
import { Mutation, Remote, isRemoteMessage, type RemoteClient } from 'foldkit-remote'
import { Respond, Trace } from 'foldkit-remote/testing'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { RemoteServer } from '../src/index.js'

const Row = { id: Schema.String, title: Schema.String, note: Schema.String }
const Part = Entity.define('Part', Schema.Struct(Row))
/** Its server has no source for it. */
const Loose = Entity.define('Loose', Schema.Struct(Row))

const Save = Mutation.make('Save', { Input: {}, Output: {} })

const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const own = { ClickedSave: {} }
const Own = defineMessageUnion(own)
const Message = defineMessageUnion({ ...Remote.messages, ...own })
type Message = typeof Message.Type
const App = Surface.application({ Model, Message })
const Data = Remote.make({
  model: App.model.remote,
  entities: [Part, Loose],
  queries: [],
  mutations: [Save],
  verifyPredictions: {
    on: true,
    expected: {
      mutations: {
        Save: { Value: 'the page guesses wrongly on purpose', Gap: 'no read shows the field' },
      },
    },
  },
})

const title = Data.get(Entity.select(Part, { title: true }), 'p1')
const note = Data.get(Entity.select(Part, { note: true }), 'p1')
const loose = Data.get(Entity.select(Loose, { title: true }), 'l1')

const update = (model: Model, message: Message): Update.Return<Model, Message, RemoteClient> => {
  if (isRemoteMessage(message)) return { model: Data.reduce(model, message) }
  const started = Own.match(message, {
    ClickedSave: () =>
      Data.mutate(
        model,
        Save,
        {},
        {
          optimistic: [
            Remote.patch(Part, 'p1', { title: 'Guess', note: 'Guess' }),
            Remote.patch(Loose, 'l1', { title: 'Guess' }),
          ],
        },
      ),
  })
  return { model: started.model, commands: [started.command] }
}

const saved = async () => {
  let stored = 'Old'
  const handlers = RemoteServer.handlers(
    RemoteServer.make({
      entities: [
        {
          ...RemoteServer.entity<string>(Part, {
            read: ({ ids }) =>
              Effect.sync(() => ids.map(id => ({ id, values: { id, title: stored } }))),
          }),
          fields: new Set(['id', 'title']),
        },
      ],
      mutations: [
        RemoteServer.mutation(Save, () =>
          Effect.sync(() => {
            stored = 'Stored'
            return {
              output: {},
              entities: [
                { ...Remote.patch(Part, 'p1', { title: stored, note: 'Hidden' }), revision: 2 },
                { ...Remote.patch(Loose, 'l1', { title: 'Hidden' }), revision: 2 },
              ],
            }
          }),
        ),
      ],
    }),
    'reader',
  )
  const client: RemoteClient['Service'] = {
    read: batch => handlers.FoldkitRemoteRead(batch),
    query: request => handlers.FoldkitRemoteQuery(request),
    mutate: request => handlers.FoldkitRemoteMutate(request),
    live: () => Stream.never,
  }
  const Page = App.surface('Page', { model: () => ({ title }) })
  return Trace.run(Data, {
    start: { remote: Remote.initial },
    update,
    active: { page: Surface.at(Page, undefined) },
    client,
    steps: [Respond.all, Message.ClickedSave({}), Respond.all],
  })
}

describe('a write whose answer lacks a field the page guessed', () => {
  it('shows the stored value of the field a read shows, with the row there throughout', async () => {
    const trace = await saved()
    expect(Trace.tags(trace, title)).toEqual(['Initial', 'Loading', 'Ready'])
    expect(title.read(trace.entries.at(-1)!.model)).toEqual({
      _tag: 'Ready',
      value: { title: 'Stored' },
    })
  })

  it('ends the guess of a field no read shows, and learns nothing of it', async () => {
    const trace = await saved()
    const shown = trace.entries.map(entry => note.read(entry.model))
    expect(shown).toContainEqual({ _tag: 'Ready', value: { note: 'Guess' } })
    expect(shown.at(-1)).toMatchObject({ _tag: 'Initial' })
    expect(JSON.stringify(trace.entries.at(-1)!.model)).not.toContain('Hidden')
  })

  it('ends the guess of a row no read shows', async () => {
    const trace = await saved()
    const shown = trace.entries.map(entry => loose.read(entry.model))
    expect(shown).toContainEqual({ _tag: 'Ready', value: { title: 'Guess' } })
    expect(shown.at(-1)).toMatchObject({ _tag: 'Initial' })
  })
})
