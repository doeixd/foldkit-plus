/**
 * W6 step 1 benchmark: prepared / compiled execution against interpreted
 * evaluation across representative MetaKit terms.
 *
 * Run from `packages/metakit` with `--expose-gc` and the workspace source
 * condition so memory measurements can force GC and imports resolve directly
 * to `src/`:
 *
 *   node --expose-gc --conditions=foldkit-plus:source --import tsx bench/prepared.ts
 *
 * Pass `--json` to also emit machine-readable JSON on the final line (prefixed
 * with `JSON:`) for multi-run median aggregation.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { join } from 'node:path'
import { PerformanceObserver } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { Effect, Result, Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'

const gc = globalThis.gc
if (typeof gc !== 'function') {
  console.error(
    'Missing globalThis.gc(): run with `node --expose-gc --conditions=foldkit-plus:source --import tsx bench/prepared.ts`',
  )
  process.exit(1)
}

const emitJson = process.argv.includes('--json')
const smoke = process.argv.includes('--smoke')

// ---------------------------------------------------------------------------
// GC observer for GC-free gross allocation sampling
// ---------------------------------------------------------------------------
let gcEvents = 0
const gcObserver = new PerformanceObserver(list => {
  gcEvents += list.getEntries().length
})
gcObserver.observe({ entryTypes: ['gc'] })

const pause = (ms = 20): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

const settleGc = async (): Promise<void> => {
  gc()
  gc()
  await pause(20)
}

const flushGcObserver = async (): Promise<void> => {
  await pause(20)
}

// ---------------------------------------------------------------------------
// Emit and dynamically import a `Compile.source` ES module (as Vite loadables do)
// ---------------------------------------------------------------------------
const tempDir = mkdtempSync(join(tmpdirPath(), 'metakit-w6s1-'))
const loweredUrl = pathToFileURL(join(import.meta.dirname, '..', 'src', 'lowered.ts')).href
const loweredStructuredUrl = pathToFileURL(
  join(import.meta.dirname, '..', 'src', 'loweredStructured.ts'),
).href
let emittedIndex = 0

function tmpdirPath(): string {
  return process.env['TEMP'] ?? process.env['TMP'] ?? '/tmp'
}

const importEmitted = async <F extends (...args: never) => unknown>(compiled: F): Promise<F> => {
  const sourceText = Compile.source(compiled)
  const rewritten = sourceText
    .replaceAll('"@doeixd/metakit/lowered/structured"', JSON.stringify(loweredStructuredUrl))
    .replaceAll('"@doeixd/metakit/lowered"', JSON.stringify(loweredUrl))
  const file = join(tempDir, `mod-${++emittedIndex}.mjs`)
  writeFileSync(file, rewritten, 'utf8')
  const mod = (await import(pathToFileURL(file).href)) as { readonly default: F }
  return mod.default
}

// ---------------------------------------------------------------------------
// Timing and memory helpers
// ---------------------------------------------------------------------------
const median = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

interface TimingStats {
  readonly medianNs: number
}

let sink = 0

const absorb = (value: unknown): void => {
  if (typeof value === 'number') sink += value
  else if (typeof value === 'boolean') sink += value ? 1 : 0
  else if (value !== null && typeof value === 'object') sink += 1
}

/**
 * Measure warm per-call latency in nanoseconds using `process.hrtime.bigint()`.
 * Inputs cycle over `inputs` inside the loop so V8 cannot fold a single constant.
 */
const timeWarm = <T>(
  inputs: ReadonlyArray<T>,
  fn: (input: T) => unknown,
  warmup: number,
  perRound: number,
  rounds: number,
): TimingStats => {
  const count = inputs.length
  for (let i = 0; i < warmup; i++) absorb(fn(inputs[i % count]!))

  const samples: Array<number> = []
  for (let r = 0; r < rounds; r++) {
    const start = process.hrtime.bigint()
    for (let i = 0; i < perRound; i++) {
      absorb(fn(inputs[i % count]!))
    }
    const elapsedNs = Number(process.hrtime.bigint() - start)
    samples.push(elapsedNs / perRound)
  }
  return { medianNs: median(samples) }
}

/**
 * Measure cold preparation latency on pre-built fresh AST instances so neither
 * AST construction nor internal `WeakMap` caches (`fingerprints`, `bottomUp`,
 * `pins`, `keys`) skew the measurement.
 */
