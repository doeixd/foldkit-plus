import { Data, Option, Result, type Schema } from 'effect'
import { claimOf } from '../comparedCases.js'
import * as Node from '../node.js'
import type { ForeignImplementations } from './eval.js'
import { applyForeign } from './foreignCall.js'
import { issueForeignEvidence, type ForeignRewriteEvidence, type HeldClaim } from './lawsForeign.js'
import type { ForeignClaimKind } from './rewritePolicy.js'
import { sameLawAnswer } from './sameAnswer.js'

type Args = ReadonlyArray<unknown>

/** Argument tuples to try for each declared claim. Every `args` tuple has the operation's arity. */
export interface ClaimSamples {
  readonly identity?: Iterable<Args>
  readonly absorbing?: Iterable<Args>
  readonly idempotent?: Iterable<Args>
  readonly commutative?: Iterable<Args>
  /** The first two operands and the third operand of the regrouping. */
  readonly associative?: Iterable<readonly [args: Args, third: unknown]>
  readonly invertible?: Iterable<Args>
  /** An argument tuple and a second value to try at one zero-based argument position. */
  readonly monotone?: Iterable<readonly [args: Args, position: number, other: number]>
  readonly total?: Iterable<Args>
  /**
   * Names of operations the implementation may call that `foreign` leaves
   * unbound. The evidence records them as unbound, so it stops applying once
   * any is bound.
   */
  readonly mayCall?: ReadonlyArray<string>
  /** Sees each call the equations make and its answer, as for a SQL parity check. */
  readonly onCall?: (op: Node.ForeignOp, args: Args, answer: unknown) => void
}

/**
 * The result of running one claim's equations on the supplied samples. A claim
 * holds when each of its parts was compared: both sides of an identity, each
 * argument a monotone claim gives a direction. `runs` counts the samples that
 * compared any. `Unwitnessed` names in `parts` the ones no sample compared, on
 * which both sides must return values.
 */
export type ClaimResult = Data.TaggedEnum<{
  readonly Held: { readonly claim: ForeignClaimKind; readonly runs: number }
  readonly Broken: {
    readonly claim: ForeignClaimKind
    readonly args: Args
    readonly actual: unknown
    readonly expected: unknown
  }
  readonly Unwitnessed: { readonly claim: ForeignClaimKind; readonly parts: ReadonlyArray<string> }
}>

/** Constructors and `$match` for {@link ClaimResult}. */
export const ClaimResult = Data.taggedEnum<ClaimResult>()
type Broken = Extract<ClaimResult, { readonly _tag: 'Broken' }>
/** What one sample showed: the parts of the claim it compared, by place, or what it broke. */
type Check = Result.Result<ReadonlyArray<number>, Broken>

const nothing: Check = Result.succeed([])
const whole: Check = Result.succeed([0])
const broken = (found: Omit<Broken, '_tag'>): Check => Result.fail(ClaimResult.Broken(found))

/** The one part of a claim that has no more. */
const EQUATION = ['the equation'] as const

/**
 * Run each claim `op` declares on the tuples `samples` gives it, through the
 * implementations in `foreign`. Evidence, at assurance `tested`, covers only
 * the claims each part of which held on at least one tuple where both sides
 * returned values, and is bound to every binding in `foreign`. Throws on a tuple whose
 * length is not `op.args.length`.
 */
