/**
 * The solver reads a fold over a list whose Schema bounds its length (a tuple,
 * or `isMaxLength`) by holding an element at each position (#729): bounded
 * folds are proved, or refuted by a list the Schema admits; a fold over a list
 * with no such bound stays `Unknown` by name, never read at an assumed length.
 * And `timeoutMs` bounds the checks before the solver as well as the solver (#730).
 */
import { Effect, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Opt, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'

const run = Effect.runPromise

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
const Bounded = Schema.Struct({ xs: Schema.Array(Small).check(Schema.isMaxLength(3)) })
const Unbounded = Schema.Struct({ xs: Schema.Array(Small) })
const b = Path.forSchema(Bounded)
const u = Path.forSchema(Unbounded)

/** The list a refutation's witness holds at `xs`, checked to be one the Schema admits. */
const witnessList = <S extends Schema.Top>(
  verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>,
  schema: S,
  field: string,
): ReadonlyArray<number> => {
  if (!Verdict.isFalse(verdict)) throw new Error(`expected a refutation, got ${verdict._tag}`)
  const witness = Option.getOrThrow(verdict.witness)
  expect(Schema.is(schema)({ [field]: witness[field] })).toBe(true)
  return witness[field] as ReadonlyArray<number>
}

describe('a fold over a list whose Schema bounds its length', () => {
  it.each([
    ['every element is at least 0', Arr.every(b.xs, x => Ord.gte(x, 0))],
    ['no element is past 10', Bool.not(Arr.any(b.xs, x => Ord.gt(x, 10)))],
    [
      'at most three elements pass',
      Ord.lte(
        Arr.count(b.xs, x => Ord.gt(x, 5)),
        3,
      ),
    ],
    [
      'the count of elements that all pass is the count',
      Eq.is(
        Arr.count(b.xs, x => Ord.gte(x, 0)),
        Arr.count(b.xs),
      ),
    ],
    [
      'the total is at most 30',
      Ord.lte(
        Arr.sum(b.xs, x => x),
        30,
      ),
    ],
    [
      'the greatest of a list that holds one is at most 10',
      Expr.implies(
        Ord.gte(Arr.count(b.xs), 1),
        Ord.lte(
          Arr.max(b.xs, x => x),
          10,
        ),
      ),
    ],
    [
      'the least of a list that holds one is at least 0',
      Expr.implies(
        Ord.gte(Arr.count(b.xs), 1),
        Ord.gte(
          Arr.min(b.xs, x => x),
          0,
        ),
      ),
    ],
    ['an element held is a member', Arr.every(b.xs, x => Arr.has(b.xs, x))],
  ])(
    'proves %s',
    async (_, goal) => {
      expect(Verdict.isTrue(await run(Prove.invariant(Bounded, goal)))).toBe(true)
    },
    30_000,
  )

  it('admits an empty list even when no integer can be an element', async () => {
    const impossible = Schema.Int.check(Schema.isGreaterThan(6), Schema.isLessThan(3))
    const state = Schema.Struct({ xs: Schema.Array(impossible).check(Schema.isMaxLength(2)) })
    const goal = Eq.isNot(Arr.count(Path.forSchema(state).xs), 0)
    const verdict = await run(Prove.invariant(state, goal))
    const xs = witnessList(verdict, state, 'xs')
    expect(xs).toStrictEqual([])
    expect(Expr.eval(goal, { xs })).toBe(false)
  })

  it('refutes a total past 20 with a list of at most three elements whose total is', async () => {
    const xs = witnessList(
      await run(
        Prove.invariant(
          Bounded,
          Ord.lte(
            Arr.sum(b.xs, x => x),
            20,
          ),
        ),
      ),
      Bounded,
      'xs',
    )
    expect(xs.reduce((total, x) => total + x, 0)).toBeGreaterThan(20)
  }, 30_000)

  it('refutes "every element is below 10" with a list holding 10', async () => {
    const xs = witnessList(
      await run(
        Prove.invariant(
          Bounded,
          Arr.every(b.xs, x => Ord.lt(x, 10)),
        ),
      ),
      Bounded,
      'xs',
    )
    expect(xs).toContain(10)
  }, 30_000)

  it('refutes "at least two elements" with a shorter list, as long as its count', async () => {
    const xs = witnessList(
      await run(Prove.invariant(Bounded, Ord.gte(Arr.count(b.xs), 2))),
      Bounded,
      'xs',
    )
    expect(xs.length).toBeLessThan(2)
  }, 30_000)

  it('refutes "at most two threes" with three of them', async () => {
    const xs = witnessList(
      await run(
        Prove.invariant(
          Bounded,
          Ord.lte(
            Arr.count(b.xs, x => Eq.is(x, 3)),
            2,
          ),
        ),
      ),
      Bounded,
      'xs',
    )
    expect(xs).toEqual([3, 3, 3])
  }, 30_000)
})

describe('a tuple', () => {
  const Pair = Schema.Struct({
    p: Schema.Tuple([Small, Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 30 }))]),
  })
  const $ = Path.forSchema(Pair)

  it('is read by each position’s own Schema', async () => {
    expect(
      Verdict.isTrue(
        await run(
          Prove.invariant(
            Pair,
            Ord.gte(
              Arr.sum($.p, x => x),
              20,
            ),
          ),
        ),
      ),
    ).toBe(true)
    const p = witnessList(
      await run(
        Prove.invariant(
          Pair,
          Arr.every($.p, x => Ord.lte(x, 10)),
        ),
      ),
      Pair,
      'p',
    )
    expect(p).toHaveLength(2)
    expect(p[1]).toBeGreaterThanOrEqual(20)
  }, 30_000)

  it('with a rest is bounded only by a check on its length', async () => {
    const Big = Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 30 }))
    const Rest = Schema.TupleWithRest(Schema.Tuple([Big]), [Small])
    const Open = Schema.Struct({ t: Rest })
    const Held = Schema.Struct({ t: Rest.check(Schema.isMaxLength(4)) })
    const open = Path.forSchema(Open)
    const held = Path.forSchema(Held)
    const unbounded = await run(
      Prove.invariant(
        Open,
        Ord.lte(
          Arr.count(open.t, x => Ord.gte(x, 0)),
          4,
        ),
      ),
    )
    expect(Verdict.isUnknown(unbounded) && unbounded.reason).toMatch(
      /the fold rows\.count over "t", whose Schema sets no greatest length/,
    )
    expect(
      Verdict.isTrue(
        await run(
          Prove.invariant(
            Held,
            Ord.lte(
              Arr.count(held.t, x => Ord.gte(x, 0)),
              4,
            ),
          ),
        ),
      ),
    ).toBe(true)
    expect(
      Verdict.isTrue(
        await run(
          Prove.invariant(
            Held,
            Ord.gte(
              Arr.count(held.t, x => Ord.gte(x, 0)),
              1,
            ),
          ),
        ),
      ),
    ).toBe(true)
    const t = witnessList(
      await run(
        Prove.invariant(
          Held,
          Ord.lte(
            Arr.count(held.t, x => Ord.gte(x, 0)),
            3,
          ),
        ),
      ),
      Held,
      't',
    )
    expect(t).toHaveLength(4)
    // The first position is read by its own Schema, the rest by the rest's.
    expect(
      Verdict.isTrue(
        await run(
          Prove.invariant(
            Held,
            Ord.gte(
              Arr.sum(held.t, x => x),
              20,
            ),
          ),
        ),
      ),
    ).toBe(true)
    expect(t.slice(1).every(x => x <= 10)).toBe(true)
  }, 30_000)

  it('refutes non-nullability of an optional tuple element with a shorter tuple', async () => {
    const OptionalPair = Schema.Struct({
      t: Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.Int)]),
    })
    const opt = Path.forSchema(OptionalPair)
    const verdict = await run(Prove.invariant(OptionalPair, Bool.not(Opt.isNone(opt.t[1]))))
    const t = witnessList(verdict, OptionalPair, 't')
    expect(t).toHaveLength(1)
  }, 30_000)
})

