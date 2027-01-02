/**
 * An input's schema may accept a value its Entity's member does not. Each
 * place `Write.bind` and its siblings read an input answers with the key and
 * the member, and throws nothing (#943).
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Entity, Expr, Relation, Write } from '../src/index.js'

const Short = Schema.String.check(Schema.isMaxCodePoints(3))
const Small = Schema.Int.check(Schema.isLessThan(10))
const OwnerFields = Entity.define('Owner', Schema.Struct({ id: Short }))
const { Part } = Entity.relate(
  {
    Owner: OwnerFields,
    Part: Entity.define('Part', Schema.Struct({ id: Short, score: Small, revision: Small })),
  },
  { Part: { owner: Relation.one(OwnerFields) } },
)

/** Every key looser than the member it is for. */
const Loose = Schema.Struct({
  id: Schema.String,
  rev: Schema.Int,
  points: Schema.Int,
  by: Small,
  owner: Schema.String,
})
const input = Entity.input(Part, Loose, {
  rev: 'revision',
  points: 'score',
  by: Entity.unmapped,
  owner: 'owner',
})
const good = { id: 'p1', rev: 1, points: 2, by: 3, owner: 'o1' }
const set = Write.update(input, { id: 'id', expect: 'rev' })
const Moved = Entity.input(Part, Schema.Struct({ id: Schema.String, by: Small }), {
  by: Entity.unmapped,
})
const moved = Write.update(Moved, { id: 'id', increment: { score: 'by' } })
const computed = Write.update(Moved, {
  id: 'id',
  compute: { score: ({ row, input }) => Expr.add(row.score, input.by) },
})
const removed = Write.delete(Entity.input(Part, Schema.Struct({ id: Schema.String })), { id: 'id' })

const refused = (key: string, field: string) =>
  Result.fail({
    key,
    field,
    message: `Part: ${field} would hold a value its field does not accept`,
  })

describe('an input holding a value its member does not accept', () => {
  it.each([
    ['a set', () => Write.bind(set, { ...good, points: 10 }), refused('points', 'score')],
    ['the id', () => Write.bind(set, { ...good, id: 'long' }), refused('id', 'id')],
    ['a link', () => Write.bind(set, { ...good, owner: 'long' }), refused('owner', 'owner')],
    ['an amount', () => Write.bind(moved, { id: 'p1', by: 10 }), refused('by', 'score')],
    [
      'what a computation reads',
      () => Write.bind(computed, { id: 'p1', by: 10 }),
      refused('by', 'score'),
    ],
    ['the row a delete names', () => Write.bind(removed, { id: 'long' }), refused('id', 'id')],
    ['the row, asked alone', () => Write.rowId(set, { ...good, id: 'long' }), refused('id', 'id')],
    [
      'the revision expected',
      () => Write.expected(set, { ...good, rev: 10 }),
      refused('rev', 'revision'),
    ],
  ])('is refused by key and member: %s', (_, bind, expected) => {
    expect(bind()).toEqual(expected)
  })

  it('binds what is accepted, and only the keys asked for', () => {
    expect(Write.bind(set, good)).toMatchObject({
      _tag: 'Success',
      success: { id: 'p1', values: { score: 2 }, links: { owner: Option.some({ id: 'o1' }) } },
    })
    expect(Write.rowId(set, good)).toEqual(Result.succeed('p1'))
    expect(Write.expected(set, good)).toEqual(
      Result.succeed(Option.some({ field: 'revision', revision: 1 })),
    )
    expect(Write.expected(moved, { id: 'p1', by: 1 })).toEqual(Result.succeed(Option.none()))
    // A key the author did not change is not written, so it refuses nothing.
    expect(Write.bind(set, { ...good, points: 10 }, ['owner'])).toMatchObject({ _tag: 'Success' })
  })
})
