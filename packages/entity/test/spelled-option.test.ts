/** A JSON value that spells an `Option` is the object its sender wrote: kept and judged whole, never opened. */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Entity, Expr, Relation, Write } from '../src/index.js'

const User = Entity.define('User', Schema.Struct({ id: Schema.String }))
const Doc = Entity.define('Doc', Schema.Struct({ id: Schema.String, data: Schema.Json }))
const Ruled = Doc.pipe(
  Entity.invariant('noData', ({ after }) => Expr.isNull(after.data), { message: 'No data' }),
)
const Body = Schema.Struct({ id: Schema.String, data: Schema.Json })
const decode = Schema.decodeUnknownSync(Body)

const mark = { '~effect/Option': '~effect/Option' }
const spelled = [
  { what: 'a Some', data: { ...mark, _tag: 'Some', value: 'inner' } },
  { what: 'a None', data: { ...mark, _tag: 'None' } },
  { what: 'the mark alone', data: mark },
]

describe('Entity.given', () => {
  const nothing = Entity.Given.Nothing()
  const holds = (value: unknown) => Entity.Given.Value({ value })

  const answers: ReadonlyArray<readonly [string, unknown, Entity.Given]> = [
    ['undefined, or a key left out', undefined, nothing],
    ['Option.none()', Option.none(), nothing],
    ['Option.some(x)', Option.some('x'), holds('x')],
    ['an Option in an Option, opened once', Option.some(Option.none()), holds(Option.none())],
    ['null', null, holds(null)],
    ['a falsy value', 0, holds(0)],
    ...spelled.map(({ what, data }) => [`${what}, spelled`, data, holds(data)] as const),
  ]
  it.each(answers)('%s', (_, value, answer) => {
    expect(Entity.given(value)).toEqual(answer)
  })
})

describe('a decoded value that spells an Option', () => {
  const write = Write.update(Entity.input(Doc, Body), { id: 'id' })

  it.each(spelled)('$what is written as the object it is', ({ data }) => {
    expect(Option.isOption(decode({ id: 'd1', data }).data)).toBe(true)
    expect(Result.getOrThrow(Write.bind(write, decode({ id: 'd1', data }))).values).toEqual({
      data,
    })
  })

  it('a None is judged as any other object is', () => {
    const input = Entity.input(Ruled, Body)
    const judged = (data: Schema.Json) => () => Entity.judgeInput(input, decode({ id: 'd1', data }))
    expect(judged(null)()).toEqual({ _tag: 'Valid' })
    // A rule cannot be asked of an object over one row, whatever its keys spell.
    expect(judged({ a: 1 })).toThrow('next.data')
    expect(judged({ ...mark, _tag: 'None' })).toThrow('next.data')
  })

  it('names no row a relation points at', () => {
    // An Entity of its own: a rule is added to every descriptor of the Entity it is put on.
    const { Page } = Entity.relate(
      { User, Page: Entity.define('Page', Schema.Struct({ id: Schema.String })) },
      { Page: { owner: Relation.one(User) } },
    )
    const Owned = Page.pipe(
      Entity.invariant('ada', ({ after }) => Expr.eq(after.owner, 'ada'), { message: 'Not ada' }),
    )
    const Edit = Schema.Struct({ id: Schema.String, by: Schema.Json })
    // cast: the types take only an id's Schema for the key; a caller without types may give another
    const input = Entity.input(
      Owned,
      Edit as never,
      { by: Relation.input(Page.relations.owner) } as never,
    )
    const judged = (by: unknown) => Entity.judgeInput(input, { id: 'd1', by })
    expect(judged('ada')).toEqual({ _tag: 'Valid' })
    expect(judged(Option.some('ada'))).toEqual({ _tag: 'Valid' })
    expect(judged({ ...mark, _tag: 'Some', value: 'ada' })).toEqual(judged({ a: 1 }))
  })

  it('leaves an Option an input is typed by as it was', () => {
    const Maybe = Schema.Struct({ id: Schema.String, data: Schema.Option(Schema.Json) })
    const set = Write.update(Entity.input(Doc, Maybe), { id: 'id' })
    expect(Result.getOrThrow(Write.bind(set, { id: 'd1', data: Option.some('x') })).values).toEqual(
      { data: 'x' },
    )
    expect(Result.getOrThrow(Write.bind(set, { id: 'd1', data: Option.none() })).values).toEqual({})
  })
})
