/**
 * The 2026-12-19 reader review of `Expr.residualize`
 * (`docs/design/metakit/probes/reader-review-residualize-2026-12-19.md`, #869): each
 * finding's probe, held to the law that evaluating the residual on the full
 * environment gives evaluation's outcome, and the same shapes through
 * `Expr.judge`, which shares the partial readers.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Opt, Ord, Path, Sets, Verdict } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import { evalNode, judgeNode, residualizeNode, sameAnswer } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Relation from '@doeixd/metakit/relation'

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
    const { want, got } = both(Path.nodeOf(expr), { list }, { list, k: NaN, t: 'x' })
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
    const { want, got } = both(Path.nodeOf(expr), { list }, { list, k: 1, t: 'a\u0000' })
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
    const { want, got } = both(Path.nodeOf(expr), { list }, { list, k: 1, t: 'x' })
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
    const residual = residualizeNode(Path.nodeOf(Arr.find($.list, testK)), { list })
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
    // A raw read passes through the opaque value. Only the equality below can refuse it.
    const { want, got } = both(Path.nodeOf($.m), { m }, { m, k: 1 })
    expect(want).toBe(m)
    expect(got).toBe(m)
    expectAgrees(Path.nodeOf(Eq.is($.m, $.m)), { m }, { m, k: 1 })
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

describe('H3: a fold source is read through its path forms', () => {
  it('a keyed list held in part under an Option at a place declaring a list', () => {
    const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
    const Lines = Arr.keyed(Line, each => each.id)
    const $ = Path.forSchema(Schema.Struct({ lines: Lines }))
    const whole = Keyed.make(Lines, [
      { id: 'a', qty: 1 },
      { id: 'b', qty: 5 },
    ])
    const part = Keyed.partial(Lines, [{ id: 'b', qty: 5 }])
    const node = Path.nodeOf(Arr.any($.lines, each => Eq.is(each.qty, 5)))
    expect(reasonOf(evalNode(node, { lines: Option.some(whole) }))).toBe('unsupported')
    expectAgrees(node, { lines: Option.some(part) }, { lines: Option.some(whole) })
    expectAgrees(node, { lines: part }, { lines: whole })
  })

  it('related rows of a row held under an Option at a place declaring none', () => {
    const Parent = Schema.Struct({ id: Schema.optionalKey(Schema.Int) })
    const Child = Schema.Struct({ n: Schema.Int })
    const Follows = Relation.make('follows', Child, { cardinality: 'many' })
    const { row } = Path.forSchema(Schema.Struct({ row: Parent }))
    const held = Relation.withRows({}, Follows, [{ n: 1 }], { whole: true })
    const env = { row: Option.some(held) }
    for (const expr of [
      Relation.any(row, Follows, each => Eq.is(each.n, 1)),
      Relation.count(row, Follows),
    ]) {
      const node = Path.nodeOf(expr)
      expect(reasonOf(evalNode(node, env))).toBe('unsupported')
      expectAgrees(node, env, env)
      expect(
        Verdict.isTrue(judgeNode(Path.nodeOf(Ord.gte(Relation.count(row, Follows), 1)), env)),
      ).toBe(false)
    }
  })
})

describe('H4: two reads of one place that read it differently are not one term', () => {
  const raw = Path.nodeOf(Path.of<{ x: unknown }>().x)
  const typedAt = (schema: Schema.Top) =>
    Path.nodeOf(Path.forSchema(Schema.Struct({ x: schema })).x)
  const cases = [
    ['coalesce(raw, typed) at Struct({})', Opt.coalesceOp, Schema.Struct({}), 'raw', Option.none()],
    [
      'coalesce(raw, typed) at Struct({ a?: Int })',
      Opt.coalesceOp,
      Schema.Struct({ a: Schema.optionalKey(Schema.Int) }),
      'raw',
      Option.none(),
    ],
    ['coalesce(raw, typed) at Unknown', Opt.coalesceOp, Schema.Unknown, 'raw', Option.none()],
    ['is(typed, raw) at Int', Eq.isOp, Schema.Int, 'typed', Option.some(1)],
    ['and(typed, raw) at Boolean', Bool.andOp, Schema.Boolean, 'typed', Option.some(true)],
  ] as const
  it.each(cases)('%s', (_name, op, schema, first, x) => {
    const typed = typedAt(schema)
    const args = first === 'raw' ? [raw, typed] : [typed, raw]
    const node = Node.Call({ op, args })
    expectAgrees(node, {}, { x })
    // The judge may stay open; where it answers true, evaluation does.
    if (evalNode(node, { x }) !== true) expect(Verdict.isTrue(judgeNode(node, {}))).toBe(false)
  })

  it('two typed reads of one place whose Schemas give different forms', () => {
    const asOption = typedAt(Schema.Option(Schema.Struct({})))
    const asStruct = typedAt(Schema.Struct({}))
    const node = Node.Call({ op: Opt.coalesceOp, args: [asOption, asStruct] })
    expectAgrees(node, {}, { x: Option.none() })
  })

  it('two reads by one Schema of a place inside one that is an Option to one of them', () => {
    const Inner = Schema.Struct({ x: Schema.Int })
    const reads = [
      Path.nodeOf(Path.from(Schema.Struct({ o: Schema.Option(Inner) })).o.x),
      Path.nodeOf(Path.from(Schema.Struct({ o: Inner })).o.x),
    ] as const
    const env = { o: Option.some({ x: 1 }) }
    for (const args of [reads, [reads[1], reads[0]] as const])
      expectAgrees(Node.Call({ op: Eq.isOp, args }), {}, env)
    expect(evalNode(Node.Call({ op: Eq.isOp, args: reads }), env)).not.toBe(true)
  })

  it('two reads of one place through the same forms are still one term', () => {
    const node = Node.Call({ op: Eq.isOp, args: [typedAt(Schema.Int), typedAt(Schema.Int)] })
    expect(residualizeNode(node, {})).toEqual(Node.Lit({ value: true }))
    expect(Verdict.isTrue(judgeNode(node, {}))).toBe(true)
  })
})

describe('L1: related rows under a fold element are read through the read-once walk', () => {
  const Parent = Schema.Struct({ id: Schema.Int })
  const Child = Schema.Struct({ n: Schema.Int })
  const Follows = Relation.make('follows', Child, { cardinality: 'many' })
  const $ = Path.forSchema(Schema.Struct({ parents: Schema.Array(Parent) }))
  const expr = Arr.any($.parents, p => Relation.any(p, Follows, c => Eq.is(c.n, 1)))
  const held = Relation.withRows({ id: 1 }, Follows, [{ n: 1 }], { whole: true })
  const slots = Reflect.ownKeys(held).filter(key => key !== 'id')

  it('the judge does not run a getter that holds a row the walk does not read', () => {
    let calls = 0
    const parent = { id: 1 }
    expect(slots).toHaveLength(1)
    Object.defineProperty(parent, slots[0]!, {
      enumerable: true,
      get: () => {
        calls++
        return { rows: [{ n: calls }], whole: true }
      },
    })
    const env = { parents: [parent] }
    const node = Path.nodeOf(expr)
    const verdict = judgeNode(node, env)
    expect(calls).toBe(0)
    expect(Verdict.isFalse(verdict)).toBe(true)
    expect(Verdict.isFalse(verdict) && verdict.witness).toEqual(Option.some(evalNode(node, env)))
  })
})

describe('H5: a list operand keeps its Schema through a residual node', () => {
  const Env = Schema.Struct({
    ta: Schema.Array(Text.schema),
    tb: Schema.Array(Text.schema),
    tl: Schema.Array(Schema.Array(Text.schema)),
    oa: Schema.Array(Schema.Option(Schema.Int)),
    ob: Schema.Array(Schema.Option(Schema.Int)),
    sa: Schema.Array(Sets.of(Text.schema)),
    sb: Schema.Array(Sets.of(Text.schema)),
    c: Schema.Boolean,
    i: Schema.Int,
    k: Schema.String,
    t: Schema.NullOr(Text.schema),
    el: Schema.Array(Text.schema),
  })
  const $ = Path.forSchema(Env)
  const known = {
    ta: ['x'],
    tb: ['y'],
    tl: [['x']],
    oa: [Option.some(1)],
    ob: [Option.none()],
    sa: [new Set(['q'])],
    sb: [new Set(['r'])],
    el: ['b', 'a'],
  }
  const full = { ...known, c: true, i: 0, k: 'x', t: null }
  const operands = [
    [
      'If over text lists',
      Path.nodeOf(Expr.when($.c, { then: $.ta, else: $.tb })),
      Path.nodeOf($.t),
    ],
    ['arr.at of a list of text lists', Path.nodeOf(Arr.at($.tl, $.i)), Path.nodeOf($.t)],
    [
      'keep of a text list',
      Path.nodeOf(Arr.keep($.ta, each => Eq.is(each, $.k))),
      Path.nodeOf($.t),
    ],
    [
      'If over Option lists',
      Path.nodeOf(Expr.when($.c, { then: $.oa, else: $.ob })),
      Path.nodeOf($.t),
    ],
    [
      'If over lists of sets',
      Path.nodeOf(Expr.when($.c, { then: $.sa, else: $.sb })),
      Path.nodeOf($.el),
    ],
  ] as const
  it.each(operands)('%s', (_name, list, value) => {
    expectAgrees(Node.Call({ op: Arr.appendOp, args: [list, value] }), known, full)
    expectAgrees(
      Node.Call({ op: Arr.withOp, args: [list, Node.Lit({ value: 0 }), value] }),
      known,
      full,
    )
  })
})
