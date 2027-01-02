/**
 * A keyed list takes its greatest length from an ordinary Schema length check
 * on the declaration (`Arr.keyed(Row, key).check(Schema.isMaxLength(n))`), as
 * an array does. The declaration keeps the check through decoding into a
 * `Keyed`, every reader of the list reads it, and the prover decides a write
 * that can grow the list past it: refuted with a witness the step replays, or
 * proved where the keys' own domain keeps the list within it.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Num, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Path from '@doeixd/metakit/path'
import * as Prove from '@doeixd/metakit/prove'
import { shapeOf } from '../src/prove/shape.js'
import { refusedInvalid } from './support/refusedInvalid.js'

// Four keys, so that a bound of four or more cannot be passed by rows that hold one key each.
const Sku = Schema.Literals(['A', 'B', 'C', 'D'])
const Item = Schema.Struct({ sku: Sku, qty: Schema.Int })
const bounded = (max: number) => Arr.keyed(Item, each => each.sku).check(Schema.isMaxLength(max))

const makeState = (max: number) => Schema.Struct({ items: bounded(max) })

const rows = (...skus: ReadonlyArray<typeof Sku.Type>) => skus.map(sku => ({ sku, qty: 1 }))

describe('the length bound a keyed list keeps', () => {
  it('a plain list grows by one even when the value was already present', async () => {
    const Plain = Schema.Struct({ xs: Schema.Array(Schema.Int).check(Schema.isMaxLength(2)) })
    const { xs } = Path.from(Plain)
    const appended = Expr.fromNode<typeof Plain.Type, ReadonlyArray<number>>(
      Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(xs), Node.Lit({ value: 1 })] }),
    )
    const length = Arr.count(appended)
    expect(Expr.evaluate(length, { xs: [1] })).toBe(2)
    const proof = await Effect.runPromise(
      Prove.invariant(Plain, Eq.is(length, Num.add(Arr.count(xs), 1))),
    )
    expect(proof).toMatchObject({ _tag: 'True' })
  })
  it('refuses a list past it as it decodes, and takes one within it', () => {
    const Items = bounded(2)
    const decode = Schema.decodeUnknownOption(Items)
    expect(Option.isSome(decode(rows('A', 'B')))).toBe(true)
    expect(Option.isNone(decode(rows('A', 'B', 'C')))).toBe(true)
    const held = Schema.decodeUnknownSync(Items)(rows('A', 'B'))
    expect(Keyed.toArray(held)).toEqual(rows('A', 'B'))
    expect(Schema.encodeSync(Items)(held)).toEqual(rows('A', 'B'))
  })

  it('refuses a Keyed past it on the type side', () => {
    const Items = bounded(1)
    expect(Schema.is(Items)(Keyed.make(Items, rows('A')))).toBe(true)
    expect(Schema.is(Items)(Keyed.make(Items, rows('A', 'B')))).toBe(false)
  })

  // One Schema per bound: the prover compares the Schemas it reads by identity.
  const states = new Map<number, ReturnType<typeof makeState>>()
  const State = (max: number) => {
    const known = states.get(max) ?? makeState(max)
    states.set(max, known)
    return known
  }

  it.each([
    ['one check', bounded(3), 3],
    ['two checks, the tighter', bounded(5).check(Schema.isMaxLength(2)), 2],
  ])('is read by the solver as the positions of the list: %s', (_name, Items, max) => {
    const shape = shapeOf([[['state'], Schema.Struct({ items: Items })]])
    const list = shape.paths.get('state.items')
    expect(list?.positions?.max).toBe(max)
    expect(list?.held).toBeDefined()
  })

  it('is read by a reader of the list through the declaration', () => {
    const Items = bounded(3)
    const keyed = Path.keyedListOf(Items.ast)
    expect(Option.isSome(keyed)).toBe(true)
    expect(Option.exists(keyed, ({ list }) => (list.checks?.length ?? 0) >= 2)).toBe(true)
  })

  it('leaves a keyed list with no length check with no positions', () => {
    const shape = shapeOf([
      [['state'], Schema.Struct({ items: Arr.keyed(Item, each => each.sku) })],
    ])
    expect(shape.paths.get('state.items')?.positions).toBeUndefined()
  })

  const appendTo = (max: number) =>
    Transition.make({
      state: State(max),
      input: Item,
      apply: ({ state, input }) => [Transition.append(state.items, input)],
    })

  const prove = (max: number) =>
    Effect.runPromise(Prove.transition(State(max), appendTo(max), { timeoutMs: 20_000 }))

  it('refutes an append that can pass the bound, with a witness the step replays', async () => {
    const verdict = await prove(2)
    expect(verdict._tag).toBe('False')
    if (verdict._tag !== 'False') return
    const witness = Option.getOrThrow(verdict.witness)
    const before = { items: witness['state.items'] }
    const input = { sku: witness['input.sku'], qty: witness['input.qty'] }
    // The witness is a state the Schema takes, whose step is taken and leaves one it refuses.
    expect(Schema.is(State(2))(before)).toBe(true)
    const stepped = Transition.run(appendTo(2), before as never, input as never)
    expect(refusedInvalid(stepped)).toBe(true)
  }, 60_000)

  // Four rows hold every key, and the step refuses an append of a key a row holds, so no state
  // the step leaves passes four: the solver is told the refusal, not left to pick that key.
  it.each([4, 5])(
    'proves an append where the keys keep the list within a bound of %i',
    async max => {
      expect((await prove(max))._tag).toBe('True')
    },
    60_000,
  )

  it('proves an append to a keyed list that has no bound', async () => {
    const Open = Schema.Struct({ items: Arr.keyed(Item, each => each.sku) })
    const append = Transition.make({
      state: Open,
      input: Item,
      apply: ({ state, input }) => [Transition.append(state.items, input)],
    })
    expect(
      (await Effect.runPromise(Prove.transition(Open, append, { timeoutMs: 20_000 })))._tag,
    ).toBe('True')
  }, 60_000)
})
