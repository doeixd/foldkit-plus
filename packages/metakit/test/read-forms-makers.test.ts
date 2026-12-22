/**
 * A path node built by hand takes its read forms from the makers (#896): the
 * forms `readForms` gives are the ones `Path.make` writes, and
 * `joinedReadForms` gives the ones `Path.compose` writes, over Schemas whose
 * end is read as an `Option`, as a value an `Option` could be, and exactly.
 *
 * Mutations: `pnpm mutate packages/metakit/test/read-forms-makers.mutations.ts`.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Path, Transition } from '@doeixd/metakit'
import { joinedReadForms, readForms } from '@doeixd/metakit/build'
import { loadSources } from './support/importGraph.js'

const ends = [
  ['an Option', Schema.Option(Schema.Number)],
  ['a record an Option could be', Schema.Struct({ value: Schema.optionalKey(Schema.Number) })],
  ['a number', Schema.Number],
] as const

/** A path made on the segments of another, which says nothing of how that one is read. */
const onAnother = /\bmake(?:<[^()]*>)?\(\s*\[\s*\.\.\.[\w.]*\bsegments\b/

describe('the read forms of a path node built by hand (#896)', () => {
  it('a path on another is composed with it, in every module', () => {
    expect('Path.make<A, B>(\n  [...from.segments, name],\n  ast,\n)').toMatch(onAnother)
    const sources = [...loadSources()]
    expect(sources.length).toBeGreaterThan(100)
    expect(sources.flatMap(([file, text]) => (onAnother.test(text) ? [file] : []))).toEqual([])
  })

  it.each(ends)('readForms over %s is what Path.make writes', (_, schema) => {
    const segments = ['a', 'b']
    const ast = Option.some(schema.ast)
    expect(readForms(segments, ast).forms).toEqual(Path.make(segments, ast).node.forms)
  })

  it('readForms with no Schema carries none, which reads as storage', () => {
    expect(readForms(['a'], Option.none())).toEqual({})
    expect(Path.make(['a']).node.forms).toBeUndefined()
  })

  it.each(ends)('joinedReadForms under %s is what Path.compose writes', (_, schema) => {
    const Outer = Schema.Struct({ place: Schema.Option(Schema.Struct({ x: schema })) })
    const outer = Path.make<unknown, unknown>(['place'], Option.some(Outer.fields.place.ast))
    const inner = Path.make<unknown, unknown>(['x'], Option.some(schema.ast))
    const composed = Path.compose(outer, inner)
    expect(Path.child(outer, 'x', schema.ast).node.forms).toEqual(composed.node.forms)
    expect(
      joinedReadForms(Node.formsAlong(outer.node), ['x'], Option.some(schema.ast)).forms,
    ).toEqual(composed.node.forms)
  })

  it('a term written with no Schema is lifted to a place as that place is read', () => {
    const Child = Schema.Struct({ a: Schema.Int })
    const Outer = Schema.Struct({ child: Child })
    const step = Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: () => Eq.is(Path.of<{ readonly state: typeof Child.Type }>().state.a, 5),
      apply: ({ state }) => [Transition.set(state.a, 1)],
    })
    const readAt = (node: Node.Node, segments: string): ReadonlyArray<unknown> => {
      const found: Array<unknown> = []
      Node.mapPaths(node, path => {
        if (path.segments.join('.') === segments) found.push(path.forms)
        return path
      })
      return found
    }
    const to = Path.from(Outer).child
    // The term says nothing of how `a` is read, and the place says how `child` is.
    expect(readAt(Expr.lift(to, Eq.is(Path.of<typeof Child.Type>().a, 5)).node, 'child.a')).toEqual(
      [['exact', 'exact', 'storage']],
    )
    expect(readAt(Transition.lift(to, step).when.node, 'state.child.a')).toEqual([
      ['storage', 'exact', 'exact', 'storage'],
    ])
  })
})
