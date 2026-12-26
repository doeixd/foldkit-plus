import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { Session } from 'node:inspector'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, Effect, Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Expr, Num, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Key from '@doeixd/metakit/key'
import { valuesForSchema } from '@doeixd/metakit/conformance'
import { Text } from '@doeixd/metakit/domain'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Machine from '@doeixd/metakit/machine'
import * as LoweredStructured from '@doeixd/metakit/lowered/structured'
import { LowerUnsupportedError, Pass, Pipeline } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import { executeModule, type Module } from '../src/compileJs.js'
import {
  jsExprPipeline,
  jsMachineClientPipeline,
  jsMachinePipeline,
  jsTransitionPipeline,
  lowerExprPass,
  lowerMachinePass,
  lowerTransitionPass,
  printModulePass,
} from '../src/compileJsPipeline.js'
import { lowerMachine } from '../src/compileLower.js'
import * as Front from '../src/passes/front.js'
import * as Definition from '../src/passes/frontDefinition.js'
import { over } from '../src/passes/frontOver.js'
import { Cart } from './support/statesCart.js'

const double = Pass.sync({
  id: 'test.double',
  version: 1,
  kind: 'rewrite',
  run: (n: number) => Result.succeed(n * 2),
})
const increment = Pass.sync({
  id: 'test.increment',
  version: 3,
  kind: 'rewrite',
  run: (n: number) => Result.succeed(n + 1),
})
const show = Pass.sync({
  id: 'test.show',
  version: 2,
  kind: 'emit',
  run: (n: number) => Result.succeed(`v=${n}`),
})

describe('Pipeline', () => {
  it('runs its passes left to right and names them, with their versions, in its identity', () => {
    const pipeline = Pipeline.start(double).pipe(
      Pipeline.andThen(increment),
      Pipeline.andThen(show),
    )
    expect(Pipeline.runSync(pipeline, 20)).toEqual(Result.succeed('v=41'))
    expect(Pipeline.identity(pipeline)).toBe('test.double@1->test.increment@3->test.show@2')
  })

  it('stops at the first pass that fails, and the refusal names every part', () => {
    const refusing = Pass.sync({
      id: 'test.refuse',
      version: 1,
      kind: 'lower',
      run: (_: number): Result.Result<number, LowerUnsupportedError> =>
        Result.fail(
          new LowerUnsupportedError({
            target: 'js',
            pass: { id: 'test.refuse', version: 1 },
            parts: [
              {
                at: ['when'],
                node: Option.none(),
                detail: 'an opaque term',
                fix: 'write it as an expression',
              },
              { at: ['writes[0]'], node: Option.none(), detail: 'a custom operator' },
            ],
          }),
        ),
    })
    let showRan = false
    const watched = Pass.sync({
      id: 'test.watched',
      version: 1,
      kind: 'emit',
      run: (n: number) => {
        showRan = true
        return Result.succeed(n)
      },
    })
    const pipeline = Pipeline.start(refusing).pipe(Pipeline.andThen(watched))
    const outcome = Pipeline.runSync(pipeline, 5)
    expect(showRan).toBe(false)
    expect(Result.isFailure(outcome) && outcome.failure.message).toBe(
      '[js/test.refuse@1] when: an opaque term (write it as an expression); writes[0]: a custom operator',
    )

    const traced = Pipeline.runSyncWithTrace(pipeline, 5)
    expect(traced.stages.map(stage => stage.pass)).toEqual([refusing])
    expect(traced.result).toEqual(outcome)
  })

  it('becomes an EffectPipeline when a pass is effectful, and runs with its services', () => {
    class Factor extends Context.Service<Factor, { readonly by: number }>()('test/Factor') {}
    const scale = Pass.effect({
      id: 'test.scale',
      version: 1,
      kind: 'lower',
      run: (n: number) => Effect.map(Effect.service(Factor), ({ by }) => n * by),
    })
    const pipeline = Pipeline.start(increment).pipe(Pipeline.andThen(scale), Pipeline.andThen(show))
    expect(pipeline._tag).toBe('EffectPipeline')
    const provide = Effect.provideService(Factor, { by: 3 })
    expect(Effect.runSync(Pipeline.runEffect(pipeline, 4).pipe(provide))).toBe('v=15')

    const traced = Effect.runSync(Pipeline.runEffectWithTrace(pipeline, 4).pipe(provide))
    expect(traced.stages.map(stage => [stage.input, stage.output])).toEqual([
      [4, Result.succeed(5)],
      [5, Result.succeed(15)],
      [15, Result.succeed('v=15')],
    ])
    expect(traced.result).toEqual(Result.succeed('v=15'))
  })

  it('ends an effectful trace at a failing pass, without failing the Effect', () => {
    const failing = Pass.effect({
      id: 'test.failing',
      version: 1,
      kind: 'lower',
      run: (_: number) => Effect.fail('no' as const),
    })
    const pipeline = Pipeline.start(failing).pipe(Pipeline.andThen(show))
    expect(Effect.runSync(Effect.result(Pipeline.runEffect(pipeline, 1)))).toEqual(
      Result.fail('no'),
    )
    const traced = Effect.runSync(Pipeline.runEffectWithTrace(pipeline, 1))
    expect(traced.stages).toHaveLength(1)
    expect(traced.result).toEqual(Result.fail('no'))
  })

  it('inserts a pass after its anchor, found by value, not by name', () => {
    const plusTen = Pass.rewrite({
      id: 'test.plusTen',
      version: 1,
      rewrite: (n: number) => n + 10,
    })
    const base = Pipeline.start(increment).pipe(Pipeline.andThen(double))
    const extended = base.pipe(Pipeline.after(increment, plusTen))
    expect(Pipeline.identity(extended)).toBe('test.increment@3->test.plusTen@1->test.double@1')
    expect(Pipeline.runSync(extended, 1)).toEqual(Result.succeed(24))

    const sameName = Pass.rewrite({ ...increment.meta, rewrite: (n: number) => n })
    expect(() => base.pipe(Pipeline.after(sameName, plusTen))).toThrow(
      /does not hold the anchor pass 'test\.increment@3'/,
    )
  })
})

