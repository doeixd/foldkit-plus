/**
 * #756: `Machine.each`'s two folds carry the kernel names `any` and `patch`
 * with readings of their own (a guard asked of the addressed row alone, which
 * refuses two rows under one key; a patch that runs the row's write checks
 * and hold plans). A reader that names a fold by its id alone would give such
 * a term the kernel fold's node key and hash, and a codec round trip would
 * hand back the kernel fold, which reads differently. So the node key names
 * each such fold by its identity, as it names an `Opaque` node's function,
 * and the codec refuses it as it refuses an `Opaque` node: a `Machine.each`
 * term has no portable artifact and no hash.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { anyFold, Arr, Node, Path, patchFold, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { evalNode, toNode, wrap } from '@doeixd/metakit/build'
import { ownFold } from '../src/foldMade.js'
import * as Machine from '@doeixd/metakit/machine'

// A declared set in the row makes the lifted patch hold it, so the patch is `Machine.each`'s own.
const Item = Schema.Struct({ sku: Schema.String, n: Schema.Int, tags: Sets.of(Schema.String) })
const List = Schema.Struct({ items: Arr.keyed(Item, item => item.sku) })
const Bump = Transition.make({
  state: Item,
  input: Schema.Struct({ by: Schema.Int, tags: Schema.Array(Schema.String) }),
  apply: ({ state, input }) => [
    Transition.set(state.n, input.by),
    Transition.set(state.tags, input.tags),
  ],
})
const each = () =>
  Machine.each(Path.from(List).items, Machine.make({ state: Item, transitions: { Bump } }))
    .transitions.Bump
const lifted = each()

const rowsOf = (node: Node.Node): Node.Rows => {
  if (!Node.$is('Rows')(node)) throw new Error('not a Rows node')
  return node
}
const guard = rowsOf(toNode(lifted.when))
const patch = rowsOf(toNode(lifted.writes[0]!.value))

// Two rows under one key, held as a plain array: the guard refuses, the kernel `any` passes.
const twice = {
  state: {
    items: [
      { sku: 'a', n: 0, tags: [] },
      { sku: 'a', n: 0, tags: [] },
    ],
  },
  input: { sku: 'a', by: 1, tags: [] },
  supplied: {},
}

describe('Machine.each folds are not the kernel folds of their names (#756)', () => {
  it('reads differently from the kernel fold of its name', () => {
    expect(patch.fold).not.toBe(patchFold)
    const answer = evalNode(guard, twice)
    expect(Node.isRefusal(answer) && answer.reason).toBe('duplicate-key')
    expect(evalNode(Node.Rows({ ...guard, fold: anyFold }), twice)).toBe(true)
  })

  it('has a node key of its own, apart from the kernel fold and from another Machine.each fold', () => {
    expect(Node.key(guard)).not.toBe(Node.key(Node.Rows({ ...guard, fold: anyFold })))
    expect(Node.key(patch)).not.toBe(Node.key(Node.Rows({ ...patch, fold: patchFold })))
    const again = rowsOf(toNode(each().when))
    expect(Node.key(again)).not.toBe(Node.key(guard))
    // The key is read off the fold itself, so a node rebuilt around the same fold keeps it.
    expect(Node.key(Node.Rows({ ...guard }))).toBe(Node.key(guard))
  })

  it('has no artifact and no hash, so no round trip hands back the kernel fold', async () => {
    for (const node of [guard, patch]) {
      const expr = wrap<typeof List.Type, unknown>(node)
      const encoded = await Effect.runPromise(Effect.flip(Artifact.encodeExpr(expr)))
      expect(encoded).toMatchObject({
        _tag: 'UnsupportedNodeError',
        nodeTag: 'Opaque',
        detail: expect.stringMatching(/Machine\.each reads by a function of its own/),
      })
      const hashed = await Effect.runPromise(Effect.flip(Artifact.fingerprint(expr)))
      expect(hashed).toMatchObject({ _tag: 'Unhashable', reason: 'opaque' })
    }
    const hashes = await Effect.runPromise(Effect.flip(Artifact.transitionHashes(lifted)))
    expect(hashes).toMatchObject({ _tag: 'Unhashable', reason: 'opaque' })
  })

  it('is recorded once: a recorded fold is not recorded again, and a copy of it is not recorded', () => {
    expect(() => ownFold('again', anyFold)).toThrow('a fold has one reading')
    expect(() => ownFold('again', guard.fold)).toThrow('a fold has one reading')
    expect(Node.ownerOf(guard.fold)).toEqual(Option.some('Machine.each'))
    expect(Node.ownerOf(anyFold)).toEqual(Option.none())
    expect(Node.ownerOf({ ...guard.fold })).toEqual(Option.none())
    expect(() => Node.Rows({ ...guard, fold: { ...guard.fold } })).toThrow(
      'this copy of MetaKit did not make',
    )
    // A fold that inherits from a kernel fold with a reading of its own is not the kernel's.
    const inherited: Node.Fold = Object.create(anyFold, { evaluate: { value: () => true } })
    expect(() => Node.Rows({ ...guard, fold: inherited })).toThrow(
      'this copy of MetaKit did not make',
    )
  })
})
