import { Option, Schema } from 'effect'
import { expect, test } from 'vitest'
import { Expr, Node, Ord } from '@doeixd/metakit'
import { attestClaims } from '@doeixd/metakit/build'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import { EMPTY_FOREIGN } from '../src/implementationTable.js'
import { restricted } from '../src/implementationTableMake.js'

const Combine = Operation.define({
  id: 'attest.combine',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { commutative: true },
})
const add = Operation.implement(Combine, (a, b) => a + b)
const subtract = Operation.implement(Combine, (a, b) => a - b)
const addition = Operation.implementations('add', add)

test('a held equation mints tested evidence for its exact binding', () => {
  const report = attestClaims(Combine.descriptor, addition, { commutative: [[2, 1]] })
  expect(report.results).toEqual([{ _tag: 'Held', claim: 'commutative', runs: 1 }])
  const evidence = Option.getOrThrow(report.evidence)
  expect(evidence.assurance).toBe('tested')
  const verified = Expr.RewritePolicy.verified([evidence])
  expect(Expr.RewritePolicy.applies(verified, Combine.descriptor, 'commutative', addition)).toBe(
    true,
  )
  // Same id, version and claims: only the descriptor's identity tells them apart.
  const twin = Operation.define({
    id: 'attest.combine',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims: { commutative: true },
  })
  expect(Expr.RewritePolicy.applies(verified, twin.descriptor, 'commutative', addition)).toBe(false)
  const rebound = Operation.implementations('subtract', subtract)
  expect(Expr.RewritePolicy.applies(verified, Combine.descriptor, 'commutative', rebound)).toBe(
    false,
  )
})

const pair = <
  const C extends Operation.Claims<
    readonly [typeof Schema.Int, typeof Schema.Int],
    typeof Schema.Int
  >,
>(
  id: string,
  claims: C,
) =>
  Operation.define({
    id: `attest.${id}`,
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims,
  })
const table = (implementation: Operation.Implementation) =>
  Operation.implementations('cases', implementation)

const equationCases = () => {
  const rightIdentity = pair('right-identity', { identity: { value: 0, side: 'right' } })
  const leftIdentity = pair('left-identity', { identity: { value: 0, side: 'left' } })
  const absorbing = pair('absorbing', { absorbing: { value: 0, result: 0, side: 'both' } })
  const unaryIdempotent = Operation.define({
    id: 'attest.unary-idempotent',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
    claims: { idempotent: true },
  })
  const binaryIdempotent = pair('binary-idempotent', { idempotent: true })
  const commutative = pair('commutative', { commutative: true })
  const associative = pair('associative', { associative: true })
  const invertible = pair('invertible', { invertible: { inverse: 'self' } })
  const monotone = pair('monotone', { monotone: ['up', 'none'] })
  const total = pair('total', { total: true })
  return [
    [
      'right identity',
      rightIdentity.descriptor,
      { identity: [[3, 5]] },
      table(Operation.implement(rightIdentity, (a, b) => a - b)),
      table(Operation.implement(rightIdentity, (a, b) => b - a)),
    ],
    [
      'left identity',
      leftIdentity.descriptor,
      { identity: [[3, 5]] },
      table(Operation.implement(leftIdentity, (a, b) => b - a)),
      table(Operation.implement(leftIdentity, (a, b) => a - b)),
    ],
    [
      'absorbing',
      absorbing.descriptor,
      { absorbing: [[3, 5]] },
      table(Operation.implement(absorbing, (a, b) => a * b)),
      table(Operation.implement(absorbing, (a, b) => a + b)),
    ],
    [
      'unary idempotent',
      unaryIdempotent.descriptor,
      { idempotent: [[-3]] },
      table(Operation.implement(unaryIdempotent, n => Math.abs(n))),
      table(Operation.implement(unaryIdempotent, n => n + 1)),
    ],
    [
      'binary idempotent',
      binaryIdempotent.descriptor,
      { idempotent: [[3, 3]] },
      table(Operation.implement(binaryIdempotent, (a, b) => Math.max(a, b))),
      table(Operation.implement(binaryIdempotent, (a, b) => a + b)),
    ],
    [
      'commutative',
      commutative.descriptor,
      { commutative: [[2, 1]] },
      table(Operation.implement(commutative, (a, b) => a + b)),
      table(Operation.implement(commutative, (a, b) => a - b)),
    ],
    // A left projection is associative and not commutative, so a swapped grouping shows.
    [
      'associative',
      associative.descriptor,
      { associative: [[[1, 2], 3]] },
      table(Operation.implement(associative, a => a)),
      table(Operation.implement(associative, (a, b) => a - b)),
    ],
    [
      'invertible',
      invertible.descriptor,
      { invertible: [[5, 3]] },
      table(Operation.implement(invertible, (a, b) => a ^ b)),
      table(Operation.implement(invertible, (a, b) => a + b)),
    ],
    [
      'monotone',
      monotone.descriptor,
      { monotone: [[[1, 0], 0, 5]] },
      table(Operation.implement(monotone, (a, b) => a + b)),
      table(Operation.implement(monotone, a => -a)),
    ],
    [
      'total',
      total.descriptor,
      { total: [[2, 1]] },
      table(Operation.implement(total, (a, b) => a + b)),
      table(Operation.implement(total, (a, b) => (b === 1 ? null : a))),
    ],
  ] as const
}

