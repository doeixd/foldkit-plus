/**
 * #746 (K39): the folds a `Rows` node may hold are the ones the kernel
 * built. A fold outside the kernel's ten names, put in by a cast, or one that
 * carries a kernel name with a reading of its own (a spread of a kernel fold),
 * is refused at definition (the `Rows` constructor). A node forged around the
 * constructor is no node: no term is made of it, so none has an artifact, a
 * hash or SQL, and what reads a node (evaluation, partial evaluation,
 * judgement and the key) refuses it. None of them runs the fold's own reading. A forged reading
 * under a kernel name would otherwise share the kernel fold's key and hash
 * while evaluating differently.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { anyFold, Arr, Node, Path, Verdict } from '@doeixd/metakit'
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
import { folds } from '../src/ops/folds.js'

const Item = Schema.Struct({ ok: Schema.Boolean })
const Owner = Schema.Struct({ id: Schema.String })
const Line = Schema.Struct({ id: Schema.String, owner: Schema.String, open: Schema.Boolean })
const Env = Schema.Struct({ items: Schema.Array(Item), row: Owner })
const $ = Path.forEnv({ items: Schema.Array(Item), row: Owner })
const Lines = Relation.make('Line.owner', Line)

let ran = 0
const reading = {
  givesNull: 'ifRows' as const,
  evaluate: () => {
    ran++
    return true
  },
  judge: () => {
    ran++
    throw new Error('the fold judged itself')
  },
}
// A fold of one's own with an id the kernel does not have: `Fold.id` is closed in the types, so a cast names it.
const mapFold = { id: 'map' as never, ...reading } as Node.Fold
// A kernel id with another reading: `any` over no element is true here, false in the kernel.
const ownAny: Node.Fold = { ...anyFold, ...reading }

const forged = (node: Node.Node, fold: Node.Fold): Node.Rows => {
  if (!Node.$is('Rows')(node)) throw new Error('not a Rows node')
  // cast: the type refuses a copy of a node, which is what is forged here.
  return { ...node, fold } as unknown as Node.Rows
}

/** What a reader says of a node no constructor gave. */
const forgedSays = /^a node this copy of MetaKit did not make/

const cases = [
  {
    name: 'a fold outside the kernel',
    fold: mapFold,
    id: 'map',
    says: /"map" this copy of MetaKit did not make/,
  },
  {
    name: 'a kernel name with a reading of its own',
    fold: ownAny,
    id: 'any',
    says: /"any" this copy of MetaKit did not make/,
  },
] as const

describe.each(cases)('$name (#746)', ({ fold, id, says }) => {
  const overList = forged(toNode(Arr.any($.items, each => each.ok)), fold)
  const overRelated = forged(toNode(Relation.any($.row, Lines, each => each.open)), fold)

  // Not thrown here: where a mutant accepts the fold, the tests below fail, not the collection.
  const detail = Node.unknownFold(overList.fold)?.detail ?? 'the fold was accepted'

  it('is refused where a Rows node is defined, naming the fold', () => {
    const parts = {
      over: overList.over,
      where: overList.where,
      value: overList.value,
      set: overList.set,
      binder: overList.binder,
    }
    expect(detail).toMatch(says)
    expect(() => Node.Rows({ fold, ...parts })).toThrow(says)
    expect(() => Arr.rowsOver(fold, Node.Lit({ value: [] }), { binder: parts.binder })).toThrow(
      says,
    )
    expect(() =>
      Node.mapRows(
        overList,
        each => each,
        each => each,
      ),
    ).toThrow('a node this copy of MetaKit did not make')
  })

  it('is refused by evaluation, with a refusal', () => {
    ran = 0
    for (const env of [{ items: [] }, { items: [{ ok: true }] }]) {
      const result = evalNode(overList, env)
      expect(Node.isRefusal(result) && result.reason).toBe('unsupported')
      expect(Node.isRefusal(result) && result.detail).toMatch(forgedSays)
    }
    expect(ran).toBe(0)
  })

  it('is refused by judgement and by partial evaluation, whatever the environment holds', () => {
    ran = 0
    for (const env of [{}, { items: [] }, { items: [{ ok: true }] }]) {
      const settled = settleNode(overList, env)
      expect(Settled.$is('Known')(settled) && refusalDetail(settled.value)).toMatch(forgedSays)
      const verdict = judgeNode(overList, env)
      expect(Verdict.isFalse(verdict)).toBe(true)
      expect(
        Verdict.isFalse(verdict) && refusalDetail(Option.getOrUndefined(verdict.witness)),
      ).toMatch(forgedSays)
      const residual = residualizeNode(overList, env)
      expect(Node.$is('Lit')(residual) && refusalDetail(residual.value)).toMatch(forgedSays)
    }
    expect(ran).toBe(0)
  })

  it('is in no term, so it has no artifact, hash or SQL, and it has no node key', () => {
    for (const node of [overList, overRelated]) {
      expect(() => wrap<typeof Env.Type, boolean>(node)).toThrow(
        'a node this copy of MetaKit did not make',
      )
      expect(() => Node.key(node)).toThrow('a node this copy of MetaKit did not make')
    }
    expect(ran).toBe(0)
  })
})

describe('the kernel folds (#746)', () => {
  const overList = toNode(Arr.any($.items, each => each.ok))
  if (!Node.$is('Rows')(overList)) throw new Error('not a Rows node')

  it('are accepted, each under its own id, and so is a node decoded from the wire', async () => {
    expect(Object.keys(folds).sort()).toEqual([...Node.rowsFolds].sort())
    for (const id of Node.rowsFolds) {
      const node = Node.Rows({ ...overList, fold: folds[id] })
      expect(Node.unknownFold(node.fold)).toBeUndefined()
    }
    const expr = wrap<typeof Env.Type, boolean>(overList)
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(await Effect.runPromise(Artifact.encodeExpr(expr)), {
        env: { items: Schema.Array(Item), row: Owner },
        result: Schema.Boolean,
      }),
    )
    const node = toNode(decoded)
    expect(Node.$is('Rows')(node) && Node.unknownFold(node.fold) === undefined).toBe(true)
    expect(evalNode(node, { items: [] })).toBe(false)
  })

  it('are not an artifact on the wire under a name of their own', async () => {
    const encoded = await Effect.runPromise(
      Artifact.encodeExpr(wrap<typeof Env.Type, boolean>(overList)),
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