const State = Schema.Struct({ n: Schema.Number, flag: Schema.Boolean })
const $ = Path.from(State)
const expressions = [
  Num.add($.n, 1),
  Bool.and(Bool.not($.flag), Ord.lt($.n, 50)),
  Ord.lt(Num.mul($.n, $.n), 1_000),
]
const states = valuesForSchema(State, { count: 40 })

/** An answer of either side as plain data: the value, or the refusal's reason. */
type Plain =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string }

const reference = (node: Expr.Expr<typeof State.Type, unknown>, env: typeof State.Type): Plain =>
  Result.match(Expr.evalResult(node, env), {
    onSuccess: value => ({ ok: true, value }),
    onFailure: refusal => ({ ok: false, reason: refusal.reason }),
  })

// cast: an expression's lowered module, executed, is its `Evaluation` over the environment
const evaluation = (tree: Module) =>
  executeModule(tree, Lowered, LoweredStructured) as (env: unknown) => Lowered.Answer<unknown>

const executed = (tree: Module, env: unknown): Plain => {
  const answer = evaluation(tree)(env)
  return answer.ok
    ? { ok: true, value: answer.value }
    : { ok: false, reason: answer.refusal.reason }
}

describe('the JavaScript pipeline holds its laws', () => {
  it('Law.runs: a lowered expression agrees with Expr.evalResult on generated environments', () => {
    expect(Option.isNone(states.arbitraryError)).toBe(true)
    expect(Object.keys(states.drawnShapes).length).toBeGreaterThan(0)
    const byNode = new Map(expressions.map(expression => [expression.node, expression]))
    const outcome = Law.runs({
      pass: lowerExprPass,
      cases: expressions.map(expression => ({
        input: Pass.annotate(expression.node),
        envs: states.values,
      })),
      reference: ({ definition }, env) => reference(byNode.get(definition)!, env),
      execute: executed,
    })
    expect(outcome).toEqual(
      Result.succeed({ checked: expressions.length * states.values.length, declined: 0 }),
    )
    // The generated environments reach both answers, or the law compared one kind only.
    const answers = states.values.map(env => reference(expressions[0]!, env).ok)
    expect(new Set(answers)).toEqual(new Set([true, false]))
  })

  it('Law.runs names the lowering that disagrees', () => {
    const first = expressions[0]!
    const second = expressions[1]!
    const crossed = Pass.sync({
      id: 'test.crossedLowering',
      version: 1,
      kind: 'lower',
      run: (_: Pass.Annotated<typeof first.node>) => lowerExprPass.run(Pass.annotate(second.node)),
    })
    const outcome = Law.runs({
      pass: crossed,
      cases: [{ input: Pass.annotate(first.node), envs: states.values }],
      reference: (_, env) => reference(first, env),
      execute: executed,
    })
    expect(Result.isFailure(outcome) && [outcome.failure.pass, outcome.failure.law]).toEqual([
      crossed.meta,
      'runs',
    ])
  })

  const Counter = Schema.Struct({
    count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    locked: Schema.Boolean,
  })
  const IncInput = Schema.Struct({ by: Schema.Int })
  const Inc = Transition.make({
    state: Counter,
    input: IncInput,
    when: ({ state }) => Bool.not(state.locked),
    apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
    emits: ({ input }) => [Transition.emit('Added', { by: input.by })],
  })
  const counters = valuesForSchema(Counter, { count: 12 }).values
  const increments = valuesForSchema(IncInput, { count: 12 }).values
  const pairs = counters.flatMap(state => increments.map(input => ({ state, input })))

  type StepPlain =
    | { readonly ok: true; readonly state: unknown; readonly emitted: unknown }
    | { readonly ok: false; readonly why: string }

  // cast: a transition's lowered module, executed, is its step over plain state and input
  const stepOf = (tree: Module) =>
    executeModule(tree, Lowered, LoweredStructured) as (
      state: unknown,
      input: unknown,
    ) => Lowered.Outcome<unknown, unknown>

  const run = (tree: Module, { state, input }: (typeof pairs)[number]): StepPlain => {
    const outcome = stepOf(tree)(state, input)
    return outcome.ok
      ? { ok: true, state: outcome.state, emitted: outcome.emitted }
      : { ok: false, why: outcome.why._tag }
  }

  it('Law.runs: a lowered transition agrees with Transition.step on generated states and inputs', () => {
    const outcome = Law.runs({
      pass: lowerTransitionPass,
      cases: [{ input: Pass.annotate(Inc), envs: pairs }],
      reference: (_, { state, input }): StepPlain =>
        Result.match(Transition.step(Inc, state, input), {
          onSuccess: ({ state, emitted }) => ({ ok: true, state, emitted }),
          onFailure: ({ why }) => ({ ok: false, why: why._tag }),
        }),
      execute: run,
    })
    expect(outcome).toEqual(Result.succeed({ checked: pairs.length, declined: 0 }))
    const whys = new Set(
      pairs.map(
        pair => run(Result.getOrThrow(Pipeline.runSync(jsTransitionPipeline, Inc)), pair).ok,
      ),
    )
    expect(whys).toEqual(new Set([true, false]))
  })

  const folder = mkdtempSync(join(import.meta.dirname, '.pass-prints-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  const runtime = (name: string) =>
    JSON.stringify(pathToFileURL(join(import.meta.dirname, '..', 'src', name)).href)
  let loadedCount = 0

  it('Law.prints: the printed module, imported, agrees with the module executed in place', async () => {
    const tree = Result.getOrThrow(Pipeline.runSync(jsTransitionPipeline, Inc))
    const outcome = await Law.prints({
      pass: printModulePass,
      cases: [{ input: tree, envs: pairs }],
      execute: run,
      load: async source => {
        const file = join(folder, `step-${++loadedCount}.mjs`)
        writeFileSync(
          file,
          source
            .replaceAll('"@doeixd/metakit/lowered/structured"', runtime('loweredStructured.ts'))
            .replaceAll('"@doeixd/metakit/lowered"', runtime('lowered.ts')),
          'utf8',
        )
        // cast: the printed module's default export is the transition's step
        const loaded = (await import(pathToFileURL(file).href)) as {
          readonly default: (state: unknown, input: unknown) => Lowered.Outcome<unknown, unknown>
        }
        return ({ state, input }): StepPlain => {
          const outcome = loaded.default(state, input)
          return outcome.ok
            ? { ok: true, state: outcome.state, emitted: outcome.emitted }
            : { ok: false, why: outcome.why._tag }
        }
      },
    })
    expect(outcome).toEqual(Result.succeed({ checked: pairs.length, declined: 0 }))
  })

  it('a part the JavaScript target cannot lower is one LowerUnsupportedError, failed by the pipeline and thrown by Compile', () => {
    const Even = Schema.Int.check(Schema.makeFilter(n => n % 2 === 0))
    const Item = Schema.Struct({ id: Text.wellFormed, v: Even })
    const Box = Schema.Struct({
      items: Arr.keyed(
        Item,
        Key.by(item => [item.id, item.v]),
      ),
    })
    const Unlowerable = Transition.make({
      state: Schema.Struct({ x: Schema.Int }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: () => [
        Transition.emit('Made', { box: Rec.make(Box, { items: [{ id: 'a', v: 2 }] }) }),
      ],
    })
    const outcome = Pipeline.runSync(jsTransitionPipeline, Unlowerable)
    expect(Result.isFailure(outcome) && [outcome.failure.target, outcome.failure.pass]).toEqual([
      'js',
      lowerTransitionPass.meta,
    ])
    const thrown = (() => {
      try {
        Compile.transition(Unlowerable)
      } catch (error) {
        return error
      }
    })()
    expect(thrown).toBeInstanceOf(LowerUnsupportedError)
    expect(Result.isFailure(outcome) && outcome.failure).toEqual(thrown)
  })
})

describe('Law.same, Law.sound and Law.trace', () => {
  const identity = Pass.rewrite({
    id: 'test.identity',
    version: 1,
    rewrite: (n: number) => n,
  })
  const planted = Pass.rewrite({
    id: 'test.planted',
    version: 1,
    rewrite: (n: number) => n + 1,
  })
  const annotate = Pass.sync({
    id: 'test.annotate',
    version: 1,
    kind: 'annotate',
    run: (n: number) => Result.succeed(Pass.annotate(n)),
  })
  const scaled = {
    evaluateInput: (n: number, by: number) => n * by,
    evaluateOutput: (n: number, by: number) => n * by,
  }

  it('Law.same holds for a rewrite that keeps every answer and names one that does not', () => {
    expect(Law.same({ pass: identity, cases: [{ input: 5, envs: [1, 2, 3] }], ...scaled })).toEqual(
      Result.succeed({ checked: 3, declined: 0 }),
    )
    const broken = Law.same({ pass: planted, cases: [{ input: 5, envs: [0, 2] }], ...scaled })
    expect(Result.isFailure(broken) && broken.failure).toHaveProperty('counterexample', {
      input: 5,
      env: 2,
      expected: 10,
      actual: 12,
    })
  })

  it('agreement tells -0 from 0 and takes NaN for NaN', () => {
    const zero = { evaluateInput: (n: number, by: number) => n * by, evaluateOutput: () => 0 }
    expect(
      Result.isFailure(Law.same({ pass: identity, cases: [{ input: 0, envs: [-1] }], ...zero })),
    ).toBe(true)
    const nan = { evaluateInput: () => Number.NaN, evaluateOutput: () => Number.NaN }
    expect(Law.same({ pass: identity, cases: [{ input: 0, envs: [1] }], ...nan })).toEqual(
      Result.succeed({ checked: 1, declined: 0 }),
    )
  })

  it('a law counts the cases a pass declined instead of passing them silently', () => {
    const declining = Pass.sync({
      id: 'test.declining',
      version: 1,
      kind: 'rewrite',
      run: (n: number) => (n < 0 ? Result.fail('negative') : Result.succeed(n)),
    })
    expect(
      Law.same({
        pass: declining,
        cases: [
          { input: -1, envs: [1] },
          { input: 1, envs: [1, 2] },
        ],
        ...scaled,
      }),
    ).toEqual(Result.succeed({ checked: 2, declined: 1 }))
  })

  it('Law.sound fails on the first environment a fact is false on', () => {
    const atLeast = (bound: number) =>
      Law.sound({
        pass: annotate,
        cases: [{ input: 10, envs: [0, 5, 20] }],
        check: ({ definition }, env) =>
          definition + bound >= env ? Option.none() : Option.some(`${definition} is below ${env}`),
      })
    expect(atLeast(10)).toEqual(Result.succeed({ checked: 3, declined: 0 }))
    const broken = atLeast(0)
    expect(Result.isFailure(broken) && broken.failure).toHaveProperty('counterexample', {
      input: 10,
      env: 20,
      violation: '10 is below 20',
    })
  })

  it('Law.trace names the first pass of a run whose witness fails', () => {
    const pipeline = Pipeline.start(identity).pipe(
      Pipeline.andThen(planted),
      Pipeline.andThen(identity),
      Pipeline.andThen(annotate),
    )
    const keeps = (pass: Pass.SyncPass<number, number>) =>
      Law.witness({
        pass,
        law: 'same',
        check: (input, output) =>
          Result.isSuccess(output) && output.success === input
            ? Option.none()
            : Option.some(`changed ${input}`),
      })
    const run = Pipeline.runSyncWithTrace(pipeline, 10)
    const blamed = Result.getOrThrow(Law.trace(run, [keeps(identity), keeps(planted)]))
    expect(
      Option.map(blamed, ({ stage, failure }) => [stage, failure.pass, failure.detail]),
    ).toEqual(Option.some([1, planted.meta, 'changed 10']))
    expect(Law.trace(run, [keeps(identity)])).toEqual(Result.succeed(Option.none()))
  })
})

describe('Compile through the pipeline', () => {
  it('keeps client-only filtering and the program a compiled step prints', () => {
    expect(Compile.source(Compile.machine(Cart))).toBe(
      Result.getOrThrow(
        printModulePass.run(Result.getOrThrow(Pipeline.runSync(jsMachinePipeline, Cart))),
      ),
    )
    expect(Compile.source(Compile.machineClient(Cart))).toBe(
      Result.getOrThrow(
        printModulePass.run(Result.getOrThrow(Pipeline.runSync(jsMachineClientPipeline, Cart))),
      ),
    )
    expect(Pipeline.identity(jsExprPipeline)).toBe(
      'metakit.normalize@1->metakit.annotate.expr@2->metakit.js.lowerExpr@11',
    )

    const Tally = Schema.Struct({ settled: Schema.Boolean })
    const Settle = Transition.make({
      state: Tally,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.settled, true)],
    })
    const Reopen = Transition.make({
      state: Tally,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.settled, false)],
    })
    const Book = Machine.make({
      state: Tally,
      transitions: { Reopen, Settle: Machine.internal(Settle) },
    })
    expect(Compile.source(Compile.machine(Book))).toContain('Settle')
    expect(Compile.source(Compile.machineClient(Book))).not.toContain('Settle')
  })

  it('lowers Cart calling nothing more often than the front and the lowering alone do together, so no pass or walk runs twice', () => {
    const session = new Session()
    session.connect()
    /** How often `run` calls each function of `src`, counted by V8; the first run fills what is kept. */
    const calls = (run: () => unknown): ReadonlyMap<string, number> => {
      run()
      session.post('Profiler.enable')
      session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
      run()
      const counted = new Map<string, number>()
      session.post('Profiler.takePreciseCoverage', (_, { result }) => {
        for (const { url, functions } of result)
          if (/\/src\//.test(url) && !url.includes('node_modules'))
            for (const { functionName, ranges } of functions)
              if (ranges[0]!.count > 0)
                counted.set(
                  `${url.replace(/^.*\/src\//, '')} ${functionName} ${ranges[0]!.startOffset}`,
                  ranges[0]!.count,
                )
      })
      session.post('Profiler.stopPreciseCoverage')
      session.post('Profiler.disable')
      return counted
    }
    const standard = over(Front.standard, Definition.machine<typeof Cart>, Definition.machineTerms)
    const measured = () => {
      const front = calls(() => Pipeline.runSync(standard, Cart))
      const direct = calls(() => lowerMachine(Pass.annotate(Cart), lowerMachinePass.meta))
      const piped = calls(() => Pipeline.runSync(jsMachinePipeline, Cart))
      const alone = new Map(direct)
      for (const [name, count] of front) alone.set(name, (alone.get(name) ?? 0) + count)
      const compared = [...piped].filter(([name]) => alone.has(name))
      // Of about 290: a run that counts nothing, or little, compares nothing.
      expect(compared.length).toBeGreaterThan(200)
      // What neither calls alone is the `run` of a pass, which runs once.
      return [...piped]
        .map(([name, count]) => ({ name, piped: count, alone: alone.get(name) ?? 1 }))
        .filter(each => each.piped > each.alone)
    }
    // V8 now and then counts one call more of a function than was made, with no call more of
    // what that function always calls: 23 of 583 names did so once each in 41 measurements. A
    // pass or a walk that runs twice is over in every one, so a name fails that is over in three.
    let oftener = measured()
    for (let again = 0; again < 2 && oftener.length > 0; again++) {
      const names = new Set(measured().map(each => each.name))
      oftener = oftener.filter(each => names.has(each.name))
    }
    session.disconnect()
    expect(oftener).toEqual([])
  })
})

it('the pipeline module is not a thenable, so importing it resolves', async () => {
  const module = await import('../src/passes/pipeline.js')
  expect('then' in module).toBe(false)
})