const timeColdPrepare = async <D, P>(
  makeDef: () => D,
  prepare: (def: D) => P,
  warmupCount: number,
  batchSize: number,
  rounds: number,
): Promise<TimingStats> => {
  for (let i = 0; i < warmupCount; i++) absorb(prepare(makeDef()))

  const samples: Array<number> = []
  for (let r = 0; r < rounds; r++) {
    const fresh: Array<D> = new Array(batchSize)
    for (let i = 0; i < batchSize; i++) fresh[i] = makeDef()
    const out: Array<P> = new Array(batchSize)
    await settleGc()
    const start = process.hrtime.bigint()
    for (let i = 0; i < batchSize; i++) out[i] = prepare(fresh[i]!)
    const elapsedNs = Number(process.hrtime.bigint() - start)
    absorb(out.length)
    samples.push(elapsedNs / batchSize)
  }
  return { medianNs: median(samples) }
}

/**
 * Measure gross heap bytes allocated by a single cold preparation call.
 * Retries with a smaller batch if any V8 GC event fires inside the window.
 */
const measureColdAllocBytes = async <D, P>(
  makeDef: () => D,
  prepare: (def: D) => P,
  initialBatch = 40,
): Promise<{ readonly bytes: number; readonly batch: number; readonly gcFree: boolean }> => {
  let batch = initialBatch
  for (let attempt = 0; attempt < 5; attempt++) {
    const fresh: Array<D> = new Array(batch)
    for (let i = 0; i < batch; i++) fresh[i] = makeDef()
    const out: Array<P> = new Array(batch)

    await settleGc()
    const gcBefore = gcEvents
    const heapBefore = process.memoryUsage().heapUsed
    for (let i = 0; i < batch; i++) out[i] = prepare(fresh[i]!)
    const heapAfter = process.memoryUsage().heapUsed
    absorb(out.length)
    await flushGcObserver()
    const gcDuring = gcEvents - gcBefore

    if (gcDuring === 0 && heapAfter >= heapBefore) {
      return { bytes: (heapAfter - heapBefore) / batch, batch, gcFree: true }
    }
    batch = Math.max(1, Math.floor(batch / 2))
  }
  // Fallback single-shot reading if GC still fired
  const def = makeDef()
  await settleGc()
  const heapBefore = process.memoryUsage().heapUsed
  const out = prepare(def)
  const heapAfter = process.memoryUsage().heapUsed
  absorb(out)
  return { bytes: Math.max(0, heapAfter - heapBefore), batch: 1, gcFree: false }
}

/**
 * Measure retained live heap bytes per prepared value after forcing GC, with
 * the input definitions already live in the baseline heap.
 */
const measureRetainedBytes = async <D, P>(
  makeDef: () => D,
  prepare: (def: D) => P,
  count: number,
): Promise<number> => {
  const defs: Array<D> = new Array(count)
  for (let i = 0; i < count; i++) defs[i] = makeDef()
  const plans: Array<P> = new Array(count)

  await settleGc()
  const baseHeap = process.memoryUsage().heapUsed
  for (let i = 0; i < count; i++) plans[i] = prepare(defs[i]!)
  await settleGc()
  const afterHeap = process.memoryUsage().heapUsed

  // Keep both `defs` and `plans` reachable until after `heapUsed` is read.
  absorb(defs.length + plans.length)
  return Math.max(0, (afterHeap - baseHeap) / count)
}

const breakEvenCalls = (coldNs: number, interpNs: number, fastNs: number): number | null => {
  const saving = interpNs - fastNs
  if (saving <= 0) return null
  return Math.ceil(coldNs / saving)
}

// ---------------------------------------------------------------------------
// 1. Representative Schemas and Term Factories
// ---------------------------------------------------------------------------

// (a) Small boolean rule
const Account = Schema.Struct({
  active: Schema.Boolean,
  balance: Schema.Int,
  reserved: Schema.Int,
  role: Schema.Literals(['viewer', 'editor', 'admin']),
})
type AccountEnv = typeof Account.Type
const makeBoolRule = () => {
  const $ = Path.from(Account)
  return Bool.and(
    $.active,
    Bool.or(Eq.is($.role, 'admin'), Ord.gte(Num.sub($.balance, $.reserved), 100)),
  )
}
const boolEnvs: ReadonlyArray<AccountEnv> = [
  { active: true, balance: 250, reserved: 100, role: 'viewer' }, // true via balance
  { active: true, balance: 50, reserved: 20, role: 'admin' }, // true via admin
  { active: true, balance: 80, reserved: 20, role: 'editor' }, // false
  { active: false, balance: 500, reserved: 0, role: 'admin' }, // false via active
]

