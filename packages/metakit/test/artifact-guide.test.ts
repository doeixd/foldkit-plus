/**
 * The guide a `value.as` carries, in an artifact: composition writes it, the encoder and every
 * decoder ask it by one check, and a decoder answers as the term did or refuses what no
 * composition writes.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { wrap } from '../src/ops/core.js'
import { asOp } from '../src/ops/valueAs.js'

const Env = Schema.Struct({ r: Schema.Unknown })
const read = Path.nodeOf(Path.forSchema(Env).r)
const place = (guide: ReadonlyArray<unknown>, at: unknown = 0): unknown => ({ guide, at })
const termOf = (given: unknown) =>
  wrap<typeof Env.Type, unknown>(Node.Call({ op: asOp, args: [read, Node.Lit({ value: given })] }))

const encode = (given: unknown) =>
  Effect.runPromise(Effect.result(Artifact.encodeExpr(termOf(given))))

const SCALAR = { _tag: 'Scalar' }
const record = (fields: ReadonlyArray<unknown>, rest: ReadonlyArray<unknown> = []) => ({
  _tag: 'Record',
  fields,
  rest,
})
const byTest = (cases: ReadonlyArray<unknown>) => ({ _tag: 'Choice', by: { _tag: 'Test', cases } })
const byTag = (cases: ReadonlyArray<unknown>) => ({
  _tag: 'Choice',
  by: { _tag: 'Tag', tag: 'k', cases },
})
const text = (source: string, flags = '') => ({
  _tag: 'Text',
  rules: [{ _tag: 'Pattern', source, flags }],
})
const struct = (check: unknown) => ({
  _tag: 'Struct',
  fields: [{ name: 'a', check, optional: false }],
})
const INT = { _tag: 'Number', rules: [{ _tag: 'Int' }] }

const carried: ReadonlyArray<
  readonly [name: string, given: unknown, value: unknown, answer: unknown]
> = [
  ['a record', place([record([['a', 1]]), SCALAR]), { a: 1, b: 2 }, { a: 1 }],
  ['a missing field', place([record([['a', 1]]), SCALAR]), {}, { a: null }],
  [
    'a list of records',
    place([{ _tag: 'List', elements: [], rest: 1, after: [] }, record([['a', 'any']])]),
    [{ a: 1, b: 2 }],
    [{ a: 1 }],
  ],
  [
    'a record that holds itself',
    place([record([['n', 0]])]),
    { n: { n: null, x: 1 }, x: 1 },
    { n: { n: null } },
  ],
  [
    'a union told by a tag',
    place([
      byTag([
        ['x', 1],
        ['y', 2],
      ]),
      record([['k', 'any']]),
      record([
        ['k', 'any'],
        ['b', 'any'],
      ]),
    ]),
    { k: 'y', b: 1, c: 2 },
    { k: 'y', b: 1 },
  ],
  [
    'a union told by a check',
    place([
      byTest([
        [struct(INT), 1],
        [struct({ _tag: 'Text', rules: [] }), 2],
      ]),
      record([['a', 'any']]),
      record([
        ['a', 'any'],
        ['b', 'any'],
      ]),
    ]),
    { a: 't', b: 1, c: 2 },
    { a: 't', b: 1 },
  ],
  [
    'a union one member of which declares a key no read reaches',
    place([
      byTest([
        [{ _tag: 'Anything' }, 1],
        [{ _tag: 'Anything' }, 2],
      ]),
      record([['a', 3]]),
      record([['a', 'any']]),
      { _tag: 'Refused', detail: 'unread', loses: true },
    ]),
    { a: { b: 1 } },
    { a: { b: 1 } },
  ],
  [
    'a list given for a set',
    place([{ _tag: 'Members', each: 'any' }]),
    ['b', 'a', 'b'],
    ['a', 'b'],
  ],
  [
    'keys of a template',
    place([record([], [[text('^x-[\\s\\S]*$'), 'any']])]),
    { 'x-1': 1, y: 2 },
    { 'x-1': 1 },
  ],
]

const OPTION = { _tag: 'Option', inner: 1 }

const refused: ReadonlyArray<readonly [name: string, given: unknown]> = [
  ['no guide', { a: 1 }],
  ['a key beside the guide', { guide: [record([])], at: 0, more: 1 }],
  ['a place outside the guide', place([record([])], 1)],
  ['a negative place', place([record([])], -1)],
  ['a place that is any', place([record([])], 'any')],
  ['a place that is a scalar', place([SCALAR])],
  ['too many entries', place([record([]), ...Array.from({ length: 512 }, () => SCALAR)])],
  ['an unknown entry', place([record([]), { _tag: 'Other' }])],
  ['an Option that leads outside', place([{ _tag: 'Option', inner: 7 }])],
  ['an Option of itself', place([{ _tag: 'Option', inner: 0 }])],
  ['an Option of an Option', place([OPTION, { _tag: 'Option', inner: 'any' }])],
  [
    'a union that is its own alternative, in an Option',
    place([byTest([[INT, 1]]), { _tag: 'Option', inner: 0 }]),
  ],
  ['a set', place([record([]), { _tag: 'Set', each: 'any' }])],
  ['members that lead outside', place([{ _tag: 'Members', each: 7 }])],
  ['members with no place', place([{ _tag: 'Members' }])],
  ['a class', place([{ ...record([]), admits: { _tag: 'Anything' } }])],
  ['a key beside an entry', place([{ ...record([]), more: 1 }])],
  ['a field that leads outside', place([record([['a', 7]])])],
  ['a field that leads between entries', place([record([['a', 0.5]])])],
  [
    'a field named twice',
    place([
      record([
        ['a', 'any'],
        ['a', 0],
      ]),
    ]),
  ],
  ['a list with a rest left out', place([{ _tag: 'List', elements: [], after: [] }])],
  ['a refusal with no text', place([record([['a', 1]]), { _tag: 'Refused', detail: 1 }])],
  [
    'a refusal marked by anything but true',
    place([record([['a', 1]]), { _tag: 'Refused', detail: 'no', loses: false }]),
  ],
  ['a union that is its own alternative', place([byTest([[{ _tag: 'Anything' }, 0]])])],
  ['two unions, each the alternative of the other', place([byTag([['x', 1]]), byTag([['x', 0]])])],
  [
    'a tag named twice',
    place([
      byTag([
        ['x', 1],
        ['x', 'any'],
      ]),
      record([]),
    ]),
  ],
  ['a pattern that backtracks', place([record([], [[text('^(a+)+$'), 'any']])])],
  ['a pattern with flags', place([record([], [[text('^a$', 'i'), 'any']])])],
  [
    'a pattern with many wild parts',
    place([record([], [[text(`^${'[\\s\\S]*a'.repeat(4)}$`), 'any']])]),
  ],
  ['a pattern deep in a check', place([byTest([[struct(text('(a+)+')), 1]]), record([])])],
  [
    'a check of an Option of a set',
    place([byTest([[{ _tag: 'Option', value: { _tag: 'Set', element: INT } }, 1]]), record([])]),
  ],
  [
    'a check of a keyed list',
    place([
      byTest([[{ _tag: 'List', keyed: 'id', elements: [], rest: [], rules: [] }, 1]]),
      record([]),
    ]),
  ],
  [
    'a check of a field left out',
    place([
      byTest([[{ _tag: 'Struct', fields: [{ name: 'a', check: INT, optional: true }] }, 1]]),
      record([]),
    ]),
  ],
  [
    'an unknown rule',
    place([byTest([[{ _tag: 'Text', rules: [{ _tag: 'Odd' }] }, 1]]), record([])]),
  ],
]

/** The table of a guide the encoder takes, with `given` in its place, as a stranger would send it. */
const forged = async (given: unknown): Promise<unknown> => {
  const made = Result.getOrThrow(await encode(place([record([])])))
  return {
    ...made,
    nodes: made.nodes.map(node => (node._tag === 'Lit' ? { ...node, value: given } : node)),
  }
}

