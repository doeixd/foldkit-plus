import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Arr, Eq, Expr, Opt, Rec, Transition } from '@doeixd/metakit'
import * as Node from '@doeixd/metakit/node'
import * as Prove from '@doeixd/metakit/prove'
import { expectUnknown } from './support/unknownVerdict.js'

const Row = Schema.Struct({ id: Schema.Int })
const State = Schema.Struct({
  lines: Arr.keyed(Row, row => row.id).check(Schema.isMaxLength(2)),
  x: Schema.Int,
})

describe('a list operation holds the selected source before a later parent check', () => {
  const Line = Schema.Struct({ id: Schema.Int, v: Schema.Int })
  const lines = Arr.keyed(Line, row => row.id).check(Schema.isMaxLength(3))
  const Ledger = Schema.Struct({
    lines,
    parent: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
  })
  const before = Schema.decodeUnknownSync(Ledger)({ lines: [], parent: null })
  const bad = Expr.lit([
    { id: 1, v: null },
    { id: 2, v: 1 },
  ])
  it.each([
    ['if', 'append', 'take'],
    ['match', 'append', 'take'],
    ['if', 'with', 'take'],
    ['match', 'move', 'take'],
    ['if', 'include', 'take'],
    ['match', 'exclude', 'take'],
    ['if', 'append', 'skip'],
    ['match', 'append', 'skip'],
  ] as const)(
    '%s under %s, %s',
    async (choice, operation, mode) => {
      const write = Transition.make({
        state: Ledger,
        input: Schema.Struct({ mode: Schema.Literals(['take', 'skip']), row: Line }),
        when: ({ state, input }) =>
          Expr.all(Opt.isNone(state.parent), Eq.is(input.mode, mode), Eq.is(input.row.id, 3)),
        apply: ({ state, input }) => {
          const base =
            choice === 'if'
              ? Expr.when(Eq.is(input.mode, 'take'), { then: bad, else: state.lines })
              : Expr.match(input.mode, { take: bad, skip: state.lines })
          const operations = {
            append: Node.Call({
              op: Arr.appendOp,
              args: [Path.nodeOf(base), Path.nodeOf(input.row)],
            }),
            // Including or excluding null preserves the source without converting it to a scalar set.
            include: Node.Call({
              op: Arr.includeOp,
              args: [Path.nodeOf(base), Path.nodeOf(Expr.lit(null))],
            }),
            exclude: Node.Call({
              op: Arr.excludeOp,
              args: [Path.nodeOf(base), Path.nodeOf(Expr.lit(null))],
            }),
            with: Node.Call({
              op: Arr.withOp,
              args: [Path.nodeOf(base), Path.nodeOf(Expr.lit(1)), Path.nodeOf(input.row)],
            }),
            move: Node.Call({
              op: Arr.moveOp,
              args: [
                Path.nodeOf(base),
                Path.nodeOf(Expr.lit('id')),
                Path.nodeOf(Expr.lit(1)),
                Path.nodeOf(Expr.lit(1)),
              ],
            }),
          }
          return [
            Transition.set(state.lines, Expr.fromNode(operations[operation])),
            Transition.set(state.parent.n, 1),
          ]
        },
      })
      const result = Transition.run(write, before, { mode, row: { id: 3, v: 0 } })
      expect(Result.isFailure(result) && result.failure.why._tag).toBe(
        mode === 'take' ? 'Invalid' : 'Unwritable',
      )
      const proof = await Effect.runPromise(Prove.transition(Ledger, write))
      if (mode === 'skip' && choice === 'match') {
        // Once Hold passes, listFits still declines a Match at Written.
        expectUnknown(proof, 'a write into a list', { kind: 'unsupported' })
      } else {
        expect(proof._tag).toBe(mode === 'take' ? 'False' : 'True')
      }
    },
    30_000,
  )
})

