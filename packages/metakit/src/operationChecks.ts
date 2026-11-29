/**
 * Generated law checks and obligation collection for custom operations
 * (exported from `@doeixd/metakit/conformance`).
 *
 * Samples each argument Schema with awkward values, range ends and seeded
 * `Arbitrary.schema` draws, checks claims with `attestClaims`,
 * records the evaluated calls for optional SQL parity runners, and emits
 * `Temporal.Discharge`s for the obligations registry.
 */
import { Effect, Option, Schema, SchemaAST } from 'effect'
import * as Arbitrary from 'effect/Arbitrary'
import type { Language } from './language.js'
import * as Node from './node.js'
import {
  implementationsMeta,
  type AnyOperation,
  type Implementation,
  type OperationImplementations,
} from './operation.js'
import type { SqlDialect } from './operationSql.js'
import {
  applyForeign,
  attestClaims,
  ClaimResult,
  sameAnswer,
  type ForeignImplementation,
} from './build.js'
import type { ForeignClaimKind, ForeignRewriteEvidence } from './expr.js'
import { present } from './ops/kind.js'
import type { Expr } from './path.js'
import * as Temporal from './temporal.js'

const AWKWARD_NUMBERS: ReadonlyArray<number> = [
  0,
  -0,
  1,
  -1,
  2,
  -2,
  Number.MAX_SAFE_INTEGER,
  -Number.MAX_SAFE_INTEGER,
  0.5,
  -0.5,
  1e200,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
]
const AWKWARD_STRINGS: ReadonlyArray<string> = ['', 'a', 'A', 'Ab', '🎉', '\ud800', '\0']
const AWKWARD_BOOLEANS: ReadonlyArray<boolean> = [true, false]

const SAMPLE_REFUSAL = new Node.Refusal({
  reason: 'failed',
  at: 'sample',
  detail: 'probe refusal',
})

const formatVal = (value: unknown): string => {
  if (Node.isRefusal(value)) return `Refusal(${value.reason})`
  if (Object.is(value, -0)) return '-0'
  if (typeof value === 'string') return JSON.stringify(value)
  return String(value)
}

const isIntSchema = (ast: SchemaAST.AST): boolean => {
  const checks =
    'checks' in ast
      ? (ast.checks as ReadonlyArray<SchemaAST.Check<unknown>> | undefined)
      : undefined
  if (checks === undefined) return false
  const hasInt = (list: ReadonlyArray<SchemaAST.Check<unknown>>): boolean =>
    list.some(c => {
      const id = (c.annotations?.representation as { readonly id?: string } | undefined)?.id
      return id === 'effect/schema/isInt' || (c._tag === 'FilterGroup' && hasInt(c.checks))
    })
  return hasInt(checks)
}

const rangeEndsOf = (schema: Schema.Top): ReadonlyArray<number> => {
  const ends: Array<number> = []
  for (const ast of present(schema.ast)) {
    const checks =
      'checks' in ast
        ? (ast.checks as ReadonlyArray<SchemaAST.Check<unknown>> | undefined)
        : undefined
    if (checks === undefined) continue
    const intOnly = isIntSchema(ast)
    const stepIn = (n: number, dir: 1 | -1): number =>
      intOnly ? n + dir : n + dir * Math.max(Number.MIN_VALUE, Math.abs(n) * Number.EPSILON * 2)
    const visit = (list: ReadonlyArray<SchemaAST.Check<unknown>>): void => {
      for (const check of list) {
        if (check._tag === 'FilterGroup') {
          visit(check.checks)
          continue
        }
        const rep = check.annotations?.representation as
          | { readonly id?: string; readonly payload?: Record<string, unknown> }
          | undefined
        if (rep?.payload === undefined || rep.payload === null || typeof rep.payload !== 'object')
          continue
        const min = rep.payload['minimum']
        const max = rep.payload['maximum']
        if (typeof min === 'number') {
          ends.push(
            rep.id === 'effect/schema/isGreaterThan' || rep.payload['exclusiveMinimum']
              ? stepIn(min, 1)
              : min,
          )
        }
        if (typeof max === 'number') {
          ends.push(
            rep.id === 'effect/schema/isLessThan' || rep.payload['exclusiveMaximum']
              ? stepIn(max, -1)
              : max,
          )
        }
      }
    }
    visit(checks)
  }
  return ends
}

