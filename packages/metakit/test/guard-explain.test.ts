/**
 * A guard explained (`Transition.explain`, `Expr.explain`): the smallest
 * parts of a guard that decide its verdict, each with its value and the
 * places it read, held to the reference evaluator: each part, evaluated in
 * the environment it was read in, gives the value the explanation says.
 * `pnpm mutate packages/metakit/test/guard-explain.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import type { Expression } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { randomOf } from './support/generateTransitions.js'

// --- a cart: rows over a keyed list, and a checkout whose state holds its order --------

const Line = Schema.Struct({
  id: Schema.String,
  qty: Schema.Int,
  stock: Schema.Int,
})
const Add = Transition.make({
  state: Line,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.lt(state.qty, state.stock),
  apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
})
const LineMachine = Machine.make({ state: Line, transitions: { Add } })
const Lines = Arr.keyed(Line, each => each.id)
const Cart = Schema.Struct({ lines: Lines })
const cart = Path.from(Cart)
const rows = Machine.each(cart.lines, LineMachine)
const CartMachine = Machine.make({
  state: Cart,
  start: { lines: Keyed.empty(Lines) },
  transitions: rows.transitions,
})
const atStock = { id: 'b', qty: 2, stock: 2 }
const lines = Keyed.make(Lines, [{ id: 'a', qty: 1, stock: 3 }, atStock])
const full = { lines }

const Checkout = Schema.Struct({
  step: Schema.Union([
    Schema.TaggedStruct('Idle', {}),
    Schema.TaggedStruct('Paying', { orderId: Schema.String }),
    Schema.TaggedStruct('Paid', { receipt: Schema.String }),
  ]),
})
const { phase, from } = Machine.phases(Checkout, state => state.step)
const Settled = from(phase.Paying)
  .input(Schema.Struct({ orderId: Schema.String, receipt: Schema.String }))
  .choose(({ input, variant }) => [
    {
      when: Eq.is(variant.orderId, input.orderId),
      to: phase.Paid,
      with: { receipt: input.receipt },
    },
  ])
const paying = { step: { _tag: 'Paying' as const, orderId: 'o-2' } }

/** The binder of the first fold in `node`: the one a row's part reads. */
const binderIn = (node: Node.Node): Option.Option<Node.Binder> =>
  Node.$match(node, {
    Rows: ({ binder }) => Option.some(binder),
    Call: ({ args }) => Option.firstSomeOf(args.map(binderIn)),
    If: ({ cond, then, otherwise }) => Option.firstSomeOf([cond, then, otherwise].map(binderIn)),
    Match: ({ on }) => binderIn(on),
    Lit: () => Option.none(),
    Path: () => Option.none(),
    Opaque: () => Option.none(),
  })

const key = (field: string, value: unknown): Graph.Segment =>
  Graph.Dynamic.Key({ field, value: Node.Lit({ value }) })

