/**
 * Each operator as the page's own kernel answers it (`loweredOps.ts` and the
 * modules beside it), against evaluation, over the operands the conformance
 * sweep holds every operator to. The table is every core operator, so a new
 * one is held here or named among those that have no lowering.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Eq, Expr, Node } from '@doeixd/metakit'
import * as Build from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { operands, samples, type Sample } from '../src/conformanceSamples.js'
import { evalNode } from '../src/ops/eval.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'

/** Every choice of one sample for each operand. */
const choices = (
  lists: ReadonlyArray<ReadonlyArray<Sample>>,
): ReadonlyArray<ReadonlyArray<Sample>> =>
  lists.reduce<ReadonlyArray<ReadonlyArray<Sample>>>(
    (rows, list) => rows.flatMap(row => list.map(each => [...row, each])),
    [[]],
  )

/** The operator applied to its operands: a field of `env`, or the literal the sample is. */
const applied = (id: Node.CoreOpId, row: ReadonlyArray<Sample>) => {
  const fields = Object.fromEntries(
    row.flatMap((each, at) =>
      Option.match(each.schema, { onNone: () => [], onSome: schema => [[`f${at}`, schema]] }),
    ),
  )
  const env = Object.fromEntries(
    row.flatMap((each, at) =>
      Option.isNone(each.schema) || each.absent ? [] : [[`f${at}`, each.value]],
    ),
  )
  const term = Expr.in({ env: Schema.Struct(fields) }, at =>
    Build.call(
      Build.coreOps[id],
      row.map((each, index) => (Option.isNone(each.schema) ? each.value : at.env[`f${index}`])),
    ),
  )
  return { term, env: { env } }
}

/** The operators `Compile` refuses to lower over these operands. */
const notLowered: ReadonlySet<Node.CoreOpId> = new Set<Node.CoreOpId>([
  'num.mulScaled',
  'num.div',
  'num.rem',
  'time.addDays',
  'time.addMonths',
  'time.daysBetween',
  'time.startOfMonth',
  'time.overlaps',
  'arr.count',
  'arr.isEmpty',
  'arr.has',
  'arr.include',
  'arr.exclude',
  'arr.move',
  'arr.at',
  'arr.with',
  'rec.make',
  'rec.get',
  'set.union',
  'set.intersect',
  'set.difference',
])

const ids = Object.keys(Build.coreOps).filter(Build.isCoreOpId)
const rowsOf = (id: Node.CoreOpId) => choices(operands[id].map(kind => samples[kind]))

describe('each operator of the page answers as evaluation does', () => {
  it.each(ids.filter(id => !notLowered.has(id)))('%s', id => {
    const parted: Array<string> = []
    let answered = 0
    for (const row of rowsOf(id)) {
      const { term, env } = applied(id, row)
      const got = Compile.expr(term)(env)
      const want = evalNode(Path.nodeOf(term), env)
      const agree = Node.isRefusal(want)
        ? !got.ok && got.refusal.reason === want.reason
        : got.ok && sameAnswer(got.value, want)
      if (!agree) parted.push(row.map(each => each.label).join(', '))
      if (got.ok) answered++
    }
    expect(parted).toEqual([])
    expect(answered).toBeGreaterThan(0)
  })

  it('two values that hold a set below a place no Schema describes are compared by their members', () => {
    const Held = Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown })
    const term = Expr.in({ env: Held }, ({ env }) => Eq.is(env.a, env.b))
    const under = (members: ReadonlyArray<number>) => ({ of: [{ more: new Set(members) }] })
    for (const [a, b, one] of [
      [under([1, 2]), under([2, 1]), true],
      [under([1, 2]), under([1, 3]), false],
      [under([1, 2]), { of: [{ more: [1, 2] }] }, true],
    ] as const) {
      const env = { env: { a, b } }
      expect(evalNode(Path.nodeOf(term), env)).toBe(one)
      expect(Compile.expr(term)(env)).toEqual({ ok: true, value: one })
    }
  })

  it.each([...notLowered])('%s has no lowering to hold, and says so', id => {
    const { term } = applied(id, rowsOf(id)[0]!)
    expect(() => Compile.expr(term)).toThrow(id)
  })
})
