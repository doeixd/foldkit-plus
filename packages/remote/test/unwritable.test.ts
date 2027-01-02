/**
 * What a client does with an input its Entity's field does not accept (#943):
 * `Data.can` says no, naming the field; `Data.mutate` shows nothing and leaves
 * the refusal to the server. Neither throws.
 */
import { Option, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Derived, Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { Verdict } from '@doeixd/metakit'
import { describe, expect, it } from 'vitest'
import { CanRefusal } from '../src/can.js'
import { Mutation, Remote } from '../src/index.js'

const Small = Schema.Int.check(Schema.isLessThan(12))
const PartFields = Entity.define(
  'Part',
  Schema.Struct({ id: Schema.String.check(Schema.isMaxCodePoints(3)), score: Small }),
)
const Domain = Entity.relate(
  { Part: PartFields, Screw: Entity.define('Screw', Schema.Struct({ id: Schema.String })) },
  { Screw: { part: Relation.one(PartFields) } },
)
const { Screw } = Domain
const Part = Domain.Part.pipe(Entity.derived({ screws: Derived.count(Screw.relations.part) }))
const Loose = Schema.Struct({ id: Schema.String, score: Schema.Int })
const Save = Mutation.write('Save', Write.update(Entity.input(Part, Loose), { id: 'id' }))
const Add = Mutation.write('Add', Write.insert(Entity.input(Part, Loose), { id: 'id' }))
const Drop = Mutation.write(
  'Drop',
  Write.delete(Entity.input(Part, Schema.Struct({ id: Schema.String })), { id: 'id' }),
)
const Raise = Mutation.write(
  'Raise',
  Write.update(
    Entity.input(Part, Schema.Struct({ id: Schema.String, by: Small }), { by: Entity.unmapped }),
    { id: 'id', compute: { score: ({ row, input }) => Expr.add(row.score, input.by) } },
  ),
)

const Model = Schema.Struct({ remote: Remote.Model })
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({
  model: App.model.remote,
  entities: [Part, Screw],
  mutations: [Save, Add, Drop, Raise],
})
const held = Data.reduce(
  { remote: Remote.initial },
  {
    _tag: 'ReadReceived',
    requests: [{ entity: 'Part', id: 'p1', fields: ['id', 'score'] }],
    result: {
      settled: [],
      entities: [{ entity: 'Part', id: 'p1', values: { id: 'p1', score: 1 } }],
    },
    now: 0,
  },
)
const invalid = (field: string) =>
  Verdict.False(
    Option.some(
      CanRefusal.Invalid({
        entity: 'Part',
        rule: 'input',
        message: `Part: ${field} would hold a value its field does not accept`,
        path: [field],
      }),
    ),
  )

describe('Data.can of an input its field does not accept', () => {
  it('says no, naming the field', () => {
    expect(Data.can(held, Save, { id: 'p1', score: 15 })).toEqual(invalid('score'))
    expect(Data.can(held, Add, { id: 'p2', score: 15 })).toEqual(invalid('score'))
    expect(Data.can(held, Save, { id: 'long', score: 1 })).toEqual(invalid('id'))
    expect(Data.can(held, Drop, { id: 'long' })).toEqual(invalid('id'))
    expect(Data.can(held, Save, { id: 'p1', score: 2 })).toEqual(Verdict.True())
  })

  it('does not decide while a key a computed field reads is not given', () => {
    expect(Data.can(held, Raise, { id: 'p1' })).toMatchObject({
      _tag: 'Unknown',
      reason: expect.stringContaining('by is not given'),
    })
  })
})

describe('Data.mutate of an input its field does not accept', () => {
  const score = Data.get(Entity.select(Part, { score: true }), 'p1')

  it('shows the row as it was, and sends the write for the server to refuse', () => {
    const shown = Data.mutate(held, Save, { id: 'p1', score: 2 })
    expect(score.read(shown.model)).toEqual({ _tag: 'Ready', value: { score: 2 } })
    const started = Data.mutate(held, Save, { id: 'p1', score: 15 })
    expect(score.read(started.model)).toEqual({ _tag: 'Ready', value: { score: 1 } })
    expect(started.command).toBeDefined()
  })

  it('predicts nothing of a new row either, not even the members it starts with', () => {
    const screws = Data.get(Entity.select(Part, { screws: true }), 'p2')
    const after = (score: number) => screws.read(Data.mutate(held, Add, { id: 'p2', score }).model)
    expect(after(2)).toEqual({ _tag: 'Ready', value: { screws: 0 } })
    expect(after(15)).toEqual({ _tag: 'Initial' })
  })
})
