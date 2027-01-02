/**
 * Generated law checks and obligation collection for custom operations
 * (exported from `@doeixd/metakit/conformance`).
 *
 * Samples each argument Schema with awkward values, range ends and seeded
 * `Arbitrary.schema` draws, checks claims with `attestClaims`,
 * records the evaluated calls for optional SQL parity runners, and emits
 * `Temporal.Discharge`s for the obligations registry.
 */
import { applyForeign, askTable, foreignEntry } from './implementationTable.js'
import { restricted } from './implementationTableMake.js'
import { Option, Result } from 'effect'
import { claimOf } from './comparedCases.js'
import * as Node from './node.js'
import {
  implementationsMeta,
  validate,
  type Top as OperationTop,
  type OperationImplementations,
} from './operation.js'
import type { SqlDialect } from './operationSql.js'
import { instantiationName } from './artifactCalls.js'
import { attestClaims, ClaimResult, sameAnswer } from './build.js'
import type { ForeignClaimKind, ForeignRewriteEvidence } from './expr.js'
import { collectDependencies } from './operationChecksDependencies.js'
import { formatVal, sampleArg, SAMPLE_REFUSAL } from './operationChecksSamples.js'
import * as Temporal from './temporal.js'
import { heldOver } from './temporalWalk.js'

export { lawObligations } from './operationChecksObligations.js'

/** Runs recorded calls in one SQL statement per dialect for parity checking. */
export interface ParityRunner {
  readonly dialect: SqlDialect
  readonly evaluate: (
    op: Node.ForeignOp,
    calls: ReadonlyArray<ReadonlyArray<unknown>>,
  ) => ReadonlyArray<unknown>
}

/** Result of checking every declared claim of one custom operation. */
export interface OperationReport {
  readonly ok: boolean
  readonly seed: number
  readonly calls: number
  readonly failures: ReadonlyArray<string>
  readonly discharges: ReadonlyArray<Temporal.Discharge>
  /** Bound rewrite evidence (`assurance: 'tested'`) for each checked rewrite claim that held. */
  readonly evidence: ReadonlyArray<ForeignRewriteEvidence>
}

const ownNullCombinations = (
  base: ReadonlyArray<unknown>,
): ReadonlyArray<ReadonlyArray<unknown>> => {
  const arity = base.length
  if (arity === 0) return []
  if (arity <= 4) {
    const combos: Array<ReadonlyArray<unknown>> = []
    const total = 1 << arity
    for (let mask = 0; mask < total; mask++) {
      combos.push(base.map((v, idx) => ((mask & (1 << idx)) !== 0 ? null : v)))
    }
    return combos
  }
  const combos: Array<ReadonlyArray<unknown>> = [base.map(() => null)]
  for (let pos = 0; pos < arity; pos++) {
    combos.push(base.map((v, idx) => (idx === pos ? null : v)))
  }
  return combos
}

const failMsg = (
  op: Node.ForeignOp,
  property: string,
  args: ReadonlyArray<unknown>,
  actual: unknown,
  expected: unknown,
): string =>
  `[metakit] ${Node.foreignName(op)} claims ${property}, and it does not hold: ${op.id}(${args.map(formatVal).join(', ')}) is ${formatVal(actual)}, not ${formatVal(expected)}. Remove the claim, or narrow the argument Schemas.`

/**
 * Whether `op` undoes `of` (`op(of(x))` is `x`) on the samples of `of`'s
 * argument Schema, a refusal by either failing the claim with its sample.
 * Succeeds with the number of samples run.
 */
const checkRetraction = (
  op: Node.ForeignOp,
  of: Node.ForeignOp,
  seed: number,
  run: (target: Node.ForeignOp, args: ReadonlyArray<unknown>, record: boolean) => unknown,
): Result.Result<number, string> => {
  const claim = `[metakit] ${Node.foreignName(op)} claims retraction of ${Node.foreignName(of)}`
  const fails = `${claim}, and it does not hold:`
  const [schema] = of.args ?? []
  if (schema === undefined) return Result.fail(`${claim}, which declares no argument Schema.`)
  const sample = sampleArg(schema, seed, of.nulls)
  const undone = claimOf(['the equation'])
  for (const x of [...sample.hand, ...sample.seeded]) {
    if (x === null) continue
    const call = () => `${of.id}(${formatVal(x)})`
    const there = run(of, [x], false)
    if (Node.isRefusal(there)) {
      return Result.fail(`${fails} ${call()} is refused (${there.reason}: ${there.detail}).`)
    }
    const back = run(op, [there], false)
    if (Node.isRefusal(back)) {
      return Result.fail(
        `${fails} ${op.id}(${call()}) is refused (${back.reason}: ${back.detail}).`,
      )
    }
    if (!sameAnswer(back, x)) {
      return Result.fail(
        `${fails} ${op.id}(${call()}) is ${formatVal(back)}, not ${formatVal(x)}. Remove the claim, or narrow the argument Schemas.`,
      )
    }
    undone.compared(0)
  }
  return Result.mapBoth(undone.settle(), {
    onSuccess: ({ cases }) => cases,
    onFailure: () => `${claim}, but no valid in-Schema samples could be generated.`,
  })
}