// (b) Numeric expression over a record
const Order = Schema.Struct({
  qty: Schema.Int,
  unitPrice: Schema.Int,
  discount: Schema.Int,
  taxBps: Schema.Int,
  shipping: Schema.Int,
})
type OrderEnv = typeof Order.Type
const makeNumRecord = () => {
  const $ = Path.from(Order)
  return Num.add(
    Num.sub(Num.mul($.qty, $.unitPrice), $.discount),
    Num.add($.shipping, Num.mul($.qty, $.taxBps)),
  )
}
const numEnvs: ReadonlyArray<OrderEnv> = [
  { qty: 3, unitPrice: 1200, discount: 150, taxBps: 85, shipping: 500 },
  { qty: 10, unitPrice: 450, discount: 0, taxBps: 40, shipping: 0 },
  { qty: 1, unitPrice: 9999, discount: 500, taxBps: 120, shipping: 750 },
  { qty: 7, unitPrice: 310, discount: 70, taxBps: 25, shipping: 299 },
]

// (c) 6-arm Match
const Plan = Schema.Struct({
  tier: Schema.Literals(['free', 'starter', 'pro', 'team', 'business', 'enterprise']),
  seats: Schema.Int,
  base: Schema.Int,
})
type PlanEnv = typeof Plan.Type
const makeMatchExpr = () => {
  const $ = Path.from(Plan)
  return Expr.match($.tier, {
    free: 0,
    starter: Num.add($.base, Num.mul($.seats, 5)),
    pro: Num.add($.base, Num.mul($.seats, 12)),
    team: Num.add($.base, Num.mul($.seats, 20)),
    business: Num.add($.base, Num.mul($.seats, 35)),
    enterprise: Num.add($.base, Num.mul($.seats, 50)),
  })
}
const matchEnvs: ReadonlyArray<PlanEnv> = [
  { tier: 'free', seats: 1, base: 0 },
  { tier: 'starter', seats: 3, base: 10 },
  { tier: 'pro', seats: 8, base: 25 },
  { tier: 'team', seats: 15, base: 50 },
  { tier: 'business', seats: 40, base: 100 },
  { tier: 'enterprise', seats: 120, base: 250 },
]

// (d) Fold over a list of 1,000 and 100,000 rows
const Row = Schema.Struct({ id: Schema.String, qty: Schema.Int, price: Schema.Int })
const Bag = Schema.Struct({ lines: Schema.Array(Row) })
type BagEnv = typeof Bag.Type
const makeFoldExpr = () => {
  const $ = Path.from(Bag)
  return Arr.count($.lines, row => Ord.gt(Num.mul(row.qty, row.price), 500))
}
const makeRows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `l${i}`,
    qty: (i % 9) + 1,
    price: 50 + (i % 17) * 15,
  }))
const bag1kEnv: BagEnv = { lines: makeRows(1_000) }
const bag100kEnv: BagEnv = { lines: makeRows(100_000) }

// (e) Transition step on a keyed list (1,000 rows, plus 100,000 rows check)
const SmallInt = Schema.Int.check(Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }))
const KeyedLine = Schema.Struct({ id: Schema.String, qty: SmallInt, price: SmallInt })
const KeyedLines = Arr.keyed(KeyedLine, each => each.id)
const Cart = Schema.Struct({ lines: KeyedLines, revision: SmallInt })
const BumpInput = Schema.Struct({
  id: Schema.String,
  delta: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
})
type CartState = typeof Cart.Type
type BumpInputVal = typeof BumpInput.Type

const makeKeyedTransition = () =>
  Transition.make({
    state: Cart,
    input: BumpInput,
    // `if pin then x else false` pins the keyed-list lookup (see `keyedPin.ts`),
    // avoiding an O(n) scan when the second check (`num.add`) may refuse.
    when: ({ state, input }) =>
      Arr.any(state.lines, row =>
        Expr.when(Eq.is(row.id, input.id), {
          then: Ord.gte(Num.add(row.qty, input.delta), 0),
          else: false,
        }),
      ),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, input.delta) })),
      Transition.set(state.revision, Num.add(state.revision, 1)),
    ],
  })

const makeKeyedFixture = (size: number) => {
  const rows = makeRows(size)
  const interpState: CartState = { lines: Keyed.make(KeyedLines, rows), revision: 0 }
  const loweredState = { lines: Lowered.keyed('id', rows), revision: 0 }
  const inputs: ReadonlyArray<BumpInputVal> = Array.from({ length: 8 }, (_, k) => ({
    id: `l${Math.floor(((k + 1) * size) / 9)}`,
    delta: (k % 5) + 1,
  }))
  return { interpState, loweredState, inputs }
}

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------
interface ExprRowResult {
  readonly kind: 'expr'
  readonly name: string
  readonly prepareStrategy: 'compiled' | 'hybrid'
  readonly coldPrepareNs: number
  readonly coldPrepareWarmAstNs: number
  readonly coldPrepareAllocBytes: number
  readonly coldPrepareAllocGcFree: boolean
  readonly retainedPrepareBytes: number
  readonly coldCompileNs: number
  readonly coldCompileSourceNs: number
  readonly coldCompileAllocBytes: number
  readonly coldCompileAllocGcFree: boolean
  readonly retainedCompileBytes: number
  readonly warmEvalNs: number
  readonly warmEvalEffectNs: number
  readonly warmPreparedSyncNs: number
  readonly warmPreparedEffectNs: number
  readonly warmCompiledInProcNs: number
  readonly warmCompiledEmittedNs: number
  readonly breakEvenPreparedSyncVsEval: number | null
  readonly breakEvenPreparedEffectVsEffect: number | null
  readonly breakEvenCompiledInProcVsEval: number | null
  readonly breakEvenCompiledEmittedVsEval: number | null
}