interface ArgSamples {
  readonly hand: ReadonlyArray<unknown>
  readonly seeded: ReadonlyArray<unknown>
  readonly outside: ReadonlyArray<unknown>
}

const sampleArg = (schema: Schema.Top, seed: number, nulls: 'strict' | 'own'): ArgSamples => {
  const is = Schema.is(schema)
  const members = present(schema.ast)
  const hasNumber = members.some(SchemaAST.isNumber)
  const hasString = members.some(SchemaAST.isString)
  const hasBoolean = members.some(SchemaAST.isBoolean)
  const pool: Array<unknown> = []
  if (hasNumber) pool.push(...rangeEndsOf(schema), ...AWKWARD_NUMBERS)
  if (hasString) pool.push(...AWKWARD_STRINGS)
  if (hasBoolean) pool.push(...AWKWARD_BOOLEANS)
  if (pool.length === 0) pool.push(...AWKWARD_NUMBERS, ...AWKWARD_STRINGS, ...AWKWARD_BOOLEANS)

  const hand: Array<unknown> = []
  const outside: Array<unknown> = []
  const seen = new Set<string>()
  const admitNull = nulls === 'own' || is(null)
  if (admitNull) {
    seen.add('object:null')
    hand.push(null)
  }
  for (const val of pool) {
    const key = `${typeof val}:${formatVal(val)}`
    if (seen.has(key)) continue
    seen.add(key)
    if (is(val)) hand.push(val)
    else outside.push(val)
  }

  let seeded: ReadonlyArray<unknown> = []
  try {
    const arb = Arbitrary.schema(schema as unknown as Schema.Codec<unknown>)
    seeded = Effect.runSync(Arbitrary.sampleEffect(arb, { count: 200, seed, size: 12 })).filter(
      val => (admitNull && val === null) || is(val),
    )
  } catch {
    seeded = hand
  }
  return { hand, seeded, outside }
}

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
 * Run generated checks for every claim declared on `op` against `table`,
 * returning a report and `Temporal.Discharge`s for the obligations registry.
 * Idempotence, commutativity and associativity each need a sampled equation
 * whose two sides return values.
 */
