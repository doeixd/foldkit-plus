/**
 * `Expr.andThen` and `Expr.orElse` (W12 item 18, row 60): JavaScript's `&&` and `||` for
 * booleans, a `when` with the caller's null policy. A refused operand in the branch not taken
 * does not refuse; the branch taken's does. Every reader answers as the model of the contract
 * below does: evaluation, the interpreter, `Compile`, SQL on SQLite and the solver.
 */
import { DatabaseSync } from 'node:sqlite'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Expr, Node, Num, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

const Bounded = Schema.Int.check(Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }))
const Env = Schema.Struct({
  p: Schema.NullOr(Schema.Boolean),
  n: Schema.NullOr(Bounded),
  m: Schema.NullOr(Bounded),
})
type Env = typeof Env.Type
const $ = Path.from(Env)

// `m * m * 10^9` is outside the safe integers (a refusal) for every `m` past 3000.
const refusing = Ord.gt(Num.mul(Num.mul($.m, $.m), 1_000_000_000), 0)
const steady = Ord.lt($.m, 4)

const lefts = { 'a boolean column': $.p, 'a comparison': Ord.gt($.n, 0) }
const rights = { 'a steady operand': steady, 'a refusing operand': refusing }
const policies = {
  Null: Expr.NullAs.Null(),
  False: Expr.NullAs.False(),
  True: Expr.NullAs.True(),
} as const

// Every combination of the columns, so each left and right answer meets every other.
const envs: ReadonlyArray<Env> = [null, true, false].flatMap(p =>
  [null, -1, 0, 5].flatMap(n => [null, 0, 3, 5000, -5000, 1_000_000].map(m => ({ p, n, m }))),
)

type Answer = boolean | null | Node.Refusal

const answerOf = (term: Expr.Expr<Env, unknown>, env: Env): Answer =>
  Result.merge(Expr.evalResult(term, env)) as Answer

/**
 * The contract, written out: the left operand is read first, and the right only where its
 * branch is taken, so a refusal the right gives where it is not taken never appears.
 */
const model = (
  op: 'andThen' | 'orElse',
  nulls: Expr.NullAs['_tag'],
  left: Answer,
  right: () => Answer,
): Answer => {
  if (Node.isRefusal(left)) return left
  const decided = left === null ? { Null: null, False: false, True: true }[nulls] : left
  if (decided === null) return null
  return op === 'andThen' ? (decided ? right() : false) : decided ? true : right()
}

const built = {
  andThen: Expr.andThen,
  orElse: Expr.orElse,
} as const

const terms = (['andThen', 'orElse'] as const).flatMap(op =>
  Object.entries(policies).flatMap(([nulls, policy]) =>
    Object.entries(lefts).flatMap(([leftName, left]) =>
      Object.entries(rights).map(([rightName, right]) => ({
        name: `${op} of ${leftName} and ${rightName}, null as ${nulls}`,
        op,
        nulls: nulls as Expr.NullAs['_tag'],
        left,
        right,
        term: built[op](left, right, policy) as Expr.Expr<Env, boolean | null>,
      })),
    ),
  ),
)

const expected = (entry: (typeof terms)[number], env: Env): Answer =>
  model(entry.op, entry.nulls, answerOf(entry.left, env), () => answerOf(entry.right, env))

const reason = (answer: unknown): string | undefined =>
  Node.isRefusal(answer) ? answer.reason : undefined

describe('a refused operand', () => {
  const refusedEnv: Env = { p: false, n: 1, m: 5000 }
  const takenEnv: Env = { p: true, n: 1, m: 5000 }

  it('in the branch not taken does not refuse, where bool.and refuses', () => {
    expect(answerOf(Expr.andThen($.p, refusing, Expr.NullAs.Null()), refusedEnv)).toBe(false)
    expect(reason(answerOf(Bool.and($.p, refusing), refusedEnv))).toBe('unsafe-integer')
  })

  it('in the branch not taken does not refuse, where bool.or refuses', () => {
    expect(answerOf(Expr.orElse($.p, refusing, Expr.NullAs.Null()), takenEnv)).toBe(true)
    expect(reason(answerOf(Bool.or($.p, refusing), takenEnv))).toBe('unsafe-integer')
  })

  it('in the branch taken refuses, with its own reason', () => {
    expect(reason(answerOf(Expr.andThen($.p, refusing, Expr.NullAs.Null()), takenEnv))).toBe(
      'unsafe-integer',
    )
    expect(reason(answerOf(Expr.orElse($.p, refusing, Expr.NullAs.Null()), refusedEnv))).toBe(
      'unsafe-integer',
    )
  })

  it('on the left refuses, whichever policy and right operand', () => {
    const leftRefused = Ord.gt(Num.mul(Num.mul($.m, $.m), 1_000_000_000), 0)
    for (const policy of Object.values(policies)) {
      for (const op of [Expr.andThen, Expr.orElse]) {
        expect(reason(answerOf(op(leftRefused, steady, policy), takenEnv))).toBe('unsafe-integer')
      }
    }
  })
})

