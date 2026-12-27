/**
 * A place that may hold an `Option` or a record shaped like one: `{ _tag: 'Some', value: 7 }`
 * is both, so no read of it has one meaning, and evaluation, a residual and a compiled page would
 * each choose. Every way to build a path to such a place refuses it, and a place whose Schema
 * tells the two apart is read by every one of them.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { randomOf } from './support/generateTransitions.js'

const REFUSED = /a union mixing Option with/
const Held = Schema.Option(Schema.Int)
const Some = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
class SomeClass extends Schema.Class<SomeClass>('SomeClass')({
  _tag: Schema.Literal('Some'),
  value: Schema.Int,
}) {}

const mixed: ReadonlyArray<readonly [string, Schema.Top]> = [
  ['a record tagged Some', Some],
  ['a record tagged None', Schema.Struct({ _tag: Schema.Literal('None') })],
  ['a record with no required field', Schema.Struct({ more: Schema.optionalKey(Schema.String) })],
  ['a dictionary', Schema.Record(Schema.String, Schema.Unknown)],
  ['a class', SomeClass],
  ['a suspended record', Schema.suspend((): Schema.Top => Some)],
  ['any JSON', Schema.Json],
  ['a tag of a template', Schema.Struct({ _tag: Schema.TemplateLiteral(['S', Schema.String]) })],
]

/** Each way to reach field `v` of a record of `root`, by a path or a term lifted to it. */
const doors = (root: Schema.Top): Readonly<Record<string, () => unknown>> => {
  const Wrap = Schema.Struct({ r: root })
  const Rows = Schema.Struct({ rows: Schema.Array(root) })
  const ast = Option.some(root.ast)
  // The fields of a Schema drawn at run time, which no type names.
  const free = Path.of<{ readonly v: number }>()
  const from = <A>(path: Path.Path<A, unknown>) => path as Path.Path<A, { readonly v: number }>
  const isSeven = Eq.is(free.v, 7)
  return {
    'an accessor': () => Path.at(Path.forSchema(root), 'v'),
    'an accessor of a slice': () => Path.at(Path.accessor(['r'], ast), 'v'),
    'compose with a raw path': () => Path.compose(from(Path.forSchema(root)), Path.make(['v'])),
    'compose with a path of a type': () => Path.compose(from(Path.forSchema(root)), free.v),
    'compose, a step at a time': () =>
      Path.compose(
        Path.compose(Path.forSchema(Wrap), Path.make<unknown, { readonly v: number }>(['r'])),
        free.v,
      ),
    'at, of a root': () => Path.at(Path.root(ast), 'v'),
    'at, of a made path': () => Path.at(Path.make(['r'], ast), 'v'),
    'at, of a child': () => Path.at(Path.child(Path.forSchema(Wrap), 'r', root.ast), 'v'),
    'child, whatever its Schema is said to be': () =>
      Path.child(Path.forSchema(root), 'v', Schema.Int.ast),
    lift: () => Expr.lift(from(Path.forSchema(root)), isSeven),
    'lift to a row': () => Arr.any(Path.forSchema(Rows).rows, row => Expr.lift(from(row), isSeven)),
    'compose from a row': () =>
      Arr.any(Path.forSchema(Rows).rows, row => Eq.is(Path.compose(from(row), free.v), 7)),
  }
}

const refusals = (root: Schema.Top) =>
  Object.entries(doors(root)).map(([door, build]) => {
    const built = Result.try({ try: build, catch: String })
    return [door, Result.isFailure(built) ? built.failure : 'built'] as const
  })

