/** The policy findings of the W12 item 80(d) audit: A1, A3 and C1. */
import { Effect, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Ord, Path } from '@doeixd/metakit'
import * as Policy from '@doeixd/metakit/policy'
import { policyFingerprint } from '../src/policyHash.js'

const Row = Schema.Struct({
  secret: Schema.String,
  count: Schema.Int,
})
const Principal = Schema.Struct({
  role: Schema.String,
  staff: Schema.Boolean,
})

describe('A1 & A3: prototype-independent policy tables in make, compose, and restrict', () => {
  it('A1: preserves a computed ["__proto__"] always restriction across make, restrict, and compose', () => {
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      always: () => ({
        ['__proto__']: Expr.lit(false),
      }),
      rules: () => ({
        read: Expr.lit(true),
      }),
    })
    const env = { row: { secret: 'public', count: 1 }, principal: { role: 'user', staff: false } }

    expect(Object.hasOwn(pol.always, '__proto__')).toBe(true)
    expect(Policy.allow(pol, pol.rules.read, env)).toBe(false)

    const restricted = Policy.restrict(pol, {})
    expect(Object.hasOwn(restricted.always, '__proto__')).toBe(true)
    expect(Policy.allow(restricted, restricted.rules.read, env)).toBe(false)

    const other = Policy.make({
      row: Row,
      principal: Principal,
      rules: () => ({
        write: Expr.lit(true),
      }),
    })
    const composed = Policy.compose(pol, other)
    expect(Object.hasOwn(composed.always, '__proto__')).toBe(true)
    expect(Policy.allow(composed, composed.rules.read, env)).toBe(false)
    expect(Policy.allow(composed, composed.rules.write, env)).toBe(false)

    const composedRev = Policy.compose(other, pol)
    expect(Object.hasOwn(composedRev.always, '__proto__')).toBe(true)
    expect(Policy.allow(composedRev, composedRev.rules.read, env)).toBe(false)
    expect(Policy.allow(composedRev, composedRev.rules.write, env)).toBe(false)
  })

  it('A1: detects colliding ["__proto__"] always rules with different expressions in compose', () => {
    const a = Policy.make({
      row: Row,
      principal: Principal,
      always: () => ({ ['__proto__']: Expr.lit(false) }),
      rules: () => ({ read: Expr.lit(true) }),
    })
    const b = Policy.make({
      row: Row,
      principal: Principal,
      always: () => ({ ['__proto__']: Expr.lit(true) }),
      rules: () => ({ write: Expr.lit(true) }),
    })
    expect(() => Policy.compose(a, b)).toThrow(/colliding always rule "__proto__"/)
  })

  it('A1: Policy.restrict adding a ["__proto__"] always restriction enforces it', () => {
    const base = Policy.make({
      row: Row,
      principal: Principal,
      rules: () => ({ read: Expr.lit(true) }),
    })
    const restricted = Policy.restrict(base, {
      always: () => ({ ['__proto__']: Expr.lit(false) }),
    })
    const env = { row: { secret: 'public', count: 1 }, principal: { role: 'user', staff: false } }
    expect(Object.hasOwn(restricted.always, '__proto__')).toBe(true)
    expect(Policy.allow(restricted, restricted.rules.read, env)).toBe(false)
  })

  it('A3: Policy.restrict ignores inherited properties (constructor, toString) and preserves ["__proto__"] rule', () => {
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      rules: ({ row }) => ({
        constructor: Ord.gt(row.count, 0),
        toString: Eq.is(row.secret, 'public'),
        ['__proto__']: Ord.gte(row.count, 10),
      }),
    })
    const restricted = Policy.restrict(pol, {})
    const envOk = { row: { secret: 'public', count: 12 }, principal: { role: 'u', staff: false } }
    const envNo = { row: { secret: 'other', count: 0 }, principal: { role: 'u', staff: false } }

    expect(Object.hasOwn(restricted.rules, 'constructor')).toBe(true)
    expect(Object.hasOwn(restricted.rules, 'toString')).toBe(true)
    expect(Object.hasOwn(restricted.rules, '__proto__')).toBe(true)

    expect(Policy.allow(restricted, restricted.rules.constructor, envOk)).toBe(true)
    expect(Policy.allow(restricted, restricted.rules.constructor, envNo)).toBe(false)
    expect(Policy.allow(restricted, restricted.rules.toString, envOk)).toBe(true)
    expect(Policy.allow(restricted, restricted.rules.toString, envNo)).toBe(false)
    expect(Policy.allow(restricted, restricted.rules['__proto__'], envOk)).toBe(true)
    expect(Policy.allow(restricted, restricted.rules['__proto__'], envNo)).toBe(false)
  })

  it('A3: Policy.restrict reads extra rule properties once (no getter divergence)', () => {
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      rules: () => ({ read: Expr.lit(true) }),
    })
    let reads = 0
    const restricted = Policy.restrict(pol, {
      rules: () => ({
        get read() {
          return ++reads === 1 ? Expr.lit(false) : Expr.lit(true)
        },
      }),
    })
    const env = { row: { secret: 'x', count: 1 }, principal: { role: 'u', staff: false } }
    expect(reads).toBe(1)
    expect(Policy.allow(restricted, restricted.rules.read, env)).toBe(false)
  })
})

