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

/** What stands before the brace that closes the one `rest` begins inside. */
const argument = (rest: string): string => {
  let depth = 1
  for (let at = 0; at < rest.length; at++) {
    if (rest[at] === '{') depth++
    if (rest[at] === '}' && --depth === 0) return rest.slice(0, at)
  }
  return rest
}

describe('the read forms of a path node built by hand (#896)', () => {
  it('a path on another is composed with it, in every module', () => {
    expect('Path.make<A, B>(\n  [...from.segments, name],\n  ast,\n)').toMatch(onAnother)
    const sources = [...loadSources()]
    expect(sources.length).toBeGreaterThan(100)
    expect(sources.flatMap(([file, text]) => (onAnother.test(text) ? [file] : []))).toEqual([])
  })

  it('a read the checker, a prover or mutant equivalence makes for itself carries its forms', () => {
    const asking = [...loadSources()].filter(
      ([file, text]) => /^(prove|abstract)\//.test(file) || text.includes("/prove/readers.js'"),
    )
    expect(asking.map(([file]) => file)).toContain('mutantEquivalence.ts')
    const bare = asking.flatMap(([file, text]) =>
      text
        .split('Node.Path({')
        .slice(1)
        .map(argument)
        .filter(parts => parts.includes('ast: Option.none()') && !/forms/i.test(parts))
        .map(() => file),
    )
    // A read with no forms gives what evaluation converts, not what the place holds.
    expect(bare.sort()).toEqual([
      // The key of a place, and a number, which every read of it gives alike.
      'abstract/fields.ts',
      'abstract/state.ts',
    ])
  })

  it('one module puts a term that is no read where a read was', () => {
    const by = [...loadSources()].flatMap(([file, text]) =>
      /\brewriteTerms\b/.test(text) ? [file] : [],
    )
    // `mapPaths` and `rewriteReads` give a read for a read, by their types.
    expect(by.sort()).toEqual(['nodePaths.ts', 'replaceReads.ts'])
  })

  it.each(ends)('readForms over %s is what Path.make writes', (_, schema) => {
    const segments = ['a', 'b']
    const ast = Option.some(schema.ast)
    expect(readForms(segments, ast).forms).toEqual(Path.nodeOf(Path.make(segments, ast)).forms)
  })

  it('readForms with no Schema reads storage through a logical terminal', () => {
    const forms = { positions: ['storage', 'storage'], terminal: 'logical' }
    expect(readForms(['a'], Option.none())).toEqual({ forms })
    expect(Path.nodeOf(Path.make(['a'])).forms).toEqual(forms)
  })

  it.each(ends)('joinedReadForms under %s is what Path.compose writes', (_, schema) => {
    const Outer = Schema.Struct({ place: Schema.Option(Schema.Struct({ x: schema })) })
    const outer = Path.make<unknown, unknown>(['place'], Option.some(Outer.fields.place.ast))
    const inner = Path.make<unknown, unknown>(['x'], Option.some(schema.ast))
    const composed = Path.compose(outer, inner)
    expect(Path.nodeOf(Path.child(outer, 'x', schema.ast)).forms).toEqual(
      Path.nodeOf(composed).forms,
    )
    expect(
      joinedReadForms(Node.formsAlong(Path.nodeOf(outer)), ['x'], Option.some(schema.ast)).forms,
    ).toEqual(Path.nodeOf(composed).forms)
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
    expect(
      readAt(Path.nodeOf(Expr.lift(to, Eq.is(Path.of<typeof Child.Type>().a, 5))), 'child.a'),
    ).toEqual([{ positions: ['exact', 'exact', 'storage'], terminal: 'logical' }])
    expect(readAt(Path.nodeOf(Transition.lift(to, step).when), 'state.child.a')).toEqual([
      { positions: ['storage', 'exact', 'exact', 'storage'], terminal: 'logical' },
    ])
  })
})
