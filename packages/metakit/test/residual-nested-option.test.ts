/**
 * An `Option` inside the `Option` its place declares, where the Schema says nothing of what is held:
 * a term reads the inner one, and a literal cannot say it, as a literal's own `Option` is opened. What
 * is left of a term keeps the read there, so it answers as evaluation does.
 *
 * `pnpm mutate packages/metakit/test/residual-nested-option.mutations.ts`.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Opt, Path, Sets } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import { judgeNode } from '../src/ops/judge.js'
import { residualVerdict } from '../src/residualJudge.js'
import { pathAt } from './support/smallEquality.js'

const { Struct, Unknown } = Schema
const { some } = Option
const none = Option.none()
const Held = Schema.Option(Unknown)

it('reads each tuple position by its own Schema through a conditional or fallback', () => {
  const tuple = Schema.Tuple([Schema.Option(Schema.Int), Unknown])
  const path = Path.forSchema(Struct({ xs: tuple, index: Schema.Int, flag: Schema.Boolean }))
  const xs = [some(10), some(20)] as const
  for (const list of [
    Expr.when(path.flag, { then: path.xs, else: [0, 0] }),
    Opt.getOrElse(path.xs, [0, 0]),
  ]) {
    const term = Arr.at(list, path.index)
    for (const partial of [{ xs }, { flag: true }]) {
      const left = Expr.residualize(term, partial)
      for (const [index, expected] of [10, some(20), null].entries()) {
        const env = { xs, index, flag: true }
        expect(Expr.evaluate(term, env)).toEqual(expected)
        expect(Expr.evaluate(left, env)).toEqual(expected)
      }
    }
  }
})

const row = Path.forSchema(
  Struct({ xs: Schema.Array(Unknown), index: Schema.Int, flag: Schema.Boolean }),
)

it('keeps no dependency on the list when every row fits a literal', () => {
  const left = Expr.residualize(Arr.at(row.xs, row.index), { xs: [10, 20] })
  expect(Expr.reads(left)).toEqual(Expr.reads(row.index))
})

const byFlag = Arr.keep(row.xs, () => row.flag)
const selected = Expr.when(row.flag, { then: row.xs, else: null })

it.each([some(20), none])('keeps the row read through a pending filter or choice for %s', held => {
  const xs = [held]
  const env = { xs, flag: true, index: 0 }
  for (const list of [byFlag, selected]) {
    const term = Arr.any(list, x => Opt.isSome(x))
    const expected = Expr.evalResult(term, env)
    expect(expected).toMatchObject({ failure: { reason: 'unsupported' } })
    expect(Expr.evalResult(Expr.residualize(term, { xs }), env)).toEqual(expected)
  }
})

it('keeps the read of an open field inside a declared row', () => {
  const path = Path.from(Struct({ xs: Schema.Array(Struct({ v: Unknown })), flag: Schema.Boolean }))
  const term = Arr.any(
    Arr.keep(path.xs, () => path.flag),
    x => Opt.isSome(x.v),
  )
  const xs = [{ v: none }]
  const env = { xs, flag: true }
  const expected = Expr.evalResult(term, env)
  expect(expected).toMatchObject({ failure: { reason: 'unsupported' } })
  expect(Expr.evalResult(Expr.residualize(term, { xs }), env)).toEqual(expected)
})

it('reads a filtered row by storage where no place declares its form', () => {
  const path = Path.from(Struct({ xs: Schema.Any, flag: Schema.Boolean }))
  const list = Arr.keep(path.xs, () => path.flag)
  const term = Arr.any(list, x => Opt.isSome(x))
  const env = { xs: [none], flag: true }
  expect(Expr.evaluate(term, env)).toBe(false)
  expect(Expr.evaluate(Expr.residualize(term, { xs: env.xs }), env)).toBe(false)
})

it('keeps a chosen set as a term when its members are still unknown', () => {
  const path = Path.from(Struct({ xs: Sets.of(Unknown), flag: Schema.Boolean }))
  const source = Expr.when(path.flag, { then: path.xs, else: null })
  const term = Opt.isSome(Arr.find(source, () => true))
  const partial = { flag: true }
  const env = { xs: new Set([none]), flag: true }
  expect(Expr.evaluate(term, env)).toBe(true)
  expect(Expr.evalResult(Expr.residualize(term, partial), env)).toEqual(Expr.evalResult(term, env))
  expect(judgeNode(Path.nodeOf(term), partial)).toEqual(residualVerdict(Path.nodeOf(term), partial))
})

it('specializes rows that fit a literal through a pending filter or choice', () => {
  for (const list of [byFlag, selected]) {
    const term = Arr.any(list, x => Opt.isSome(x))
    const left = Expr.residualize(term, { xs: [10, 20] })
    expect(Expr.reads(left)).toEqual(Expr.reads(row.flag))
  }
})

describe.each([
  ['a path', row.xs],
  ['a conditional', Expr.when(row.flag, { then: row.xs, else: [] })],
  ['a fallback', Opt.getOrElse(row.xs, [])],
] as const)('reading one position of %s after specialization', (_, list) => {
  it.each([some(20), none])('keeps the read of an undeclared %s', held => {
    const xs = [10, held]
    const term = Arr.at(list, row.index)
    const predicate = Path.nodeOf(Eq.is(term, 10))
    for (const partial of [{ xs }, { flag: true }]) {
      const left = Expr.residualize(term, partial)
      expect(judgeNode(predicate, partial)).toEqual(residualVerdict(predicate, partial))
      for (const index of [0, 1, 2]) {
        const env = { xs, index, flag: true }
        const expected = Expr.evalResult(term, env)
        expect(Expr.evalResult(left, env)).toEqual(expected)
      }
    }
  })
})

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
