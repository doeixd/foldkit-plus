/**
 * Which space a body is evaluated in, and what says so when it is the wrong one.
 *
 * local-execution-DESIGN §9.2. A store holds **encoded** values, wire shapes
 * decoded at read, so a run's input and a body's literals are written encoded
 * too. A decoded one equals no stored value: unrefused, it is an empty list
 * that reads exactly like a correct one. So every reader refuses it by name:
 * a literal where the comparison is built, an input where a run is given it.
 */
import { Schema, SchemaGetter } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Entity,
  Expr,
  Judge,
  Order,
  Query,
  QueryEvaluateError,
  compareRows,
  decided,
  evaluate,
  evaluateEach,
  truthOver,
  valueOfOperand,
  type Row,
} from '../src/index.js'
import { Relational } from '../src/conformance/index.js'
import { flatRow as held } from '../src/judgeRun.js'

const Timestamp = Schema.Date.pipe(
  Schema.encodeTo(Schema.String, {
    decode: SchemaGetter.transform((iso: string) => new Date(iso)),
    encode: SchemaGetter.transform((at: Date) => at.toISOString()),
  }),
)

/** The same type, stored as a number. */
const Millis = Schema.Date.pipe(
  Schema.encodeTo(Schema.Number, {
    decode: SchemaGetter.transform((ms: number) => new Date(ms)),
    encode: SchemaGetter.transform((at: Date) => at.getTime()),
  }),
)

const Post = Entity.define('Post', Schema.Struct({ id: Schema.String, at: Timestamp }))

/** As a store holds them: encoded. */
const rows: ReadonlyArray<Row> = [
  { id: 'a', at: '2026-01-01T00:00:00.000Z' },
  { id: 'b', at: '2026-01-02T00:00:00.000Z' },
]

const at = Expr.input('at', Timestamp)
const byAt = Query.from(Post).pipe(
  Query.where(Expr.eq(Post.fields.at, at)),
  Query.orderBy(Order.asc(Post.fields.id)),
)

const ids = (input: Record<string, unknown>) =>
  evaluate(byAt, input, rows).map(row => (row as { id: string }).id)

describe('A body is evaluated in the space the rows are in', () => {
  it('matches when the input is encoded, as a store’s rows are', () => {
    expect(ids({ at: '2026-01-02T00:00:00.000Z' })).toEqual(['b'])
  })

  const decoded = { at: new Date('2026-01-02T00:00:00.000Z') }
  const isAt = Expr.eq(Post.fields.at, at)
  const refused =
    /input "at" was given decoded, .* it is a Date, .* reads its inputs encoded, .*here text.*Schema\.encodeSync/

  it.each<readonly [string, () => unknown]>([
    ['evaluate', () => evaluate(byAt, decoded, rows)],
    ['evaluate over no rows', () => evaluate(byAt, decoded, [])],
    ['evaluateEach', () => evaluateEach(byAt, decoded, rows)],
    ['Judge.query', () => Judge.query(byAt, decoded, held(rows[0]!))],
    ['Judge.predicate', () => Judge.predicate(isAt, held(rows[0]!), { input: decoded })],
    ['Judge.pins', () => Judge.pins([isAt], { input: decoded })],
    ['truthOver', () => truthOver(isAt, rows[0]!, decoded)],
    ['decided', () => decided(Expr.isNull(at), decoded)],
    ['valueOfOperand', () => valueOfOperand(at, { input: decoded })],
  ])('%s refuses a decoded input by name', (_door, ask) => {
    expect(ask).toThrow(QueryEvaluateError)
    expect(ask).toThrow(refused)
  })

  it('refuses an input that only the order reads', () => {
    const Item = Entity.define('Item', Schema.Struct({ id: Schema.String, n: Schema.Number }))
    const byGap = Query.from(Item).pipe(
      Query.orderBy(Order.asc(Expr.sub(Item.fields.n, Expr.input('from', Schema.Number)))),
    )
    expect(() => evaluate(byGap, { from: '3' }, [])).toThrow(/input "from" .* it is a string/)
    expect(() => evaluateEach(byGap, { from: '3' }, [])).toThrow(/input "from" .* it is a string/)
    const place = () =>
      compareRows(Query.orderFor(byGap, {}), { id: 'a', n: 1 }, { id: 'b', n: 2 }, 'ByGap', {
        input: { from: '3' },
      })
    expect(place).toThrow(/input "from" .* it is a string/)
  })

  it('refuses an input only an exists filter reads', () => {
    const { Badge } = Relational
    const hasKind = Expr.exists(
      Badge.relations.member,
      Expr.eq(Badge.fields.kind, Expr.input('kind', Schema.String)),
    )
    expect(() => Judge.predicate(hasKind, held({ id: 'm1' }), { input: { kind: 1 } })).toThrow(
      /input "kind" .* it is a number/,
    )
  })

  it('refuses a value inside a list input', () => {
    const among = Query.from(Post).pipe(
      Query.where(Expr.in(Post.fields.at, Expr.input('days', Schema.Array(Timestamp)))),
    )
    expect(evaluate(among, { days: ['2026-01-01T00:00:00.000Z'] }, rows)).toHaveLength(1)
    expect(() => evaluate(among, { days: [decoded.at] }, rows)).toThrow(/input "days" .* a list/)
  })

  it('reads an input not given as null, and never says the value it refused', () => {
    expect(ids({})).toEqual([])
    expect(ids({ at: null })).toEqual([])
    expect(() => ids({ at: { secret: 'hunter2' } })).toThrow(/it is an object/)
    expect(() => ids({ at: { secret: 'hunter2' } })).not.toThrow(/hunter2/)
  })

  it('takes a literal as rows store it, and refuses a decoded one where it is written', () => {
    const onSecond = Query.from(Post).pipe(
      Query.where(Expr.eq(Post.fields.at, '2026-01-02T00:00:00.000Z')),
    )
    expect(evaluate(onSecond, {}, rows)).toEqual([rows[1]])

    const day = decoded.at
    // @ts-expect-error a field's literal is written in its encoded form
    expect(() => Expr.eq(Post.fields.at, day)).toThrow(/Expr\.eq: .*stored as text.*encoded form/)
    // @ts-expect-error so is each value of a list
    expect(() => Expr.in(Post.fields.at, [day])).toThrow(/Expr\.in: .*stored as text/)
    // An expression's type does not say how it is stored, so only the call can refuse.
    expect(() => Expr.eq(Expr.field(Post.fields.at), day)).toThrow(/Expr\.eq: .*stored as text/)
    expect(() => Expr.eq(Post.fields.at, Expr.literal(day))).toThrow(/Expr\.eq: .*stored as text/)
  })

  it('refuses two sides of one type that are encoded as two kinds', () => {
    const millis = Expr.input('since', Millis)
    expect(() => Expr.eq(Post.fields.at, millis)).toThrow(/stored as (text|a number)/)
  })

  it('leaves the columns whose two forms are the same indistinguishable, which is the point', () => {
    // A string column encodes to itself, so no test over one can tell whether
    // an interpreter respects the distinction. That is why the conformance
    // fixture grew a column whose forms differ.
    const Plain = Entity.define('Plain', Schema.Struct({ id: Schema.String }))
    const byId = Query.from(Plain).pipe(
      Query.where(Expr.eq(Plain.fields.id, Expr.input('id', Schema.String))),
    )

    expect(evaluate(byId, { id: 'a' }, rows)).toHaveLength(1)
  })
})
