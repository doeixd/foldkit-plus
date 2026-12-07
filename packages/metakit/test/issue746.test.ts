/**
 * #746 (K39): the folds a `Rows` node may hold are the kernel's ten. A fold
 * outside them, put in by a cast, is refused at definition (the `Rows`
 * constructor) and, where a node was forged around the constructor, by every
 * reader with the one answer `Node.unknownFold` gives: evaluation, partial
 * evaluation and judgement, the artifact (and so its hash), the node key and
 * SQL. None of them runs the fold's own reading.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, countFold, Node, Path, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import {
  evalNode,
  judgeNode,
  residualizeNode,
  Settled,
  settleNode,
  toNode,
  wrap,
} from '@doeixd/metakit/build'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { folds } from '../src/ops/folds.js'

const Item = Schema.Struct({ ok: Schema.Boolean })
const Owner = Schema.Struct({ id: Schema.String })
const Line = Schema.Struct({ id: Schema.String, owner: Schema.String, open: Schema.Boolean })
const Env = Schema.Struct({ items: Schema.Array(Item), row: Owner })
const $ = Path.forEnv({ items: Schema.Array(Item), row: Owner })
const Lines = Relation.make('Line.owner', Line)

let ran = 0
// A fold of one's own with an id the kernel does not have: `Fold.id` is closed in the types, so a cast names it.
const mapFold = {
  id: 'map' as never,
  evaluate: () => {
    ran++
    return 'saw the elements'
  },
  judge: () => {
    ran++
    throw new Error('the fold judged itself')
  },
} as Node.Fold

const forged = (node: Node.Node): Node.Rows => {
  if (!Node.$is('Rows')(node)) throw new Error('not a Rows node')
  return { ...node, fold: mapFold }
}

const overList = forged(toNode(Arr.any($.items, each => each.ok)))
const overRelated = forged(toNode(Relation.any($.row, Lines, each => each.open)))

// Not thrown here: where a mutant accepts the fold, the tests below fail, not the collection.
const detail = Option.match(Node.unknownFold(overList), {
  onNone: () => 'the fold was accepted',
  onSome: refusal => refusal.detail,
})

describe('a fold outside the kernel (#746)', () => {
  it('is refused where a Rows node is defined, naming the fold and the ones there are', () => {
    const parts = {
      over: overList.over,
      where: overList.where,
      value: overList.value,
      set: overList.set,
      binder: overList.binder,
    }
    expect(() => Node.Rows({ fold: mapFold, ...parts })).toThrow(/"map" is not one of the kernel's/)
    expect(() => Node.Rows({ fold: mapFold, ...parts })).toThrow(/any, every, count/)
    expect(() => Arr.rowsOver(mapFold, Node.Lit({ value: [] }), { binder: parts.binder })).toThrow(
      /"map"/,
    )
    expect(() =>
      Node.mapRows(
        overList,
        each => each,
        each => each,
      ),
    ).toThrow(/"map"/)
  })

  it('is accepted for each of the kernel ids, and with a reading of its own', () => {
    expect(Object.keys(folds).sort()).toEqual([...Node.rowsFolds].sort())
    for (const id of Node.rowsFolds) {
      const node = Node.Rows({ ...overList, fold: folds[id] })
      expect(Option.isNone(Node.unknownFold(node))).toBe(true)
    }
    const own: Node.Fold = { ...countFold, evaluate: () => 7 }
    const node = Node.Rows({ ...overList, fold: own })
    expect(evalNode(node, { items: [] })).toBe(7)
    expect(Option.isNone(Node.unknownFold(node))).toBe(true)
  })

  it('is refused by evaluation, with a refusal that names it', () => {
    ran = 0
    const result = evalNode(overList, { items: [{ ok: true }] })
    expect(Node.isRefusal(result) && result.reason).toBe('unsupported')
    expect(Node.isRefusal(result) && result.at).toBe('rows.map')
    expect(Node.isRefusal(result) && result.detail).toBe(detail)
    expect(ran).toBe(0)
  })

  it('is refused by judgement and by partial evaluation, whatever the environment holds', () => {
    ran = 0
    for (const env of [{}, { items: [{ ok: true }] }]) {
      const settled = settleNode(overList, env)
      expect(Settled.$is('Known')(settled) && refusalDetail(settled.value)).toBe(detail)
      const verdict = judgeNode(overList, env)
      expect(Verdict.isFalse(verdict)).toBe(true)
      expect(
        Verdict.isFalse(verdict) && refusalDetail(Option.getOrUndefined(verdict.witness)),
      ).toBe(detail)
      const residual = residualizeNode(overList, env)
      expect(Node.$is('Lit')(residual) && refusalDetail(residual.value)).toBe(detail)
    }
    expect(ran).toBe(0)
  })

  it('has no artifact and so no hash, and no node key', async () => {
    const expr = wrap<typeof Env.Type, boolean>(overList)
    const failures = [
      await Effect.runPromise(Effect.flip(Artifact.encodeExpr(expr))),
      await Effect.runPromise(Effect.flip(Artifact.fingerprint(expr))),
    ]
    for (const failure of failures) {
      expect(failure).toMatchObject({ _tag: 'UnsupportedNodeError', nodeTag: 'Rows', detail })
    }
    expect(() => Node.key(overList)).toThrow(detail)
  })

  it('is refused by SQL, with the same reason', () => {
    const lowered = Sql.toValue(wrap<typeof Env.Type, boolean>(overRelated), {
      dialect: 'sqlite',
      rowPrefix: Path.root(),
    })
    expect(Result.isFailure(lowered) && lowered.failure.reason).toBe(detail)
    const overAList = Sql.toValue(wrap<typeof Env.Type, boolean>(overList), {
      dialect: 'sqlite',
      rowPrefix: Path.root(),
    })
    expect(Result.isFailure(overAList) && overAList.failure.reason).toBe(detail)
    expect(ran).toBe(0)
  })

  it('is not an artifact on the wire either', async () => {
    const encoded = await Effect.runPromise(
      Artifact.encodeExpr(
        wrap<typeof Env.Type, boolean>(toNode(Arr.any($.items, each => each.ok))),
      ),
    )
    const tampered = {
      ...encoded,
      nodes: encoded.nodes.map(entry =>
        entry._tag === 'Rows' ? { ...entry, fold: 'map' } : entry,
      ),
    }
    const failure = await Effect.runPromise(
      Effect.flip(
        Artifact.decodeExpr(tampered as never, {
          env: { items: Schema.Array(Item), row: Owner },
          result: Schema.Boolean,
        }),
      ),
    )
    expect(failure._tag).toBe('ArtifactDecodeError')
  })
})

const refusalDetail = (value: unknown): string | undefined =>
  Node.isRefusal(value) ? value.detail : undefined