describe('Transition.explain', () => {
  it('names the comparison and both values for Add refused for the row at its stock', () => {
    const refused = Machine.dispatch(CartMachine, full, { _tag: 'Add', input: { id: 'b' } })
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Guard')

    const explained = Transition.explain(CartMachine.transitions.Add, {
      state: full,
      input: { id: 'b' },
    })
    expect(explained.verdict).toEqual(Verdict.False(Option.none()))
    expect(explained.parts).toHaveLength(1)
    const [part] = explained.parts
    expect(Path.nodeOf(part!.term)).toMatchObject({ _tag: 'Call', op: { id: 'ord.lt' } })
    expect(part!.value).toEqual(Option.some(false))
    expect(part!.reads).toEqual([
      { place: ['state', 'lines', key('id', 'b'), 'qty'], value: Option.some(2) },
      { place: ['state', 'lines', key('id', 'b'), 'stock'], value: Option.some(2) },
    ])

    // The reference, in the row the part was read in, gives the same verdict.
    const binder = Option.getOrThrow(binderIn(Path.nodeOf(CartMachine.transitions.Add.when)))
    const inRow = { state: full, input: { id: 'b' }, supplied: {}, [binder.slot]: atStock }
    expect(Expr.evalResult(part!.term, inRow)).toEqual(Result.succeed(false))
  })

  it('names the id comparison for an answer for the wrong order', () => {
    const env = { state: paying, input: { orderId: 'o-1', receipt: 'r' } }
    const refused = Transition.step(Settled, paying, env.input)
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Guard')

    const explained = Transition.explain(Settled, env)
    expect(explained.verdict).toEqual(Verdict.False(Option.none()))
    expect(explained.parts.map(part => Expr.show(part.term))).toEqual([
      '(state.step.orderId == input.orderId)',
    ])
    expect(explained.parts[0]!.reads).toEqual([
      { place: ['state', 'step', 'orderId'], value: Option.some('o-2') },
      { place: ['input', 'orderId'], value: Option.some('o-1') },
    ])
    expect(Expr.evalResult(explained.parts[0]!.term, { ...env, supplied: {} })).toEqual(
      Result.succeed(false),
    )
  })

  it('names the phase test, read alone, where the state is in another phase', () => {
    const explained = Transition.explain(Settled, { state: { step: { _tag: 'Idle' } } })
    expect(explained.verdict).toEqual(Verdict.False(Option.none()))
    expect(explained.parts.map(part => Expr.show(part.term))).toEqual([
      '(state.step._tag == "Paying")',
    ])
    expect(explained.parts[0]!.reads).toEqual([
      { place: ['state', 'step', '_tag'], value: Option.some('Idle') },
    ])
  })

  it('names what is left open, with the values known and those not, where the verdict is Unknown', () => {
    const explained = Transition.explain(Settled, { state: paying })
    expect(Verdict.isUnknown(explained.verdict)).toBe(true)
    expect(explained.parts).toEqual([
      expect.objectContaining({
        value: Option.none(),
        reads: [
          { place: ['state', 'step', 'orderId'], value: Option.some('o-2') },
          { place: ['input', 'orderId'], value: Option.none() },
        ],
      }),
    ])
  })

  it('names the row test whole where no row holds the key', () => {
    const explained = Transition.explain(CartMachine.transitions.Add, {
      state: full,
      input: { id: 'z' },
    })
    expect(explained.verdict).toEqual(Verdict.False(Option.none()))
    expect(explained.parts).toHaveLength(1)
    expect(Path.nodeOf(explained.parts[0]!.term)._tag).toBe('Rows')
  })
})

describe('Expr.explain over a list whose test pins a key', () => {
  const Row = Schema.Struct({ id: Schema.String, qty: Schema.Int, stock: Schema.Int })
  const Held = Schema.Struct({ rows: Schema.Array(Row), id: Schema.String })
  const held = Path.from(Held)
  const addable = Arr.any(held.rows, each =>
    Bool.and(Eq.is(each.id, held.id), Ord.lt(each.qty, each.stock)),
  )

  it('reads the one row the key finds where its answer is the fold’s', () => {
    const at = { rows: [{ id: 'a', qty: 1, stock: 3 }, atStock], id: 'b' }
    expect(Expr.explain(addable, at).parts.map(part => Path.nodeOf(part.term)._tag)).toEqual([
      'Call',
    ])
  })

  it('names the fold whole where another row decides it too', () => {
    // A key holding a NUL refuses its row's key test, and so the fold, which the row at the key alone does not.
    const at = { rows: [{ id: 'a\u0000', qty: 1, stock: 3 }, atStock], id: 'b' }
    const { verdict, parts } = Expr.explain(addable, at)
    expect(Verdict.isFalse(verdict) && Option.isSome(verdict.witness)).toBe(true)
    expect(parts.map(part => Path.nodeOf(part.term)._tag)).toEqual(['Rows'])
    expect(parts[0]!.value.pipe(Option.exists(Node.isRefusal))).toBe(true)
  })
})

// --- connectives ------------------------------------------------------------------------

const Env = Schema.Struct({ a: Schema.Int, b: Schema.Int, t: Schema.String })
const env = Path.from(Env)
type Term = Expression<typeof Env.Type, boolean | null>

