/**
 * A field selector (`each => each.sku`) names the key of a list write, of
 * `Machine.each`, of a relation and of `Sql.toUpdate`: its value type and the
 * name `Machine.each` adds to its input are read from what it returns, and a
 * misspelt or nested field is an error on its line (row 57).
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const Address = Schema.Struct({ zip: Schema.String })
const Line = Schema.Struct({ sku: Schema.String, qty: Schema.Int, address: Address })
const Order = Schema.Struct({ lines: Schema.Array(Line), total: Schema.Int })
const Input = Schema.Struct({ sku: Schema.String, qty: Schema.Int })
const { state, input } = Transition.pathsOf(Order, Input, {})

// The key is read from the selected field: `sku` holds text, `qty` an integer.
Transition.remove(state.lines, input.sku, { key: each => each.sku })
Transition.patch(state.lines, input.qty, () => ({ qty: 0 }), { key: each => each.qty })
Transition.move(state.lines, input.sku, 0, { key: each => each.sku })
Transition.insert(
  state.lines,
  { sku: input.sku, qty: 1, address: { zip: '1' } },
  {
    key: each => each.sku,
  },
)
// @ts-expect-error a quantity is no sku
Transition.remove(state.lines, input.qty, { key: each => each.sku })
// @ts-expect-error `skuu` is no field of a line
Transition.remove(state.lines, input.sku, { key: each => each.skuu })
// @ts-expect-error a field under a field is not a key
Transition.remove(state.lines, input.sku, { key: each => each.address.zip })
// @ts-expect-error a line has no `id`, so a key is selected
Transition.remove(state.lines, input.sku)

const Rename = Transition.make({
  state: Line,
  input: Schema.Struct({ qty: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.qty, input.qty)],
})
const LineMachine = Machine.make({ state: Line, transitions: { Rename } })
const each = Machine.each(Path.from(Order).lines, line => line.sku, LineMachine)
const order = { lines: [], total: 0 }
// The input gains `sku`, of the selected field's type.
Transition.step(each.transitions.Rename, order, { qty: 1, sku: 'a' })
// @ts-expect-error the sku is text
Transition.step(each.transitions.Rename, order, { qty: 1, sku: 1 })
// @ts-expect-error the input names the line by its sku
Transition.step(each.transitions.Rename, order, { qty: 1 })
expectTypeOf(each.transitions.Rename.name).toEqualTypeOf<'Rename'>()
// @ts-expect-error `skuu` is no field of a line
Machine.each(Path.from(Order).lines, line => line.skuu, LineMachine)
// @ts-expect-error a field under a field is not a key
Machine.each(Path.from(Order).lines, line => line.address.zip, LineMachine)

const Author = Schema.Struct({ id: Schema.String, tenant: Schema.String })
const Post = Schema.Struct({ id: Schema.String, authorId: Schema.String, tenant: Schema.String })
Relation.define({
  name: 'Post.author',
  parent: Author,
  child: Post,
  foreignKey: post => [post.tenant, post.authorId],
  parentKey: author => [author.tenant, author.id],
})
Relation.make('Post.author', Post, { foreignKey: post => post.authorId })
Relation.define({
  name: 'Post.author',
  parent: Author,
  child: Post,
  // @ts-expect-error `author` is no field of a post
  foreignKey: post => post.author,
})

const Bump = Transition.make({
  state: Line,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.qty, 1)],
})
Sql.toUpdate('lines', Bump, {}, { whereId: { field: line => line.sku, value: 'a' } })
// @ts-expect-error the sku is text
Sql.toUpdate('lines', Bump, {}, { whereId: { field: line => line.sku, value: 1 } })
