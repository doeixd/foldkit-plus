/**
 * A field selector names a key by the field it returns: list writes find
 * elements by it, `Machine.each` adds the one `Arr.keyed` declares to its input, a relation stores its
 * name for `/sql`, and `Sql.toUpdate` writes it as the key column. Anything
 * but one field of the element it is handed throws where it is declared.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { started } from './support/started.js'

const Line = Schema.Struct({ sku: Schema.String, qty: Schema.Int })
const Order = Schema.Struct({ lines: Schema.Array(Line) })
const Input = Schema.Struct({ sku: Schema.String })
const lines = [
  { sku: 'a', qty: 1 },
  { sku: 'b', qty: 2 },
]
// A state a step gives: one that changes nothing gives it back as it is (row 240).
const order = started(Order, { lines })
const step = (
  apply: (
    paths: Transition.TransitionPaths<typeof Order.Type, typeof Input.Type, {}>,
  ) => Transition.WriteEquation<typeof Order.Type, typeof Input.Type, unknown>,
) => {
  const transition = Transition.make({ state: Order, input: Input, apply: paths => [apply(paths)] })
  return Result.getOrThrow(Transition.step(transition, order, { sku: 'b' })).state.lines
}

describe('a list write keyed by a selected field', () => {
  it('finds the elements by that field', () => {
    expect(
      step(({ state, input }) => Transition.remove(state.lines, input.sku, { key: l => l.sku })),
    ).toEqual([{ sku: 'a', qty: 1 }])
    expect(
      step(({ state, input }) =>
        Transition.patch(state.lines, input.sku, () => ({ qty: 9 }), { key: l => l.sku }),
      ),
    ).toEqual([
      { sku: 'a', qty: 1 },
      { sku: 'b', qty: 9 },
    ])
    expect(
      step(({ state, input }) => Transition.move(state.lines, input.sku, 0, { key: l => l.sku })),
    ).toEqual([
      { sku: 'b', qty: 2 },
      { sku: 'a', qty: 1 },
    ])
    expect(
      step(({ state, input }) =>
        Transition.insert(state.lines, { sku: input.sku, qty: 5 }, { key: l => l.sku }),
      ),
    ).toBe(order.lines)
  })

  it('throws for a selector that returns anything but one field of the element', () => {
    const { state, input } = Transition.pathsOf(Order, Input, {})
    const message =
      '[metakit] Transition.remove: a key selector returns one field of the element it is handed, as each => each.id'
    // @ts-expect-error a path of the state, not a field of the element
    expect(() => Transition.remove(state.lines, input.sku, { key: () => input.sku })).toThrow(
      message,
    )
    // @ts-expect-error a field under a field
    expect(() => Transition.remove(state.lines, input.sku, { key: l => l.sku.length })).toThrow(
      message,
    )
    const otherRoot = () =>
      // @ts-expect-error a path of another root, one segment long like a field
      Transition.remove(state.lines, input.sku, { key: () => Path.from(Order).lines })
    expect(otherRoot).toThrow(message)
  })
})

describe('Machine.each', () => {
  it('names the input field the list declares by its selector and finds the element by it', () => {
    const Bump = Transition.make({
      state: Line,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.qty, 7)],
    })
    const Lines = Arr.keyed(Line, line => line.sku)
    const each = Machine.each(
      Path.from(Schema.Struct({ lines: Lines })).lines,
      Machine.make({ state: Line, transitions: { Bump } }),
    )
    const stepped = Result.getOrThrow(
      Transition.step(each.transitions.Bump, { lines: Keyed.make(Lines, lines) }, { sku: 'a' }),
    )
    expect(Keyed.toArray(stepped.state.lines)).toEqual([
      { sku: 'a', qty: 7 },
      { sku: 'b', qty: 2 },
    ])
  })
})

describe('a relation', () => {
  const Author = Schema.Struct({ id: Schema.String, tenant: Schema.String })
  const Post = Schema.Struct({ id: Schema.String, authorId: Schema.String, tenant: Schema.String })

  it('holds the selected fields by name: one name, or the tuple', () => {
    const single = Relation.define({
      name: 'Post.author',
      parent: Author,
      child: Post,
      foreignKey: post => post.authorId,
    })
    expect([single.foreignKey, single.parentKey]).toEqual(['authorId', undefined])
    const composite = Relation.define({
      name: 'Post.tenantAuthor',
      parent: Author,
      child: Post,
      foreignKey: post => [post.tenant, post.authorId],
      parentKey: author => [author.tenant, author.id],
    })
    expect([composite.foreignKey, composite.parentKey]).toEqual([
      ['tenant', 'authorId'],
      ['tenant', 'id'],
    ])
    const made = Relation.make('Post.author', Post, { foreignKey: post => post.authorId })
    expect([made.foreignKey, made.parentKey]).toEqual(['authorId', undefined])
  })

  it('throws for keys of different lengths, a field named twice, or an empty tuple', () => {
    const base = { name: 'Post.author', parent: Author, child: Post } as const
    expect(() =>
      Relation.define({
        ...base,
        foreignKey: post => [post.tenant, post.authorId],
      }),
    ).toThrow(
      '[metakit] Relation.define("Post.author"): foreignKey has 2 column(s) but parentKey has 1.',
    )
    expect(() =>
      Relation.define({ ...base, foreignKey: post => [post.authorId, post.authorId] }),
    ).toThrow(
      '[metakit] Relation.define("Post.author"): a composite key names the field "authorId" twice',
    )
    // @ts-expect-error a key names at least one field
    expect(() => Relation.make('Post.author', Post, { foreignKey: () => [] })).toThrow(
      '[metakit] Relation.make("Post.author"): a key selector returns one field of the element it is handed, or a non-empty tuple of them',
    )
  })
})

describe('Sql.toUpdate', () => {
  it('writes the selected field as the key column', () => {
    const Bump = Transition.make({
      state: Line,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.qty, 1)],
    })
    const update = Result.getOrThrow(
      Sql.toUpdate('lines', Bump, {}, { whereId: { field: line => line.sku, value: 'a' } }),
    )
    expect(update.text).toBe(
      'UPDATE "lines" SET "qty" = $1::bigint WHERE "sku" = $2 AND $3::boolean',
    )
    expect(update.params).toEqual([1, 'a', true])
  })
})
