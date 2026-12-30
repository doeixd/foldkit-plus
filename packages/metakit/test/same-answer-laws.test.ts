/**
 * The referee's own laws (W12 item 78 (c), row 294 H). `sameAnswer` decides
 * for every agreement test whether two answers are one, so it is held by laws
 * that do not ask the kernel what equal means:
 *
 * - every enumerated answer is the same as itself;
 * - two answers it calls the same are not told apart by any primitive
 *   operator: applied in their place, at every position, beside every other
 *   operand of the pool, and inside a list, they give answers it calls the
 *   same.
 *
 * Item 74's enumerators are not built yet; until they are, the values are the
 * table below, which holds each pair the kernel calls equal without being
 * identical (`-0` and `0`, a lone surrogate and U+FFFD, records in two key
 * orders, sets in two insertion orders, a held list and its rows) and the runtime forms the kernel
 * equates but operators read apart (the two forms of an `Option`, a set and
 * its canonical list; #904), which the referee
 * keeps apart. Each pair is listed, so none drops out unseen.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Node } from '@doeixd/metakit'
import { coreOps, sameAnswer, sameLawAnswer } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)

const refusal = (reason: Node.Refusal['reason'], at: string) =>
  new Node.Refusal({ reason, at, detail: 'enumerated' })

/** The enumerated answers, by name. */
const answers: ReadonlyArray<readonly [string, unknown]> = [
  ['null', null],
  ['true', true],
  ['false', false],
  ['0', 0],
  ['-0', -0],
  ['1', 1],
  ['-1', -1],
  ['2.5', 2.5],
  ['the largest safe integer', Number.MAX_SAFE_INTEGER],
  ['empty text', ''],
  ['a', 'a'],
  ['A', 'A'],
  ['a lone surrogate', '\uD800'],
  ['U+FFFD', '�'],
  ['an astral character', '\u{1F600}'],
  ['an empty list', []],
  ['[0]', [0]],
  ['[-0]', [-0]],
  ['[1, 2]', [1, 2]],
  ['[2, 1]', [2, 1]],
  ['a list holding a lone surrogate', ['\uD800']],
  ['a list holding U+FFFD', ['�']],
  ['an Effect some', Option.some(1)],
  ['a plain some', { _tag: 'Some', value: 1 }],
  ['an Effect none', Option.none()],
  ['a plain none', { _tag: 'None' }],
  ['{ x: 1, y: 2 }', { x: 1, y: 2 }],
  ['{ y: 2, x: 1 }', { y: 2, x: 1 }],
  ['{ x: -0 }', { x: -0 }],
  ['{ x: 0 }', { x: 0 }],
  ['a set {1, 2}', new Set([1, 2])],
  ['a set {2, 1}', new Set([2, 1])],
  ['a held list', Keyed.make(Lines, [{ id: 1 }, { id: 2 }])],
  ['its rows', [{ id: 1 }, { id: 2 }]],
  ['a date', new Date(0)],
  ['a refusal non-finite at eq.is', refusal('non-finite', 'eq.is')],
  ['a refusal non-finite at eq.in', refusal('non-finite', 'eq.in')],
  ['a refusal unportable at eq.is', refusal('unportable', 'eq.is')],
]

/** The pairs the referee calls one answer without their being one value. */
const sameApart = answers.flatMap(([leftName, left], at) =>
  answers
    .slice(at + 1)
    .flatMap(([rightName, right]) =>
      sameAnswer(left, right) ? [[`${leftName} ~ ${rightName}`, left, right] as const] : [],
    ),
)

/** The other operands an operator is given beside the pair. */
const pool: ReadonlyArray<unknown> = [null, 1, 'a', [1], true]

/** What an operator answers, with a throw kept as an answer so two throws agree only by message. */
const run = (op: Node.Op, args: ReadonlyArray<unknown>): unknown => {
  try {
    return Node.apply(op, args)
  } catch (error) {
    return `threw: ${error instanceof Error ? error.message : String(error)}`
  }
}

/** Each argument list with `hole` at one position, for arities one to three. */
const placings = (hole: unknown): ReadonlyArray<ReadonlyArray<unknown>> => {
  const out: Array<ReadonlyArray<unknown>> = [[hole], [[hole]]]
  for (const other of pool) {
    out.push([hole, other], [other, hole], [[hole], other], [other, [hole]])
    for (const third of pool)
      out.push([hole, other, third], [other, hole, third], [other, third, hole])
  }
  return out
}

