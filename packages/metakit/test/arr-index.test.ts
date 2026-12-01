/**
 * A list's element at an index an expression names (#727, #728): `Arr.at`
 * reads it, `Arr.with` gives the list with it replaced, and
 * `Transition.setAt` writes that list, the way `setAt`. Each reader's answer:
 * evaluation follows `docs/semantics.md`; the checker answers `Unknown`; the
 * prover, SQL, a bundle and `Language.readiness` refuse by name; footprints
 * and Pairs see one write of the list; the codec and the hashes carry both
 * operators; a list path indexed by an expression throws where it is built.
 * `pnpm mutate packages/metakit/test/arr-index.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Eq,
  Expr,
  Node,
  Null,
  Path,
  Transition,
  Verdict,
  writeProperties,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

const MAX = Number.MAX_SAFE_INTEGER
const Cell = Schema.Literals(['empty', 'X', 'O'])
const Game = Schema.Struct({
  board: Schema.Array(Cell).check(Schema.isMinLength(3), Schema.isMaxLength(3)),
  turn: Schema.Literals(['X', 'O']),
})
type Game = typeof Game.Type
const Move = Schema.Struct({ cell: Schema.Int, player: Schema.Literals(['X', 'O']) })

const Env = Schema.Struct({
  list: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.String))),
  index: Schema.NullOr(Schema.Number),
})
const $ = Path.forSchema(Env)

/** What evaluation gives: the value, or the refusal's reason. */
const outcome = <A>(expr: Expr.Expr<typeof Env.Type, A>, env: typeof Env.Type) =>
  Result.match(Expr.evalResult(expr, env), {
    onSuccess: value => ({ value }),
    onFailure: refusal => ({ refused: refusal.reason }),
  })

const abc = ['a', 'b', 'c']
const both: ReadonlyArray<Expr.Expr<typeof Env.Type, unknown>> = [
  Arr.at($.list, $.index),
  Arr.with($.list, $.index, 'z'),
]

// Each row: an index, then what `Arr.at(abc, index)` and `Arr.with(abc, index, 'z')` give.
const indexes: ReadonlyArray<readonly [number | null, object, object]> = [
  [0, { value: 'a' }, { value: ['z', 'b', 'c'] }],
  [2, { value: 'c' }, { value: ['a', 'b', 'z'] }],
  [-0, { value: 'a' }, { value: ['z', 'b', 'c'] }],
  [3, { value: null }, { refused: 'ill-typed' }],
  [-1, { value: null }, { refused: 'ill-typed' }],
  [MAX, { value: null }, { refused: 'ill-typed' }],
  [0.5, { refused: 'ill-typed' }, { refused: 'ill-typed' }],
  [MAX + 1, { refused: 'unsafe-integer' }, { refused: 'unsafe-integer' }],
  [-(2 ** 60), { refused: 'unsafe-integer' }, { refused: 'unsafe-integer' }],
  [NaN, { refused: 'non-finite' }, { refused: 'non-finite' }],
  [Infinity, { refused: 'non-finite' }, { refused: 'non-finite' }],
  [null, { value: null }, { value: null }],
]

describe('Arr.at and Arr.with in evaluation', () => {
  it.each(indexes)('index %s', (index, read, written) => {
    const env = { list: abc, index }
    expect(outcome(Arr.at($.list, $.index), env)).toEqual(read)
    expect(outcome(Arr.with($.list, $.index, 'z'), env)).toEqual(written)
  })

  it('give null for a null list, and a refusal of the index before it', () => {
    expect(outcome(Arr.at($.list, $.index), { list: null, index: 1 })).toEqual({ value: null })
    expect(outcome(Arr.with($.list, $.index, 'z'), { list: null, index: 1 })).toEqual({
      value: null,
    })
    for (const read of both) {
      expect(outcome(read, { list: null, index: 0.5 })).toEqual({ refused: 'ill-typed' })
    }
  })

  it('read a null element as null, and write one', () => {
    const env = { list: ['a', null], index: 1 }
    expect(outcome(Arr.at($.list, $.index), env)).toEqual({ value: null })
    expect(outcome(Arr.with($.list, 0, null), env)).toEqual({ value: [null, null] })
  })

  it('keep the list itself where the element is the value already', () => {
    const list = ['a', 'b']
    expect(Expr.evaluate(Arr.with($.list, 1, 'b'), { list, index: null })).toBe(list)
    expect(Expr.evaluate(Arr.with($.list, 1, 'c'), { list, index: null })).not.toBe(list)
    expect(list).toEqual(['a', 'b'])
  })

  it('read an element an Option holds as its value, as a path does', () => {
    const Held = Schema.Struct({ list: Schema.Array(Schema.Option(Schema.Int)) })
    const held = Path.forSchema(Held)
    const env = { list: [Option.some(4), Option.none()] }
    expect(Expr.evaluate(Arr.at(held.list, 0), env)).toBe(4)
    expect(Expr.evaluate(Arr.at(held.list, 1), env)).toBe(null)
    expect(() => Arr.with(held.list, 0, 5)).toThrow(
      /Arr.with: the list's elements are each an Option/,
    )
  })

  it('agree with the prepared interpreter and partial evaluation', async () => {
    for (const [index] of indexes) {
      for (const expr of both) {
        const env = { list: abc, index }
        const reference = Result.merge(Expr.evalResult(expr, env))
        const prepared = (await Effect.runPromise(Interpreter.prepare(expr))).evaluateSync(env)
        const residual = Result.merge(
          Expr.evalResult(Expr.residualize(expr, { list: abc }), env),
        )
        expect(prepared).toEqual(reference)
        expect(residual).toEqual(reference)
      }
    }
  })
})

