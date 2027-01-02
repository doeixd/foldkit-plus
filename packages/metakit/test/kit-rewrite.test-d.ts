import { Result, Schema } from 'effect'
import { expectTypeOf, test } from 'vitest'
import { Node, Ord, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Front, Normalize, Pass, Pipeline } from '@doeixd/metakit/kit'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

const own = Pass.rewrite({
  id: 'test.own',
  version: 1,
  rewrite: Front.bottomUp(node => node),
})

test('a rewrite infers its term type and keeps its id literal, with no annotation', () => {
  expectTypeOf(own).toEqualTypeOf<Pass.SyncPass<Node.Node, Node.Node, never, 'test.own'>>()
  const front = Front.standard.pipe(Pipeline.after(Normalize.pass, own))
  expectTypeOf(front).toEqualTypeOf<Front.Front>()
})

test('every target takes the front', () => {
  const front = Front.standard.pipe(Pipeline.after(Normalize.pass, own))
  const Row = Schema.Struct({ n: Schema.Number })
  const rule = Ord.gt(Path.from(Row).n, 0)
  Compile.expr(rule, { front })
  Sql.toWhere(rule, { front })
  Prove.invariant(Row, rule, { front })
  const Bump = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 1)],
  })
  expectTypeOf(Compile.Front.transition(front, Bump)).toEqualTypeOf(Bump)
  Compile.transition(Bump, { front })
  Sql.toUpdate('rows', Bump, {}, { front })
})

test('a rewrite that does not fit the front is an error where it is placed', () => {
  // @ts-expect-error a rewrite needs a version
  Pass.rewrite({ id: 'test.unversioned', rewrite: (node: Node.Node) => node })

  const text = Pass.rewrite({ id: 'test.text', version: 1, rewrite: (s: string) => s })
  // @ts-expect-error the rewrite must take and give the anchor's output, a term
  Front.standard.pipe(Pipeline.after(Normalize.pass, text))

  // @ts-expect-error the anchor is a pass, found by value, never its name
  Front.standard.pipe(Pipeline.after('metakit.normalize', own))

  const failing = Pass.sync({
    id: 'test.failing',
    version: 1,
    kind: 'rewrite',
    run: (node: Node.Node): Result.Result<Node.Node, 'no'> => Result.succeed(node),
  })
  const mayFail = Front.standard.pipe(Pipeline.after(Normalize.pass, failing))
  const rule = Ord.gt(Path.from(Schema.Struct({ n: Schema.Number })).n, 0)
  // @ts-expect-error a front cannot fail, so a pipeline holding a pass that may is not one
  Compile.expr(rule, { front: mayFail })
  // @ts-expect-error readiness also needs a front whose passes cannot fail
  Sql.readiness('postgres', { front: mayFail })
})