describe('a restriction never turns a denial into an allowance', () => {
  const names = ['read', '__proto__', 'constructor', 'toString', 'hasOwnProperty']
  const answers = [true, false, null]
  const Flagged = Schema.Struct({ unknown: Schema.NullOr(Schema.Boolean) })
  const env = { row: { unknown: null }, principal: { role: 'u', staff: false } }
  // A rule that compares a null is null, neither true nor false.
  const unknown = Eq.is(Path.forEnv({ row: Flagged }).row.unknown, true)
  const term = (value: boolean | null) => (value === null ? unknown : Expr.lit(value))
  const table = (entries: Record<string, boolean | null>) =>
    Object.fromEntries(Object.entries(entries).map(([name, value]) => [name, term(value)]))
  const policyOf = (
    always: Record<string, boolean | null>,
    rules: Record<string, boolean | null>,
  ) =>
    Policy.make({
      row: Flagged,
      principal: Principal,
      always: () => table(always),
      rules: () => table(rules),
    })

  it('holds for every rule and restriction name an object could inherit, over true, false and null', () => {
    let restrictions = 0
    for (const rule of names)
      for (const limit of names.filter(name => name !== rule))
        for (const base of [true, false])
          for (const before of answers)
            for (const added of answers) {
              const pol = policyOf(
                Object.fromEntries([[limit, before]]),
                Object.fromEntries([[rule, base]]),
              )
              const allowed = (p: typeof pol) => Policy.allow(p, p.rules[rule]!, env)
              const expected = base && before === true
              expect(allowed(pol)).toBe(expected)
              expect(allowed(Policy.restrict(pol, {}))).toBe(expected)
              const byAlways = Policy.restrict(pol, {
                always: () => Object.fromEntries([[limit, term(added)]]),
              })
              expect(allowed(byAlways)).toBe(expected && added === true)
              const byRule = Policy.restrict(pol, {
                rules: () => Object.fromEntries([[rule, term(added)]]),
              })
              expect(allowed(byRule)).toBe(expected && added === true)
              const joined = Policy.compose(
                pol,
                policyOf(Object.fromEntries([[`${limit}2`, added]]), { other: true }),
              )
              expect(Policy.allow(joined, joined.rules[rule]!, env)).toBe(
                expected && added === true,
              )
              restrictions++
            }
    expect(restrictions).toBe(5 * 4 * 2 * 3 * 3)
  })

  it('reads each part of a restriction once', () => {
    const pol = policyOf({}, { read: true })
    const reads = { always: 0, rules: 0, keep: 0 }
    const restricted = Policy.restrict(pol, {
      get always() {
        reads.always++
        return () => ({ no: Expr.lit(false) })
      },
      get rules() {
        reads.rules++
        return () => ({})
      },
      get keep() {
        reads.keep++
        return undefined
      },
    })
    expect(reads).toEqual({ always: 1, rules: 1, keep: 1 })
    expect(Policy.allow(restricted, restricted.rules.read!, env)).toBe(false)
  })
})