describe('a list path indexed by an expression', () => {
  it('throws where it is built, naming Arr.at', () => {
    const { board } = Path.forSchema(Game)
    const { cell } = Path.forSchema(Move)
    // @ts-expect-error a list path is not indexed by an expression
    expect(() => board[cell]).toThrow(/"board" is indexed by the expression Path\(cell\).*Arr\.at/)
    // @ts-expect-error nor by a computed one
    expect(() => board[Arr.count(board)]).toThrow(/indexed by the expression Expr\(/)
    // A literal index is a segment, as before.
    expect(Reflect.get(board, 0).segments).toEqual(['board', '0'])
  })
})

const play = Transition.make({
  state: Game,
  input: Move,
  when: ({ state, input }) => Eq.is(Arr.at(state.board, input.cell), 'empty'),
  apply: ({ state, input }) => [
    Transition.setAt(state.board, input.cell, input.player),
    Transition.set(state.turn, Expr.when(Eq.is(input.player, 'X'), { then: 'O', else: 'X' })),
  ],
})
const start: Game = { board: ['empty', 'X', 'empty'], turn: 'O' }
const moveX: typeof Move.Type = { cell: 0, player: 'X' }

describe('Transition.setAt', () => {
  it('writes the element the input names', () => {
    expect(Result.getOrThrow(Transition.run(play, start, { cell: 2, player: 'O' }))).toEqual({
      board: ['empty', 'X', 'O'],
      turn: 'X',
    })
  })

  it('is refused at an index the board does not hold, or a cell already played', () => {
    for (const cell of [3, -1]) {
      const stepped = Transition.run(play, start, { cell, player: 'O' })
      expect(Result.isFailure(stepped)).toBe(true)
    }
    // No guard: the write itself is refused past the end.
    const blind = Transition.make({
      state: Game,
      input: Move,
      apply: ({ state, input }) => [Transition.setAt(state.board, input.cell, input.player)],
    })
    const past = Transition.run(blind, start, { cell: 3, player: 'O' })
    expect(Result.isFailure(past) && past.failure.why._tag).toBe('Evaluation')
    const taken = Transition.run(play, start, { cell: 1, player: 'O' })
    expect(Result.isFailure(taken) && taken.failure.why._tag).toBe('Guard')
  })

  it('keeps the state where the element is the value already', () => {
    const same = Transition.make({
      state: Game,
      input: Move,
      apply: ({ state }) => [Transition.setAt(state.board, 1, 'X')],
    })
    expect(Result.getOrThrow(Transition.run(same, start, { cell: 0, player: 'X' }))).toBe(start)
  })

  it('is the way setAt, which twice is once and commutes with nothing', () => {
    expect(Transition.wayOf(play.writes[0]!)._tag).toBe('setAt')
    // The same term written with `set` is the same way.
    const spelled = Transition.make({
      state: Game,
      input: Move,
      apply: ({ state, input }) => [
        Transition.set(state.board, Arr.with(state.board, input.cell, input.player)),
      ],
    })
    expect(Transition.wayOf(spelled.writes[0]!)._tag).toBe('setAt')
    expect(writeProperties.setAt).toEqual({ commutes: {}, idempotent: 'always' })
  })

  it('reads its index and value, and writes the list whole', () => {
    const footprint = Transition.footprint(play)
    expect(footprint.writes).toEqual([['board'], ['turn']])
    const reads = Option.getOrThrow(footprint.reads)
    expect(reads).toContainEqual(['input', 'cell'])
    expect(reads).toContainEqual(['input', 'player'])
  })

  it('is not taken to commute with another move, which may name the same cell', () => {
    const games = Machine.make({ state: Game, transitions: { play } })
    const [pair] = Pairs.pairs(games)
    expect(pair?.name).toBe('play/play')
    expect(Verdict.isTrue(pair!.verdict)).toBe(false)
    const first = Transition.run(play, start, { cell: 0, player: 'O' })
    const second = Result.flatMap(first, next =>
      Transition.run(play, next, { cell: 0, player: 'X' }),
    )
    expect(Result.isFailure(second)).toBe(true)
  })

  it('throws where the list holds its elements as Options', () => {
    const Held = Schema.Struct({ list: Schema.Array(Schema.Option(Schema.Int)) })
    expect(() =>
      Transition.make({
        state: Held,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.setAt(state.list, 0, Option.some(1))],
      }),
    ).toThrow(/Transition.setAt: the list's elements are each an Option/)
  })
})

describe('the static readers', () => {
  it('the checker answers Unknown, never a verdict evaluation contradicts', () => {
    expect(Verdict.isUnknown(Abstract.checkTransition(Game, play))).toBe(true)
  })

  it('the prover answers Unknown, naming the operator it does not lower', async () => {
    // A checked board is declined before the lowering, as every list write is.
    const guarded = await Effect.runPromise(Prove.transition(Game, play, { timeoutMs: 10_000 }))
    expect(Verdict.isUnknown(guarded)).toBe(true)
    const game = Path.forSchema(Game)
    const goals = [
      [Eq.is(Arr.at(game.board, 0), 'empty'), 'arr.at'],
      [Null.isNull(Arr.with(game.board, 0, 'X')), 'arr.with'],
    ] as const
    for (const [goal, op] of goals) {
      const verdict = await Effect.runPromise(Prove.invariant(Game, goal, { timeoutMs: 10_000 }))
      expect(Verdict.isUnknown(verdict) && verdict.reason).toBe(`z3 lowering unsupported: ${op}`)
    }
  })

  it.each(['sqlite', 'postgres'] as const)('%s refuses both by name', dialect => {
    const at = Sql.toValue(Arr.at($.list, $.index), { dialect })
    expect(Result.isFailure(at) && at.failure.reason).toMatch(/^arr\.at: /)
    const compared = Sql.toWhere(Eq.is(Arr.at($.list, $.index), 'a'), { dialect })
    expect(Result.isFailure(compared) && compared.failure.reason).toContain('"arr.at"')
    const written = Sql.toUpdate('games', play, moveX, { dialect })
    expect(Result.isFailure(written) && JSON.stringify(written.failure)).toMatch(/arr\.(at|with)/)
    const blind = Transition.make({
      state: Game,
      input: Move,
      apply: ({ state, input }) => [Transition.setAt(state.board, input.cell, input.player)],
    })
    const update = Sql.toUpdate('games', blind, moveX, { dialect })
    expect(Result.isFailure(update) && update.failure.reason).toMatch(/arr\.with: /)
  })

  it('readiness names each operator for SQL, Z3 and the profile', () => {
    const expr = Arr.with($.list, Arr.count($.list), Arr.at($.list, $.index))
    for (const target of [
      { _tag: 'sql', dialect: 'sqlite' } as const,
      { _tag: 'z3' } as const,
      Language.safeIntK3,
    ]) {
      const details = Language.readiness(expr, target).unsupportedNodes.map(each => each.detail)
      expect(details.some(detail => detail.includes('"arr.at"'))).toBe(true)
      expect(details.some(detail => detail.includes('"arr.with"'))).toBe(true)
    }
  })

  it('a bundle refuses the way setAt by name', async () => {
    const encoded = await Effect.runPromise(
      Effect.result(Artifact.encodeTransitionBundle(play, { profile: Language.safeIntK3 })),
    )
    expect(Result.isFailure(encoded)).toBe(true)
    expect(JSON.stringify(encoded)).toMatch(/arr\.at|setAt/)
  })

  it('the codec and the hashes carry both', async () => {
    const value = play.writes[0]!.value
    const decoded = await Effect.runPromise(
      Artifact.encodeExpr(value).pipe(
        Effect.flatMap(encoded =>
          Artifact.decodeExpr(encoded, {
            env: { state: Game, input: Move },
            result: Game.fields.board,
          }),
        ),
      ),
    )
    const env = { state: start, input: { cell: 0, player: 'O' as const } }
    expect(Expr.evaluate(decoded, env)).toEqual(['O', 'X', 'empty'])
    const guard = await Effect.runPromise(
      Artifact.encodeExpr(play.when).pipe(
        Effect.flatMap(encoded =>
          Artifact.decodeExpr(encoded, {
            env: { state: Game, input: Move },
            result: Schema.Boolean,
          }),
        ),
      ),
    )
    expect(Node.key(guard.node)).toBe(Node.key(play.when.node))
    const hashes = await Effect.runPromise(Artifact.transitionHashes(play))
    expect(hashes.executable).toMatch(/^sha256:/)
  })
})
