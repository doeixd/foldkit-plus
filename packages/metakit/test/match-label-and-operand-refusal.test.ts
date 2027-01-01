/**
 * SS-M1 and SS-R1 (#866). A `Match` case label holding a NUL is refused where
 * it is built for the reason that holds on every target: evaluation refuses a
 * subject holding a NUL, so no value takes the case. An operand SQL does not
 * lower is refused for its own reason, not for the kind its operator could not
 * read from it.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Opt, Ord, Path, Rec, Str } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { reasonOf } from './support/refusal.js'

const Row = Schema.Struct({
  s: Schema.NullOr(Schema.String),
  e: Schema.Literals(['a', 'b']),
  shape: Schema.Union([
    Schema.TaggedStruct('Circle', { r: Schema.Number }),
    Schema.TaggedStruct('Square', { side: Schema.Number }),
  ]),
  addr: Schema.Struct({ city: Schema.String, zip: Schema.NullOr(Schema.String) }),
  pt: Schema.Struct({ x: Schema.Number }),
})
const row = Path.forSchema(Schema.Struct({ row: Row })).row
const untyped = Path.of<{ readonly row: { readonly t: string | null } }>().row
const tagged = Path.forSchema(
  Schema.Struct({
    v: Schema.Union([Schema.TaggedStruct('a\u0000', {}), Schema.TaggedStruct('b', {})]),
  }),
)
const root = Path.forSchema(Row)

describe('a Match case label holding a NUL (SS-M1)', () => {
  const unreachable =
    /case label "a\\u0000" holds a NUL character, and a Match refuses a subject holding one, so no value takes this case; remove the case/

  it.each([
    ['Expr.matchOrElse', () => Expr.matchOrElse(root.s, { 'a\u0000': 1 }, 0)],
    ['Expr.match', () => Expr.match(Expr.lit<string>('a'), { a: 1, 'a\u0000': 2 })],
    ['Expr.matchTags', () => Expr.matchTags(tagged.v, { 'a\u0000': () => 1 }, 0)],
  ])('%s refuses it for the reason every target shares, not one database', (_, build) => {
    expect(build).toThrow(unreachable)
    expect(build).not.toThrow(/Postgres/)
  })

  it('is refused because evaluation refuses the only subject that could take it', () => {
    const fallback = Expr.matchOrElse(root.s, { a: 1 }, 0)
    const refused = Expr.evalResult(fallback, { ...sample, s: 'a\u0000' })
    expect(Result.isFailure(refused) && refused.failure.reason).toBe('unportable')
  })
})

const sample: typeof Row.Type = {
  s: 'a',
  e: 'a',
  shape: { _tag: 'Circle', r: 1 },
  addr: { city: 'x', zip: null },
  pt: { x: 1 },
}

describe('an operand SQL does not lower is refused for its own reason (SS-R1)', () => {
  const recGet = /rec\.get: a field read off a record expression is not lowered to SQL/

  it.each([
    ['Str.len of Rec.get', Str.len(Rec.get(row.addr, a => a.city))],
    [
      'Str.concat of Rec.get',
      Str.concat(
        Rec.get(row.addr, a => a.city),
        '!',
      ),
    ],
    [
      'Num.add of Rec.get',
      Num.add(
        Rec.get(row.pt, p => p.x),
        1,
      ),
    ],
  ])('%s names rec.get and its fix', (_, term) => {
    const refused = Sql.toValue(term)
    expect(reasonOf(refused)).toMatch(recGet)
    expect(reasonOf(refused)).not.toMatch(/not known from its Schema/)
  })

  it('places the refusal at the rec.get, not at the operator reading it', () => {
    const get = Rec.get(row.addr, a => a.city)
    const refused = Sql.toWhere(Ord.gt(Str.len(get), 0))
    expect(Result.isFailure(refused)).toBe(true)
    if (Result.isFailure(refused)) {
      expect(refused.failure.parts.map(part => Option.getOrUndefined(part.node))).toContain(
        Path.nodeOf(get),
      )
    }
  })

  it('keeps the kind as the reason where the operand lowers on its own', () => {
    expect(reasonOf(Sql.toValue(Str.len(untyped.t)))).toMatch(
      /str\.len: the kind of operand "row\.t" is not known from its Schema/,
    )
    // The coalesce refuses the read on its own, so its refusal, not `str.len`'s, is the reason.
    expect(reasonOf(Sql.toValue(Str.len(Opt.getOrElse(untyped.t, 'x'))))).toMatch(
      /^null\.coalesce: the kind of an operand is not known from its Schema.*"row\.t" \(unknown\)/,
    )
    expect(reasonOf(Sql.toValue(Str.len(row.addr.city)))).toBe('')
  })
})