describe('a fold over a list with no bound on its length', () => {
  it('is Unknown by name: no length is assumed', async () => {
    const verdict = await run(
      Prove.invariant(
        Unbounded,
        Ord.lte(
          Arr.count(u.xs, x => Ord.gte(x, 0)),
          9,
        ),
      ),
    )
    expect(Verdict.isUnknown(verdict) && verdict.reason).toBe(
      'z3 lowering unsupported: the fold rows.count over "xs", whose Schema sets no greatest length of 64 or less (a tuple, or isMaxLength)',
    )
  }, 30_000)
})

const Mark = ['empty', 'X', 'O'] as const
const Cell = Schema.Literals(Mark)
const emptyBoard = Array.from({ length: 9 }, () => 'empty' as const)

/** Tic-tac-toe's state and rules (examples/metakit/src/tictactoe), its board as `board`. */
const game = (board: Schema.Codec<ReadonlyArray<(typeof Mark)[number]>>) => {
  const Fields = Schema.Struct({
    board,
    turn: Schema.Literals(['X', 'O']),
    phase: Schema.Literals(['Playing', 'Won', 'Drawn']),
  })
  const State = Fields.pipe(
    Expr.refine(
      $ =>
        Expr.implies(
          Eq.is($.phase, 'Drawn'),
          Arr.every($.board, cell => Bool.not(Eq.is(cell, 'empty'))),
        ),
      { message: 'a drawn game has an empty cell' },
    ),
    Expr.refine(
      $ => {
        const held = (player: 'X' | 'O') => Arr.count($.board, cell => Eq.is(cell, player))
        return Bool.and(
          Expr.implies(Eq.is($.turn, 'X'), Eq.is(held('X'), held('O'))),
          Expr.implies(Eq.is($.turn, 'O'), Eq.is(held('X'), Num.add(held('O'), 1))),
        )
      },
      { message: 'the counts of X and O do not match whose turn it is' },
    ),
  )
  const Reset = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.board, emptyBoard),
      Transition.set(state.turn, 'X'),
      Transition.set(state.phase, 'Playing'),
    ],
  })
  const Draw = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.phase, 'Drawn')],
  })
  return { State, Reset, Draw }
}