test.each(equationCases())(
  'the %s equation holds for a lawful implementation and breaks for another',
  (_name, descriptor, samples, lawful, lawless) => {
    const held = attestClaims(descriptor, lawful, samples)
    expect(held.results.map(result => result._tag)).toEqual(['Held'])
    expect(Option.isSome(held.evidence)).toBe(true)
    const broken = attestClaims(descriptor, lawless, samples)
    expect(broken.results.map(result => result._tag)).toEqual(['Broken'])
    expect(broken.evidence).toEqual(Option.none())
  },
)

test('a false equation exposes its counterexample without evidence', () => {
  const table = Operation.implementations('subtract', subtract)
  const { results, evidence } = attestClaims(Combine.descriptor, table, { commutative: [[2, 1]] })
  expect(results).toEqual([
    {
      _tag: 'Broken',
      claim: 'commutative',
      args: [2, 1],
      actual: 1,
      expected: -1,
    },
  ])
  expect(evidence).toEqual(Option.none())
})

test.each([
  ['no samples', addition, []],
  ['only strict null propagation', addition, [[null, 1]]],
  ['no implementation', EMPTY_FOREIGN, [[2, 1]]],
] as const)('an equation with %s gives no evidence', (_name, table, commutative) => {
  const report = attestClaims(Combine.descriptor, table, { commutative })
  expect(report).toEqual({
    results: [{ _tag: 'Unwitnessed', claim: 'commutative', parts: ['the equation'] }],
    evidence: Option.none(),
  })
})

test('an arity mistake still throws after a counterexample', () => {
  const table = Operation.implementations('subtract', subtract)
  expect(() =>
    attestClaims(Combine.descriptor, table, { commutative: [[2, 1], [1, 1], [2]] }),
  ).toThrow(/expects a sample of 2 arguments, got 1/)
})

test('only the claims that held are authorized', () => {
  const operation = Operation.define({
    id: 'attest.partial',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims: { commutative: true, associative: true, total: true },
  })
  const table = Operation.implementations(
    'subtract',
    Operation.implement(operation, (a, b) => a - b),
  )
  const { evidence } = attestClaims(operation.descriptor, table, {
    commutative: [[2, 1]],
    total: [[2, 1]],
  })
  const verified = Expr.RewritePolicy.verified([Option.getOrThrow(evidence)])
  expect(Expr.RewritePolicy.applies(verified, operation.descriptor, 'total', table)).toBe(true)
  expect(Expr.RewritePolicy.applies(verified, operation.descriptor, 'commutative', table)).toBe(
    false,
  )
  expect(Expr.RewritePolicy.applies(verified, operation.descriptor, 'associative', table)).toBe(
    false,
  )
})

test('evidence follows the bindings supplied for attestation, including merged requires', () => {
  const increment = Operation.define({
    id: 'probe.increment',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const requires = Operation.implementations(
    'required',
    Operation.implement(increment, n => n + 1),
  )
  const derive = Operation.derived({
    id: 'probe.derive',
    version: 1,
    definition: Fn.make({ n: Schema.Int }, ({ n }) => increment(n)).returns(Schema.Int),
    args: p => [p.n],
    foreign: requires,
    claims: { total: true },
  })
  const table = Operation.implementations('derived', derive.implementation)
  const descriptor = derive.descriptor
  const report = attestClaims(descriptor, table, { total: [[2]] })
  const verified = Expr.RewritePolicy.verified([Option.getOrThrow(report.evidence)])
  const applies = (foreign: Node.ForeignImplementations) =>
    Expr.RewritePolicy.applies(verified, descriptor, 'total', foreign)
  expect(applies(table)).toBe(true)
  expect(applies(Operation.implementations('wider', table, add))).toBe(true)
  const changed = Operation.implement(increment, n => n + 2)
  expect(applies(Operation.override(table, Operation.implementations('changed', changed)))).toBe(
    false,
  )
})

test('evidence stops applying once an operation it could call, unbound at check time, is bound', () => {
  const increment = Operation.define({
    id: 'probe.unbound',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const implemented = Operation.implement(increment, n => n + 1)
  const derive = Operation.derived({
    id: 'probe.derive-unbound',
    version: 1,
    definition: Fn.make({ n: Schema.Int }, ({ n }) =>
      Expr.when(Ord.gt(n, 0), { then: increment(n), else: n }),
    ).returns(Schema.Int),
    args: p => [p.n],
    foreign: Operation.implementations('required', implemented),
    claims: { total: true },
  })
  const table = Operation.implementations('derived', derive.implementation)
  const unbound = restricted(table, key => key !== implemented.key, 'attestClaims')
  const report = attestClaims(derive.descriptor, unbound, {
    total: [[-1]],
    mayCall: [implemented.key],
  })
  const verified = Expr.RewritePolicy.verified([Option.getOrThrow(report.evidence)])
  const applies = (foreign: Node.ForeignImplementations) =>
    Expr.RewritePolicy.applies(verified, derive.descriptor, 'total', foreign)
  expect(applies(unbound)).toBe(true)
  expect(applies(table)).toBe(false)
})
