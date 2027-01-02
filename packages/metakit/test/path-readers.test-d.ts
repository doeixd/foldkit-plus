import { Option, pipe, Schema, SchemaAST } from 'effect'
import { expectTypeOf } from 'vitest'
import { Arr, Eq, Expr, Node, Path } from '@doeixd/metakit'

const State = Schema.Struct({
  items: Schema.NullOr(Schema.Array(Schema.Struct({ done: Schema.Boolean }))),
})
const { items } = Path.forSchema(State)

expectTypeOf(Path.nodeOf(items)).toEqualTypeOf<Node.PathNode>()
expectTypeOf(pipe(items, Path.nodeOf)).toEqualTypeOf<Node.PathNode>()
expectTypeOf(Path.segmentsOf(items)).toEqualTypeOf<ReadonlyArray<string>>()
expectTypeOf(Path.astOf(items)).toEqualTypeOf<Option.Option<SchemaAST.AST>>()

const completed = pipe(
  items,
  Arr.any(each => Eq.is(each.done, true)),
)
expectTypeOf(completed).toEqualTypeOf<Expr.Expr<typeof State.Type, boolean | null>>()
expectTypeOf(Path.nodeOf(completed)).toEqualTypeOf<Node.Node>()

// @ts-expect-error a node alone does not make a term
Path.nodeOf({ node: Path.nodeOf(items) })
// @ts-expect-error only paths have segments
Path.segmentsOf(completed)
// @ts-expect-error only paths carry the field Schema
Path.astOf(completed)
