/**
 * A tuple's position at a literal index is one term, its path (row 228):
 * `Arr.at(state.board, 4)` and `state.board[4]` hash alike, print alike, and
 * every reader answers them as the element read `arr.at` of the list at that
 * index answers (held here as the term built by hand, the shape `Arr.at` gave
 * before), over generated values that include a null tuple, an `Option`
 * position, NaN and -0.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, For, Node, Num, Ord, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'
import * as Sql from '@doeixd/metakit/sql'
import { afterWrites } from '../src/abstract/afterWrites.js'
import { cannotRefuse } from '../src/ops/kind.js'
import {
  codecRoundTrip,
  contradictions,
  expectJsAgrees,
  inMemoryAgreement,
  jsReader,
  proofs,
  reference,
} from './support/crossReaders.js'
import { drawBelow } from './support/keys.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))
const Cell = Schema.Literals(['empty', 'X', 'O'])
const Row = Schema.Struct({
  board: Schema.Tuple([Cell, Cell, Cell]),
  pair: Schema.Tuple([Small, Schema.String]),
  maybe: Schema.NullOr(Schema.Tuple([Small, Small])),
  held: Schema.Tuple([Schema.Option(Small)]),
  real: Schema.Tuple([Schema.Number]),
  head: Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Small]),
  list: Schema.Array(Small),
})
type Env = typeof Row.Type
const $ = Path.forSchema(Row)

/** The element read `arr.at(list, index)` as a node: what `Arr.at` built before row 228. */
const elementRead = <A>(list: Expr.Expr<Env, unknown>, index: number): Expr.Expr<Env, A> =>
  Expr.fromNode(Node.Call({ op: Arr.atOp, args: [Path.nodeOf(list), Node.Lit({ value: index })] }))

const draw = drawBelow(228)
const cells = ['empty', 'X', 'O'] as const
const reals = [0, -0, 1.5, Number.NaN, Infinity, -2] as const
const samples: ReadonlyArray<Env> = Array.from({ length: 40 }, (_, n) => ({
  board: [cells[draw(3)]!, cells[draw(3)]!, cells[draw(3)]!],
  pair: [draw(10), n % 5 === 0 ? 'a\u0000b' : String(draw(100))],
  maybe: n % 4 === 0 ? null : [draw(10), draw(10)],
  held: [n % 3 === 0 ? Option.none() : Option.some(draw(10))],
  real: [reals[n % reals.length]!],
  head: ['h', ...Array.from({ length: draw(3) }, () => draw(10))],
  list: Array.from({ length: draw(4) }, () => draw(10)),
}))

type Term = Expr.Expr<Env, unknown>

/** Each position spelled both ways, the accessor's path and `Arr.at` at a literal index, and the element read. */
const positions: ReadonlyArray<readonly [string, Term, Term, Term]> = [
  ['a tuple of literals', $.board[1], Arr.at($.board, 1), elementRead($.board, 1)],
  ['a number position', $.pair[0], Arr.at($.pair, 0), elementRead($.pair, 0)],
  ['a text position', $.pair[1], Arr.at($.pair, 1), elementRead($.pair, 1)],
  ['a nullable tuple', $.maybe[1], Arr.at($.maybe, 1), elementRead($.maybe, 1)],
  ['an Option position', $.held[0], Arr.at($.held, 0), elementRead($.held, 0)],
  ['a position that may hold NaN or -0', $.real[0], Arr.at($.real, 0), elementRead($.real, 0)],
  ['a fixed position before a rest', $.head[0], Arr.at($.head, 0), elementRead($.head, 0)],
]