describe('C1: immutable authoritative policy rules', () => {
  it('freezes every object a rule reaches, whatever holds it', () => {
    const Kind = Schema.Union([
      Schema.TaggedStruct('Open', { by: Schema.String }),
      Schema.TaggedStruct('Closed', {}),
    ])
    const At = Schema.Struct({
      kind: Kind,
      seats: Schema.Array(Schema.Int),
      on: Schema.DateFromString,
    })
    const pol = Policy.make({
      row: At,
      principal: Principal,
      always: ({ principal }) => ({ staff: Eq.is(principal.staff, true) }),
      rules: ({ row, principal }) => ({
        read: Expr.matchTagsExhaustive(row.kind, {
          Open: ({ by }) => Eq.is(by, principal.role),
          Closed: () => Arr.has(row.seats, 1),
        }),
        dated: Eq.is(row.on, row.on),
      }),
    })
    const writable: Array<string> = []
    const seen = new Set<object>()
    const visit = (value: unknown, at: string): void => {
      if (typeof value !== 'object' || value === null || seen.has(value)) return
      seen.add(value)
      // An Effect `Schema.make` runs for a key left out: no reader of a rule runs it.
      if (at.endsWith('.constructorDefault')) return
      if (!Object.isFrozen(value)) writable.push(at)
      if (SchemaAST.isAST(value)) visit(SchemaAST.toType(value), `${at}.toType`)
      for (const key of Reflect.ownKeys(value))
        visit(Object.getOwnPropertyDescriptor(value, key)?.value, `${at}.${String(key)}`)
    }
    for (const [name, rule] of Object.entries({ ...pol.rules, staff: pol.always.staff }))
      visit(rule.node, name)
    expect(seen.size).toBeGreaterThan(30)
    expect(writable).toEqual([])
  })

  it('freezes the operator a rule names, so a denial cannot be re-pointed at another operator', () => {
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      rules: () => ({ read: Bool.and(Expr.lit(true), Expr.lit(false)) }),
    })
    const env = { row: { secret: 'x', count: 1 }, principal: { role: 'u', staff: false } }
    const { node } = pol.rules.read
    if (node._tag !== 'Call') throw new Error('expected a call')
    expect(Reflect.set(node.op, 'evaluate', () => true)).toBe(false)
    expect(Policy.allow(pol, pol.rules.read, env)).toBe(false)
  })

  it('freezes policy, rule tables, rule wrappers, and nested AST nodes against Reflect.set tampering', async () => {
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      always: ({ principal }) => ({
        staffOnly: Eq.is(principal.staff, true),
      }),
      rules: ({ principal }) => ({
        read: Bool.and(Eq.is(principal.staff, true), Arr.has(Expr.lit(['admin']), principal.role)),
      }),
    })

    const deniedEnv = {
      row: { secret: 'top', count: 1 },
      principal: { role: 'guest', staff: false },
    }
    const beforeHash = await Effect.runPromise(policyFingerprint(pol))

    expect(Object.isFrozen(pol)).toBe(true)
    expect(Object.isFrozen(pol.rules)).toBe(true)
    expect(Object.isFrozen(pol.always)).toBe(true)
    expect(Object.isFrozen(pol.rules.read)).toBe(true)
    expect(Object.isFrozen(pol.rules.read.node)).toBe(true)

    // Attempting to swap rule.node fails
    expect(Reflect.set(pol.rules.read, 'node', Expr.lit(true).node)).toBe(false)
    // Attempting to swap policy.rules fails
    expect(Reflect.set(pol, 'rules', { read: Expr.lit(true) })).toBe(false)
    // Attempting to mutate Call.args fails
    if (pol.rules.read.node._tag === 'Call') {
      expect(Object.isFrozen(pol.rules.read.node.args)).toBe(true)
      expect(Reflect.set(pol.rules.read.node.args, 0, Expr.lit(true).node)).toBe(false)
    }

    // All policy readers still enforce the original denying rule and hash
    expect(Policy.allow(pol, pol.rules.read, deniedEnv)).toBe(false)
    expect(Policy.decide(pol, pol.rules.read, deniedEnv)._tag).toBe('Denied')
    expect(Policy.can(pol, pol.rules.read, deniedEnv)._tag).toBe('False')
    const afterHash = await Effect.runPromise(policyFingerprint(pol))
    expect(afterHash).toBe(beforeHash)
  })

  it('freezes array/object literals embedded inside a policy rule', () => {
    const allowedRoles = ['admin']
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      rules: ({ principal }) => ({
        read: Arr.has(Expr.lit(allowedRoles), principal.role),
      }),
    })
    expect(Object.isFrozen(allowedRoles)).toBe(true)
    expect(() => allowedRoles.push('guest')).toThrow()
    expect(
      Policy.allow(pol, pol.rules.read, {
        row: { secret: 'x', count: 1 },
        principal: { role: 'guest', staff: false },
      }),
    ).toBe(false)
  })
})