export const attestClaims = (
  op: Node.ForeignOp & { readonly args: ReadonlyArray<Schema.Top> },
  foreign: ForeignImplementations,
  samples: ClaimSamples,
): {
  readonly results: ReadonlyArray<ClaimResult>
  readonly evidence: Option.Option<ForeignRewriteEvidence>
} => {
  const arity = op.args.length
  const name = Node.foreignName(op)
  const bindings: ForeignImplementations = Object.freeze(
    Object.fromEntries(Object.getOwnPropertyNames(foreign).map(key => [key, foreign[key]!])),
  )
  const implementation = Object.hasOwn(bindings, name) ? bindings[name] : undefined
  const declared = op.claims
  // Iterating the samples can call user code, so the same claim values must be used to check and mint.
  const identity = declared.identity && { ...declared.identity }
  const absorbing = declared.absorbing && { ...declared.absorbing }
  const associative =
    declared.associative === true ? true : declared.associative && { ...declared.associative }
  const invertible = declared.invertible && { ...declared.invertible }
  const monotone = declared.monotone?.slice()
  const { idempotent, commutative, total } = declared
  const claimValues = {
    identity,
    absorbing,
    idempotent,
    commutative,
    associative,
    invertible,
    monotone,
    total,
  }
  const results: Array<ClaimResult> = []
  const held: Array<HeldClaim> = []
  const observe = samples.onCall

  const assertArity = (claim: ForeignClaimKind, args: Args) => {
    if (args.length !== arity) {
      throw new Error(
        `[metakit] ${name} ${claim} expects a sample of ${arity} arguments, got ${args.length}`,
      )
    }
  }
  const run = (args: Args, target: Node.ForeignOp = op): unknown => {
    const answer = applyForeign(target, args, bindings)
    observe?.(target, args, answer)
    return answer
  }
  const valueWitness = (args: Args, left: unknown, right: unknown): boolean =>
    (op.nulls === 'own' || !args.includes(null)) && !Node.isRefusal(left) && !Node.isRefusal(right)

  const compare = (
    claim: ForeignClaimKind,
    args: Args,
    actual: unknown,
    expected: unknown,
    inputs = args,
  ): Check =>
    !sameLawAnswer(actual, expected)
      ? broken({ claim, args, actual, expected })
      : valueWitness(inputs, actual, expected)
        ? whole
        : nothing

  const attest = <Sample>(
    claim: ForeignClaimKind,
    parts: ReadonlyArray<string>,
    input: Iterable<Sample> | undefined,
    argsOf: (sample: Sample) => Args,
    check: (sample: Sample) => Check,
  ) => {
    const count = claimOf(parts)
    let runs = 0
    let counterexample: Broken | undefined
    for (const sample of input ?? []) {
      assertArity(claim, argsOf(sample))
      if (counterexample !== undefined) continue
      const checked = check(sample)
      if (Result.isFailure(checked)) counterexample = checked.failure
      else {
        checked.success.forEach(count.compared)
        if (checked.success.length > 0) runs += 1
      }
    }
    if (counterexample !== undefined) results.push(counterexample)
    else {
      Result.match(count.settle(), {
        onSuccess: counted => {
          results.push(ClaimResult.Held({ claim, runs }))
          held.push({ claim, counted })
        },
        onFailure: untested => {
          results.push(ClaimResult.Unwitnessed({ claim, parts: untested.map(({ part }) => part) }))
        },
      })
    }
  }

  const tuple = (args: Args) => args
  const binaryUnit = (
    claim: 'identity' | 'absorbing',
    { value, side }: { readonly value: unknown; readonly side: Node.ClaimSide },
    expected: (operand: unknown) => unknown,
  ) => {
    // Each side is a law of its own, and a rewrite reads them apart.
    const sides = side === 'both' ? (['left', 'right'] as const) : [side]
    attest(
      claim,
      sides.map(each => `the ${each} side`),
      samples[claim],
      tuple,
      ([a, b]) => {
        const shown: Array<number> = []
        for (const [at, each] of sides.entries()) {
          const [args, operand] = each === 'left' ? [[value, b], b] : [[a, value], a]
          const checked = compare(claim, args, run(args), expected(operand))
          if (Result.isFailure(checked)) return checked
          if (checked.success.length > 0) shown.push(at)
        }
        return Result.succeed(shown)
      },
    )
  }
  if (identity !== undefined) binaryUnit('identity', identity, operand => operand)
  if (absorbing !== undefined) binaryUnit('absorbing', absorbing, () => absorbing.result)
  if (idempotent === true) {
    attest('idempotent', EQUATION, samples.idempotent, tuple, ([x]) => {
      if (arity === 1) {
        const once = run([x])
        return compare('idempotent', [once], run([once]), once, [x])
      }
      const args = [x, x]
      return compare('idempotent', args, run(args), x)
    })
  }
  if (commutative === true) {
    attest('commutative', EQUATION, samples.commutative, tuple, args => {
      const [a, b] = args
      // Both orders of two equal arguments are one call, which compares nothing.
      if (sameLawAnswer(a, b)) return nothing
      return compare('commutative', args, run(args), run([b, a]))
    })
  }
  if (associative !== undefined) {
    const unlessRefused = associative !== true && associative.unlessRefused
    attest(
      'associative',
      EQUATION,
      samples.associative,
      ([args]) => args,
      ([ab, c]) => {
        const [a, b] = ab
        const lhs = run([run(ab), c])
        const rhs = run([a, run([b, c])])
        if (unlessRefused && (Node.isRefusal(lhs) || Node.isRefusal(rhs))) return nothing
        return compare('associative', [a, b, c], lhs, rhs)
      },
    )
  }
  if (invertible !== undefined) {
    const inverse = invertible.inverse === 'self' ? op : invertible.inverse
    attest('invertible', EQUATION, samples.invertible, tuple, args => {
      const [a, b] = args
      const forward = run(args)
      if (Node.isRefusal(forward)) return nothing
      const inverseArgs = [forward, b]
      return compare('invertible', inverseArgs, run(inverseArgs, inverse), a, args)
    })
  }
  if (monotone !== undefined) {
    // An argument with no direction claims nothing.
    const directed = monotone.flatMap((direction, at) => (direction === 'none' ? [] : [at]))
    attest(
      'monotone',
      directed.map(at => `argument ${at}`),
      samples.monotone,
      ([args]) => args,
      ([base, pos, other]) => {
        const dir = monotone[pos]
        if (dir === undefined)
          throw new Error(`[metakit] ${name} has no monotone argument at ${pos}`)
        const value = base[pos]
        if (dir === 'none' || typeof value !== 'number' || value === other) return nothing
        const args = base.map((item, index) => (index === pos ? other : item))
        const [lo, hi] = value < other ? [base, args] : [args, base]
        const rLo = run(lo)
        const rHi = run(hi)
        const expected =
          'a non-null number or boolean (monotone operations must be total on their argument Schemas)'
        // A boolean answer is ordered `false` below `true`, so a comparison is monotone in its sides.
        const ordered = (result: unknown): result is number | boolean =>
          typeof result === 'number' || typeof result === 'boolean'
        if (!ordered(rLo)) return broken({ claim: 'monotone', args: lo, actual: rLo, expected })
        if (!ordered(rHi) || typeof rHi !== typeof rLo)
          return broken({ claim: 'monotone', args: hi, actual: rHi, expected })
        const ok = dir === 'up' ? Number(rLo) <= Number(rHi) : Number(rLo) >= Number(rHi)
        if (ok) return Result.succeed([directed.indexOf(pos)])
        return broken({
          claim: 'monotone',
          args: hi,
          actual: rHi,
          expected: `${dir === 'up' ? '>=' : '<='} ${rLo}`,
        })
      },
    )
  }
  if (total === true) {
    attest('total', EQUATION, samples.total, tuple, args => {
      const actual = run(args)
      if (Node.isRefusal(actual))
        return broken({ claim: 'total', args, actual, expected: 'a non-refused value' })
      if (op.nulls === 'own') return whole
      if (args.includes(null)) return nothing
      return actual !== null
        ? whole
        : broken({ claim: 'total', args, actual, expected: 'a non-null value' })
    })
  }

  const evidence =
    implementation !== undefined && held.length > 0
      ? Option.some(
          issueForeignEvidence(op, implementation, claimValues, held, bindings, [
            ...(samples.mayCall ?? []),
            ...(invertible !== undefined && invertible.inverse !== 'self'
              ? [Node.foreignName(invertible.inverse)]
              : []),
          ]),
        )
      : Option.none()
  return { results, evidence }
}
