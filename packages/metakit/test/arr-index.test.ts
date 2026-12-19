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
  Opt,
  Path,
  Transition,
  Verdict,
  writeProperties,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Graph from '@doeixd/metakit/graph'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { reasonOf } from './support/refusal.js'
import { boundary, evaluationBoundary, shapeCounts, shapes } from './support/shapes.js'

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

  // Evaluation reads a copy of the list (the caller's value is read once), so the result equals it.
  it('keep the list where the element is the value already', () => {
    const list = ['a', 'b']
    expect(Expr.evaluate(Arr.with($.list, 1, 'b'), { list, index: null })).toEqual(['a', 'b'])
    expect(Expr.evaluate(Arr.with($.list, 1, 'c'), { list, index: null })).toEqual(['a', 'c'])
    expect(list).toEqual(['a', 'b'])
  })

  it('read an element an Option holds as its value, as a path does', () => {
    const Held = Schema.Struct({ list: Schema.Array(Schema.Option(Schema.Int)) })
    const held = Path.forSchema(Held)
    const env = { list: [Option.some(4), Option.none()] }
    expect(Expr.evaluate(Arr.at(held.list, 0), env)).toBe(4)
    expect(Expr.evaluate(Arr.at(held.list, 1), env)).toBe(null)
    expect(() => Arr.with(held.list, 0, Option.some(5))).toThrow(
      /Arr.with: the list's elements are each an Option/,
    )
  })

  it('agree with the prepared interpreter and partial evaluation', async () => {
    for (const [index] of indexes) {
      for (const expr of both) {
        const env = { list: abc, index }
        const reference = Result.merge(Expr.evalResult(expr, env))
        const prepared = (await Effect.runPromise(Interpreter.prepare(expr))).evaluateSync(env)
        const residual = Result.merge(Expr.evalResult(Expr.residualize(expr, { list: abc }), env))
        expect(prepared).toEqual(reference)
        expect(residual).toEqual(reference)
      }
    }
  })
})