describe('tic-tac-toe’s rules over its board', () => {
  it.each([
    [
      'a list of exactly nine cells',
      Schema.Array(Cell).check(Schema.isMinLength(9), Schema.isMaxLength(9)),
    ],
    ['a tuple of nine cells', Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell])],
  ])(
    'are decided with the board as %s',
    async (_, board) => {
      const { State, Reset, Draw } = game(board)
      expect(Verdict.isTrue(await run(Prove.transition(State, Reset)))).toBe(true)
      // Drawn with an empty cell: the witness is a board of nine cells that replays.
      const drawn = await run(Prove.transition(State, Draw))
      expect(Verdict.isFalse(drawn)).toBe(true)
      if (Verdict.isFalse(drawn)) {
        const cells = Option.getOrThrow(drawn.witness)['state.board']
        expect(cells).toHaveLength(9)
        expect(cells).toContain('empty')
      }
    },
    60_000,
  )
})

describe('timeoutMs bounds the checks before the solver (#730)', () => {
  it('answers Unknown for time where the checker would run long', async () => {
    const names = ['c0', 'c1', 'c2'] as const
    const State = Schema.Struct({
      c0: Cell,
      c1: Cell,
      c2: Cell,
      turn: Schema.Literals(['X', 'O']),
    }).pipe(
      Expr.refine(
        $ => {
          // A count as a sum of conditionals, one per cell: the form that kept the checker splitting.
          const held = (player: 'X' | 'O') =>
            Num.add(
              Num.add(
                Expr.when(Eq.is($[names[0]], player), { then: 1, else: 0 }),
                Expr.when(Eq.is($[names[1]], player), { then: 1, else: 0 }),
              ),
              Expr.when(Eq.is($[names[2]], player), { then: 1, else: 0 }),
            )
          return Bool.and(
            Expr.implies(Eq.is($.turn, 'X'), Eq.is(held('X'), held('O'))),
            Expr.implies(Eq.is($.turn, 'O'), Eq.is(held('X'), Num.add(held('O'), 1))),
          )
        },
        { message: 'counts' },
      ),
    )
    const Reset = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.c0, 'empty'),
        Transition.set(state.c1, 'empty'),
        Transition.set(state.c2, 'empty'),
        Transition.set(state.turn, 'X'),
      ],
    })
    let solverCalled = false
    const recordingSolver = Layer.succeed(Prove.Solver, {
      name: 'recording',
      encoding: 'test',
      solve: () => {
        solverCalled = true
        return Effect.succeed(
          Prove.SolverAnswer.Undecided({
            reason: 'recording',
            obligation: { kind: 'nonlinear', detail: 'recording' },
          }),
        )
      },
    })
    const started = Date.now()
    const verdict = await Effect.runPromise(
      Prove.transition(State, Reset, { timeoutMs: 50 }).pipe(Effect.provide(recordingSolver)),
    )
    expect(Date.now() - started).toBeLessThan(6_000)
    expect(solverCalled).toBe(false)
    expect(Verdict.isUnknown(verdict) && verdict.obligation).toEqual(
      Option.some({ kind: 'budget', detail: expect.any(String) }),
    )
  }, 120_000)

  it('bounds the issue’s nine-cell board too', async () => {
    const names = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'] as const
    const State = Schema.Struct({
      c0: Cell,
      c1: Cell,
      c2: Cell,
      c3: Cell,
      c4: Cell,
      c5: Cell,
      c6: Cell,
      c7: Cell,
      c8: Cell,
      turn: Schema.Literals(['X', 'O']),
    }).pipe(
      Expr.refine(
        $ => {
          const one = (name: (typeof names)[number], player: 'X' | 'O') =>
            Expr.when(Eq.is($[name], player), { then: 1, else: 0 })
          const three = (
            player: 'X' | 'O',
            a: 'c0' | 'c3' | 'c6',
            b: 'c1' | 'c4' | 'c7',
            c: 'c2' | 'c5' | 'c8',
          ) => Num.add(Num.add(one(a, player), one(b, player)), one(c, player))
          const held = (player: 'X' | 'O') =>
            Num.add(
              Num.add(three(player, 'c0', 'c1', 'c2'), three(player, 'c3', 'c4', 'c5')),
              three(player, 'c6', 'c7', 'c8'),
            )
          return Bool.and(
            Expr.implies(Eq.is($.turn, 'X'), Eq.is(held('X'), held('O'))),
            Expr.implies(Eq.is($.turn, 'O'), Eq.is(held('X'), Num.add(held('O'), 1))),
          )
        },
        { message: 'counts' },
      ),
    )
    const Reset = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        ...names.map(name => Transition.set(state[name], 'empty')),
        Transition.set(state.turn, 'X'),
      ],
    })
    const started = Date.now()
    const verdict = await Effect.runPromise(Prove.transition(State, Reset, { timeoutMs: 50 }))
    // Generous: the bound is on running unbounded, not on an exact time.
    expect(Date.now() - started).toBeLessThan(20_000)
    expect(Verdict.isUnknown(verdict) && verdict.obligation).toEqual(
      Option.some({ kind: 'budget', detail: expect.any(String) }),
    )
  }, 120_000)
})