describe('Expr.explain through connectives', () => {
  const lowA = Ord.lt(env.a, 1)
  const lowB = Ord.lt(env.b, 1)
  const shown = (expr: Term, at: typeof Env.Type) =>
    Expr.explain(expr, at).parts.map(part => Expr.show(part.term))

  it('gives the false conjuncts of a false conjunction, and every conjunct of a true one', () => {
    expect(shown(Bool.and(lowA, lowB), { a: 5, b: 0, t: '' })).toEqual(['(a < 1)'])
    expect(shown(Bool.and(lowA, lowB), { a: 5, b: 5, t: '' })).toEqual(['(a < 1)', '(b < 1)'])
    expect(shown(Bool.and(lowA, lowB), { a: 0, b: 0, t: '' })).toEqual(['(a < 1)', '(b < 1)'])
  })

  it('gives the true disjuncts of a true disjunction, and every disjunct of a false one', () => {
    expect(shown(Bool.or(lowA, lowB), { a: 5, b: 0, t: '' })).toEqual(['(b < 1)'])
    expect(shown(Bool.or(lowA, lowB), { a: 5, b: 5, t: '' })).toEqual(['(a < 1)', '(b < 1)'])
  })

  it('reads through a negation, and gives the refused part of a refused term', () => {
    expect(shown(Bool.not(Bool.or(lowA, lowB)), { a: 0, b: 5, t: '' })).toEqual(['(a < 1)'])
    const refused = Expr.explain(Bool.and(lowA, Eq.is(env.t, 'x')), { a: 0, b: 0, t: 'a\u0000' })
    expect(Verdict.isFalse(refused.verdict) && Option.isSome(refused.verdict.witness)).toBe(true)
    expect(refused.parts.map(part => Expr.show(part.term))).toEqual(['(t == "x")'])
    expect(refused.parts[0]!.value.pipe(Option.exists(Node.isRefusal))).toBe(true)
  })

  it('gives the open conjuncts where a conjunction is undecided', () => {
    expect(
      Expr.explain(Bool.and(lowA, lowB), { a: 0 }).parts.map(part => Expr.show(part.term)),
    ).toEqual(['(b < 1)'])
  })
})

// --- generated: every part is the reference's value, and decides the verdict -------------

describe('Expr.explain on generated terms', () => {
  it('gives parts whose reference value is theirs, and which agree with the verdict', () => {
    const { random, pick } = randomOf(20261205)
    const leaves: ReadonlyArray<Term> = [
      Ord.lt(env.a, env.b),
      Ord.gte(env.a, 2),
      Eq.is(env.t, 'x'),
      Eq.is(env.b, 0),
      Ord.gt(Num.div(env.a, env.b, { rounding: 'floor' }), 1),
    ]
    const draw = (depth: number): Term => {
      const shape = depth === 0 ? 0 : Math.floor(random() * 4)
      if (shape === 0) return pick(leaves)
      if (shape === 1) return Bool.and(draw(depth - 1), draw(depth - 1))
      if (shape === 2) return Bool.or(draw(depth - 1), draw(depth - 1))
      return Bool.not(draw(depth - 1))
    }
    const envs = [0, 1, 2, 3].flatMap(a =>
      [0, 2].flatMap(b => ['x', 'y', 'x\u0000'].map(t => ({ a, b, t }))),
    )
    const failures: Array<string> = []
    const seen = { False: 0, True: 0, refused: 0 }
    for (let n = 0; n < 300; n++) {
      const term = draw(3)
      for (const at of envs.filter((_, index) => (index + n) % 4 === 0)) {
        const { verdict, parts } = Expr.explain(term, at)
        if (parts.length === 0)
          failures.push(`${Expr.show(term)} on ${JSON.stringify(at)}: no part`)
        for (const part of parts) {
          const reference = Result.match(Expr.evalResult(part.term, at), {
            onSuccess: value => value,
            onFailure: refusal => refusal,
          })
          const said = Option.getOrThrow(part.value)
          if (!(said === reference || (Node.isRefusal(said) && Node.isRefusal(reference))))
            failures.push(
              `${Expr.show(part.term)} on ${JSON.stringify(at)}: ${String(said)} against ${String(reference)}`,
            )
        }
        Verdict.match(verdict, {
          True: () => {
            seen.True++
            if (
              !parts.every(
                part => Option.contains(part.value, true) || Option.contains(part.value, false),
              )
            )
              failures.push(`${Expr.show(term)}: a true verdict with a part neither true nor false`)
          },
          False: ({ witness }) => {
            if (Option.isSome(witness)) {
              seen.refused++
              if (!parts.every(part => Option.exists(part.value, Node.isRefusal)))
                failures.push(`${Expr.show(term)} on ${JSON.stringify(at)}: refused, a part is not`)
            } else seen.False++
          },
          Unknown: () => failures.push(`${Expr.show(term)}: Unknown on a whole environment`),
        })
      }
    }
    expect(failures.slice(0, 5)).toEqual([])
    expect(seen.True).toBeGreaterThan(0)
    expect(seen.False).toBeGreaterThan(0)
    expect(seen.refused).toBeGreaterThan(0)
  })
})
