/**
 * The 2026-12-19 reader review of `Expr.residualize`
 * (`docs/design/metakit/probes/reader-review-residualize-2026-12-19.md`, #869): each
 * finding's probe, held to the law that evaluating the residual on the full
 * environment gives evaluation's outcome, and the same shapes through
 * `Expr.judge`, which shares the partial readers.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Ord, Path, Verdict } from '@doeixd/metakit'
import { evalNode, residualizeNode, sameAnswer } from '@doeixd/metakit/build'

/** Evaluation of `node` on `env`, and evaluation of its residual over `partial` on `env`. */
const both = (node: Node.Node, partial: unknown, env: unknown) => ({
  want: evalNode(node, env),
  got: evalNode(residualizeNode(node, partial), env),
})

const expectAgrees = (node: Node.Node, partial: unknown, env: unknown): void => {
  const { want, got } = both(node, partial, env)
  expect(sameAnswer(want, got), `want ${String(want)}, got ${String(got)}`).toBe(true)
}

const reasonOf = (value: unknown): string | undefined =>
  Node.isRefusal(value) ? value.reason : undefined

describe('H1: a partial fold gives a refusal in the order evaluation reads its rows', () => {
  const Row = Schema.Struct({ useK: Schema.Boolean, n: Schema.Number, s: Schema.String })
  const Env = Schema.Struct({ list: Schema.Array(Row), k: Schema.Number, t: Schema.String })
  const $ = Path.forSchema(Env)
  // Row 0's test reads `k` (unknown in the partial environment); row 1's is known and refuses.
  const testK = (each: Arr.Each<typeof Row.Type>) =>
    Expr.when(each.useK, { then: Eq.is($.k, 1), else: Eq.is(each.s, 'x') })
  const firstUnknown = [
    { useK: true, n: 0, s: 'ok' },
    { useK: false, n: 1, s: 'a\u0000b' },
  ]
  const twoPassesThenUnknown = [
    { useK: false, n: 1, s: 'x' },
    { useK: false, n: 2, s: 'x' },
    { useK: true, n: 3, s: 'x' },
  ]
  const cases = [
    ['count', Arr.count($.list, testK), firstUnknown, 'non-finite'],
    ['the', Arr.the($.list, each => each.n, testK), firstUnknown, 'non-finite'],
    ['countDistinct', Arr.countDistinct($.list, each => each.n, testK), firstUnknown, 'non-finite'],
    ['find', Arr.find($.list, testK), firstUnknown, 'non-finite'],
    ['sum', Arr.sum($.list, each => each.n, testK), firstUnknown, 'non-finite'],
    [
      'the, two known passes before an unknown refusal',
      Arr.the($.list, each => each.n, testK),
      twoPassesThenUnknown,
      'non-finite',
    ],
    [
      'count >= 1, a known pass before an unknown refusal',
      Ord.gte(Arr.count($.list, testK), 1),
      twoPassesThenUnknown,
      'non-finite',
    ],
  ] as const
  it.each(cases)('%s', (_name, expr, list, reason) => {
    const { want, got } = both(expr.node, { list }, { list, k: NaN, t: 'x' })
    expect(reasonOf(want)).toBe(reason)
    expect(reasonOf(got)).toBe(reason)
  })

  it('countDistinct reads every test before a value', () => {
    const list = [
      { useK: false, n: NaN, s: 'x' },
      { useK: true, n: 2, s: 'x' },
    ]
    const expr = Arr.countDistinct(
      $.list,
      each => each.n,
      each => Expr.when(each.useK, { then: Eq.is($.t, 'x'), else: true }),
    )
    const { want, got } = both(expr.node, { list }, { list, k: 1, t: 'a\u0000' })
    expect(reasonOf(want)).toBe('unportable')
    expect(reasonOf(got)).toBe('unportable')
  })

  it('countDistinct keeps the refusal of a known value read after an unknown one', () => {
    const list = [
      { useK: true, n: 0, s: 'x' },
      { useK: false, n: 1, s: 'x' },
      { useK: false, n: NaN, s: 'x' },
    ]
    const expr = Ord.gte(
      Arr.countDistinct($.list, each => Expr.when(each.useK, { then: $.k, else: each.n })),
      1,
    )
    const { want, got } = both(expr.node, { list }, { list, k: 1, t: 'x' })
    expect(reasonOf(want)).toBe('non-finite')
    expect(reasonOf(got)).toBe('non-finite')
  })

  it('the judge leaves open what an unknown row may refuse first', () => {
    const expr = Expr.when(
      Ord.gt(
        Arr.the($.list, each => each.n, testK),
        0,
      ),
      {
        then: true,
        else: false,
      },
    )
    expect(
      reasonOf(Result.merge(Expr.evalResult(expr, { list: twoPassesThenUnknown, k: NaN, t: 'x' }))),
    ).toBe('non-finite')
    expect(Verdict.isUnknown(Expr.judge(expr, { list: twoPassesThenUnknown }))).toBe(true)
  })

  it('a fold whose known rows decide it before any unknown one still folds', () => {
    const list = [
      { useK: false, n: 1, s: 'x' },
      { useK: true, n: 2, s: 'x' },
    ]
    const residual = residualizeNode(Arr.find($.list, testK).node, { list })
    expect(residual).toEqual(Node.Lit({ value: list[0] }))
  })
})

describe('H2: a value that holds itself is not walked forever', () => {
  const Env = Schema.Struct({ m: Schema.Unknown, k: Schema.Int })
  const $ = Path.forSchema(Env)
  class Box {
    self: unknown = undefined
  }
  const map = new Map<string, unknown>()
  map.set('self', map)
  const box = new Box()
  box.self = box
  const plain: Record<string, unknown> = {}
  plain['self'] = plain

  it.each([
    ['a Map', map],
    ['a class instance', box],
  ] as const)('residualize reads %s that holds itself', (_name, m) => {
    expectAgrees($.m.node, { m }, { m, k: 1 })
    expectAgrees(Eq.is($.m, $.m).node, { m }, { m, k: 1 })
  })

  it.each([
    ['a Map', map],
    ['a class instance', box],
    ['a plain record', plain],
  ] as const)('the judge reads %s that holds itself', (_name, m) => {
    const expr = Expr.when(Eq.is($.m, $.m), { then: true, else: Eq.is($.k, 1) })
    const want = Result.merge(Expr.evalResult(expr, { m, k: 1 }))
    const verdict = Expr.judge(expr, { m, k: 1 })
    // Evaluation refuses equality of a value that holds itself; the judge says so or stays open.
    expect(Node.isRefusal(want)).toBe(true)
    expect(Verdict.isTrue(verdict)).toBe(false)
  })
})