interface TransitionRowResult {
  readonly kind: 'transition'
  readonly name: string
  readonly rows: number
  readonly coldCompileNs: number
  readonly coldCompileSourceNs: number
  readonly coldCompileAllocBytes: number
  readonly coldCompileAllocGcFree: boolean
  readonly retainedCompileBytes: number
  readonly warmStepNs: number
  readonly warmStepEffectNs: number
  readonly warmCompiledInProcNs: number
  readonly warmCompiledEmittedNs: number
  readonly breakEvenCompiledInProcVsStep: number | null
  readonly breakEvenCompiledEmittedVsStep: number | null
}

// ---------------------------------------------------------------------------
// Benchmark drivers
// ---------------------------------------------------------------------------
const benchExpr = async <Env, A>(config: {
  readonly name: string
  readonly makeExpr: () => Expr.Expr<Env, A>
  readonly envs: ReadonlyArray<Env>
  readonly warmup: number
  readonly perRound: number
  readonly rounds: number
  readonly compileInProcRounds?: number
  readonly coldBatch?: number
  readonly coldRounds?: number
  readonly retainedCount?: number
  readonly reuseColdFrom?: ExprRowResult
}): Promise<ExprRowResult> => {
  const expr = config.makeExpr()
  const plan = Effect.runSync(Interpreter.prepare(expr))
  const compiled = Compile.expr(expr)
  const emitted = await importEmitted(compiled)

  // Correctness verification before timing
  for (const env of config.envs) {
    const refVal = Expr.eval(expr, env)
    const refEffVal = Effect.runSync(Interpreter.evalExpr(expr, env))
    const prepSyncVal = plan.evaluateSync(env)
    const prepEffVal = Effect.runSync(plan.evaluate(env))
    const compVal = compiled(env as never)
    const emitVal = emitted(env as never)
    if (
      refVal !== refEffVal ||
      refVal !== prepSyncVal ||
      refVal !== prepEffVal ||
      !compVal.ok ||
      compVal.value !== refVal ||
      !emitVal.ok ||
      emitVal.value !== refVal
    ) {
      throw new Error(
        `Disagreement on ${config.name}: ref=${String(refVal)} prep=${String(prepSyncVal)} comp=${JSON.stringify(compVal)} emit=${JSON.stringify(emitVal)}`,
      )
    }
  }

  const coldBatch = config.coldBatch ?? 20
  const coldRounds = config.coldRounds ?? 11
  const retainedCount = config.retainedCount ?? 250

  let coldPrepareNs: number
  let coldPrepareWarmAstNs: number
  let coldPrepareAllocBytes: number
  let coldPrepareAllocGcFree: boolean
  let retainedPrepareBytes: number
  let coldCompileNs: number
  let coldCompileSourceNs: number
  let coldCompileAllocBytes: number
  let coldCompileAllocGcFree: boolean
  let retainedCompileBytes: number

  if (config.reuseColdFrom !== undefined) {
    // Identical AST to `reuseColdFrom` (only the input list length differs).
    coldPrepareNs = config.reuseColdFrom.coldPrepareNs
    coldPrepareWarmAstNs = config.reuseColdFrom.coldPrepareWarmAstNs
    coldPrepareAllocBytes = config.reuseColdFrom.coldPrepareAllocBytes
    coldPrepareAllocGcFree = config.reuseColdFrom.coldPrepareAllocGcFree
    retainedPrepareBytes = config.reuseColdFrom.retainedPrepareBytes
    coldCompileNs = config.reuseColdFrom.coldCompileNs
    coldCompileSourceNs = config.reuseColdFrom.coldCompileSourceNs
    coldCompileAllocBytes = config.reuseColdFrom.coldCompileAllocBytes
    coldCompileAllocGcFree = config.reuseColdFrom.coldCompileAllocGcFree
    retainedCompileBytes = config.reuseColdFrom.retainedCompileBytes
  } else {
    // 1. Cold preparation (Interpreter.prepare) on fresh ASTs
    const coldPrepare = await timeColdPrepare(
      config.makeExpr,
      e => Effect.runSync(Interpreter.prepare(e)),
      20,
      coldBatch,
      coldRounds,
    )
    // Diagnostic: re-preparing the SAME AST (hits `fingerprints` WeakMap)
    const warmAstPrepare = timeWarm([expr], e => Effect.runSync(Interpreter.prepare(e)), 40, 40, 11)
    const coldPrepareAlloc = await measureColdAllocBytes(
      config.makeExpr,
      e => Effect.runSync(Interpreter.prepare(e)),
      25,
    )
    retainedPrepareBytes = await measureRetainedBytes(
      config.makeExpr,
      e => Effect.runSync(Interpreter.prepare(e)),
      retainedCount,
    )

    // 2. Cold compilation (Compile.expr & Compile.source) on fresh ASTs
    const coldCompile = await timeColdPrepare(
      config.makeExpr,
      e => Compile.expr(e),
      20,
      coldBatch,
      coldRounds,
    )
    const coldCompileSource = await timeColdPrepare(
      config.makeExpr,
      e => Compile.source(Compile.expr(e)),
      15,
      coldBatch,
      coldRounds,
    )
    const coldCompileAlloc = await measureColdAllocBytes(config.makeExpr, e => Compile.expr(e), 25)
    retainedCompileBytes = await measureRetainedBytes(
      config.makeExpr,
      e => Compile.expr(e),
      retainedCount,
    )

    coldPrepareNs = coldPrepare.medianNs
    coldPrepareWarmAstNs = warmAstPrepare.medianNs
    coldPrepareAllocBytes = coldPrepareAlloc.bytes
    coldPrepareAllocGcFree = coldPrepareAlloc.gcFree
    coldCompileNs = coldCompile.medianNs
    coldCompileSourceNs = coldCompileSource.medianNs
    coldCompileAllocBytes = coldCompileAlloc.bytes
    coldCompileAllocGcFree = coldCompileAlloc.gcFree
  }

  // 3. Warm evaluation (all modes)
  const warmEval = timeWarm(
    config.envs,
    env => Expr.eval(expr, env),
    config.warmup,
    config.perRound,
    config.rounds,
  )
  const warmEvalEffect = timeWarm(
    config.envs,
    env => Effect.runSync(Interpreter.evalExpr(expr, env)),
    config.warmup,
    config.perRound,
    config.rounds,
  )
  const warmPreparedSync = timeWarm(
    config.envs,
    env => plan.evaluateSync(env),
    config.warmup,
    config.perRound,
    config.rounds,
  )
  const warmPreparedEffect = timeWarm(
    config.envs,
    env => Effect.runSync(plan.evaluate(env)),
    config.warmup,
    config.perRound,
    config.rounds,
  )
  const warmCompiledInProc = timeWarm(
    config.envs,
    env => compiled(env as never),
    config.warmup,
    config.perRound,
    config.compileInProcRounds ?? config.rounds,
  )
  const warmCompiledEmitted = timeWarm(
    config.envs,
    env => emitted(env as never),
    config.warmup,
    config.perRound,
    config.rounds,
  )

  return {
    kind: 'expr',
    name: config.name,
    prepareStrategy: plan.strategy,
    coldPrepareNs,
    coldPrepareWarmAstNs,
    coldPrepareAllocBytes,
    coldPrepareAllocGcFree,
    retainedPrepareBytes,
    coldCompileNs,
    coldCompileSourceNs,
    coldCompileAllocBytes,
    coldCompileAllocGcFree,
    retainedCompileBytes,
    warmEvalNs: warmEval.medianNs,
    warmEvalEffectNs: warmEvalEffect.medianNs,
    warmPreparedSyncNs: warmPreparedSync.medianNs,
    warmPreparedEffectNs: warmPreparedEffect.medianNs,
    warmCompiledInProcNs: warmCompiledInProc.medianNs,
    warmCompiledEmittedNs: warmCompiledEmitted.medianNs,
    breakEvenPreparedSyncVsEval: breakEvenCalls(
      coldPrepareNs,
      warmEval.medianNs,
      warmPreparedSync.medianNs,
    ),
    breakEvenPreparedEffectVsEffect: breakEvenCalls(
      coldPrepareNs,
      warmEvalEffect.medianNs,
      warmPreparedEffect.medianNs,
    ),
    breakEvenCompiledInProcVsEval: breakEvenCalls(
      coldCompileNs,
      warmEval.medianNs,
      warmCompiledInProc.medianNs,
    ),
    breakEvenCompiledEmittedVsEval: breakEvenCalls(
      coldCompileSourceNs,
      warmEval.medianNs,
      warmCompiledEmitted.medianNs,
    ),
  }
}