describe('the keyed destination holds fields after the record constructor', () => {
  const amounts = Schema.Array(Schema.Int)
  const Line = Schema.Struct({ id: Schema.Int, amounts })
  const Producer = Schema.Struct({ id: Schema.Int, amounts: Schema.NullOr(amounts) })
  const Ledger = Schema.Struct({
    lines: Arr.keyed(Line, row => row.id).check(Schema.isMaxLength(2)),
  })
  const held = { id: 1, amounts: [1] }

  it.each(['fresh', 'duplicate', 'guarded', 'computed', 'compatible arm'] as const)(
    'checks the child the producer allows to be null (%s)',
    async mode => {
      const duplicate = mode === 'duplicate'
      const append = Transition.make({
        state: Ledger,
        input: Schema.Struct({
          take: Schema.Boolean,
          other: Line,
          amounts: Schema.NullOr(amounts),
        }),
        when: ({ state, input }) =>
          Expr.all(
            input.take,
            Eq.is(Arr.count(state.lines), duplicate ? 1 : 0),
            Eq.is(
              Arr.any(state.lines, row => Eq.is(row.id, 1)),
              duplicate,
            ),
          ),
        apply: ({ state, input }) => {
          const made = Rec.make(Producer, {
            id: 1,
            amounts: mode === 'computed' ? input.amounts : null,
          })
          const other =
            mode === 'compatible arm'
              ? Rec.make(Line, { id: 1, amounts: input.other.amounts })
              : input.other
          const row =
            mode === 'guarded' || mode === 'compatible arm'
              ? Expr.when(input.take, { then: made, else: other })
              : made
          // Reconstitute a term whose constructor and destination carry different plans.
          return [
            Transition.append(state.lines, Expr.fromNode<{}, typeof Line.Type>(Path.nodeOf(row))),
          ]
        },
      })
      const before = Schema.decodeUnknownSync(Ledger)({ lines: duplicate ? [held] : [] })
      const stepped = Transition.run(append, before, { take: true, other: held, amounts: null })
      expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Invalid')
      const verdict = await Effect.runPromise(Prove.transition(Ledger, append))
      expect(verdict._tag).toBe('False')
    },
    30_000,
  )
})

const step = (appendFirst: boolean) =>
  Transition.make({
    state: State,
    input: Schema.Struct({ row: Row }),
    when: ({ state }) => Eq.is(Arr.count(state.lines), 1),
    apply: ({ state, input }) => {
      const taken = Arr.any(state.lines, row => Eq.is(row.id, input.row.id))
      // Exercise the runtime null boundary even though the destination type excludes null.
      const value = Expr.when(taken, {
        then: Expr.fromNode<{}, number>(Path.nodeOf(Expr.lit(null))),
        else: 1,
      })
      const write = Transition.set(state.x, value)
      const append = Transition.append(state.lines, input.row)
      return appendFirst ? [append, write] : [write, append]
    },
    ensures: ({ next }) => Eq.is(Arr.count(next.lines), 2),
  })

describe('a successful keyed hold constrains only later writes', () => {
  it('cannot prove an earlier null safe from a later duplicate refusal', async () => {
    const verdict = await Effect.runPromise(Prove.transition(State, step(false)))
    expect(verdict._tag).toBe('False')
    const start = Schema.decodeUnknownSync(State)({ lines: [{ id: 1 }], x: 0 })
    const result = Transition.run(step(false), start, { row: { id: 1 } })
    expect(Result.isFailure(result) && result.failure.why).toMatchObject({
      _tag: 'Invalid',
      origin: { target: ['x'] },
    })
  }, 30_000)

  it('proves a later null unreachable after the keyed hold', async () => {
    const verdict = await Effect.runPromise(Prove.transition(State, step(true)))
    expect(verdict._tag).toBe('True')
  }, 30_000)

  it.each([true, false])(
    'holds the row before indexing it (duplicate %s)',
    async duplicate => {
      const Line = Schema.Struct({ id: Schema.Int, amount: Schema.Int })
      const Ledger = Schema.Struct({
        lines: Arr.keyed(Line, row => row.id).check(Schema.isMaxLength(2)),
      })
      const append = Transition.make({
        state: Ledger,
        input: Schema.Struct({
          row: Schema.Struct({ id: Schema.Int, amount: Schema.NullOr(Schema.Int) }),
        }),
        when: ({ state, input }) =>
          Expr.all(
            Eq.is(Arr.count(state.lines), 1),
            Eq.is(
              Arr.any(state.lines, row => Eq.is(row.id, input.row.id)),
              duplicate,
            ),
          ),
        apply: ({ state, input }) => [
          Transition.append(
            state.lines,
            Expr.fromNode<{}, typeof Line.Type>(Path.nodeOf(input.row)),
          ),
        ],
        ensures: ({ next }) => Eq.is(Arr.count(next.lines), 2),
      })
      const start = Schema.decodeUnknownSync(Ledger)({ lines: [{ id: 1, amount: 2 }] })
      const result = Transition.run(append, start, { row: { id: duplicate ? 1 : 2, amount: null } })
      expect(Result.isFailure(result) && result.failure.why).toMatchObject({
        _tag: 'Invalid',
        origin: { target: ['lines'] },
      })
      const verdict = await Effect.runPromise(Prove.transition(Ledger, append))
      expect(verdict._tag).toBe('False')
    },
    30_000,
  )
})