/**
 * Run generated checks for every claim declared on `op` against `table`,
 * returning a report and `Temporal.Discharge`s for the obligations registry.
 * Idempotence, commutativity and associativity each need a sampled equation
 * whose two sides return values. A discharge names the obligation as
 * `lawObligations` does, so one for an instantiation of a generic operation
 * closes only that instantiation's laws.
 */
export const checkOperation = (
  op: OperationTop,
  given: OperationImplementations,
  options?: {
    readonly seed?: number
    readonly sql?: ReadonlyArray<ParityRunner>
  },
): OperationReport => {
  const table = askTable(given, 'Conformance.checkOperation')
  const desc = validate(op).descriptor
  const name = Node.foreignName(desc)
  const owedAs = instantiationName(desc)
  const { name: tableName } = implementationsMeta(table)
  const seed = options?.seed ?? 1
  const next = Temporal.generator(seed)
  const argSamples = desc.args.map((schema, i) => sampleArg(schema, seed + i * 31, desc.nulls))

  const recordedKeys = new Set<string>()
  const recordedCalls: Array<ReadonlyArray<unknown>> = []
  const recordedAnswers: Array<unknown> = []
  let callCount = 0

  const recordCall = (
    target: Node.ForeignOp,
    args: ReadonlyArray<unknown>,
    answer: unknown,
  ): void => {
    callCount += 1
    if (
      options?.sql?.length &&
      target === desc &&
      !args.some(Node.isRefusal) &&
      !Node.isRefusal(answer) &&
      recordedCalls.length < 2000
    ) {
      const k = args.map(a => `${typeof a}:${formatVal(a)}`).join('\u0000')
      if (!recordedKeys.has(k)) {
        recordedKeys.add(k)
        recordedCalls.push(args)
        recordedAnswers.push(answer)
      }
    }
  }

  const run = (target: Node.ForeignOp, args: ReadonlyArray<unknown>, record = true): unknown => {
    const answer = applyForeign(target, args, table)
    if (record) recordCall(target, args, answer)
    else callCount += 1
    return answer
  }

  const pick = (pool: ReadonlyArray<unknown>): unknown => pool[Math.floor(next() * pool.length)]!

  const failures: Array<string> = []
  const discharges: Array<Temporal.Discharge> = []
  const boundImpl = foreignEntry(table, name)
  const misbound = boundImpl?.mismatch(desc)
  if (misbound !== undefined && Option.isSome(misbound)) {
    failures.push(
      `[metakit] ${name}: the implementation in "${tableName}" was bound to another operation of it (${misbound.value}); every call of this one is refused.`,
    )
  }
  const tried = new Set<ForeignClaimKind>()
  function* track<Sample>(claim: ForeignClaimKind, samples: Iterable<Sample>) {
    for (const sample of samples) {
      tried.add(claim)
      yield sample
    }
  }
  // `retraction` is checked here, not by `attestClaims`: it gives no rewrite evidence.
  const recordClaim = (
    claim: ForeignClaimKind | 'retraction',
    result: Temporal.WalkResult,
  ): void => {
    discharges.push({ obligation: `law:${owedAs}/${claim}/${tableName}`, result })
  }
  const brokenClaim = (claim: ForeignClaimKind | 'retraction', reason: string): void => {
    failures.push(reason)
    recordClaim(claim, Temporal.WalkResult.Broken({ seed, interleaving: [], minimal: [], reason }))
  }
  // A claim no sample tested fails the report like a broken one; its walk says which it was.
  const untestedClaim = (claim: ForeignClaimKind, reason: string): void => {
    failures.push(reason)
    recordClaim(claim, Temporal.WalkResult.Unwitnessed({ seed, reason }))
  }

  // Verify out-of-domain values are refused by the Schema guard.
  for (let i = 0; i < argSamples.length; i++) {
    const base = argSamples.map(s => s.hand[0] ?? s.seeded[0] ?? null)
    for (const bad of argSamples[i]!.outside) {
      const args = base.map((v, idx) => (idx === i ? bad : v))
      const ans = run(desc, args, false)
      if (!Node.isRefusal(ans) && !args.some(v => v === null)) {
        failures.push(
          `[metakit] ${name}: out-of-Schema argument ${i + 1} (${formatVal(bad)}) was not refused`,
        )
        break
      }
    }
  }

  // Strict null/refusal check across every argument position (and refusal propagation for nulls: own).
  if (desc.args.length > 0) {
    const base = argSamples.map(
      s => s.hand.find(v => v !== null) ?? s.seeded.find(v => v !== null) ?? 0,
    )
    for (let pos = 0; pos < desc.args.length; pos++) {
      if (desc.nulls === 'strict') {
        const nullArgs = base.map((v, idx) => (idx === pos ? null : v))
        const nullAns = run(desc, nullArgs, true)
        if (nullAns !== null) {
          failures.push(failMsg(desc, 'nulls: strict', nullArgs, nullAns, null))
        }
      }
      const refArgs = base.map((v, idx) => (idx === pos ? SAMPLE_REFUSAL : v))
      const refAns = run(desc, refArgs, false)
      if (!sameAnswer(refAns, SAMPLE_REFUSAL)) {
        failures.push(failMsg(desc, `nulls: ${desc.nulls}`, refArgs, refAns, SAMPLE_REFUSAL))
      }
    }
  }

  const pools = argSamples.map(sample => [...sample.hand, ...sample.seeded])
  const claims = desc.claims
  const firstPool = pools[0] ?? []
  const firstHand = argSamples[0]?.hand ?? []

  function* unarySamples(): Iterable<ReadonlyArray<unknown>> {
    for (const x of firstPool) yield desc.args.length === 1 ? [x] : [x, x]
  }

  function* pairs(
    handB: ReadonlyArray<unknown>,
    poolB: ReadonlyArray<unknown>,
  ): Iterable<ReadonlyArray<unknown>> {
    if (firstPool.length === 0 || poolB.length === 0) return
    for (const a of firstHand) {
      for (const b of handB) yield [a, b]
    }
    for (let i = 0; i < 1000; i++) yield [pick(firstPool), pick(poolB)]
  }

  function* triples(): Iterable<readonly [ReadonlyArray<unknown>, unknown]> {
    if (firstPool.length === 0) return
    const hand =
      firstHand.length <= 8 ? firstHand : [...firstHand.slice(0, 4), ...firstHand.slice(-4)]
    for (const a of hand) {
      for (const b of hand) {
        for (const c of hand) yield [[a, b], c]
      }
    }
    for (let i = 0; i < 1000; i++) yield [[pick(firstPool), pick(firstPool)], pick(firstPool)]
  }

  function* monotoneSamples(
    dirs: ReadonlyArray<Node.MonotoneDirection>,
  ): Iterable<readonly [ReadonlyArray<unknown>, number, number]> {
    const values = pools.map(pool =>
      desc.nulls === 'strict' ? pool.filter(v => v !== null) : pool,
    )
    if (values.some(pool => pool.length === 0)) return
    const handBase = values.map(pool => pool[0]!)
    for (let pos = 0; pos < dirs.length; pos++) {
      if (dirs[pos] === 'none') continue
      const pool = values[pos]!
      if (pool.length < 2) continue
      const hand = argSamples[pos]!.hand.filter((v): v is number => typeof v === 'number')
      for (let a = 0; a < hand.length; a++) {
        for (let b = a + 1; b < hand.length; b++) {
          if (hand[a] !== hand[b]) {
            yield [handBase.map((v, idx) => (idx === pos ? hand[a] : v)), pos, hand[b]!]
          }
        }
      }
      for (let i = 0; i < 300; i++) {
        const base = values.map(pick)
        const x = pick(pool)
        const y = pick(pool)
        if (typeof x === 'number' && typeof y === 'number' && x !== y) {
          base[pos] = x
          yield [base, pos, y]
        }
      }
    }
  }

  function* totalSamples(): Iterable<ReadonlyArray<unknown>> {
    if (pools.some(pool => pool.length === 0)) return
    const base = argSamples.map(
      (s, idx) => s.hand.find(v => v !== null) ?? s.seeded.find(v => v !== null) ?? pools[idx]![0]!,
    )
    if (desc.nulls === 'own') yield* ownNullCombinations(base)
    const arity = desc.args.length
    if (arity === 0) yield []
    else if (arity === 1) yield* unarySamples()
    else if (arity === 2) yield* pairs(argSamples[1]!.hand, pools[1]!)
    else {
      for (let pos = 0; pos < arity; pos++) {
        for (const val of argSamples[pos]!.hand) {
          yield base.map((v, idx) => (idx === pos ? val : v))
        }
      }
      for (let i = 0; i < 1000; i++) yield pools.map(pick)
    }
  }

  const dependencies = collectDependencies(op, name, boundImpl, table)
  const mayCall = [...dependencies].flatMap(([key, impl]) => (impl === undefined ? [key] : []))
  if (boundImpl !== undefined) dependencies.set(name, boundImpl)
  const foreign = restricted(table, key => dependencies.get(key) !== undefined, 'Conformance')
  const { results, evidence } = attestClaims(desc, foreign, {
    mayCall,
    identity: track('identity', unarySamples()),
    absorbing: track('absorbing', unarySamples()),
    idempotent: track('idempotent', unarySamples()),
    commutative: track('commutative', pairs(firstHand, firstPool)),
    associative: track('associative', triples()),
    invertible: track('invertible', pairs(argSamples[1]?.hand ?? [], pools[1] ?? [])),
    monotone: track('monotone', monotoneSamples(claims.monotone ?? [])),
    total: track('total', totalSamples()),
    onCall: recordCall,
  })
  const inverse = claims.invertible?.inverse
  for (const result of results) {
    ClaimResult.$match(result, {
      Held: ({ claim, runs }) => recordClaim(claim, Temporal.WalkResult.Held({ seed, runs })),
      Broken: ({ claim, args, actual, expected }) => {
        const target =
          claim === 'invertible' && inverse !== undefined && inverse !== 'self' ? inverse : desc
        brokenClaim(claim, failMsg(target, claim, args, actual, expected))
      },
      Unwitnessed: ({ claim, parts }) => {
        const prefix = `[metakit] ${name} claims ${claim}, but`
        if (claim === 'monotone') {
          untestedClaim(
            claim,
            `${prefix} no numeric pairs could be sampled from its argument Schemas for ${parts.join(' and ')}. Declare the direction of an argument that cannot vary as 'none'.`,
          )
        } else if (!tried.has(claim)) {
          untestedClaim(claim, `${prefix} no valid in-Schema samples could be generated.`)
        } else if (claim === 'invertible') {
          untestedClaim(claim, `${prefix} every forward sample was refused.`)
        } else {
          untestedClaim(
            claim,
            `${prefix} no sampled equation returned values for ${parts.join(' and ')}. Check that the table registers the operation and that it returns values for the declared inputs.`,
          )
        }
      },
    })
  }

  if (claims.retraction !== undefined) {
    Result.match(checkRetraction(desc, claims.retraction.of, seed, run), {
      onSuccess: runs => recordClaim('retraction', Temporal.WalkResult.Held({ seed, runs })),
      onFailure: reason => brokenClaim('retraction', reason),
    })
  }

  // Baseline sample so SQL parity runs even when an operation declares no algebraic claims.
  if ((options?.sql?.length ?? 0) > 0 && desc.args.length > 0) {
    if (pools.every(p => p.length > 0)) {
      const handMax = Math.max(...argSamples.map(s => s.hand.length), 1)
      for (let i = 0; i < Math.min(handMax, 32); i++) {
        run(
          desc,
          argSamples.map((s, idx) => s.hand[i % s.hand.length] ?? pools[idx]![0]!),
        )
      }
      for (let i = 0; i < 64 && recordedCalls.length < 200; i++) {
        run(
          desc,
          pools.map(p => pick(p)),
        )
      }
    }
  }

  // Optional SQL parity runners over the recorded calls.
  for (const runner of options?.sql ?? []) {
    const obligation = `law:${owedAs}/parity/${runner.dialect}`
    let bad: string | undefined
    const parity = claimOf([runner.dialect])
    if (recordedCalls.length > 0) {
      const sqlAnswers = runner.evaluate(desc, recordedCalls)
      for (let i = 0; i < recordedCalls.length; i++) {
        parity.compared(0)
        if (!sameAnswer(sqlAnswers[i], recordedAnswers[i])) {
          bad = `[metakit] ${name} ${runner.dialect} parity failed: ${desc.id}(${recordedCalls[i]!.map(formatVal).join(', ')}) gave ${formatVal(sqlAnswers[i])}, memory gave ${formatVal(recordedAnswers[i])}.`
          break
        }
      }
    }
    if (bad !== undefined) {
      failures.push(bad)
      discharges.push({
        obligation,
        result: Temporal.WalkResult.Broken({ seed, interleaving: [], minimal: [], reason: bad }),
      })
    } else {
      const result = heldOver(
        seed,
        recordedCalls.length,
        parity,
        () =>
          `[metakit] ${name} ${runner.dialect} parity failed: 0 valid calls were recorded to compare against SQL.`,
      )
      if (Temporal.WalkResult.$is('Unwitnessed')(result)) failures.push(result.reason)
      discharges.push({ obligation, result })
    }
  }

  return {
    ok: failures.length === 0,
    seed,
    calls: callCount,
    failures,
    discharges,
    evidence: Option.toArray(evidence),
  }
}