describe('a place that may hold an Option or a record like one', () => {
  it.each(mixed)('is refused by every way to reach it, beside %s', (_, other) => {
    for (const members of [
      [Held, other],
      [other, Held],
    ])
      for (const [door, is] of refusals(Schema.Struct({ v: Schema.Union(members) })))
        expect([door, is]).toEqual([door, expect.stringMatching(REFUSED)])
  })

  it('is refused where the members of a union hold one each', () => {
    const root = Schema.Union([
      Schema.Struct({ k: Schema.Literal('a'), v: Held }),
      Schema.Struct({ k: Schema.Literal('b'), v: Some }),
    ])
    for (const [door, is] of refusals(root))
      expect([door, is]).toEqual([door, expect.stringMatching(REFUSED)])
  })

  it.each([
    ['a tuple', Schema.Tuple([Schema.Union([Held, Some])])],
    ['a list', Schema.Array(Schema.Union([Held, Some]))],
    ['one of two tuples', Schema.Union([Schema.Tuple([Held]), Schema.Tuple([Some])])],
  ])('is refused as the first of %s', (_, list) => {
    const { of } = Path.forSchema(Schema.Struct({ of: list }))
    expect(() => Arr.at(of as Expr.Expr<unknown, ReadonlyArray<unknown>>, 0)).toThrow(REFUSED)
    expect(() => Path.at(of as Path.Path<unknown, unknown>, '0')).toThrow(REFUSED)
  })

  it('is refused for a term read back from outside', async () => {
    const term = Eq.is(Path.forSchema(Schema.Struct({ v: Held })).v, 7)
    const wire: unknown = JSON.parse(
      JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term))),
    )
    for (const [, other] of mixed) {
      const schema = Schema.Struct({ v: Schema.Union([Held, other]) })
      const back = await Effect.runPromise(
        Effect.result(Artifact.decodeForSchema(wire, { schema, result: Schema.Boolean })),
      )
      expect(Result.isFailure(back)).toBe(true)
    }
  })
})

it('a position of a layout the reader does not resolve is still read, as an element of the list', () => {
  const State = Schema.Struct({
    t: Schema.TupleWithRest(Schema.Tuple([Schema.Int]), [Schema.Int, Schema.String]),
  })
  const term = Arr.at(Path.forSchema(State).t, 1)
  expect(Result.merge(Expr.evalResult(term, { t: [1, 2, 'z'] }))).toBe(2)
})

describe('a drawn union of an Option and a record', () => {
  const tags: ReadonlyArray<readonly [string, Schema.Top, ReadonlyArray<unknown>]> = [
    ['Some', Schema.Literal('Some'), ['Some']],
    ['None', Schema.Literal('None'), ['None']],
    ['Other', Schema.Literal('Other'), []],
    ['text', Schema.String, ['Some', 'None']],
    ['Int', Schema.Int, []],
    ['Unknown', Schema.Unknown, ['Some', 'None']],
    ['A or Some', Schema.Literals(['A', 'Some']), ['Some']],
    ['A or B', Schema.Literals(['A', 'B']), []],
  ]
  const others: ReadonlyArray<readonly [string, Schema.Struct.Fields, object]> = [
    ['nothing', {}, {}],
    ['a key that may be missing', { more: Schema.optionalKey(Schema.String) }, {}],
    ['a required key', { more: Schema.String }, { more: 'm' }],
    ['a value', { value: Schema.Int }, {}],
  ]

  it('is refused at each door where a record of it is an Option’s plain form, and else read alike by all', () => {
    const { pick } = randomOf(20261230)
    const seen = { refused: 0, read: 0 }
    for (let trial = 0; trial < 300; trial++) {
      const [tag, tagged, optionTags] = pick(tags)
      const [beside, fields, more] = pick(others)
      const record = Schema.Struct({ _tag: tagged, ...fields })
      const root = Schema.Struct({ v: Schema.Union([Held, record]) })
      const what = `trial ${trial}: ${tag} beside ${beside}`
      const plain = [{ _tag: 'Some', value: 7 }, { _tag: 'None' }]
      const isMixed = plain.some(value => Schema.is(record)(value))
      if (isMixed) expect([what, optionTags.length > 0]).toEqual([what, true])
      const built = refusals(root)
      if (isMixed) {
        seen.refused++
        for (const [door, is] of built)
          expect([what, door, is]).toEqual([what, door, expect.stringMatching(REFUSED)])
      } else if (built.every(([, is]) => is === 'built')) {
        seen.read++
        const env = { v: { _tag: tag === 'Int' ? 1 : 'Other', value: 7, ...more } }
        if (!Schema.is(root)(env)) continue
        const read = Path.at(Path.forSchema(root), 'v') as Expr.Expr<unknown, unknown>
        const answer = Expr.evalResult(read, env)
        expect(Result.isSuccess(answer)).toBe(true)
        expect(Expr.evalResult(Expr.residualize(read, env), env)).toEqual(answer)
      }
      // One door that refuses what another reads is what this file is here to find.
      expect([what, new Set(built.map(([, is]) => is === 'built')).size]).toEqual([what, 1])
    }
    expect(seen.refused).toBeGreaterThan(80)
    expect(seen.read).toBeGreaterThan(40)
  })
})
