/**
 * The solver reads a write into a tuple position by position (row 228): an
 * element of `Arr.with(board, cell, mark)` is the written mark where the index
 * is the written one and the board's position elsewhere, and a fold over the
 * written board unrolls over those elements. So a step that places a mark and
 * flips the turn keeps the counts rule, and one that forgets the flip is
 * refuted with a witness the reference replays.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, For, Num, Opt, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'

const Player = Schema.Literals(['X', 'O'])
const Cell = Schema.Literals(['empty', 'X', 'O'])
const Board = Schema.Tuple([Cell, Cell, Cell])
const held = <Env>(board: Expr.Expr<Env, typeof Board.Type>, mark: 'X' | 'O') =>
  Arr.count(board, cell => Eq.is(cell, mark))
const Game = Schema.Struct({ board: Board, turn: Player }).pipe(
  Expr.refine(
    $ =>
      Bool.and(
        Expr.implies(Eq.is($.turn, 'X'), Eq.is(held($.board, 'X'), held($.board, 'O'))),
        Expr.implies(Eq.is($.turn, 'O'), Eq.is(held($.board, 'X'), Num.add(held($.board, 'O'), 1))),
      ),
    { message: 'the counts match whose turn it is' },
  ),
)
const Input = Schema.Struct({ cell: Schema.Literals([0, 1, 2]) })

const play = (flip: boolean) =>
  Transition.make({
    state: Game,
    input: Input,
    when: ({ state, input }) => Eq.is(Arr.at(state.board, input.cell), 'empty'),
    apply: ({ state, input }) => [
      Transition.setAt(state.board, input.cell, state.turn),
      ...(flip
        ? [Transition.set(state.turn, Expr.when(Eq.is(state.turn, 'X'), { then: 'O', else: 'X' }))]
        : []),
    ],
  })

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

describe('a write into a tuple, position by position', () => {
  it('proves the step that places a mark and flips the turn', async () => {
    expect(Verdict.isTrue(await run(Prove.transition(Game, play(true))))).toBe(true)
  }, 60_000)

  it('refutes the step that forgets the flip, with a witness the step breaks', async () => {
    const verdict = await run(Prove.transition(Game, play(false)))
    expect(verdict._tag).toBe('False')
    // The reference agrees: from any state the Schema takes, a placed mark breaks the rule.
    const broken = Transition.run(
      play(false),
      { board: ['empty', 'empty', 'empty'], turn: 'X' },
      {
        cell: 1,
      },
    )
    expect(Result.isFailure(broken)).toBe(true)
  }, 60_000)

  it('proves a rule over the board after the write, read at each literal index', async () => {
    const $ = Path.forSchema(Schema.Struct({ board: Board, turn: Player, cell: Input.fields.cell }))
    const after = Arr.with($.board, $.cell, $.turn)
    // The cell written holds the mark, and the others hold what they held.
    const kept = For.every(For.range(0, 2), ({ each: i }) =>
      Eq.is(
        Arr.at(after, i),
        Expr.when(Eq.is($.cell, i), { then: $.turn, else: Arr.at($.board, i) }),
      ),
    )
    const S = Schema.Struct({ board: Board, turn: Player, cell: Input.fields.cell })
    expect(Verdict.isTrue(await run(Prove.invariant(S, kept)))).toBe(true)
    // And a claim that the written cell keeps its old mark is refuted.
    const wrong = Eq.is(Arr.at(after, 0), Arr.at($.board, 0))
    expect((await run(Prove.invariant(S, wrong)))._tag).toBe('False')
  }, 60_000)

  it('counts over one of two boards a condition picks, one written', async () => {
    const S = Schema.Struct({
      board: Board,
      turn: Player,
      cell: Input.fields.cell,
      flag: Schema.Boolean,
    })
    const $ = Path.forSchema(S)
    const marks = <Env>(board: Expr.Expr<Env, typeof Board.Type>) =>
      Arr.count(board, cell => Eq.is(cell, $.turn))
    const picked = Expr.when($.flag, { then: Arr.with($.board, $.cell, $.turn), else: $.board })
    const grows = Expr.implies(
      Bool.and($.flag, Eq.is(Arr.at($.board, $.cell), 'empty')),
      Eq.is(marks(picked), Num.add(marks($.board), 1)),
    )
    expect(Verdict.isTrue(await run(Prove.invariant(S, grows)))).toBe(true)
  }, 60_000)
})

describe('what the solver does not read position by position', () => {
  const Mixed = Schema.Tuple([
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
    Schema.Int,
  ])
  const S = Schema.Struct({
    board: Board,
    maybe: Schema.NullOr(Board),
    mixed: Mixed,
    wide: Schema.Literals([0, 3]),
    half: Schema.Literals([0.5]),
    n: Schema.Int,
    exact: Schema.Array(Cell).check(Schema.isMinLength(3), Schema.isMaxLength(3)),
  })
  const $ = Path.forSchema(S)
  const never = (list: Expr.Expr<typeof S.Type, unknown>) => Bool.not(Opt.isNone(list))

  // Each goal is refused or false at some state the Schema takes, so no verdict may be True.
  it.each([
    // A tuple's type refuses such an index; a list held to three cells does not.
    ['an index that may name no position', never(Arr.with($.exact, $.wide, 'X'))],
    ['a board that may be null', never(Arr.with($.maybe, 0, 'X'))],
    ['a written value that may refuse', never(Arr.with($.mixed, 1, Num.add($.n, 1)))],
    ['an index that is a fraction', Opt.isNone(Arr.at($.board, $.half))],
  ] as const)(
    '%s',
    async (_name, goal) => {
      expect(Verdict.isTrue(await run(Prove.invariant(S, goal)))).toBe(false)
    },
    60_000,
  )

  it('reads a literal index past a list of a fixed length as null', async () => {
    expect(Verdict.isTrue(await run(Prove.invariant(S, Opt.isNone(Arr.at($.exact, 5)))))).toBe(true)
  }, 60_000)

  it('asks a written value to fit only the positions its index may name', async () => {
    const State = Schema.Struct({ mixed: Mixed })
    const write = Transition.make({
      state: State,
      input: Schema.Struct({ flag: Schema.Boolean }),
      when: ({ input }) => Eq.is(input.flag, true),
      // 50 fits the second position, not the first; the first is written only where the guard
      // does not hold.
      apply: ({ state, input }) => [
        Transition.set(
          state.mixed,
          Expr.when(input.flag, {
            then: Arr.with(state.mixed, 1, 50),
            else: Arr.with(state.mixed, 0, 50),
          }),
        ),
      ],
    })
    expect(Verdict.isTrue(await run(Prove.transition(State, write)))).toBe(true)
  }, 60_000)
})
