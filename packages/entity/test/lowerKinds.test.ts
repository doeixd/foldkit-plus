/**
 * The node kinds and operator sorts no conformance case reaches, through both
 * judges, as `lower.test.ts` runs the conformance cases (`lowerKindCases.ts`).
 */
import { Node } from '@doeixd/metakit'
import { evalNode } from '@doeixd/metakit/build'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { envOf } from '../src/environment.js'
import { Expr, Held, Operators } from '../src/index.js'
import { foreignOf, readingOf } from '../src/reading.js'
import { differences } from './lowerDifferences.js'
import { compared, entityJudged, idOf, metakitJudged } from './lowerHarness.js'
import { Item, judgedRows, kindCases, operators, serverOnly } from './lowerKindCases.js'

describe('each node kind and operator sort no conformance case reaches, through both judges', () => {
  it.each(kindCases)('$what', c => {
    const answers = judgedRows(c).map(over => ({
      row: idOf(over.row),
      ...compared(c.predicate, over),
    }))
    // A case the switch changed answers as metakit does at each listed row.
    const now = Object.fromEntries(
      differences
        .filter(difference => difference.what === c.what)
        .map(({ row, now }) => [row, now]),
    )
    expect(Object.fromEntries(answers.map(({ row, entity }) => [row, entity]))).toEqual({
      ...c.answers,
      ...now,
    })
    expect(answers.filter(({ entity, metakit }) => entity !== metakit)).toEqual([])
  })
})

it('binds both versions of a primitive in one reading, in either call order', () => {
  const signature = { input: [Schema.Number], output: Schema.Number } as const
  const first = Expr.operator('lower.scale', signature)
  const second = Expr.operator('lower.scale', { ...signature, version: 2 })
  const table = Operators.memory(
    Operators.implement(first, n => n * 2),
    Operators.implement(second, n => n * 3),
  )
  const calls = [first(Item.fields.qty), second(Item.fields.qty)]
  const row = Held.rows([
    { entity: Item, rows: [{ id: 'a', qty: 4, name: null, score: null }] },
  ]).rows(Item)[0]!
  for (const [exprs, expected] of [
    [calls, [8, 12]],
    [calls.slice().reverse(), [12, 8]],
  ] as const) {
    const reading = readingOf(exprs)
    const env = envOf(reading, { row, owner: Item.identity })
    const foreign = foreignOf(reading, table)
    expect(reading.nodes.map(node => evalNode(node, env, foreign))).toEqual(expected)
  }
})

describe('a primitive operator the holder does not run', () => {
  const predicate = serverOnly(Item.fields.name)
  const over = judgedRows({ predicate })

  it('is not known to either judge', () => {
    for (const each of over) {
      expect([entityJudged(predicate, each), metakitJudged(predicate, each)]).toEqual([
        'unknown',
        'unknown',
      ])
    }
  })

  it('is refused by name by metakit evaluation, as the note says', () => {
    const lowered = readingOf([predicate])
    const [first] = over
    const value = evalNode(
      lowered.nodes[0]!,
      envOf(lowered, { row: first!.row, owner: Item.identity }),
      foreignOf(lowered, operators),
    )
    expect(Node.isRefusal(value) && [value.reason, value.at]).toEqual([
      'unsupported',
      'lower.serverOnly',
    ])
  })
})