describe('sameAnswer, the referee of every agreement test (W12 item 78 (c))', () => {
  it('calls every enumerated answer the same as itself', () => {
    const apart = answers.filter(([, value]) => !sameAnswer(value, value)).map(([name]) => name)
    expect(apart).toEqual([])
  })

  it('draws each pair it equates without their being identical', () => {
    expect(sameApart.map(([name]) => name)).toEqual([
      '0 ~ -0',
      'a lone surrogate ~ U+FFFD',
      '[0] ~ [-0]',
      'a list holding a lone surrogate ~ a list holding U+FFFD',
      '{ x: 1, y: 2 } ~ { y: 2, x: 1 }',
      '{ x: -0 } ~ { x: 0 }',
      'a set {1, 2} ~ a set {2, 1}',
      'a held list ~ its rows',
    ])
  })

  it('calls answers it equates the same under every primitive operator, at every place', () => {
    const toldApart = new Set<string>()
    for (const [name, left, right] of sameApart) {
      const lefts = placings(left)
      const rights = placings(right)
      for (const op of Object.values(coreOps)) {
        for (let at = 0; at < lefts.length; at++) {
          if (!sameAnswer(run(op, lefts[at]!), run(op, rights[at]!)))
            toldApart.add(`${op.id} tells ${name} apart`)
        }
      }
    }
    expect([...toldApart]).toEqual([])
  })

  it('tells apart the runtime forms the kernel equates and operators read apart (#904)', () => {
    const forms: ReadonlyArray<readonly [string, unknown, unknown]> = [
      ['a list and a set', [1, 2], new Set([1, 2])],
      ['an Effect some and a plain some', Option.some(1), { _tag: 'Some', value: 1 }],
      ['an Effect none and a plain none', Option.none(), { _tag: 'None' }],
      ['the same, inside a list', [Option.some(1)], [{ _tag: 'Some', value: 1 }]],
      ['the same, inside a record', { x: Option.none() }, { x: { _tag: 'None' } }],
    ]
    expect(forms.filter(([, a, b]) => sameAnswer(a, b)).map(([name]) => name)).toEqual([])
  })

  it('compares whole lists by row forms and leaves attached rows to storage', () => {
    const rows = [{ id: 1 }]
    const held = Keyed.make(Lines, rows)
    const partial = Keyed.partial(Lines, rows)
    expect(sameAnswer(partial, partial)).toBe(true)
    expect(sameAnswer(partial, Keyed.partial(Lines, rows))).toBe(false)
    expect(sameAnswer(partial, held)).toBe(false)
    expect(sameAnswer(rows, partial)).toBe(false)
    expect(sameAnswer(Option.some(held), Option.some(rows))).toBe(true)
    const WithValue = Arr.keyed(Schema.Struct({ id: Schema.Int, v: Schema.Unknown }), row => row.id)
    const table = (v: unknown) => Keyed.make(WithValue, [{ id: 1, v }])
    expect(sameAnswer(table(new Set([1])), table([1]))).toBe(false)
    expect(sameAnswer(table(Option.some(1)), table({ _tag: 'Some', value: 1 }))).toBe(false)
    const related = Symbol()
    expect(sameAnswer(table({ [related]: 1 }), table({ [related]: 2 }))).toBe(true)
  })

  it('reads -0 as 0, as semantics.md\'s "Equality" says', () => {
    expect(sameAnswer(-0, 0)).toBe(true)
    expect(sameAnswer([-0], [0])).toBe(true)
    expect(sameAnswer({ x: -0 }, { x: 0 })).toBe(true)
  })

  it('tells apart answers no reader may confuse', () => {
    const pairs: ReadonlyArray<readonly [unknown, unknown]> = [
      [0, 1],
      ['a', 'A'],
      [null, false],
      [
        [1, 2],
        [2, 1],
      ],
      [Option.some(1), Option.none()],
      [Option.some(0), { _tag: 'Some', value: 1 }],
      [{ x: 1 }, { x: 1, y: 2 }],
      [1, refusal('non-finite', 'eq.is')],
    ]
    expect(pairs.filter(([a, b]) => sameAnswer(a, b))).toEqual([])
  })

  it("compares refusals of one term by reason and place, and a law's two sides by reason", () => {
    const atIs = refusal('non-finite', 'eq.is')
    const atIn = refusal('non-finite', 'eq.in')
    expect(sameAnswer(atIs, refusal('non-finite', 'eq.is'))).toBe(true)
    expect(sameAnswer(atIs, atIn)).toBe(false)
    expect(sameAnswer(atIs, refusal('unportable', 'eq.is'))).toBe(false)
    expect(sameLawAnswer(atIs, atIn)).toBe(true)
    expect(sameLawAnswer(atIs, refusal('unportable', 'eq.is'))).toBe(false)
    expect(sameLawAnswer(-0, 0)).toBe(true)
    expect(sameLawAnswer('\uD800', 'a')).toBe(false)
  })
})