describe('a tuple (row 120)', () => {
  const Row = Schema.Struct({
    pair: Schema.Tuple([Schema.String, Schema.Int]),
    head: Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int]),
  })
  const row = Path.forSchema(Row)
  const value = { pair: ['p', 7], head: ['h', 1, 2] } as const

  it('is read and written at a position as a list is', () => {
    expect(Expr.evaluate(Arr.at(row.pair, 1), value)).toBe(7)
    expect(Expr.evaluate(Arr.with(row.pair, 0, 'q'), value)).toEqual(['q', 7])
    expect(Expr.evaluate(Arr.at(row.head, 2), value)).toBe(2)
    expect(Expr.evaluate(Arr.at(row.head, 3), value)).toBe(null)
  })

  it('reads a position off its path, with the position’s Schema', () => {
    expect(row.pair[0].segments).toEqual(['pair', '0'])
    expect(Option.map(row.pair[1].ast, ast => ast._tag)).toEqual(Option.some('Number'))
    expect(Expr.evaluate(row.pair[1], value)).toBe(7)
  })

  it.each([
    // `+ 0` on SQLite: a JSON list may hold `-0` whatever the position's Schema (#856).
    ['sqlite', `(json_extract("pair", '$[1]') + 0)`],
    // No `+ 0` on Postgres: the position's Schema is an integer, which an integer array never holds as -0.
    ['postgres', '("pair")[array_lower("pair", 1) + 1]'],
  ] as const)(
    '%s holds it as a list and reads a position, spelled either way, as its element',
    (dialect, read) => {
      expect(
        Result.getOrThrow(Sql.toValue(Arr.at(row.pair, 1), { dialect, rowPrefix: row })).text,
      ).toBe(read)
      expect(Result.getOrThrow(Sql.toValue(row.pair[1], { dialect, rowPrefix: row })).text).toBe(
        read,
      )
    },
  )

  it('throws where a literal index is no position of a tuple with no rest', () => {
    // @ts-expect-error a tuple of two has no position 2
    expect(() => Arr.at(row.pair, 2)).toThrow(/Arr.at: index 2 is no position of a tuple of 2/)
    // @ts-expect-error nor a negative one
    expect(() => Arr.with(row.pair, -1, 'x')).toThrow(/Arr.with: index -1 is no position/)
    expect(() =>
      Transition.make({
        state: Row,
        input: Schema.Struct({}),
        // @ts-expect-error a tuple of two has no position 5
        apply: ({ state }) => [Transition.setAt(state.pair, 5, 'x')],
      }),
    ).toThrow(/Transition.setAt: index 5 is no position/)
    // A tuple with a rest has every index past its fixed positions.
    expect(() => Arr.at(row.head, 5)).not.toThrow()
  })

  it('is written at a position by setAt, and the step refuses past its end', () => {
    const write = (at: 2 | 3) =>
      Transition.make({
        state: Row,
        input: Schema.Struct({}),
        // Past the fixed position a literal index takes the rest's type.
        apply: ({ state }) => [Transition.setAt(state.head, at, 9)],
      })
    expect(Result.getOrThrow(Transition.run(write(2), value, {})).head).toEqual(['h', 1, 9])
    expect(Result.isFailure(Transition.run(write(3), value, {}))).toBe(true)
  })

  it('is folded as a constant list, each position read off the element', () => {
    const lines: ReadonlyArray<readonly [number, number, number]> = [
      [0, 1, 2],
      [2, 1, 0],
    ]
    const $list = Path.forSchema(Schema.Struct({ list: Schema.Array(Schema.String) }))
    const starts = Arr.any(lines, line => Eq.is(Arr.at($list.list, line[0]), 'c'))
    expect(Expr.evaluate(starts, { list: ['a', 'b', 'c'] })).toBe(true)
    expect(Expr.evaluate(starts, { list: ['a', 'b', 'x'] })).toBe(false)
    // A plain constant array is its own element type.
    const named = Arr.any(['a', 'b'], each => Eq.is(each, Arr.at($list.list, 0)))
    expect(Expr.evaluate(named, { list: ['b'] })).toBe(true)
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

  it('reads its index and value, and writes the element its index names', () => {
    const footprint = Transition.footprint(play)
    expect(Graph.writePaths(Graph.ofState(footprint).writes)).toEqual([['board', '*'], ['turn']])
    const [board] = footprint.writes.must
    expect(Graph.Dynamic.$is('At')(board![2]!)).toBe(true)
    const reads = Option.getOrThrow(Graph.readPaths(footprint.reads))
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

  it('the prover reads a board of a fixed length by its positions, and declines a computed write', async () => {
    // The index of `play` is any integer, which names no position the solver can check a write at.
    const guarded = await Effect.runPromise(Prove.transition(Game, play, { timeoutMs: 10_000 }))
    expect(Verdict.isUnknown(guarded)).toBe(true)
    const game = Path.forSchema(Game)
    // A board of exactly three is read at its positions (row 228): the first cell may be taken,
    // and a write at a position never leaves the board null.
    const goals = [
      Eq.is(Arr.at(game.board, 0), 'empty'),
      Opt.isNone(Arr.with(game.board, 0, 'X')),
    ] as const
    for (const goal of goals) {
      const verdict = await Effect.runPromise(Prove.invariant(Game, goal, { timeoutMs: 10_000 }))
      expect(verdict._tag).toBe('False')
    }
  })

  it.each(['sqlite', 'postgres'] as const)('%s refuses both by name', dialect => {
    const at = Sql.toValue(Arr.at($.list, $.index), { dialect })
    expect(reasonOf(at)).toMatch(/^arr\.at: /)
    const compared = Sql.toWhere(Eq.is(Arr.at($.list, $.index), 'a'), { dialect })
    expect(reasonOf(compared)).toMatch(/^arr\.at: .*only at a literal index/)
    const written = Sql.toUpdate('games', play, moveX, { dialect })
    expect(Result.isFailure(written) && JSON.stringify(written.failure)).toMatch(/arr\.(at|with)/)
    const blind = Transition.make({
      state: Game,
      input: Move,
      apply: ({ state, input }) => [Transition.setAt(state.board, input.cell, input.player)],
    })
    const update = Sql.toUpdate('games', blind, moveX, { dialect })
    expect(reasonOf(update)).toMatch(/arr\.with: /)
  })

  it("SQL refuses by name at each of row 78's computed indexes, read, compared and written, and reads a literal safe integer", () => {
    const drawn = shapeCounts([...boundary(evaluationBoundary), shapes.computedIndex])
    const Row = Schema.Struct({
      list: Schema.Array(Schema.Int),
      at: Schema.NullOr(Schema.Number),
    })
    const row = Path.forSchema(Row)
    for (const dialect of ['sqlite', 'postgres'] as const) {
      for (const index of shapes.computedIndex.values) {
        drawn.drew(shapes.computedIndex)
        // The answers of a read at a literal safe integer are held by `sql-element-at.test.ts`.
        const literal = Sql.toValue(Arr.at(row.list, index), { dialect, rowPrefix: row })
        expect(Result.isSuccess(literal)).toBe(Number.isSafeInteger(index))
        if (Result.isFailure(literal)) expect(reasonOf(literal)).toMatch(/^arr\.at: /)
        const reads = [
          Sql.toWhere(Opt.isNone(Arr.at(row.list, row.at)), { dialect, rowPrefix: row }),
          Sql.toValue(Arr.with(row.list, row.at, index === null ? 0 : 1), {
            dialect,
            rowPrefix: row,
          }),
        ]
        for (const read of reads) {
          expect(reasonOf(read)).toMatch(/arr\.(at|with)/)
        }
      }
    }
    expect(drawn.missing()).toEqual([])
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
