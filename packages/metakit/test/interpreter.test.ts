import { Effect, Exit, Layer, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Fn from '../src/fn.js'
import * as Interpreter from '../src/interpreter.js'
import * as Num from '../src/ops/num.js'
import * as Operation from '../src/operation.js'
import * as Path from '../src/path.js'
import * as Policy from '../src/policy.js'
import * as Transition from '../src/transition.js'

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int,
})
const Principal = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(['admin', 'viewer']),
})

const doubleOp = Operation.define({
  id: 'math.double',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})

const tripleOp = Operation.define({
  id: 'math.triple',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})

const doubleImpl = Operation.implement(doubleOp, n => n * 2)
const tripleImpl = Operation.implement(tripleOp, n => n * 3)

describe('metakit/interpreter (Effect service & composable layers)', () => {
  it('runs memory calls once per execution and never while describing them', async () => {
    const seen: number[] = []
    const measured = Operation.implement(doubleOp, n => {
      seen.push(n)
      return n * 2
    })
    const memory = Interpreter.makeMemoryBackend({
      foreign: Operation.implementations('measured', measured),
    })
    const credit = Transition.make({
      state: Account,
      input: Schema.Struct({ amount: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.balance, doubleOp(input.amount))],
    })
    const bonus = Fn.make({ amount: Schema.Int }, ({ amount }) => doubleOp(amount))
    const state = { id: 'a', balance: 7 }
    const calls = Effect.all([
      memory.eval(doubleOp(Path.from(Account).balance), state),
      memory.step(credit, state, { amount: 9 }),
      memory.runFn(bonus, { amount: 11 }),
    ])
    expect(seen).toEqual([])
    for (let i = 0; i < 2; i++) {
      const [value, step, result] = await Effect.runPromise(calls)
      expect([value, step.state.balance, result]).toEqual([14, 18, 22])
    }
    expect(seen).toEqual([7, 9, 11, 7, 9, 11])
  })

  it('reports a rejected interpreter configuration when its layer is built', async () => {
    const options = { allowlist: [{ ...doubleOp.descriptor }] }
    const layer = Interpreter.layer(options)
    options.allowlist.length = 0
    const exit = await Effect.runPromiseExit(Effect.scoped(Layer.build(layer)))
    expect(Exit.isFailure(exit) && String(exit.cause)).toMatch(/did not make/)
  })

  it('supports yield* Interpreter.Interpreter directly and zero-config ambient helpers', async () => {
    const acc = Path.from(Account)
    const doubled = Num.add(acc.balance, acc.balance)

    const out = await Effect.runPromise(
      Effect.gen(function* () {
        const interp = yield* Interpreter.Interpreter
        const val = yield* interp.eval(doubled, { id: 'a1', balance: 21 })
        const verdict = yield* Interpreter.judge(Num.gt(acc.balance, 10), { balance: 21 })
        return { name: interp.name, val, verdict: verdict._tag }
      }),
    )

    expect(out).toEqual({ name: 'memory', val: 42, verdict: 'True' })
  })

  it('threads ambient foreign implementations via Interpreter.layer and withForeign across Expr, Transition, Fn, and Policy', async () => {
    const acc = Path.from(Account)
    const doubledExpr = doubleOp(acc.balance)

    const DoubleDeposit = Transition.make({
      state: Account,
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ input }) => Num.gt(input.amount, 0),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.add(state.balance, doubleOp(input.amount))),
      ],
    })

    const BonusFn = Fn.make({ amount: Schema.Int }, ({ amount }) => tripleOp(amount))

    const AccountPolicy = Policy.make({
      row: Account,
      principal: Principal,
      rules: ({ row }) => ({
        highValue: Num.gte(doubleOp(row.balance), 100),
      }),
    })

    const baseLayer = Interpreter.layer({
      foreign: Operation.implementations('math-double', doubleImpl),
    })
    const composedLayer = Interpreter.withForeign(
      Operation.implementations('math-triple', tripleImpl),
    ).pipe(Layer.provide(baseLayer))

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const e = yield* Interpreter.evalExpr(doubledExpr, { id: 'a1', balance: 15 })
        const next = yield* Interpreter.run(
          DoubleDeposit,
          { id: 'a1', balance: 10 },
          { amount: 25 },
        )
        const fnVal = yield* Interpreter.runFn(BonusFn, { amount: 7 })
        const allowed = yield* Interpreter.allow(AccountPolicy, AccountPolicy.rules.highValue, {
          row: { id: 'a1', balance: 50 },
          principal: { id: 'u1', role: 'viewer' },
        })
        return { e, next, fnVal, allowed }
      }).pipe(Effect.provide(composedLayer)),
    )

    expect(result).toEqual({
      e: 30,
      next: { id: 'a1', balance: 60 },
      fnVal: 21,
      allowed: true,
    })
  })

  it('sandboxes foreign ops via withAllowlist (allows listed ops, refuses unlisted ops)', async () => {
    const acc = Path.from(Account)
    const fullLayer = Interpreter.layer({
      foreign: Operation.implementations('math', doubleImpl, tripleImpl),
    })
    const sandboxLayer = Interpreter.withAllowlist([doubleOp.descriptor]).pipe(
      Layer.provide(fullLayer),
    )

    const ok = await Effect.runPromise(
      Interpreter.evalExpr(doubleOp(acc.balance), { id: 'a', balance: 5 }).pipe(
        Effect.provide(sandboxLayer),
      ),
    )
    expect(ok).toBe(10)

    const exit = await Effect.runPromiseExit(
      Interpreter.evalExpr(tripleOp(acc.balance), { id: 'a', balance: 5 }).pipe(
        Effect.provide(sandboxLayer),
      ),
    )
    expect(Exit.isFailure(exit)).toBe(true)
  })

  it('records structured events via withObserver and composes with withTracing', async () => {
    const events: Array<Interpreter.InterpreterEvent> = []
    const acc = Path.from(Account)

    const observedLayer = Interpreter.withTracing().pipe(
      Layer.provide(
        Interpreter.withObserver(event =>
          Effect.sync(() => {
            events.push(event)
          }),
        ),
      ),
    )

    const val = await Effect.runPromise(
      Effect.gen(function* () {
        const v = yield* Interpreter.evalExpr(Num.add(acc.balance, 5), { id: 'a', balance: 10 })
        yield* Interpreter.judge(Num.gt(acc.balance, 0), { balance: 10 })
        return v
      }).pipe(Effect.provide(observedLayer)),
    )

    expect(val).toBe(15)
    expect(events.map(e => e.kind)).toEqual(['eval', 'judge'])
    expect(events[0]?.kind === 'eval' && events[0].ok).toBe(true)
    expect(events[1]?.kind === 'judge' && events[1].verdict).toBe('True')
  })

  it('names the rule it allowed in its event, and refuses a rule of another policy', async () => {
    const events: Array<Interpreter.InterpreterEvent> = []
    const make = () =>
      Policy.make({
        row: Account,
        principal: Principal,
        rules: ({ row }) => ({ positive: Num.gt(row.balance, 0) }),
      })
    const policy = make()
    const env = { row: { id: 'a', balance: 1 }, principal: { id: 'u', role: 'viewer' as const } }
    const observed = Interpreter.withObserver(event =>
      Effect.sync(() => {
        events.push(event)
      }),
    )
    const allowed = await Effect.runPromise(
      Interpreter.allow(policy, policy.rules.positive, env).pipe(Effect.provide(observed)),
    )
    expect(allowed).toBe(true)
    expect(events.map(e => e.kind === 'allow' && e.rule)).toEqual(['positive'])

    const foreign = await Effect.runPromiseExit(
      Interpreter.allow(policy, make().rules.positive, env).pipe(
        Effect.provide(Interpreter.layer()),
      ),
    )
    expect(Exit.isFailure(foreign) && String(foreign.cause)).toContain(
      'Interpreter.allow: the rule named "positive" is not a member of this definition',
    )
  })

  it('preserves observer middleware when withForeign or withAllowlist is layered on top, and blocks step foreign smuggling', async () => {
    const events: Array<Interpreter.InterpreterEvent> = []
    const acc = Path.from(Account)

    // Layer order: withAllowlist -> withForeign -> withObserver (observer is UNDER withForeign/withAllowlist)
    const stackedLayer = Interpreter.withAllowlist([doubleOp.descriptor]).pipe(
      Layer.provide(
        Interpreter.withForeign(Operation.implementations('math', doubleImpl, tripleImpl)),
      ),
      Layer.provide(
        Interpreter.withObserver(event =>
          Effect.sync(() => {
            events.push(event)
          }),
        ),
      ),
    )

    const TripleTransition = Transition.make({
      state: Account,
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ input }) => Num.gt(input.amount, 0),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.add(state.balance, tripleOp(input.amount))),
      ],
    })

    const out = await Effect.runPromise(
      Interpreter.evalExpr(doubleOp(acc.balance), { id: 'a', balance: 6 }).pipe(
        Effect.provide(stackedLayer),
      ),
    )
    expect(out).toBe(12)
    expect(events.map(e => e.kind)).toEqual(['eval'])

    // Attempting to smuggle disallowed `tripleImpl` via caller options must be refused by allowlist
    const smuggledExit = await Effect.runPromiseExit(
      Interpreter.step(TripleTransition, { id: 'a', balance: 0 }, { amount: 5 }, undefined, {
        foreign: Operation.implementations('smuggle', tripleImpl),
      }).pipe(Effect.provide(stackedLayer)),
    )
    expect(Exit.isFailure(smuggledExit)).toBe(true)
    expect(events.map(e => e.kind)).toEqual(['eval', 'step'])
  })
})