export const checkOperation = (
  op: AnyOperation,
  table: OperationImplementations,
  options?: {
    readonly seed?: number
    readonly sql?: ReadonlyArray<ParityRunner>
  },
): OperationReport => {
  const desc = op.descriptor
  const name = Node.foreignName(desc)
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
  const boundImpl = Object.hasOwn(table, name) ? table[name] : undefined
  const tried = new Set<ForeignClaimKind>()
  function* track<Sample>(claim: ForeignClaimKind, samples: Iterable<Sample>) {
    for (const sample of samples) {
      tried.add(claim)
      yield sample
    }
  }
  const recordClaim = (claim: ForeignClaimKind, result: Temporal.WalkResult): void => {
    discharges.push({ obligation: `law:${name}/${claim}/${tableName}`, result })
  }
  const brokenClaim = (claim: ForeignClaimKind, reason: string): void => {
    failures.push(reason)
    recordClaim(claim, Temporal.WalkResult.Broken({ seed, interleaving: [], minimal: [], reason }))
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
  const foreign = Object.fromEntries(
    [...dependencies].flatMap(([key, impl]) => (impl === undefined ? [] : [[key, impl]])),
  )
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
      Unwitnessed: ({ claim }) => {
        const prefix = `[metakit] ${name} claims ${claim}, but`
        if (claim === 'monotone') {
          brokenClaim(
            claim,
            `${prefix} no numeric pairs could be sampled from its argument Schemas.`,
          )
        } else if (!tried.has(claim)) {
          brokenClaim(claim, `${prefix} no valid in-Schema samples could be generated.`)
        } else if (claim === 'invertible') {
          brokenClaim(claim, `${prefix} every forward sample was refused.`)
        } else {
          brokenClaim(
            claim,
            `${prefix} no sampled equation returned values. Check that the table registers the operation and that it returns values for the declared inputs.`,
          )
        }
      },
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
    const obligation = `law:${name}/parity/${runner.dialect}`
    let bad: string | undefined
    if (recordedCalls.length === 0) {
      bad = `[metakit] ${name} ${runner.dialect} parity failed: 0 valid calls were recorded to compare against SQL.`
    } else {
      const sqlAnswers = runner.evaluate(desc, recordedCalls)
      for (let i = 0; i < recordedCalls.length; i++) {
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
      discharges.push({
        obligation,
        result: Temporal.WalkResult.Held({ seed, runs: recordedCalls.length }),
      })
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

const bodyNodeOf = (op: AnyOperation): Node.Node | undefined => {
  if (!('definition' in op)) return undefined
  const def = (op as { readonly definition?: unknown }).definition
  if ((typeof def !== 'object' && typeof def !== 'function') || def === null || !('body' in def)) {
    return undefined
  }
  const body = (def as { readonly body?: unknown }).body
  if (typeof body !== 'object' || body === null || !('node' in body)) return undefined
  const node = (body as { readonly node?: unknown }).node
  return typeof node === 'object' && node !== null && '_tag' in node
    ? (node as Node.Node)
    : undefined
}

const derivedImplementationOf = (op: AnyOperation): Implementation | undefined =>
  'implementation' in op
    ? (op as { readonly implementation?: Implementation }).implementation
    : undefined

const collectDependencies = (
  op: AnyOperation,
  name: string,
  boundImpl: ForeignImplementation | undefined,
  table: OperationImplementations,
): Map<string, ForeignImplementation | undefined> => {
  const { entries } = implementationsMeta(table)
  const dependencies = new Map<string, ForeignImplementation | undefined>()
  const visited = new Set<string>([name])
  const queue: Array<string> = []

  const enqueueKey = (depKey: string): void => {
    if (visited.has(depKey)) return
    visited.add(depKey)
    const impl = Object.hasOwn(table, depKey) ? table[depKey] : undefined
    dependencies.set(depKey, impl)
    queue.push(depKey)
  }

  const enqueueFrom = (
    targetOp: AnyOperation,
    targetEntry: ForeignImplementation | undefined,
    record: Implementation | undefined,
  ): void => {
    if (record?.requires !== undefined) {
      for (const depKey of Object.keys(record.requires)) enqueueKey(depKey)
    }
    const derivedImpl = derivedImplementationOf(targetOp)
    if (derivedImpl !== undefined && targetEntry === derivedImpl.entry) {
      if (derivedImpl.requires !== undefined) {
        for (const depKey of Object.keys(derivedImpl.requires)) enqueueKey(depKey)
      }
      const body = bodyNodeOf(targetOp)
      if (body !== undefined) {
        const innerOps = new Map<string, Node.ForeignOp>()
        collectNodeOps(body, innerOps)
        for (const depKey of innerOps.keys()) enqueueKey(depKey)
      }
    }
  }

  enqueueFrom(op, boundImpl, entries.get(name))
  // An `invertible` claim was checked through its inverse's implementation too.
  const inverse = op.descriptor.claims.invertible?.inverse
  if (inverse !== undefined && inverse !== 'self') enqueueKey(Node.foreignName(inverse))
  while (queue.length > 0) {
    const depKey = queue.shift()!
    const depRecord = entries.get(depKey)
    if (depRecord !== undefined) {
      const depEntry = Object.hasOwn(table, depKey) ? table[depKey] : undefined
      enqueueFrom(depRecord.op, depEntry, depRecord)
    }
  }
  return dependencies
}

const collectNodeOps = (node: Node.Node, out: Map<string, Node.ForeignOp>): void => {
  const visitOp = (op: Node.ForeignOp): void => {
    const key = Node.foreignName(op)
    if (out.has(key)) return
    out.set(key, op)
    if (op.claims.invertible !== undefined && op.claims.invertible.inverse !== 'self') {
      visitOp(op.claims.invertible.inverse)
    }
  }
  Node.$match(node, {
    Lit: () => {},
    Path: () => {},
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) visitOp(op)
      for (const arg of args) collectNodeOps(arg, out)
    },
    If: ({ cond, then, otherwise }) => {
      collectNodeOps(cond, out)
      collectNodeOps(then, out)
      collectNodeOps(otherwise, out)
    },
    Match: ({ on, cases, otherwise }) => {
      collectNodeOps(on, out)
      for (const [, arm] of cases) collectNodeOps(arm, out)
      if (Option.isSome(otherwise)) collectNodeOps(otherwise.value, out)
    },
    Opaque: () => {},
    Rows: rows => {
      if (rows.op !== undefined) visitOp(rows.op)
      collectNodeOps(Node.rowsSource(rows.over), out)
      for (const body of Node.rowsBody(rows)) collectNodeOps(body, out)
    },
  })
}

const claimNamesOf = (claims: Node.ForeignClaims): ReadonlyArray<string> => {
  const names: Array<string> = []
  if (claims.identity !== undefined) names.push('identity')
  if (claims.absorbing !== undefined) names.push('absorbing')
  if (claims.idempotent === true) names.push('idempotent')
  if (claims.commutative === true) names.push('commutative')
  if (claims.associative !== undefined) names.push('associative')
  if (claims.invertible !== undefined) names.push('invertible')
  if (claims.monotone !== undefined) names.push('monotone')
  if (claims.total === true) names.push('total')
  return names
}

/**
 * Collect every law obligation reachable from a Language, Machine, Transition, Expr, or
 * list of Operations, for each `OperationImplementations` table (and optional SQL dialects).
 */
export const lawObligations = (
  from:
    | Pick<Language, 'operations'>
    | { readonly transitions: Readonly<Record<string, unknown>> }
    | {
        readonly when: Expr<never, boolean | null>
        readonly writes: ReadonlyArray<{ readonly value: Expr<never, unknown> }>
        readonly emits: ReadonlyArray<{
          readonly when?: Option.Option<Node.Node> | undefined
          readonly fields: ReadonlyArray<readonly [string, Node.Node]>
        }>
      }
    | Expr<never, unknown>
    | ReadonlyArray<AnyOperation>,
  tables: ReadonlyArray<OperationImplementations>,
  options?: { readonly dialects?: ReadonlyArray<SqlDialect> },
): ReadonlyArray<Temporal.WalkObligation> => {
  const ops = new Map<string, Node.ForeignOp>()
  const addOp = (op: Node.ForeignOp): void => {
    const key = Node.foreignName(op)
    if (ops.has(key)) return
    ops.set(key, op)
    if (op.claims.invertible !== undefined && op.claims.invertible.inverse !== 'self') {
      addOp(op.claims.invertible.inverse)
    }
  }
  const addTransition = (t: {
    readonly when: Expr<never, boolean | null>
    readonly writes: ReadonlyArray<{ readonly value: Expr<never, unknown> }>
    readonly emits: ReadonlyArray<{
      readonly when?: Option.Option<Node.Node> | undefined
      readonly fields: ReadonlyArray<readonly [string, Node.Node]>
    }>
  }): void => {
    collectNodeOps(t.when.node, ops)
    for (const w of t.writes) collectNodeOps(w.value.node, ops)
    for (const e of t.emits) {
      if (e.when !== undefined && Option.isSome(e.when)) collectNodeOps(e.when.value, ops)
      for (const [, fieldNode] of e.fields) collectNodeOps(fieldNode, ops)
    }
  }

  const source = 'operations' in from ? from.operations : from
  if (Array.isArray(source)) {
    for (const op of source) addOp(op.descriptor)
  } else if ('transitions' in source) {
    for (const t of Object.values(source.transitions)) {
      addTransition(
        t as {
          readonly when: Expr<never, boolean | null>
          readonly writes: ReadonlyArray<{ readonly value: Expr<never, unknown> }>
          readonly emits: ReadonlyArray<{
            readonly fields: ReadonlyArray<readonly [string, Node.Node]>
          }>
        },
      )
    }
  } else if ('writes' in source) {
    addTransition(source)
  } else {
    collectNodeOps((source as Expr<never, unknown>).node, ops)
  }

  const obligations: Array<Temporal.WalkObligation> = []
  for (const [name, op] of ops) {
    for (const claim of claimNamesOf(op.claims)) {
      for (const table of tables) {
        const { name: tableName } = implementationsMeta(table)
        obligations.push(
          Temporal.obligation({
            name: `law:${name}/${claim}/${tableName}`,
            over: [],
            shows: `${name} keeps its ${claim} claim in "${tableName}"`,
          }),
        )
      }
    }
    for (const dialect of options?.dialects ?? []) {
      obligations.push(
        Temporal.obligation({
          name: `law:${name}/parity/${dialect}`,
          over: [],
          shows: `${name} matches memory on ${dialect}`,
        }),
      )
    }
  }
  return obligations
}