describe('a position spelled two ways is one term', () => {
  it.each(positions)('%s: one key, one fingerprint, one text', async (_name, path, at) => {
    expect(Node.$is('Path')(Path.nodeOf(at))).toBe(true)
    expect(Node.key(Path.nodeOf(at))).toBe(Node.key(Path.nodeOf(path)))
    expect(await Effect.runPromise(Artifact.fingerprint(at))).toBe(
      await Effect.runPromise(Artifact.fingerprint(path)),
    )
    expect(Expr.show(at)).toBe(Expr.show(path))
  })

  it('prints a position as JavaScript indexes it', () => {
    expect(Expr.show(Arr.at($.board, 1))).toBe('board[1]')
    expect(Expr.show($.maybe[0])).toBe('maybe[0]')
  })

  it.each([
    ['-0', Arr.at($.board, -0), 'board.0'],
    ['a literal term', Arr.at($.board, Expr.lit(2)), 'board.2'],
  ] as const)('%s is the position it names', (_name, at, path) => {
    const node = Path.nodeOf(at)
    expect(Node.$is('Path')(node) && Path.format(node.segments)).toBe(path)
  })

  it.each([
    ['a list', Arr.at($.list, 0)],
    ['a rest past the fixed positions', Arr.at($.head, 1)],
    ['a computed index', Arr.at($.board, $.pair[0])],
    ['a negative index of a rest', Arr.at($.head, -1)],
  ] as const)('%s stays an element read', (_name, at) => {
    const node = Path.nodeOf(at)
    expect(Node.$is('Call')(node) && node.op.id).toBe('arr.at')
  })
})

describe('a position answers as the element read at its index', () => {
  it.each(positions)('%s: evaluation', (_name, path, _at, read) => {
    for (const env of samples) expect(reference(path, env)).toEqual(reference(read, env))
  })

  it.each(positions)('%s: prepared and partial evaluation', async (_name, path) => {
    await inMemoryAgreement(path, samples)
  })

  it.each(positions)('%s: JavaScript', (_name, path) => {
    const compiled = jsReader(path)
    if (Result.isFailure(compiled)) throw compiled.failure
    expectJsAgrees(path, compiled.success, samples)
  })

  // The position reads its own Schema, so it knows at least what the element read knows of the
  // whole list: `pair[0]` cannot refuse though `pair[1]` may hold a NUL.
  it.each(positions)(
    '%s: cannotRefuse wherever the element read cannot',
    (_name, path, _at, read) => {
      if (cannotRefuse(Path.nodeOf(read))) expect(cannotRefuse(Path.nodeOf(path))).toBe(true)
    },
  )

  it('cannotRefuse reads the position, not the whole tuple', () => {
    expect(cannotRefuse(Path.nodeOf($.pair[0]))).toBe(true)
    expect(cannotRefuse(Path.nodeOf(elementRead($.pair, 0)))).toBe(false)
    expect(cannotRefuse(Path.nodeOf($.real[0]))).toBe(false)
  })

  it.each(positions)('%s: through the codec', async (_name, path) => {
    await codecRoundTrip(path, { env: Row.fields, result: Schema.Unknown }, samples)
  })

  it('readiness names nothing a reader of SQL or the solver refuses in a scalar position', () => {
    const sql = { _tag: 'sql', dialect: 'sqlite' } as const
    expect(Language.readiness(Eq.is($.board[1], 'X'), sql).unsupportedNodes).toEqual([])
    expect(Language.readiness(Eq.is(Arr.at($.board, 1), 'X'), sql).unsupportedNodes).toEqual([])
  })
})

describe('SQL reads a position as its element read', () => {
  const Stored = Schema.Struct({
    board: Row.fields.board,
    named: Schema.Struct({ '4': Schema.String }),
    nested: Schema.Tuple([Schema.Tuple([Schema.Int])]),
  })
  const r = Path.forSchema(Schema.Struct({ row: Stored }))
  const text = (expr: Expr.Expr<{ readonly row: typeof Stored.Type }, unknown>) => {
    const lowered = Sql.toValue(expr, { dialect: 'sqlite', rowPrefix: r.row })
    return Result.isSuccess(lowered) ? lowered.success.text : lowered.failure.message
  }

  it('reads a position of a tuple column, spelled either way', () => {
    expect(text(r.row.board[2])).toBe(`json_extract("board", '$[2]')`)
    expect(text(Arr.at(r.row.board, 2))).toBe(`json_extract("board", '$[2]')`)
  })

  it('reads a field a struct names by a number as its column, not as a position', () => {
    expect(text(r.row.named['4'])).toBe('"named_4"')
  })

  it('refuses a position inside a position, by name', () => {
    expect(text(r.row.nested[0][0])).toMatch(/reads inside a position/)
  })

  it('refuses a number no Schema places, which may be a position or a field', () => {
    const unplaced = Expr.fromNode<{ readonly row: typeof Stored.Type }, unknown>(
      Path.nodeOf(Path.make(['row', 'board', '2'])),
    )
    expect(text(unplaced)).toMatch(/^.*arr\.at: "row\.board\.2"/)
  })
})

