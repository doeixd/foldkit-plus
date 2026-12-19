/**
 * A pending `combine` write is replayed by the running Model, not only by
 * `settleReplayed` given its implementations (#683): `Remote.make`'s `replay`
 * carries them to the reduction that settles the write.
 */
import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Surface } from 'foldkit-surface'
import { Expr } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'
import { describe, expect, it } from 'vitest'
import { Entity, Mutation, Remote, type ReplayOptions } from '../src/index.js'

const Role = Entity.make('Role', Schema.Struct({ id: Schema.String, granted: Schema.Number }))
const Grant = Mutation.make('Grant', { Input: { id: Schema.String }, Output: {} })

const Flags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0x7fff_ffff }))
const flagsOr = Operation.define({
  id: 'flags.or',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: { commutative: true, associative: true, idempotent: true },
})
const replay: ReplayOptions = {
  foreign: Operation.implementations(
    'page',
    Operation.implement(flagsOr, (a, b) => a | b),
  ),
  rewritePolicy: Expr.RewritePolicy.trusted,
}

const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const make = (options: { readonly replay?: ReplayOptions }) =>
  Remote.make({
    model: App.model.remote,
    entities: [Role],
    mutations: [Grant],
    ...options,
  })

/**
 * r1 held at 1; a write ORs 4 into it; another writer's 3 lands; the server
 * answers the write with `answer`, unless `answer` is none (it is pending).
 */
const run = (data: ReturnType<typeof make>, answer?: number, newer = true): Model => {
  type Step = Parameters<typeof data.reduce>[1]
  const read = (granted: number, revision: number): Step => ({
    _tag: 'ReadReceived',
    requests: [{ entity: 'Role', id: 'r1', fields: ['granted'] }],
    result: {
      entities: [{ entity: 'Role', id: 'r1', values: { granted }, revision }],
      settled: [],
    },
    now: 1,
  })
  const steps: ReadonlyArray<Step> = [
    read(1, 1),
    {
      _tag: 'MutationStarted',
      requestId: 'req-1',
      optimistic: [
        {
          entity: 'Role',
          id: 'r1',
          values: {},
          combines: { granted: { op: 'flags.or@1', value: 4 } },
        },
      ],
    },
    ...(newer ? [read(3, 2)] : []),
    ...(answer === undefined
      ? []
      : [
          {
            _tag: 'MutationSucceeded' as const,
            requestId: 'req-1',
            entities: [{ entity: 'Role', id: 'r1', values: { granted: answer }, revision: 3 }],
            now: 2,
          },
        ]),
  ]
  return steps.reduce<Model>((model, step) => data.reduce(model, step), { remote: Remote.initial })
}

const settled = (data: ReturnType<typeof make>, answer: number): Model => run(data, answer)

const staleFields = (model: Model) => [...(model.remote.entities['Role:r1']?.stale ?? [])]

const shown = (data: ReturnType<typeof make>) =>
  Remote.storeOf(data, run(data, undefined, false))['Role:r1']?.values['granted']

describe('A pending combine settled by the Model', () => {
  it('is replayed over the newer value, so an answer equal to it is not read again', () => {
    const model = settled(make({ replay }), 7)
    expect(model.remote.entities['Role:r1']?.values['granted']).toBe(7)
    expect(staleFields(model)).toEqual([])
  })

  it('is read again when the answer is not the replay', () => {
    expect(staleFields(settled(make({ replay }), 15))).toEqual(['granted'])
  })

  it('is read again when the domain was given no implementations', () => {
    expect(staleFields(settled(make({}), 7))).toEqual(['granted'])
  })
})

describe('A pending combine shown by the Model', () => {
  it('reads as the operation applied to the newer value, when the domain holds its implementation', () => {
    expect(shown(make({ replay }))).toBe(5)
  })

  it('reads as the held value when it does not', () => {
    expect(shown(make({}))).toBe(1)
  })

  it('is shown through Remote.at as well', () => {
    const data = Remote.at(
      Remote.define({ entities: [Role], mutations: [Grant] }),
      App.model.remote,
      { replay },
    )
    expect(
      Remote.storeOf(data, run(make({ replay }), undefined, false))['Role:r1']?.values['granted'],
    ).toBe(5)
  })
})