const decode = (wire: unknown) =>
  Effect.runPromise(
    Effect.result(
      Artifact.decodeExpr(wire, {
        env: Env.fields,
        result: Schema.Unknown,
        allowlist: { foreign: [] },
      }),
    ),
  )

describe('the guide of a place in an artifact', () => {
  it.each(carried)('carries %s, and answers as the term did', async (_, given, value, answer) => {
    const term = termOf(given)
    expect(Expr.evaluate(term, { r: value })).toEqual(answer)
    const wire: unknown = JSON.parse(JSON.stringify(Result.getOrThrow(await encode(given))))
    const back = Result.getOrThrow(await decode(wire))
    expect(Expr.evaluate(back, { r: value })).toEqual(answer)
  })

  it.each(refused)('refuses %s, written and read', async (_, given) => {
    const written = await encode(given)
    expect(Result.isFailure(written) && written.failure).toMatchObject({
      _tag: 'UnsupportedNodeError',
      nodeTag: 'Lit',
      detail: expect.stringMatching(/^value\.as: /),
    })
    const back = await decode(await forged(given))
    expect(Result.isFailure(back) && back.failure).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'schema',
      detail: expect.stringMatching(/^value\.as: /),
    })
  })

  it('refuses a guide that is a term', async () => {
    const made = Result.getOrThrow(await encode(place([record([])])))
    const [path] = made.nodes.filter(node => node._tag === 'Path')
    const [call] = made.nodes.filter(node => node._tag === 'Call')
    const back = await decode({ ...made, nodes: [path, { ...call, args: [0, 0] }] })
    expect(Result.isFailure(back) && back.failure).toMatchObject({
      phase: 'schema',
      detail: 'value.as: it is a term, not the guide of a place',
    })
  })

  it('refuses to follow what is no guide', () => {
    for (const given of [1, {}, { guide: 1, at: 0 }, { guide: [], at: 0 }])
      expect(Result.merge(Expr.evalResult(termOf(given), { r: 1 }))).toMatchObject({
        reason: 'ill-typed',
        at: 'value.as',
      })
  })
})