describe('a position read over the state a list write leaves', () => {
  const State = Schema.Struct({ board: Row.fields.board, turn: Schema.Literals(['X', 'O']) })
  const e = Path.forEnv({
    state: State,
    input: Schema.Struct({ cell: Schema.Literals([0, 1, 2]) }),
  })
  const written = Arr.with(e.state.board, e.input.cell, e.state.turn)
  const writes = [{ target: ['board'], value: Path.nodeOf(written) }]
  const unfollowable = (segments: ReadonlyArray<string>, reason: string): Node.Node => {
    throw new Error(`${Path.format(segments)}: ${reason}`)
  }

  it.each([0, 1, 2] as const)('board[%i] is the element read of the written list', at => {
    const read = afterWrites(
      Path.nodeOf(Arr.at(e.state.board, at)),
      State.ast,
      writes,
      unfollowable,
    )
    expect(Node.key(read)).toBe(Node.key(Path.nodeOf(Arr.at(written, at))))
    for (const { board } of samples) {
      for (const cell of [0, 1, 2] as const) {
        const before = { state: { board, turn: 'O' as const }, input: { cell } }
        const after = [...board]
        after[cell] = 'O'
        expect(Expr.eval(Expr.fromNode(read), before)).toBe(after[at])
      }
    }
  })

  it('does not follow a read inside the element, which a list write gives no path to', () => {
    expect(() =>
      afterWrites(
        Path.nodeOf(Path.make(['state', 'board', '1', 'x'])),
        State.ast,
        writes,
        unfollowable,
      ),
    ).toThrow(/an operator computes/)
  })
})

describe('a rule over a stored board is a bundle of metakit/safe-int-k3@1', () => {
  const LINES = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ] as const
  const Board = Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell])
  const env = { state: Schema.Struct({ board: Board, turn: Schema.Literals(['X', 'O']) }) }
  const s = Path.forEnv(env)
  const won = For.any(For.table('lines', LINES), ({ each: line }) =>
    For.every(line, ({ each: i }) => Eq.is(Arr.at(s.state.board, i), s.state.turn)),
  )
  const profile = Language.safeIntK3

  it('encodes with a slot per position and the operators of the profile, and decodes to itself', async () => {
    const bundle = await Effect.runPromise(Artifact.encodeExprBundle(won, { env, profile }))
    expect(bundle.profile).toBe('metakit/safe-int-k3@1')
    expect(bundle.slots.map(slot => Path.format(slot.path))).toEqual([
      ...Array.from({ length: 9 }, (_, i) => `state.board.${i}`),
      'state.turn',
    ])
    expect(bundle.fingerprint).toBe(await Effect.runPromise(Artifact.fingerprint(won)))
    expect(
      await Effect.runPromise(
        Artifact.decodeBundle(JSON.parse(JSON.stringify(bundle)), { env, profile }),
      ),
    ).toEqual(bundle)
  })

  it('refuses the same rule over the board after a write, by its list operators', async () => {
    const after = Arr.with(s.state.board, 4, s.state.turn)
    const rule = For.every(For.table('line', [3, 4, 5]), ({ each: i }) =>
      Eq.is(Arr.at(after, i), s.state.turn),
    )
    const refused = await Effect.runPromise(
      Effect.flip(Artifact.encodeExprBundle(rule, { env, profile })),
    )
    expect(JSON.stringify(refused)).toMatch(/arr\.with/)
  })
})

describe('a position under the abstract checker and the solver', () => {
  const Game = Schema.Struct({ board: Row.fields.board, pair: Row.fields.pair })
  const g = Path.forSchema(Game)
  const named = samples.map(({ board, pair }) => ({ board, pair }))

  it('proves a bound a position keeps, and refutes one it breaks with a witness', async () => {
    const kept = Ord.lte(Num.add(Arr.at(g.pair, 0), 1), 10)
    const held = await proofs(Game, kept)
    expect(held.z3._tag).toBe('True')
    expect(contradictions(Game, held.z3, kept, named)).toEqual([])
    expect(contradictions(Game, held.abstract, kept, named)).toEqual([])

    const lost = Bool.not(Eq.is(Arr.at(g.board, 0), 'X'))
    const { abstract, z3 } = await proofs(Game, lost)
    expect(z3._tag).toBe('False')
    expect(contradictions(Game, z3, lost, named)).toEqual([])
    expect(contradictions(Game, abstract, lost, named)).toEqual([])
  })
})
