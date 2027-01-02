import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Expr from '../src/expr.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as For from '../src/ops/for.js'
import * as Num from '../src/ops/num.js'
import * as Str from '../src/ops/str.js'
import * as Path from '../src/path.js'

const Cell = Schema.Literals(['empty', 'X', 'O'])
const Board = Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell])
const Game = Schema.Struct({
  board: Board,
  mover: Schema.Literals(['X', 'O']),
})
type GameValue = Schema.Schema.Type<typeof Game>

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

describe('For compile-time iteration', () => {
  describe('tic-tac-toe win rule', () => {
    const state = Path.from(Game)

    const forWin = For.any(LINES, ({ each: line }) =>
      For.every(line, ({ each: i }) => Eq.is(Arr.at(state.board, i), state.mover)),
    )

    const handWin = Expr.any(
      ...LINES.map(line => Expr.all(...line.map(i => Eq.is(Arr.at(state.board, i), state.mover)))),
    )

    const boards: ReadonlyArray<{
      readonly label: string
      readonly game: GameValue
      readonly expected: boolean
    }> = [
      {
        label: 'empty board',
        game: {
          board: ['empty', 'empty', 'empty', 'empty', 'empty', 'empty', 'empty', 'empty', 'empty'],
          mover: 'X',
        },
        expected: false,
      },
      {
        label: 'top row win for X',
        game: {
          board: ['X', 'X', 'X', 'O', 'O', 'empty', 'empty', 'empty', 'empty'],
          mover: 'X',
        },
        expected: true,
      },
      {
        label: 'top row win for X checked for O',
        game: {
          board: ['X', 'X', 'X', 'O', 'O', 'empty', 'empty', 'empty', 'empty'],
          mover: 'O',
        },
        expected: false,
      },
      {
        label: 'anti-diagonal win for O',
        game: {
          board: ['X', 'X', 'O', 'empty', 'O', 'X', 'O', 'empty', 'empty'],
          mover: 'O',
        },
        expected: true,
      },
      {
        label: 'full draw board',
        game: {
          board: ['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X'],
          mover: 'X',
        },
        expected: false,
      },
    ]

    it('agrees with the hand-written rule on winning and non-winning boards', () => {
      for (const { label, game, expected } of boards) {
        expect(Expr.eval(forWin, game), label).toBe(expected)
        expect(Expr.eval(forWin, game), label).toBe(Expr.eval(handWin, game))
      }
    })

    it('produces the exact same Node.key and Artifact.fingerprint as the hand-written conjunction', async () => {
      expect(Node.key(Path.nodeOf(forWin))).toBe(Node.key(Path.nodeOf(handWin)))
      const forHash = await Effect.runPromise(Artifact.fingerprint(forWin))
      const handHash = await Effect.runPromise(Artifact.fingerprint(handWin))
      expect(forHash).toBe(handHash)
    })

    it('records origin metadata in side table without affecting Node.key or fingerprint', () => {
      const origin = For.originOf(Path.nodeOf(forWin))
      expect(Option.isSome(origin)).toBe(true)
      if (Option.isSome(origin)) {
        expect(origin.value.combination).toBe('any')
        expect(origin.value.source).toEqual(
          For.ForOriginSource.Table({ name: Option.none(), of: Node.Lit({ value: LINES }) }),
        )
        expect(origin.value.entries).toHaveLength(8)
        expect(origin.value.entries[0]!.key).toBe(0)
        const innerOrigin = For.originOf(origin.value.entries[0]!.node)
        expect(Option.isSome(innerOrigin)).toBe(true)
        if (Option.isSome(innerOrigin)) {
          expect(innerOrigin.value.combination).toBe('every')
          expect(innerOrigin.value.source).toEqual(
            For.ForOriginSource.Table({ name: Option.none(), of: Node.Lit({ value: LINES[0] }) }),
          )
          expect(innerOrigin.value.entries).toHaveLength(3)
        }
      }
      expect(Option.isNone(For.originOf(Path.nodeOf(handWin)))).toBe(true)
    })

    it('For.every over a 9-cell tuple agrees with Arr.every on non-refusing bodies', () => {
      const forFull = For.every(state.board, ({ each }) => Bool.not(Eq.is(each, 'empty')))
      const arrFull = Arr.every(state.board, each => Bool.not(Eq.is(each, 'empty')))
      for (const { label, game } of boards) {
        expect(Expr.eval(forFull, game), label).toBe(Expr.eval(arrFull, game))
      }
      const origin = For.originOf(Path.nodeOf(forFull))
      expect(Option.isSome(origin)).toBe(true)
      if (Option.isSome(origin)) {
        expect(origin.value.combination).toBe('every')
        expect(origin.value.source).toEqual(
          For.ForOriginSource.Tuple({ of: Path.nodeOf(state.board) }),
        )
        expect(origin.value.entries).toHaveLength(9)
      }
    })
  })

  describe('combinations across all sources', () => {
    it('supports For.every and For.any over constant tables, tuples, ranges, and fields', () => {
      const state = Path.from(Game)
      expect(
        Expr.eval(
          For.every([] as const, () => false),
          {},
        ),
      ).toBe(true)
      expect(
        Expr.eval(
          For.any([] as const, () => true),
          {},
        ),
      ).toBe(false)

      const anyXInFirstRow = For.any(For.range(0, 2), ({ each: i }) =>
        Eq.is(Arr.at(state.board, i), 'X'),
      )
      expect(
        Expr.eval(anyXInFirstRow, {
          board: ['empty', 'X', 'empty', 'empty', 'empty', 'empty', 'empty', 'empty', 'empty'],
          mover: 'X',
        }),
      ).toBe(true)
      expect(
        Expr.eval(anyXInFirstRow, {
          board: ['O', 'O', 'empty', 'X', 'empty', 'empty', 'empty', 'empty', 'empty'],
          mover: 'X',
        }),
      ).toBe(false)

      const origin = For.originOf(Path.nodeOf(anyXInFirstRow))
      expect(Option.isSome(origin)).toBe(true)
      if (Option.isSome(origin)) {
        expect(origin.value.source).toEqual(For.ForOriginSource.Range({ start: 0, end: 2 }))
        expect(origin.value.entries.map(e => e.key)).toEqual([0, 1, 2])
      }
    })

    it('supports mixed-type Schema.Tuple narrowing', () => {
      const Mixed = Schema.Struct({
        pair: Schema.Tuple([Schema.String, Schema.Int, Schema.Boolean]),
      })
      const state = Path.from(Mixed)
      const valid = For.every(state.pair, ({ each, index }) =>
        index === 0 ? Eq.is(each, 'ok') : index === 1 ? Num.gte(each, 10) : Eq.is(each, true),
      )
      expect(Expr.eval(valid, { pair: ['ok', 12, true] })).toBe(true)
      expect(Expr.eval(valid, { pair: ['ok', 5, true] })).toBe(false)
      expect(Expr.eval(valid, { pair: ['no', 12, true] })).toBe(false)
      expect(Expr.eval(valid, { pair: ['ok', 12, false] })).toBe(false)
    })

    it('supports For.count over tuples and ranges (including empty)', () => {
      const state = Path.from(Game)
      const xCount = For.count(state.board, ({ each }) => Eq.is(each, 'X'))
      expect(
        Expr.eval(xCount, {
          board: ['X', 'O', 'X', 'empty', 'X', 'empty', 'O', 'empty', 'empty'],
          mover: 'X',
        }),
      ).toBe(3)
      expect(
        Expr.eval(
          For.count([] as const, () => true),
          {},
        ),
      ).toBe(0)

      const evens = For.count(For.range(1, 5), ({ each }) => Eq.is(Num.rem(each, 2), 0))
      expect(Expr.eval(evens, {})).toBe(2)

      const origin = For.originOf(Path.nodeOf(xCount))
      expect(Option.isSome(origin)).toBe(true)
      if (Option.isSome(origin)) {
        expect(origin.value.combination).toBe('count')
      }
    })

    it('supports For.sum over ranges, tuples, and For.fields (including empty)', () => {
      expect(
        Expr.eval(
          For.sum([] as const, () => 10),
          {},
        ),
      ).toBe(0)
      expect(
        Expr.eval(
          For.sum(For.range(1, 4), ({ each }) => each),
          {},
        ),
      ).toBe(10)
      expect(
        Expr.eval(
          For.sum(For.range(5, 5), ({ each }) => each),
          {},
        ),
      ).toBe(5)

      const Vec3 = Schema.Struct({ x: Schema.Int, y: Schema.Int, z: Schema.Int })
      const vec = Path.from(Vec3)
      const total = For.sum(For.fields(vec), ({ each }) => each)
      expect(Expr.eval(total, { x: 2, y: 3, z: 5 })).toBe(10)

      const origin = For.originOf(Path.nodeOf(total))
      expect(Option.isSome(origin)).toBe(true)
      if (Option.isSome(origin)) {
        expect(origin.value.combination).toBe('sum')
        expect(origin.value.source).toEqual(For.ForOriginSource.Fields({ of: Path.nodeOf(vec) }))
        expect(origin.value.entries.map(e => e.key)).toEqual(['x', 'y', 'z'])
      }

      const Tuple3 = Schema.Struct({ nums: Schema.Tuple([Schema.Int, Schema.Int, Schema.Int]) })
      const t = Path.from(Tuple3)
      expect(
        Expr.eval(
          For.sum(t.nums, ({ each }) => each),
          { nums: [4, 5, 6] },
        ),
      ).toBe(15)
    })

    it('supports For.fields with heterogeneous field types', () => {
      const User = Schema.Struct({ name: Schema.String, age: Schema.Int })
      const user = Path.from(User)
      const ok = For.every(For.fields(user), ({ name, each }) =>
        name === 'age' ? Num.gte(each, 18) : Num.gt(Str.len(each), 0),
      )
      expect(Expr.eval(ok, { name: 'Ada', age: 30 })).toBe(true)
      expect(Expr.eval(ok, { name: '', age: 30 })).toBe(false)
      expect(Expr.eval(ok, { name: 'Ada', age: 12 })).toBe(false)
    })

    it('supports For.first returning the first non-null result or null', () => {
      expect(
        Expr.eval(
          For.first([] as const, () => 1),
          {},
        ),
      ).toBe(null)

      const state = Path.from(Game)
      const winningLine = For.first(LINES, ({ each: line, index }) =>
        Expr.when(
          For.every(line, ({ each: i }) => Eq.is(Arr.at(state.board, i), state.mover)),
          { then: index, else: null },
        ),
      )
      // Line 1 is [3, 4, 5], line 3 is [0, 3, 6]: both win, line 1 comes first.
      expect(
        Expr.eval(winningLine, {
          board: ['X', 'O', 'O', 'X', 'X', 'X', 'X', 'empty', 'empty'],
          mover: 'X',
        }),
      ).toBe(1)
      expect(
        Expr.eval(winningLine, {
          board: ['empty', 'empty', 'empty', 'empty', 'empty', 'empty', 'empty', 'empty', 'empty'],
          mover: 'X',
        }),
      ).toBe(null)

      const origin = For.originOf(Path.nodeOf(winningLine))
      expect(Option.isSome(origin)).toBe(true)
      if (Option.isSome(origin)) {
        expect(origin.value.combination).toBe('first')
      }
    })
  })

  describe('definition-time validation and K7 bounds', () => {
    it('throws naming Arr.every/Arr.any when given a Schema.Array or TupleWithRest', () => {
      const Dynamic = Schema.Struct({
        items: Schema.Array(Schema.Int),
        withRest: Schema.TupleWithRest(Schema.Tuple([Schema.Int]), [Schema.Int]),
        label: Schema.String,
      })
      const state = Path.from(Dynamic)

      expect(() =>
        // @ts-expect-error testing runtime refusal of Schema.Array
        For.every(state.items, ({ each }) => Num.gt(each, 0)),
      ).toThrow(/Arr\.every.*Arr\.any/)

      expect(() =>
        // @ts-expect-error testing runtime refusal of Schema.TupleWithRest
        For.any(state.withRest, ({ each }) => Num.gt(each, 0)),
      ).toThrow(/Arr\.every.*Arr\.any/)

      expect(() =>
        // @ts-expect-error testing runtime refusal of non-tuple Path
        For.every(state.label, () => true),
      ).toThrow(/Schema\.Tuple/)
    })

    it('throws on invalid For.range bounds and past-limit ranges', () => {
      expect(() => For.range(0, 5000)).toThrow(/0\.\.5000.*2048/)
      expect(() => For.range(5, 2)).toThrow(/start.*<=.*end/)
      expect(() => For.range(1.5, 3)).toThrow(/safe integers/)
      // @ts-expect-error testing runtime refusal of NaN bound
      expect(() => For.range(0, Number.NaN)).toThrow(/safe integers/)
    })

    it('throws when expanded node count exceeds K7 maxNodes limit', () => {
      const state = Path.from(Game)
      // 600 iterations * 5 nodes per Eq.is(Arr.at(...), ...) > 2048 nodes
      expect(() =>
        For.every(For.range(0, 599), ({ each }) => Eq.is(Num.add(each, 1), Num.add(each, 1))),
      ).toThrow(/range\(0\.\.599\).*2048/)

      const hugeTable = Array.from({ length: 2100 }, (_, i) => i)
      let calls = 0
      expect(() =>
        For.every(hugeTable, () => {
          calls++
          return true
        }),
      ).toThrow(/table\(2100\).*2048/)
      // Refused from the table's length, before any body is built.
      expect(calls).toBe(0)

      // Sanity: a small range with state works
      expect(
        Expr.eval(
          For.every(For.range(0, 2), ({ each: i }) => Eq.is(Arr.at(state.board, i), 'empty')),
          {
            board: ['empty', 'empty', 'empty', 'X', 'O', 'X', 'O', 'X', 'O'],
            mover: 'X',
          },
        ),
      ).toBe(true)
    })

    it('throws in For.fields when given a non-struct, Record, or nullable struct path', () => {
      const Scalar = Schema.Struct({ n: Schema.Int })
      const s = Path.from(Scalar)
      expect(() =>
        // @ts-expect-error testing runtime refusal of non-struct path
        For.fields(s.n),
      ).toThrow(/Schema\.Struct/)

      const untyped = Path.of<{ readonly a: number }>()
      expect(() => For.fields(untyped)).toThrow(/Schema\.Struct/)

      const RecPath = Path.from(Schema.Record(Schema.String, Schema.Int))
      expect(() =>
        // @ts-expect-error testing runtime refusal of Schema.Record
        For.fields(RecPath),
      ).toThrow(/Schema\.Struct/)

      const Nullable = Path.from(
        Schema.Struct({ inner: Schema.NullOr(Schema.Struct({ a: Schema.Int })) }),
      )
      expect(() =>
        // @ts-expect-error testing runtime refusal of nullable struct path
        For.fields(Nullable.inner),
      ).toThrow(/Schema\.Struct/)
    })

    it('1-element For preserves inner For origin without creating a WeakMap cycle', () => {
      const state = Path.from(Game)
      const inner = For.every([0, 1] as const, ({ each }) => Eq.is(Arr.at(state.board, each), 'X'))
      const outer = For.any([0] as const, () => inner)
      expect(Path.nodeOf(outer)).not.toBe(Path.nodeOf(inner))
      expect(Node.key(Path.nodeOf(outer))).toBe(Node.key(Path.nodeOf(inner)))
      const innerOrigin = For.originOf(Path.nodeOf(inner))
      const outerOrigin = For.originOf(Path.nodeOf(outer))
      expect(Option.isSome(innerOrigin) && innerOrigin.value.combination).toBe('every')
      expect(Option.isSome(outerOrigin) && outerOrigin.value.combination).toBe('any')
    })
  })
})
