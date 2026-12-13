/**
 * W12 item 19, fixture one: a tagged `Match`. Terms that match on the tag of a
 * union of structs (exhaustively, with a fallback, as a constant table of its
 * tags, and inside a literal `Match`) are asked of the reference evaluator and
 * of every other reader: prepared and partial evaluation, JavaScript, SQL on
 * SQLite and Postgres, the abstract checker, the solver, and the artifact codec
 * with its fingerprint. One sample carries a tag the Schema does not name, as
 * data from the wire may: the reference refuses it where a `Match` has no
 * fallback, and SQL's `CASE` without `ELSE` is NULL.
 */
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Node, Num, Ord, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import {
  asSqlValue,
  codecRoundTrip,
  contradictions,
  expectJsAgrees,
  inMemoryAgreement,
  jsReader,
  proofs,
  reference,
  rowOf,
  sqlWorld,
  type Dialect,
  type SqlWorld,
} from './support/crossReaders.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Shape = Schema.Union([
  Schema.TaggedStruct('Circle', { r: Small }),
  Schema.TaggedStruct('Rect', { w: Small, h: Small }),
  Schema.TaggedStruct('Dot', {}),
])
const Row = Schema.Struct({ shape: Shape, kind: Schema.Literals(['a', 'b']) })
type Env = typeof Row.Type

const area = Expr.in(Row.fields, ({ shape }) =>
  Expr.matchTagsExhaustive(shape, {
    Circle: c => Num.mul(c.r, c.r),
    Rect: r => Num.mul(r.w, r.h),
    Dot: () => 0,
  }),
)
const sides = Expr.in(Row.fields, ({ shape }) =>
  Expr.matchTagsExhaustive(shape, { Circle: () => 0, Rect: () => 4, Dot: () => 0 }),
)
const bigCircle = Expr.in(Row.fields, ({ shape }) =>
  Expr.matchTags(shape, { Circle: c => Ord.gt(c.r, 10) }, false),
)
// A tag match as the branch of a literal match: one Match inside another.
const byKind = Expr.in(Row.fields, ({ shape, kind }) =>
  Expr.matchOrElse(
    kind,
    { a: Expr.matchTagsExhaustive(shape, { Circle: c => c.r, Rect: r => r.w, Dot: () => 0 }) },
    -1,
  ),
)

const samples: ReadonlyArray<Env> = [
  { shape: { _tag: 'Circle', r: 0 }, kind: 'a' },
  { shape: { _tag: 'Circle', r: 7 }, kind: 'b' },
  { shape: { _tag: 'Circle', r: 12 }, kind: 'a' },
  { shape: { _tag: 'Rect', w: 3, h: 4 }, kind: 'a' },
  { shape: { _tag: 'Rect', w: 1000, h: 1000 }, kind: 'b' },
  { shape: { _tag: 'Dot' }, kind: 'a' },
  // From the wire: a tag the Schema does not name.
  // cast: data that does not decode against `Row`, which is the case this sample is
  { shape: { _tag: 'Triangle' }, kind: 'a' } as never,
]

/** A term, its result Schema, and whether the reference refuses the unnamed tag. */
const raw = {
  area: { expr: area, result: Schema.Number, refusesUnnamedTag: true },
  sides: { expr: sides, result: Schema.Number, refusesUnnamedTag: true },
  bigCircle: { expr: bigCircle, result: Schema.Boolean, refusesUnnamedTag: false },
  byKind: { expr: byKind, result: Schema.Number, refusesUnnamedTag: true },
}
const terms: Record<
  keyof typeof raw,
  { expr: Expr.Expr<Env, unknown>; result: Schema.Top; refusesUnnamedTag: boolean }
> = raw
const names = Object.keys(terms) as ReadonlyArray<keyof typeof terms>
/** `sides` reads no field of a variant, and JavaScript declines it (see the `it.fails` below). */
const lowersToJs = names.filter(name => name !== 'sides')

