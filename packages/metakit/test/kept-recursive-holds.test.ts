/**
 * #976: a value read plain and written where a recursive Schema declares held forms is held at
 * every level by a step's write and a kept map; a compiled write refuses it by name.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Kept from '@doeixd/metakit/kept'

const Item = Schema.Struct({ id: Schema.Int, o: Schema.Option(Schema.Int) })
const Items = Arr.keyed(Item, item => item.id)
interface Tree {
  readonly o: Option.Option<number>
  readonly tags: ReadonlySet<number>
  readonly items: typeof Items.Type
  readonly may?: Option.Option<number>
  readonly next?: Tree
}
const Tree: Schema.Codec<Tree, unknown> = Schema.Struct({
  o: Schema.Option(Schema.Int),
  tags: Sets.of(Schema.Int),
  items: Items,
  may: Schema.optionalKey(Schema.Option(Schema.Int)),
  next: Schema.optionalKey(Schema.suspend((): Schema.Codec<Tree, unknown> => Tree)),
})

interface Plain {
  readonly o: number | null
  readonly tags: ReadonlyArray<number>
  readonly items: ReadonlyArray<{ readonly id: number; readonly o: number | null }>
  readonly may?: number | null
  readonly next?: Plain
}
// Three levels written out: the compiler has no plain check for a recursive input.
const fields = {
  o: Schema.NullOr(Schema.Int),
  tags: Schema.Array(Schema.Int),
  items: Schema.Array(Schema.Struct({ id: Schema.Int, o: Schema.NullOr(Schema.Int) })),
  may: Schema.optionalKey(Schema.NullOr(Schema.Int)),
}
const Plain = Schema.Struct({
  ...fields,
  next: Schema.optionalKey(
    Schema.Struct({ ...fields, next: Schema.optionalKey(Schema.Struct(fields)) }),
  ),
})

const level = (n: number, next?: Plain): Plain => ({
  o: n === 2 ? null : n,
  tags: [n],
  items: [{ id: n, o: n === 2 ? null : n }],
  may: n === 2 ? null : n,
  ...(next === undefined ? {} : { next }),
})
const given = level(0, level(1, level(2)))

const State = Schema.Struct({ tree: Tree })
const start = {
  tree: { o: Option.none(), tags: new Set<number>(), items: Schema.decodeSync(Items)([]) },
}
const write = Transition.make({
  state: State,
  input: Schema.Struct({ tree: Plain }),
  apply: ({ state, input }) => [Transition.set(state.tree, input.tree)],
})

const heldAtEveryLevel = (tree: unknown) => {
  expect(Schema.is(Tree)(tree)).toBe(true)
  if (!Schema.is(Tree)(tree)) return
  const last = tree.next?.next
  expect(last?.o).toStrictEqual(Option.none())
  expect(last?.may).toStrictEqual(Option.none())
  expect(last?.tags).toStrictEqual(new Set([2]))
  expect(last?.items.toArray()).toStrictEqual([{ id: 2, o: Option.none() }])
}

describe('a recursive Schema, three levels', () => {
  it("is held by a step's write", () => {
    const out = Transition.step(write, start, { tree: given })
    if (Result.isFailure(out)) throw new Error(String(out.failure))
    heldAtEveryLevel(out.success.state.tree)
  })

  it('is refused by name by the compiler, which lowers no recursive plan', () => {
    expect(() => Compile.transition(write)).toThrow('the write to tree')
  })

  it('is held by a kept map', () => {
    const Source = Schema.Struct({ tree: Plain })
    const out = Kept.evaluatePipeline(
      Kept.pipe(
        Schema.Array(Source),
        Kept.map(Source, row => row.tree),
        Kept.filter(Tree, () => true),
      ),
      [['a', { tree: given }]],
    )
    if (out._tag !== 'Value') throw new Error('expected a held row')
    heldAtEveryLevel(out.value[0])
  })
})
