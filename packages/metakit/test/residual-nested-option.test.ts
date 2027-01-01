/**
 * An `Option` inside the `Option` its place declares, where the Schema says nothing of what is held:
 * a term reads the inner one, and a literal cannot say it, as a literal's own `Option` is opened. What
 * is left of a term keeps the read there, so it answers as evaluation does.
 *
 * `pnpm mutate packages/metakit/test/residual-nested-option.mutations.ts`.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Path } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import { pathAt } from './support/smallEquality.js'

const { Struct, Unknown } = Schema
const { some } = Option
const none = Option.none()
const Held = Schema.Option(Unknown)

const places: ReadonlyArray<
  readonly [
    name: string,
    declared: Schema.Top,
    segments: ReadonlyArray<string>,
    put: (held: unknown) => unknown,
  ]
> = [
  ['a field', Held, [], held => held],
  ['a field of a record', Struct({ in: Held }), ['in'], held => ({ in: held })],
  [
    'a field of a record in an Option',
    Schema.Option(Struct({ in: Held })),
    ['in'],
    held => some({ in: held }),
  ],
]

const terms: ReadonlyArray<readonly [name: string, of: (read: Node.Node) => Node.Node]> = [
  ['read', read => read],
  ['its equality with itself', read => Node.Call({ op: coreOps['eq.is'], args: [read, read] })],
  ['whether it is null', read => Node.Call({ op: coreOps['null.isNull'], args: [read] })],
]

const ask = (
  [, declared, segments, put]: (typeof places)[number],
  of: (read: Node.Node) => Node.Node,
  held: unknown,
) => {
  const env: unknown = { a: put(held) }
  const node = Path.nodeOf(pathAt(Path.forSchema(Struct({ a: declared })), ['a', ...segments]))
  const term = Expr.fromNode<unknown, unknown>(of(node))
  const left = Expr.residualize(term, env)
  return { evaluated: Expr.evalResult(term, env), left, ofLeft: Expr.evalResult(left, env) }
}

describe.each(places)('%s', (...place) => {
  describe.each(terms)('%s', (_, of) => {
    it.each([
      ['a None', some(none)],
      ['a Some', some(some(0))],
      ['a Some of null', some(some(null))],
      ['a Some of a Some', some(some(some(0)))],
      ['a Some of a record', some(some({ x: 1 }))],
    ])('is left answering as it did, over a Some of %s', (_held, held) => {
      const { evaluated, ofLeft } = ask(place, of, held)
      expect(ofLeft).toEqual(evaluated)
    })
  })

  it('leaves the read of an inner Option, and a literal of any other value', () => {
    const isLiteral = (held: unknown) =>
      Node.$is('Lit')(Path.nodeOf(ask(place, read => read, held).left))
    expect(isLiteral(some(some(0)))).toBe(false)
    for (const held of [some(0), some([1]), none]) expect(isLiteral(held)).toBe(true)
  })
})