describe('a null left operand', () => {
  const nullEnv: Env = { p: null, n: 1, m: 5000 }
  const ok: Env = { p: null, n: 1, m: 1 }

  it.each([
    ['andThen', 'Null', null, null],
    ['andThen', 'False', false, false],
    ['andThen', 'True', 'refused', true],
    ['orElse', 'Null', null, null],
    ['orElse', 'False', 'refused', true],
    ['orElse', 'True', true, true],
  ] as const)(
    '%s with null as %s: a refusing right gives %s, a steady one %s',
    (name, nulls, whenRefusing, whenSteady) => {
      const op = built[name]
      const policy = policies[nulls]
      const refusedAnswer = answerOf(op($.p, refusing, policy), nullEnv)
      if (whenRefusing === 'refused') expect(reason(refusedAnswer)).toBe('unsafe-integer')
      else expect(refusedAnswer).toBe(whenRefusing)
      expect(answerOf(op($.p, steady, policy), ok)).toBe(whenSteady)
    },
  )
})

describe('every reader answers as the contract does', () => {
  it('draws every kind of answer, so an agreement is not an agreement over nothing', () => {
    for (const entry of terms) {
      const kinds = new Set(
        envs.map(env => String(reason(expected(entry, env)) ?? expected(entry, env))),
      )
      expect([...kinds].length, entry.name).toBeGreaterThanOrEqual(2)
    }
    const all = new Set(
      terms.flatMap(entry =>
        envs.map(env => String(reason(expected(entry, env)) ?? expected(entry, env))),
      ),
    )
    expect([...all].sort()).toEqual(['false', 'null', 'true', 'unsafe-integer'])
  })

  it.each(terms.map(entry => [entry.name, entry] as const))('%s: evaluation', (_, entry) => {
    for (const env of envs) {
      expect(answerOf(entry.term, env), JSON.stringify(env)).toEqual(expected(entry, env))
    }
  })

  it.each(terms.map(entry => [entry.name, entry] as const))(
    '%s: the interpreter and Compile',
    async (_, entry) => {
      const prepared = await Effect.runPromise(Interpreter.prepare(entry.term))
      const compiled = Compile.expr(entry.term)
      for (const env of envs) {
        const want = expected(entry, env)
        const preparedAnswer = prepared.evaluateSync(env)
        expect(reason(preparedAnswer) ?? preparedAnswer, JSON.stringify(env)).toEqual(
          reason(want) ?? want,
        )
        const answer = compiled(env)
        expect(answer.ok ? answer.value : answer.refusal.reason, JSON.stringify(env)).toEqual(
          reason(want) ?? want,
        )
      }
    },
  )

  it('SQLite, as a value: a refusal is NULL', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE "rows" ("id" INTEGER PRIMARY KEY, "p" INTEGER, "n" INTEGER, "m" INTEGER)')
    const insert = db.prepare('INSERT INTO "rows" VALUES (?,?,?,?)')
    envs.forEach((env, id) => insert.run(id, env.p === null ? null : env.p ? 1 : 0, env.n, env.m))
    try {
      for (const entry of terms) {
        const select = Result.getOrThrow(
          Sql.toValue(entry.term, { dialect: 'sqlite', rowPrefix: Path.root() }),
        )
        const found = db
          .prepare(`SELECT "id", ${select.text} AS "value" FROM "rows" ORDER BY "id"`)
          .all(...(select.params as Array<never>))
        const sqlOf = (answer: Answer) =>
          Node.isRefusal(answer) || answer === null ? null : answer ? 1 : 0
        expect(
          found.map(row => row['value']),
          entry.name,
        ).toEqual(envs.map(env => sqlOf(expected(entry, env))))
      }
    } finally {
      db.close()
    }
  })

  describe('the solver', () => {
    const Row = Schema.Struct({ n: Bounded, m: Bounded })
    const r = Path.from(Row)
    const alwaysTrue = Ord.lte(r.n, 1_000_000)
    const bigSquare = Ord.gt(Num.mul(Num.mul(r.m, r.m), 1_000_000_000), 0)

    it('proves what the branch taken says, though the other operand can refuse', async () => {
      const proof = await Effect.runPromise(
        Prove.invariant(Row, Expr.orElse(alwaysTrue, bigSquare, Expr.NullAs.Null())),
      )
      expect(Verdict.isTrue(proof)).toBe(true)
    })

    it('does not prove it for bool.or, which refuses where its other operand does', async () => {
      const proof = await Effect.runPromise(Prove.invariant(Row, Bool.or(alwaysTrue, bigSquare)))
      expect(Verdict.isFalse(proof)).toBe(true)
    })
  })
})
