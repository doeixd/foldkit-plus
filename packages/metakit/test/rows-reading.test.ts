/**
 * Decision 30 / W3 steps B3(a) and B5: a `Rows` node holds its fold as a
 * descriptor (`Node.Fold`), its id and its reading, as a `Call` holds its
 * `Op`, with no module-level installer.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { anyFold, Arr, countFold, keepFold, Node, Path, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import {
  describedPath,
  evalNode,
  judgeNode,
  residualizeNode,
  settleNode,
  wrap,
} from '@doeixd/metakit/build'
import { countOfWritten } from '../src/abstract/lists.js'
import { kernelFold } from '../src/foldMade.js'
import { folds } from '../src/ops/folds.js'

const Item = Schema.Struct({ ok: Schema.Boolean })
const Env = Schema.Struct({ items: Schema.Array(Item) })
const $ = Path.from(Env)

describe('Rows holds its fold (decision 30)', () => {
  it('evaluates, judges, settles, and residualizes a hand-built Rows node with no prior call', () => {
    const listPath = describedPath({ segments: ['items'], ast: Option.some(Env.fields.items.ast) })
    const binder = Node.binder()
    const eachOk = describedPath({
      segments: ['ok'],
      ast: Option.some(Item.fields.ok.ast),
      bound: binder,
    })
    const over = Node.RowsOver.List({ list: listPath })
    const countNode = Node.Rows({
      fold: countFold,
      over,
      where: Option.some(eachOk),
      value: Option.none(),
      set: [],
      binder,
    })
    const anyNode = Node.Rows({ ...countNode, fold: anyFold })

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
    expect(
      Verdict.isTrue(judgeNode(Path.nodeOf(anyOk), { items: [{ ok: false }, { ok: true }] })),
    ).toBe(true)
    expect(Verdict.isFalse(judgeNode(Path.nodeOf(anyOk), { items: [{ ok: false }] }))).toBe(true)
    expect(Verdict.isUnknown(judgeNode(Path.nodeOf(anyOk), {}))).toBe(true)
  })

  it('every fold in the table is filed under its own id', () => {
    for (const [id, fold] of Object.entries(folds)) expect(fold.id).toBe(id)
  })

  it('dispatches evalNode, judgeNode, and residualizeNode through rows.fold and keeps it across mapRows', () => {
    // Recorded as the kernel's, as its own constructors do: a fold made elsewhere is refused.
    const custom: Node.Fold = kernelFold({
      id: 'any',
      givesNull: 'ifRows',
      evaluate: () => 'custom-eval',
      judge: (_rows, _env, reader) => reader.value(true),
    })
    const node = Node.Rows({
      fold: custom,
      over: Node.RowsOver.List({ list: Node.Lit({ value: [] }) }),
      where: Option.some(Node.Lit({ value: false })),
      value: Option.none(),
      set: [],
      binder: Node.binder(),
    })

    expect(evalNode(node, {})).toBe('custom-eval')
    expect(Verdict.isTrue(judgeNode(node, {}))).toBe(true)
    expect(residualizeNode(node, {})).toEqual(Node.Lit({ value: true }))

    const mapped = Node.mapRows(
      node,
      each => each,
      each => each,
    )
    expect(mapped.fold).toBe(custom)
    expect(evalNode(mapped, {})).toBe('custom-eval')
  })

  it('reads the count of a kept list as a count fold over its test', () => {
    const binder = Node.binder()
    const keep = Node.Rows({
      fold: keepFold,
      over: Node.RowsOver.List({ list: Node.Path({ segments: ['items'], ast: Option.none() }) }),
      where: Option.some(Node.Path({ segments: ['ok'], ast: Option.none(), bound: binder })),
      value: Option.none(),
      set: [],
      binder,
    })
    const derived = countOfWritten(keep)
    expect(Node.$is('Rows')(derived) && derived.fold).toBe(countFold)
    expect(evalNode(derived, { items: [{ ok: true }, { ok: false }, { ok: true }] })).toBe(2)
  })

  it('writes the fold as its id, with key and hash unchanged, and decodes it to the same descriptor', async () => {
    const binder = Node.binder()
    const live = Node.Rows({
      fold: anyFold,
      over: Node.RowsOver.List({ list: Node.Path({ segments: ['rows'], ast: Option.none() }) }),
      where: Option.some(Node.Path({ segments: ['selected'], ast: Option.none(), bound: binder })),
      value: Option.none(),
      set: [],
      binder,
    })
    const expr = wrap<{ readonly rows: ReadonlyArray<{ readonly selected: boolean }> }, boolean>(
      live,
    )

    const encoded = await Effect.runPromise(Artifact.encodeExpr(expr))
    expect(encoded.nodes.at(-1)).toMatchObject({ _tag: 'Rows', fold: 'any' })

    // The golden SHA-256 of the same rule in `artifact-canonical.test.ts`.
    const fp = await Effect.runPromise(Artifact.fingerprint(expr))
    expect(fp).toBe('sha256:84781e297391fac7a46ff9f63867e59eeef5cb5fcddaa4b30916689bf71382da')

    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(encoded, {
        env: { rows: Schema.Array(Schema.Struct({ selected: Schema.Boolean })) },
        result: Schema.Boolean,
        allowUntypedReads: true,
      }),
    )
    const restored = Path.nodeOf(decoded)
    expect(Node.$is('Rows')(restored) && restored.fold).toBe(anyFold)
    expect(Node.key(restored)).toBe(Node.key(live))
    expect(Node.key(live)).toMatch(/^rows\.any\(/)
    expect(evalNode(restored, { rows: [{ selected: false }, { selected: true }] })).toBe(true)
    expect(evalNode(restored, { rows: [{ selected: false }] })).toBe(false)
    // A path written with no Schema is decoded with none, so judging it answers as the original does.
    const selected = { rows: [{ selected: true }] }
    expect(judgeNode(restored, selected)).toEqual(judgeNode(live, selected))
    expect(Verdict.isUnknown(judgeNode(restored, {}))).toBe(true)
  })
})
