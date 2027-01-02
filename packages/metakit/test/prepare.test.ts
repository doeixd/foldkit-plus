import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Arr, Bool, Eq, Expr, Node, Opt, Num, Ord, Str } from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'
import * as Operation from '../src/operation.js'
import { evalNode } from '../src/ops/eval.js'

const Account = Schema.Struct({
  balance: Schema.Int,
  reserved: Schema.Int,
  tier: Schema.Literals(['free', 'pro', 'enterprise']),
  note: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
})

const Scale = Operation.define({
  id: 'math.scale',
  version: 1,
  args: [Schema.Int, Schema.Int] as const,
  returns: Schema.Int,
  nulls: 'strict',
})

const mathImpls = Operation.implementations(
  'math-js',
  Operation.implement(Scale, (a, b) => a * b),
)

describe('Interpreter.prepare (#645 P2)', () => {
  it('runs a computed index once even when a list position refuses', () => {
    let calls = 0
    const foreign = Operation.implementations(
      'counted',
      Operation.implement(Scale, (a, b) => {
        calls++
        return a * b
      }),
    )
    const { tags, reserved } = Path.forSchema(
      Schema.Struct({ tags: Schema.Array(Schema.String), reserved: Schema.Int }),
    )
    const expr = Arr.at(tags, Scale(reserved, 1))
    const plan = Effect.runSync(
      Interpreter.prepare(expr).pipe(Effect.provide(Interpreter.withForeign(foreign))),
    )
    const env = { tags: new Array<string>(1), reserved: 0 }
    const expected = Result.merge(Expr.evalResult(expr, env, { foreign }))
    expect(expected).toMatchObject({ reason: 'unsupported', at: 'path' })
    expect(calls).toBe(1)
    expect(plan.evaluateSync(env)).toEqual(expected)
    expect(calls).toBe(2)
    expect(Result.merge(Effect.runSync(Effect.result(plan.evaluate(env))))).toEqual(expected)
    expect(calls).toBe(3)
  })

  it('reports delegation for a foreign argument held by its Schema', () => {
    const kind = Operation.define({
      id: 'value.kind',
      version: 1,
      args: [Schema.Unknown],
      returns: Schema.String,
    })
    const foreign = Operation.implementations(
      'kind',
      Operation.implement(kind, x => typeof x),
    )
    const { value } = Path.forSchema(Schema.Struct({ value: Schema.Unknown }))
    const plan = Effect.runSync(
      Interpreter.prepare(kind(value)).pipe(Effect.provide(Interpreter.withForeign(foreign))),
    )
    expect(plan.strategy).toBe('hybrid')
    expect(plan.evaluateSync({ value: 'x' })).toBe('string')
  })

  it('reads a Set at the selected position of a list passed through a choice', () => {
    const row = Path.forSchema(
      Schema.Struct({ xs: Schema.Array(Schema.Unknown), flag: Schema.Boolean }),
    )
    const state = { xs: [10, new Set(['a'])], flag: true }
    for (const list of [
      row.xs,
      Expr.when(row.flag, { then: row.xs, else: [] }),
      Opt.getOrElse(row.xs, []),
    ]) {
      const term = Arr.at(list, 1)
      const plan = Effect.runSync(Interpreter.prepare(term))
      expect(Expr.evaluate(term, state)).toEqual(['a'])
      expect(plan.evaluateSync(state)).toEqual(['a'])
    }
  })

  it('withholds evidence when the table implements another operation of the same name and version', () => {
    const Other = Operation.define({
      id: 'math.scale',
      version: 1,
      args: [Schema.String, Schema.String],
      returns: Schema.String,
      nulls: 'strict',
    })
    const table = Operation.implementations(
      'strings',
      Operation.implement(Other, (a, b) => a + b),
    )
    const plan = Effect.runSync(
      Interpreter.prepare(Scale(Expr.lit(2), 3), {
        foreignIdentities: [[Other, Option.some('concat-v1')]],
      }).pipe(Effect.provide(Interpreter.withForeign(table))),
    )
    expect(Option.isSome(plan.fingerprint)).toBe(true)
    expect(Node.isRefusal(plan.evaluateSync({}))).toBe(true)
    expect(Option.isNone(plan.evidenceKey)).toBe(true)
  })

  it('reads evidence options once and keys the plan by those values', async () => {
    const expr = Expr.lit(1)
    const assumptions = { scale: 2 }
    let reads = 0
    const plan = await Effect.runPromise(
      Interpreter.prepare(expr, {
        get assumptions() {
          return ++reads === 1 ? assumptions : { scale: 3 }
        },
      }),
    )
    const stable = await Effect.runPromise(Interpreter.prepare(expr, { assumptions }))
    expect(reads).toBe(1)
    expect(Option.isSome(plan.evidenceKey)).toBe(true)
    expect(plan.evidenceKey).toEqual(stable.evidenceKey)
  })

  it('uses one checked implementation table for both the evidence and the plan', async () => {
    const expr = Scale(Expr.lit(3), 2)
    let reads = 0
    const plan = await Effect.runPromise(
      Interpreter.prepare(expr, { foreignIdentities: [[Scale, Option.some('math-js')]] }).pipe(
        Effect.provideService(Interpreter.Interpreter, {
          ...Interpreter.memoryBackend,
          get foreign() {
            reads++
            return reads === 1 ? mathImpls : Interpreter.memoryBackend.foreign
          },
        }),
      ),
    )
    expect(Option.isSome(plan.evidenceKey)).toBe(true)
    expect(plan.evaluateSync({})).toBe(6)
    expect(reads).toBe(1)
  })

  it('refuses an unmade table even for a compiled literal', async () => {
    const foreign = { ...mathImpls }
    const expr = Expr.lit(1)
    const plan = await Effect.runPromise(
      Interpreter.prepare(expr).pipe(
        Effect.provideService(Interpreter.Interpreter, { ...Interpreter.memoryBackend, foreign }),
      ),
    )
    expect(Option.isNone(plan.evidenceKey)).toBe(true)
    const refusal = evalNode(Path.nodeOf(expr), {}, foreign)
    expect(refusal).toMatchObject({ reason: 'unsupported', at: 'options.foreign' })
    expect(plan.evaluateSync({})).toEqual(refusal)
    expect(await Effect.runPromise(Effect.flip(plan.evaluate({})))).toEqual(refusal)
  })

  it('returns the same refusal as evaluation at the root of a path', async () => {
    const env = new Node.Refusal({ reason: 'failed', at: 'root', detail: 'example' })
    for (const path of [Path.forSchema(Schema.Unknown), Path.root<unknown>()]) {
      const plan = await Effect.runPromise(Interpreter.prepare(path))
      const expected = evalNode(Path.nodeOf(path), env)
      expect(plan.evaluateSync(env)).toEqual(expected)
      expect(await Effect.runPromise(Effect.flip(plan.evaluate(env)))).toEqual(expected)
    }
  })

  it('matches evalNode identically across scalars, paths, If, Match, nulls, refusals, and foreign ops', async () => {
    const expr = Expr.in({ acc: Account }, ({ acc }) =>
      Expr.when(Bool.and(Ord.gte(acc.balance, acc.reserved), Bool.not(Opt.isNone(acc.note))), {
        then: Expr.matchOrElse(
          acc.tier,
          {
            free: Scale(Num.sub(acc.balance, acc.reserved), 1),
            pro: Scale(Num.sub(acc.balance, acc.reserved), 2),
          },
          Scale(Num.sub(acc.balance, acc.reserved), 3),
        ),
        else: Num.neg(Str.len(Opt.getOrElse(acc.note, ''))),
      }),
    )

    const plan = await Effect.runPromise(
      Interpreter.prepare(expr, {
        foreignIdentities: [[Scale, Option.some('js-v1')]],
      }).pipe(Effect.provide(Interpreter.withForeign(mathImpls))),
    )

    expect(plan.portable).toBe(true)
    expect(plan.strategy).toBe('compiled')
    expect(Option.isSome(plan.fingerprint)).toBe(true)
    expect(Option.isSome(plan.evidenceKey)).toBe(true)

    const cases = [
      { acc: { balance: 100, reserved: 20, tier: 'free' as const, note: 'ok', tags: [] } },
      { acc: { balance: 100, reserved: 20, tier: 'pro' as const, note: 'ok', tags: [] } },
      { acc: { balance: 100, reserved: 20, tier: 'enterprise' as const, note: 'ok', tags: [] } },
      { acc: { balance: 10, reserved: 50, tier: 'pro' as const, note: 'short', tags: [] } },
      { acc: { balance: 100, reserved: 20, tier: 'pro' as const, note: null, tags: [] } },
      // Safe-integer overflow refusal must match reference eval identically
      {
        acc: {
          balance: Number.MAX_SAFE_INTEGER,
          reserved: 0,
          tier: 'pro' as const,
          note: 'overflow',
          tags: [],
        },
      },
      // NUL byte refusal in text must match reference eval identically
      { acc: { balance: 10, reserved: 50, tier: 'free' as const, note: 'a\u0000b', tags: [] } },
    ]

    for (const env of cases) {
      const ref = evalNode(Path.nodeOf(expr), env, mathImpls)
      const got = plan.evaluateSync(env)
      if (Node.isRefusal(ref)) {
        expect(Node.isRefusal(got)).toBe(true)
        if (Node.isRefusal(got)) expect(got.reason).toBe(ref.reason)
        const effErr = await Effect.runPromise(Effect.flip(plan.evaluate(env)))
        expect(effErr.reason).toBe(ref.reason)
      } else {
        expect(got).toEqual(ref)
        expect(await Effect.runPromise(plan.evaluate(env))).toEqual(ref)
      }
    }
  })

  it('uses hybrid strategy for Rows and Opaque and drops evidenceKey when foreign identity is none', async () => {
    const rowsExpr = Expr.in({ acc: Account }, ({ acc }) =>
      Arr.any(acc.tags, tag => Eq.is(tag, 'vip')),
    )
    const rowsPlan = await Effect.runPromise(Interpreter.prepare(rowsExpr))
    expect(rowsPlan.strategy).toBe('hybrid')
    expect(rowsPlan.portable).toBe(true)
    expect(
      rowsPlan.evaluateSync({
        acc: { balance: 0, reserved: 0, tier: 'free', note: null, tags: ['a', 'vip'] },
      }),
    ).toBe(true)

    const opaqueExpr = Expr.opaque({ name: 'host' }, () => 42)
    const opaquePlan = await Effect.runPromise(Interpreter.prepare(opaqueExpr))
    expect(opaquePlan.strategy).toBe('hybrid')
    expect(opaquePlan.portable).toBe(false)
    expect(Option.isNone(opaquePlan.fingerprint)).toBe(true)
    expect(Option.isNone(opaquePlan.evidenceKey)).toBe(true)
    expect(opaquePlan.evaluateSync({} as never)).toBe(42)

    const anonPlan = await Effect.runPromise(
      Interpreter.prepare(rowsExpr, {
        foreignIdentities: [[Scale, Option.none()]],
      }),
    )
    expect(Option.isSome(anonPlan.fingerprint)).toBe(true)
    expect(Option.isNone(anonPlan.evidenceKey)).toBe(true)
  })

  it('handles unmatched Match without otherwise by returning unmatched Refusal', async () => {
    const expr = Expr.in({ acc: Account }, ({ acc }) =>
      Expr.match(acc.tier, { free: 1, pro: 2, enterprise: 3 }),
    )
    const plan = await Effect.runPromise(Interpreter.prepare(expr))
    const bad = plan.evaluateSync({
      acc: { balance: 0, reserved: 0, tier: 'unknown' as never, note: null, tags: [] },
    })
    expect(Node.isRefusal(bad)).toBe(true)
    if (Node.isRefusal(bad)) expect(bad.reason).toBe('unmatched')
  })

  it('drops evidenceKey when a required foreign identity is omitted and normalizes Lit(undefined) to null', async () => {
    const foreignExpr = Expr.in({ acc: Account }, ({ acc }) => Scale(acc.balance, 2))
    const omittedPlan = await Effect.runPromise(
      Interpreter.prepare(foreignExpr).pipe(Effect.provide(Interpreter.withForeign(mathImpls))),
    )
    expect(Option.isSome(omittedPlan.fingerprint)).toBe(true)
    expect(Option.isNone(omittedPlan.evidenceKey)).toBe(true)

    const undefExpr = Expr.fromNode(Node.Lit({ value: undefined }))
    const undefPlan = await Effect.runPromise(Interpreter.prepare(undefExpr))
    expect(undefPlan.evaluateSync({} as never)).toBeNull()
    expect(undefPlan.evaluateSync({} as never)).toEqual(evalNode(Path.nodeOf(undefExpr), {}))
  })
})
