/**
 * Decision 30 / W3 step B3(a): every `Rows` node carries its own `reading`
 * (`evaluate` and `judge`) with no module-level installer.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Node, Path, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { evalNode, judgeNode, residualizeNode, rows, settleNode, wrap } from '@doeixd/metakit/build'
import { countOfWritten } from '../src/abstract/lists.js'

const Item = Schema.Struct({ ok: Schema.Boolean })
const Env = Schema.Struct({ items: Schema.Array(Item) })
const $ = Path.from(Env)

describe('Rows carries its reading (decision 30)', () => {
  it('evaluates, judges, settles, and residualizes a hand-built Rows node with no prior call', () => {
    const listPath = Node.Path({ segments: ['items'], ast: Option.some(Env.fields.items.ast) })
    const eachOk = Node.Path({ segments: [Node.EACH, 'ok'], ast: Option.some(Item.fields.ok.ast) })

    const countNode = rows({
      fold: 'count',
      over: Node.RowsOver.List({ list: listPath }),
      where: Option.some(eachOk),
      value: Option.none(),
      set: [],
    })
    const anyNode = rows({
      fold: 'any',
      over: Node.RowsOver.List({ list: listPath }),
      where: Option.some(eachOk),
      value: Option.none(),
      set: [],
    })

    const env = { items: [{ ok: true }, { ok: false }, { ok: true }] }
    expect(evalNode(countNode, env)).toBe(2)
    expect(settleNode(countNode, env)).toEqual({ _tag: 'Known', value: 2 })
    expect(Verdict.isTrue(judgeNode(anyNode, env))).toBe(true)
    expect(Verdict.isFalse(judgeNode(anyNode, { items: [{ ok: false }] }))).toBe(true)
    expect(Verdict.isUnknown(judgeNode(anyNode, {}))).toBe(true)
    expect(residualizeNode(countNode, env)).toEqual(Node.Lit({ value: 2 }))
    expect(Node.$is('Rows')(residualizeNode(countNode, {}))).toBe(true)
  })

  it('judgeNode from /build judges an Arr.any node directly without Expr.judge or Transition.can', () => {
    const anyOk = Arr.any($.items, item => item.ok)
    expect(Verdict.isTrue(judgeNode(anyOk.node, { items: [{ ok: false }, { ok: true }] }))).toBe(
      true,
    )
    expect(Verdict.isFalse(judgeNode(anyOk.node, { items: [{ ok: false }] }))).toBe(true)
    expect(Verdict.isUnknown(judgeNode(anyOk.node, {}))).toBe(true)
  })

  it('dispatches evalNode, judgeNode, and residualizeNode through rows.reading and preserves it across derived nodes', () => {
    const customReading: Node.RowsReading = {
      evaluate: () => 'custom-eval',
      judge: (_rows, _env, reader) => reader.value(true),
    }
    const custom = Node.Rows({
      fold: 'any',
      over: Node.RowsOver.List({ list: Node.Lit({ value: [] }) }),
      where: Option.some(Node.Lit({ value: false })),
      value: Option.none(),
      set: [],
      reading: customReading,
    })

    expect(evalNode(custom, {})).toBe('custom-eval')
    expect(Verdict.isTrue(judgeNode(custom, {}))).toBe(true)
    expect(residualizeNode(custom, {})).toEqual(Node.Lit({ value: true }))

    const mapped = Node.mapRows(
      custom,
      node => node,
      node => node,
    )
    expect(mapped.reading).toBe(customReading)
    expect(evalNode(mapped, {})).toBe('custom-eval')
    expect(Verdict.isTrue(judgeNode(mapped, {}))).toBe(true)
    expect(residualizeNode(mapped, {})).toEqual(Node.Lit({ value: true }))

    const keep = Node.Rows({
      fold: 'keep',
      over: Node.RowsOver.List({ list: Node.Lit({ value: [] }) }),
      where: Option.some(Node.Lit({ value: true })),
      value: Option.none(),
      set: [],
      reading: customReading,
    })
    const derived = countOfWritten(keep)
    expect(Node.$is('Rows')(derived)).toBe(true)
    if (Node.$is('Rows')(derived)) {
      expect(derived.reading).toBe(customReading)
    }
  })

  it('omits reading from wire artifacts, keeps fold fingerprints unchanged, and rebuilds reading on decode', async () => {
    const live = rows({
      fold: 'any',
      over: Node.RowsOver.List({ list: Node.Path({ segments: ['rows'], ast: Option.none() }) }),
      where: Option.some(Node.Path({ segments: ['item', 'selected'], ast: Option.none() })),
      value: Option.none(),
      set: [],
      each: 'item',
    })
    const expr = wrap<{ readonly rows: ReadonlyArray<{ readonly selected: boolean }> }, boolean>(
      live,
    )

    const encoded = await Effect.runPromise(Artifact.encodeExpr(expr))
    expect('reading' in encoded.node).toBe(false)

    // Exact golden SHA-256 of the same rule from `artifact-canonical.test.ts` before decision 30.
    const fp = await Effect.runPromise(Artifact.fingerprint(expr))
    expect(fp).toBe('sha256:f8c93baff4e8929ead96ea620a42ad4533262399ce6f63b78fcf5363d1f87820')

    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(encoded, {
        env: { rows: Schema.Array(Schema.Struct({ selected: Schema.Boolean })) },
        result: Schema.Boolean,
      }),
    )
    expect(evalNode(decoded.node, { rows: [{ selected: false }, { selected: true }] })).toBe(true)
    expect(evalNode(decoded.node, { rows: [{ selected: false }] })).toBe(false)
    expect(Verdict.isTrue(judgeNode(decoded.node, { rows: [{ selected: true }] }))).toBe(true)
    expect(Verdict.isUnknown(judgeNode(decoded.node, {}))).toBe(true)
  })
})
