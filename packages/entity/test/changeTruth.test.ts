/**
 * A rule is judged over one row (`truthOver`) and over a change among other rows
 * (`truthOfChange`): what one refuses to judge the other refuses, in the same words. A rule of its
 * own row alone answers the same by both; only a rule that needs another row may be left open.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Entity, Expr, Relation, truthOver, type Predicate, type Row } from '../src/index.js'
import { truthOfChange } from '../src/evaluate.js'
import { Held, type HeldRow } from '../src/held.js'
import { flatRow } from '../src/judgeRun.js'
import { kernelOperators } from '../src/memoryTable.js'

const Board = Entity.define('Board', Schema.Struct({ id: Schema.String, status: Schema.String }))
const { Card } = Entity.relate(
  {
    Board,
    Card: Entity.define(
      'Card',
      Schema.Struct({
        id: Schema.String,
        title: Schema.String,
        points: Schema.Int,
        data: Schema.Json,
      }),
    ),
  },
  { Card: { board: Relation.one(Board) } },
)
const { title, points, data } = Card.fields
const after = { title: Expr.next(title), points: Expr.next(points), data: Expr.next(data) }
const unrun = Expr.operator('acme.fits', { input: [Schema.String], output: Schema.Boolean })
const open = Expr.eq(Expr.path(Card.relations.board, Board.fields.status), 'open')

const card = { id: 'c', title: 'Tea', points: 2, data: null, board: 'b' }
const among: HeldRow = {
  field: () => Held.of(null),
  follow: () => Held.of(Option.some(flatRow({ id: 'b', status: 'open' }))),
  pointing: () => ({ rows: [], missing: Option.none() }),
}

/** What `judge` answers, or how it refuses. */
const outcome = (judge: () => unknown): unknown => {
  try {
    return judge()
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : error
  }
}
const overRow = (rule: Predicate, before: Row, left: Row) =>
  outcome(() => truthOver(rule, before, {}, left))
const overChange = (rule: Predicate, before: Row, left: Row, rows: Option.Option<HeldRow>) =>
  outcome(() =>
    Held.match(truthOfChange(rule, { before, after: left, among: rows }, kernelOperators), {
      onHeld: (truth): unknown => truth,
      onUnheld: () => 'open',
    }),
  )

describe('a rule of its own row', () => {
  const refused: ReadonlyArray<readonly [string, Predicate, Row, Row, RegExp]> = [
    ['an object in the row after', Expr.isNull(after.data), {}, { data: { a: 1 } }, /next\.data/],
    ['an object in the row before', Expr.isNull(data), { data: { a: 1 } }, {}, /row\.data/],
    [
      'an object beside a value it can read',
      Expr.and(Expr.eq(after.title, 'Tea'), Expr.isNull(after.data)),
      {},
      { data: { a: 1 } },
      /next\.data/,
    ],
    ['text holding a NUL', Expr.eq(after.title, 'Tea'), {}, { title: 'a\u0000' }, /NUL/],
    ['a literal holding a NUL', Expr.eq(after.title, 'a\u0000'), {}, {}, /NUL/],
    ['an operator the table lacks', unrun(after.title), {}, {}, /acme\.fits/],
    ['the viewer, with no context', Expr.eq(after.title, Expr.viewer(Board)), {}, {}, /viewer/],
  ]
  it.each(refused)('%s is refused by both, in the same words', (_, rule, before, left, why) => {
    const said = overRow(rule, { ...card, ...before }, { ...card, ...left })
    expect(said).toMatch(why)
    for (const rows of [Option.none(), Option.some(among)])
      expect(overChange(rule, { ...card, ...before }, { ...card, ...left }, rows)).toBe(said)
  })

  const answered: ReadonlyArray<readonly [string, Predicate, unknown]> = [
    ['true', Expr.eq(after.title, 'Tea'), true],
    ['false', Expr.eq(after.points, 3), false],
    ['unknown', Expr.eq(after.data, 'x'), 'unknown'],
  ]
  it.each(answered)('%s is answered by both', (_, rule, truth) => {
    expect(overRow(rule, card, card)).toBe(truth)
    for (const rows of [Option.none(), Option.some(among)])
      expect(overChange(rule, card, card, rows)).toBe(truth)
  })
})

describe('a rule that reads another row', () => {
  const object = { ...card, data: { a: 1 } }
  const both = Expr.and(open, Expr.isNull(after.data))

  it('is open only for want of that row', () => {
    expect(overRow(open, card, card)).toMatch(/RowsMissingError/)
    expect(overChange(open, card, card, Option.none())).toBe('open')
    expect(overChange(open, card, card, Option.some(among))).toBe(true)
    expect(overChange(both, card, card, Option.none())).toBe('open')
  })

  it('is refused where its own row holds what no rule can be asked of', () => {
    for (const rows of [Option.none(), Option.some(among)])
      expect(overChange(both, card, object, rows)).toMatch(/next\.data/)
  })

  it('is never Valid unjudged', () => {
    const Ruled = Card.pipe(
      Entity.invariant('open', () => open, { message: 'The board is shut' }),
      Entity.invariant('plain', ({ after: left }) => Expr.isNull(left.data), {
        message: 'No data',
      }),
    )
    expect(Entity.judge(Ruled, { after: card })).toEqual({
      _tag: 'Undecided',
      fields: [],
      operators: [],
      elsewhere: ['Board.status'],
    })
    expect(Entity.judge(Ruled, { after: card, among })).toEqual({ _tag: 'Valid' })
    expect(() => Entity.judge(Ruled, { after: object })).toThrow('next.data')
    expect(() => Entity.judge(Ruled, { after: object, among })).toThrow('next.data')
  })
})