describe('a tagged Match is answered as the reference answers it', () => {
  it.each(names)('%s: the samples tell the answers apart', name => {
    const answers = samples.map(sample => reference(terms[name].expr, sample))
    expect(new Set(answers.filter(answer => !Node.isRefusal(answer))).size).toBeGreaterThan(1)
    expect(answers.some(Node.isRefusal)).toBe(terms[name].refusesUnnamedTag)
  })

  it.each(names)('%s: prepared and partial evaluation', async name => {
    await inMemoryAgreement(terms[name].expr, samples)
  })

  it.each(lowersToJs)('%s: JavaScript', name => {
    const compiled = jsReader(terms[name].expr)
    if (Result.isFailure(compiled)) throw compiled.failure
    expectJsAgrees(terms[name].expr, compiled.success, samples)
  })

  // Finding: SQL lowers `sides`, and JavaScript declines it as having "no root
  // Schema" for the path `shape._tag`, though it was built with `Expr.in`. The
  // tag path is one the Match itself makes, and no branch reads a field to name
  // the root from. Every other term here, which reads one, lowers.
  it.fails('JavaScript lowers a tag match whose branches read nothing of the variant', () => {
    expect(Result.isSuccess(jsReader(sides))).toBe(true)
  })
})

describe('a tagged Match on SQL', () => {
  let world: SqlWorld
  beforeAll(async () => {
    world = await sqlWorld(
      { shape__tag: 'text', shape_r: 'int', shape_w: 'int', shape_h: 'int', kind: 'text' },
      samples.map(sample => rowOf(sample)),
    )
  }, 60_000)
  afterAll(() => world.close())

  const dialects: ReadonlyArray<Dialect> = ['postgres', 'sqlite']
  const columns = { rowPrefix: Path.root() }

  it.each(dialects)('values, on %s', async dialect => {
    for (const name of names.filter(name => name !== 'bigCircle')) {
      const lowered = Sql.toValue(terms[name].expr, { dialect, ...columns })
      if (Result.isFailure(lowered)) throw lowered.failure
      expect(await world.values(dialect, lowered.success), name).toEqual(
        samples.map(sample => asSqlValue(reference(terms[name].expr, sample))),
      )
    }
  })

  it.each(dialects)('a predicate over the tag, on %s', async dialect => {
    const lowered = Sql.toWhere(bigCircle, { dialect, ...columns })
    if (Result.isFailure(lowered)) throw lowered.failure
    const kept = samples.flatMap((sample, index) =>
      reference(bigCircle, sample) === true ? [`r${String(index).padStart(3, '0')}`] : [],
    )
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.length).toBeLessThan(samples.length)
    expect(await world.keeps(dialect, lowered.success)).toEqual(kept)
  })
})

describe('a tagged Match under the abstract checker and the solver', () => {
  const $ = Path.forSchema(Row)
  const table = Expr.matchTagsExhaustive($.shape, { Circle: () => 0, Rect: () => 4, Dot: () => 0 })
  const named = samples.slice(0, -1)

  it('the checker declines the table, and the solver proves the bound it keeps', async () => {
    const goal = Ord.lte(table, 4)
    const { abstract, z3 } = await proofs(Row, goal)
    expect(abstract._tag).toBe('Unknown')
    expect(z3._tag).toBe('True')
    expect(contradictions(abstract, goal, named)).toEqual([])
    expect(contradictions(z3, goal, named)).toEqual([])
  })

  it('the solver refutes the bound a variant breaks, with a witness of that variant', async () => {
    const goal = Ord.lt(table, 4)
    const { abstract, z3 } = await proofs(Row, goal)
    expect(abstract._tag).toBe('Unknown')
    expect(z3._tag).toBe('False')
    expect(contradictions(abstract, goal, named)).toEqual([])
    expect(contradictions(z3, goal, named)).toEqual([])
    expect(z3._tag === 'False' ? JSON.stringify(z3.witness) : '').toContain('"shape._tag":"Rect"')
  })
})

describe('a tagged Match through the codec', () => {
  it.each(names)('%s: the fingerprint, the printing and the answers survive', async name => {
    await codecRoundTrip(terms[name].expr, { env: Row.fields, result: terms[name].result }, samples)
  })
})

it('refuses, where the term is built, a union case missing and a tag the union lacks', () => {
  const build = (cases: object) => () =>
    Expr.in(Row.fields, ({ shape }) => Expr.matchTagsExhaustive(shape, cases as never))
  expect(build({ Circle: () => 0, Rect: () => 0 })).toThrow(/no case for "Dot"/)
  expect(build({ Circle: () => 0, Rect: () => 0, Dot: () => 0, Square: () => 0 })).toThrow(
    /"Square" is not a tag of shape/,
  )
})