const benchKeyedTransition = async (
  name: string,
  size: number,
  warmup: number,
  perRound: number,
  rounds: number,
  reuseColdFrom?: TransitionRowResult,
): Promise<TransitionRowResult> => {
  const transition = makeKeyedTransition()
  const compiled = Compile.transition(transition)
  const emitted = await importEmitted(compiled)
  const { interpState, loweredState, inputs } = makeKeyedFixture(size)

  // Correctness verification before timing
  for (const input of inputs) {
    const refOut = Result.getOrThrow(Transition.step(transition, interpState, input))
    const effOut = Effect.runSync(Interpreter.step(transition, interpState, input))
    const compOut = compiled(loweredState, input)
    const emitOut = emitted(loweredState, input)
    if (
      !compOut.ok ||
      !emitOut.ok ||
      refOut.state.revision !== 1 ||
      effOut.state.revision !== 1 ||
      compOut.state.revision !== 1 ||
      emitOut.state.revision !== 1
    ) {
      throw new Error(`Disagreement on ${name} for key ${input.id}`)
    }
    const refRow = Keyed.get(refOut.state.lines, input.id)
    const compRow = Lowered.rowOf(compOut.state.lines, input.id)
    const emitRow = Lowered.rowOf(emitOut.state.lines, input.id)
    if (
      refRow._tag !== 'Some' ||
      compRow?.qty !== refRow.value.qty ||
      emitRow?.qty !== refRow.value.qty
    ) {
      throw new Error(`Row qty disagreement on ${name} for key ${input.id}`)
    }
  }

  let coldCompileNs: number
  let coldCompileSourceNs: number
  let coldCompileAllocBytes: number
  let coldCompileAllocGcFree: boolean
  let retainedCompileBytes: number

  if (reuseColdFrom !== undefined) {
    coldCompileNs = reuseColdFrom.coldCompileNs
    coldCompileSourceNs = reuseColdFrom.coldCompileSourceNs
    coldCompileAllocBytes = reuseColdFrom.coldCompileAllocBytes
    coldCompileAllocGcFree = reuseColdFrom.coldCompileAllocGcFree
    retainedCompileBytes = reuseColdFrom.retainedCompileBytes
  } else {
    const coldCompile = await timeColdPrepare(
      makeKeyedTransition,
      t => Compile.transition(t),
      15,
      15,
      11,
    )
    const coldCompileSource = await timeColdPrepare(
      makeKeyedTransition,
      t => Compile.source(Compile.transition(t)),
      10,
      15,
      11,
    )
    const coldCompileAlloc = await measureColdAllocBytes(
      makeKeyedTransition,
      t => Compile.transition(t),
      15,
    )
    retainedCompileBytes = await measureRetainedBytes(
      makeKeyedTransition,
      t => Compile.transition(t),
      200,
    )
    coldCompileNs = coldCompile.medianNs
    coldCompileSourceNs = coldCompileSource.medianNs
    coldCompileAllocBytes = coldCompileAlloc.bytes
    coldCompileAllocGcFree = coldCompileAlloc.gcFree
  }

  const warmStep = timeWarm(
    inputs,
    input => Transition.step(transition, interpState, input),
    warmup,
    perRound,
    rounds,
  )
  const warmStepEffect = timeWarm(
    inputs,
    input => Effect.runSync(Interpreter.step(transition, interpState, input)),
    warmup,
    perRound,
    rounds,
  )
  const warmCompiledInProc = timeWarm(
    inputs,
    input => compiled(loweredState, input),
    warmup,
    perRound,
    rounds,
  )
  const warmCompiledEmitted = timeWarm(
    inputs,
    input => emitted(loweredState, input),
    warmup,
    perRound,
    rounds,
  )

  return {
    kind: 'transition',
    name,
    rows: size,
    coldCompileNs,
    coldCompileSourceNs,
    coldCompileAllocBytes,
    coldCompileAllocGcFree,
    retainedCompileBytes,
    warmStepNs: warmStep.medianNs,
    warmStepEffectNs: warmStepEffect.medianNs,
    warmCompiledInProcNs: warmCompiledInProc.medianNs,
    warmCompiledEmittedNs: warmCompiledEmitted.medianNs,
    breakEvenCompiledInProcVsStep: breakEvenCalls(
      coldCompileNs,
      warmStep.medianNs,
      warmCompiledInProc.medianNs,
    ),
    breakEvenCompiledEmittedVsStep: breakEvenCalls(
      coldCompileSourceNs,
      warmStep.medianNs,
      warmCompiledEmitted.medianNs,
    ),
  }
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------
const fmtUs = (ns: number): string => {
  const us = ns / 1_000
  if (us < 10) return `${us.toFixed(3)} µs`
  if (us < 1_000) return `${us.toFixed(1)} µs`
  return `${(us / 1_000).toFixed(2)} ms`
}

const fmtKb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KiB`

const fmtBe = (calls: number | null): string =>
  calls === null ? 'never' : calls.toLocaleString('en-US')

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
try {
  const cpuModel = cpus()[0]?.model ?? 'unknown'
  const meta = {
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    cpu: cpuModel,
    cores: cpus().length,
    totalRamGiB: Number((totalmem() / 2 ** 30).toFixed(1)),
  }

  console.log(
    `Node ${meta.node} (${meta.platform}), CPU: ${meta.cpu} (${meta.cores} cores), RAM: ${meta.totalRamGiB} GiB`,
  )

  const fold100kEnvs = smoke ? [bag1kEnv] : [bag100kEnv]
  const boolRes = await benchExpr({
    name: 'bool-rule',
    makeExpr: makeBoolRule,
    envs: boolEnvs,
    warmup: smoke ? 20 : 3_000,
    perRound: smoke ? 20 : 3_000,
    rounds: smoke ? 3 : 15,
    coldBatch: smoke ? 2 : 20,
    coldRounds: smoke ? 2 : 11,
    retainedCount: smoke ? 10 : 250,
  })
  console.log(
    `  [done] bool-rule (eval=${fmtUs(boolRes.warmEvalNs)}, prepSync=${fmtUs(boolRes.warmPreparedSyncNs)}, comp=${fmtUs(boolRes.warmCompiledInProcNs)}, emit=${fmtUs(boolRes.warmCompiledEmittedNs)})`,
  )
  const numRes = await benchExpr({
    name: 'num-record',
    makeExpr: makeNumRecord,
    envs: numEnvs,
    warmup: smoke ? 20 : 3_000,
    perRound: smoke ? 20 : 3_000,
    rounds: smoke ? 3 : 15,
    coldBatch: smoke ? 2 : 20,
    coldRounds: smoke ? 2 : 11,
    retainedCount: smoke ? 10 : 250,
  })
  console.log(
    `  [done] num-record (eval=${fmtUs(numRes.warmEvalNs)}, prepSync=${fmtUs(numRes.warmPreparedSyncNs)}, comp=${fmtUs(numRes.warmCompiledInProcNs)}, emit=${fmtUs(numRes.warmCompiledEmittedNs)})`,
  )
  const matchRes = await benchExpr({
    name: 'match-6',
    makeExpr: makeMatchExpr,
    envs: matchEnvs,
    warmup: smoke ? 20 : 3_000,
    perRound: smoke ? 20 : 3_000,
    rounds: smoke ? 3 : 15,
    coldBatch: smoke ? 2 : 20,
    coldRounds: smoke ? 2 : 11,
    retainedCount: smoke ? 10 : 250,
  })
  console.log(
    `  [done] match-6 (eval=${fmtUs(matchRes.warmEvalNs)}, prepSync=${fmtUs(matchRes.warmPreparedSyncNs)}, comp=${fmtUs(matchRes.warmCompiledInProcNs)}, emit=${fmtUs(matchRes.warmCompiledEmittedNs)})`,
  )
  const fold1kRes = await benchExpr({
    name: 'fold-1k',
    makeExpr: makeFoldExpr,
    envs: [bag1kEnv],
    warmup: smoke ? 1 : 5,
    perRound: smoke ? 1 : 5,
    rounds: smoke ? 3 : 9,
    coldBatch: smoke ? 2 : 20,
    coldRounds: smoke ? 2 : 11,
    retainedCount: smoke ? 10 : 250,
  })
  console.log(
    `  [done] fold-1k (eval=${fmtUs(fold1kRes.warmEvalNs)}, prepSync=${fmtUs(fold1kRes.warmPreparedSyncNs)}, comp=${fmtUs(fold1kRes.warmCompiledInProcNs)}, emit=${fmtUs(fold1kRes.warmCompiledEmittedNs)})`,
  )
  const fold100kRes = await benchExpr({
    name: 'fold-100k',
    makeExpr: makeFoldExpr,
    envs: fold100kEnvs,
    warmup: 1,
    perRound: 1,
    rounds: smoke ? 2 : 5,
    compileInProcRounds: smoke ? 2 : 3,
    reuseColdFrom: fold1kRes,
  })
  console.log(
    `  [done] fold-100k (eval=${fmtUs(fold100kRes.warmEvalNs)}, prepSync=${fmtUs(fold100kRes.warmPreparedSyncNs)}, comp=${fmtUs(fold100kRes.warmCompiledInProcNs)}, emit=${fmtUs(fold100kRes.warmCompiledEmittedNs)})`,
  )
  const exprResults: Array<ExprRowResult> = [boolRes, numRes, matchRes, fold1kRes, fold100kRes]

  const trans10Res = await benchKeyedTransition(
    'transition-keyed-10',
    10,
    smoke ? 10 : 200,
    smoke ? 10 : 200,
    smoke ? 3 : 15,
  )
  console.log(
    `  [done] transition-keyed-10 (step=${fmtUs(trans10Res.warmStepNs)}, comp=${fmtUs(trans10Res.warmCompiledInProcNs)}, emit=${fmtUs(trans10Res.warmCompiledEmittedNs)})`,
  )
  const trans1kRes = await benchKeyedTransition(
    'transition-keyed-1k',
    1_000,
    smoke ? 2 : 3,
    smoke ? 2 : 3,
    smoke ? 3 : 9,
    trans10Res,
  )
  console.log(
    `  [done] transition-keyed-1k (step=${fmtUs(trans1kRes.warmStepNs)}, comp=${fmtUs(trans1kRes.warmCompiledInProcNs)}, emit=${fmtUs(trans1kRes.warmCompiledEmittedNs)})`,
  )
  const transitionResults: Array<TransitionRowResult> = [trans10Res, trans1kRes]

  console.log('\n=== Expressions ===')
  for (const r of exprResults) {
    console.log(`\n[${r.name}] (prepare strategy: ${r.prepareStrategy})`)
    console.log(
      `  Cold Interpreter.prepare: ${fmtUs(r.coldPrepareNs)} (warm-AST: ${fmtUs(r.coldPrepareWarmAstNs)}), alloc ${fmtKb(r.coldPrepareAllocBytes)}${r.coldPrepareAllocGcFree ? '' : ' (gc)'}, retained ${fmtKb(r.retainedPrepareBytes)}`,
    )
    console.log(
      `  Cold Compile.expr:        ${fmtUs(r.coldCompileNs)} (+source: ${fmtUs(r.coldCompileSourceNs)}), alloc ${fmtKb(r.coldCompileAllocBytes)}${r.coldCompileAllocGcFree ? '' : ' (gc)'}, retained ${fmtKb(r.retainedCompileBytes)}`,
    )
    console.log(
      `  Warm eval:  Expr.eval ${fmtUs(r.warmEvalNs)} | Interp.evalExpr ${fmtUs(r.warmEvalEffectNs)}`,
    )
    console.log(
      `  Warm prep:  prepare.evalSync ${fmtUs(r.warmPreparedSyncNs)} | prepare.eval ${fmtUs(r.warmPreparedEffectNs)}`,
    )
    console.log(
      `  Warm comp:  Compile.expr ${fmtUs(r.warmCompiledInProcNs)} | emitted JS ${fmtUs(r.warmCompiledEmittedNs)}`,
    )
    console.log(
      `  Break-even: prepSync/eval=${fmtBe(r.breakEvenPreparedSyncVsEval)} | prepEff/evalEff=${fmtBe(r.breakEvenPreparedEffectVsEffect)} | compInProc/eval=${fmtBe(r.breakEvenCompiledInProcVsEval)} | emitted/eval=${fmtBe(r.breakEvenCompiledEmittedVsEval)}`,
    )
  }

  console.log('\n=== Keyed-list Transitions ===')
  for (const r of transitionResults) {
    console.log(`\n[${r.name}] (${r.rows.toLocaleString('en-US')} rows; Interpreter.prepare N/A)`)
    console.log(
      `  Cold Compile.transition: ${fmtUs(r.coldCompileNs)} (+source: ${fmtUs(r.coldCompileSourceNs)}), alloc ${fmtKb(r.coldCompileAllocBytes)}${r.coldCompileAllocGcFree ? '' : ' (gc)'}, retained ${fmtKb(r.retainedCompileBytes)}`,
    )
    console.log(
      `  Warm step:  Transition.step ${fmtUs(r.warmStepNs)} | Interp.step ${fmtUs(r.warmStepEffectNs)}`,
    )
    console.log(
      `  Warm comp:  Compile.transition ${fmtUs(r.warmCompiledInProcNs)} | emitted JS ${fmtUs(r.warmCompiledEmittedNs)}`,
    )
    console.log(
      `  Break-even: compInProc/step=${fmtBe(r.breakEvenCompiledInProcVsStep)} | emitted/step=${fmtBe(r.breakEvenCompiledEmittedVsStep)}`,
    )
  }

  console.log(`\n(sink=${sink})`)

  if (emitJson) {
    console.log(`JSON:${JSON.stringify({ meta, exprResults, transitionResults })}`)
  }
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  gcObserver.disconnect()
  rmSync(tempDir, { recursive: true, force: true })
}
