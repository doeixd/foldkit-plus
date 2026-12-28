/**
 * Where `Pairs.commutes` leaves a pair to its walk, its reason names the two
 * ways, the operations, the claim that was missing or not applied, and says
 * where the evidence found belongs to another definition (T23, #726).
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Transition as T, Verdict } from '@doeixd/metakit'
import { attestClaims } from '@doeixd/metakit/build'
import * as Operation from '@doeixd/metakit/operation'
import * as Pairs from '@doeixd/metakit/pairs'

const state = Schema.Struct({ x: Schema.Int, deep: Schema.Struct({ y: Schema.Int }) })
const input = Schema.Struct({})

const define = (
  id: string,
  claims: Operation.Claims<readonly [typeof Schema.Int, typeof Schema.Int], typeof Schema.Int>,
) =>
  Operation.define({ id, version: 1, args: [Schema.Int, Schema.Int], returns: Schema.Int, claims })

const lawful = define('reasons.max', { commutative: true, associative: true, total: true })
const lawfulTable = Operation.implementations(
  'max',
  Operation.implement(lawful, (a, b) => Math.max(a, b)),
)
const evidence = Option.getOrThrow(
  attestClaims(lawful.descriptor, lawfulTable, {
    commutative: [[2, 1]],
    associative: [[[1, 2], 3]],
    total: [[1, 2]],
  }).evidence,
)

const combining = (op: typeof lawful, n = 1) =>
  T.make({ state, input, apply: ({ state }) => [T.combine(state.x, op, n)] })

const reasonOf = <A, B>(
  a: T.Transition<typeof state.Type, typeof input.Type, never, A>,
  b: T.Transition<typeof state.Type, typeof input.Type, never, B>,
  options?: Expr.ReaderOptions,
): string => {
  const verdict = Pairs.commutes(a, b, options)
  if (!Verdict.isUnknown(verdict)) throw new Error('expected a pair that owes a walk')
  return verdict.reason
}

describe('the reason a pair owes a walk, by the claim of its operation', () => {
  const [one, two] = [combining(lawful), combining(lawful, 2)]
  const verified = Expr.RewritePolicy.verified([evidence])

  it('names the two operations when they differ', () => {
    const other = define('reasons.min', { commutative: true, associative: true, total: true })
    const reason = reasonOf(one, combining(other))
    expect(reason).toContain('reasons.max@1')
    expect(reason).toContain('reasons.min@1')
    expect(reason).toContain('different operations')
  })

  it.each([
    ['commutative', { associative: true, total: true }],
    ['associative', { commutative: true, total: true }],
    ['total', { commutative: true, associative: true }],
  ] as const)('names an operation that does not declare "%s"', (claim, claims) => {
    const op = define('reasons.partial', claims)
    const reason = reasonOf(combining(op), combining(op, 2), {
      rewritePolicy: Expr.RewritePolicy.trusted,
    })
    expect(reason).toContain('reasons.partial@1')
    expect(reason).toContain(`"${claim}"`)
    expect(reason).toContain('does not declare')
  })

  it('says an associative claim only unless refused does not cover a reorder', () => {
    const op = define('reasons.refusing', {
      commutative: true,
      associative: { unlessRefused: true },
      total: true,
    })
    const reason = reasonOf(combining(op), combining(op, 2), {
      rewritePolicy: Expr.RewritePolicy.trusted,
    })
    expect(reason).toContain('reasons.refusing@1')
    expect(reason).toContain('"associative"')
    expect(reason).toContain('unless refused')
  })

  it('reads the second operation too where two definitions share a name', () => {
    const lacking = define('reasons.max', { associative: true })
    const reason = reasonOf(one, combining(lacking), { rewritePolicy: Expr.RewritePolicy.trusted })
    expect(reason).toContain('does not declare "commutative"')
  })

  it('says no policy was given where both claims are declared', () => {
    const reason = reasonOf(one, two)
    expect(reason).toContain('reasons.max@1')
    expect(reason).toContain('no rewrite policy')
    expect(reason).toContain('"commutative"')
  })

  it('says no implementation is bound where a policy is given and nothing is bound', () => {
    const reason = reasonOf(one, two, { rewritePolicy: verified })
    expect(reason).toContain('reasons.max@1')
    expect(reason).toContain('no implementation')
  })

  it('distinguishes a missing binding from missing evidence in a populated table', () => {
    const other = define('reasons.min', { commutative: true, associative: true, total: true })
    const foreign = Operation.implementations('min', Operation.implement(other, Math.min))
    const reason = reasonOf(one, two, { rewritePolicy: verified, foreign })
    expect(reason).toContain('reasons.max@1')
    expect(reason).toContain('no implementation')
  })

  it('says the evidence belongs to another definition when only a twin was attested', () => {
    const twin = define('reasons.max', { commutative: true, associative: true, total: true })
    const reason = reasonOf(combining(twin), combining(twin, 2), {
      rewritePolicy: verified,
      foreign: lawfulTable,
    })
    expect(reason).toContain('reasons.max@1')
    expect(reason).toContain('no evidence')
    expect(reason).toContain('this definition')
    expect(reason).toContain('another version, signature or implementation')
  })

  it('says the evidence belongs to another implementation when the binding changed', () => {
    const rebound = Operation.implementations(
      'min',
      Operation.implement(lawful, (a, b) => Math.min(a, b)),
    )
    const reason = reasonOf(one, two, { rewritePolicy: verified, foreign: rebound })
    expect(reason).toContain('no evidence')
    expect(reason).toContain('implementation')
  })

  it('decides the pair where the claims apply', () => {
    expect(
      Verdict.isTrue(Pairs.commutes(one, two, { rewritePolicy: verified, foreign: lawfulTable })),
    ).toBe(true)
  })
})

describe('the reason a pair owes a walk, by its ways', () => {
  const add = T.make({ state, input, apply: ({ state }) => [T.add(state.x, 1)] })

  it('names the ways and the place where no rule lists them', () => {
    const reason = reasonOf(add, add)
    expect(reason).toContain('add')
    expect(reason).toContain('"x"')
    expect(reason).toContain('no rule lists')
  })

  it('names both places where one lies under the other', () => {
    const whole = T.make({ state, input, apply: ({ state }) => [T.set(state.deep, { y: 1 })] })
    const part = T.make({ state, input, apply: ({ state }) => [T.set(state.deep.y, 2)] })
    const reason = reasonOf(whole, part)
    expect(reason).toContain('"deep"')
    expect(reason).toContain('"deep.y"')
    expect(reason).toContain('one under the other')
  })

  it('says which condition did not hold', () => {
    const [a, b] = [1, 2].map(n =>
      T.make({ state, input, apply: ({ state }) => [T.set(state.x, n)] }),
    )
    const reason = reasonOf(a!, b!)
    expect(reason).toContain('set')
    expect(reason).toContain('both write one literal')
  })
})
