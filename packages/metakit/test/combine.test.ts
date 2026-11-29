import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { checkOperation } from '../src/conformance.js'
import { Expr, Path, Transition, Verdict } from '../src/index.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Pairs from '../src/pairs.js'

const Flags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0x7fff_ffff }))

const flagsOr = Operation.define({
  id: 'flags.or',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    commutative: true,
    associative: true,
    idempotent: true,
    identity: { value: 0, side: 'both' },
  },
})

const flagsXor = Operation.define({
  id: 'flags.xor',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
    invertible: { inverse: 'self' },
  },
})

const flagsAndNot = Operation.define({
  id: 'flags.andNot',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
})

const flagsMaybeAssoc = Operation.define({
  id: 'flags.maybeAssoc',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    commutative: true,
    associative: { unlessRefused: true },
    idempotent: true,
  },
})

const impls = Operation.implementations(
  'combine',
  Operation.implement(flagsOr, (a, b) => a | b),
  Operation.implement(flagsXor, (a, b) => a ^ b),
  Operation.implement(flagsAndNot, (a, b) => a & ~b),
)

const State = Schema.Struct({ granted: Flags })
const Bit = Schema.Struct({ bit: Flags })

const Grant = Transition.make({
  state: State,
  input: Bit,
  apply: ({ state, input }) => [Transition.combine(state.granted, flagsOr, input.bit)],
})

const Toggle = Transition.make({
  state: State,
  input: Bit,
  apply: ({ state, input }) => [Transition.combine(state.granted, flagsXor, input.bit)],
})

const Revoke = Transition.make({
  state: State,
  input: Bit,
  apply: ({ state, input }) => [Transition.combine(state.granted, flagsAndNot, input.bit)],
})

const MaybeAssoc = Transition.make({
  state: State,
  input: Bit,
  apply: ({ state, input }) => [Transition.combine(state.granted, flagsMaybeAssoc, input.bit)],
})

/** The claims `checkOperation` showed for these implementations. */
const verified = {
  foreign: impls,
  rewritePolicy: Expr.RewritePolicy.verified([
    ...checkOperation(flagsOr, impls).evidence,
    ...checkOperation(flagsXor, impls).evidence,
  ]),
}
const trusted = { rewritePolicy: Expr.RewritePolicy.trusted }

/** Whether `verdict` is `Unknown` with an obligation to walk. */
const owesWalk = (verdict: Verdict.Verdict<never>): boolean =>
  Verdict.isUnknown(verdict) && Option.exists(verdict.obligation, o => o.kind === 'walk')

describe('Transition.combine', () => {
  it('commutes and is idempotent for flagsOr, and is Unknown with walk for flagsAndNot', () => {
    expect(Verdict.isTrue(Transition.commutes(Grant, Grant, verified))).toBe(true)
    expect(Verdict.isTrue(Transition.idempotent(Grant, verified))).toBe(true)
    expect(owesWalk(Transition.commutes(Revoke, Revoke, verified))).toBe(true)
    expect(owesWalk(Transition.idempotent(Revoke, verified))).toBe(true)
  })

  it('commutes for flagsXor (not idempotent) and stays Unknown across different operations', () => {
    expect(Verdict.isTrue(Transition.commutes(Toggle, Toggle, verified))).toBe(true)
    expect(Verdict.isUnknown(Transition.idempotent(Toggle, verified))).toBe(true)
    expect(Verdict.isUnknown(Transition.commutes(Grant, Toggle, verified))).toBe(true)
  })

  it('refuses to prove commutes or idempotent when associativity is only unlessRefused', () => {
    expect(Verdict.isUnknown(Transition.commutes(MaybeAssoc, MaybeAssoc, trusted))).toBe(true)
    expect(Verdict.isUnknown(Transition.idempotent(MaybeAssoc, trusted))).toBe(true)
  })

  it('applies no claim without a policy: a combine owes the walk an unclaimed one does', () => {
    expect(owesWalk(Transition.commutes(Grant, Grant))).toBe(true)
    expect(owesWalk(Transition.idempotent(Grant))).toBe(true)
    // Evidence for another operation shows nothing of this one.
    const xorOnly = {
      foreign: impls,
      rewritePolicy: Expr.RewritePolicy.verified(checkOperation(flagsXor, impls).evidence),
    }
    expect(owesWalk(Transition.commutes(Grant, Grant, xorOnly))).toBe(true)
  })

  it('K29: false claims decide nothing unless trusted by name', () => {
    const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
    // Claims commutative, associative and idempotent; max(0, 2a - b) is none of them.
    const lying = Operation.define({
      id: 'acc.lying',
      version: 1,
      args: [Count, Count],
      returns: Count,
      nulls: 'strict',
      claims: { commutative: true, associative: true, idempotent: true },
    })
    const lyingImpls = Operation.implementations(
      'lying',
      Operation.implement(lying, (a, b) => Math.max(0, 2 * a - b)),
    )
    const Step = Transition.make({
      state: Schema.Struct({ n: Count }),
      input: Schema.Struct({ by: Count }),
      apply: ({ state, input }) => [Transition.combine(state.n, lying, input.by)],
    })
    const run = (n: number, ...inputs: ReadonlyArray<number>): number =>
      inputs.reduce((at, by) => {
        const stepped = Transition.step(Step, { n: at }, { by }, undefined, {
          foreign: lyingImpls,
        })
        if (!Result.isSuccess(stepped)) throw new Error('the step was refused')
        return stepped.success.state.n
      }, n)
    // The order shows: the claim is false.
    expect(run(10, 1, 5)).toBe(33)
    expect(run(10, 5, 1)).toBe(29)

    expect(owesWalk(Transition.commutes(Step, Step))).toBe(true)
    expect(owesWalk(Transition.idempotent(Step))).toBe(true)

    const report = checkOperation(lying, lyingImpls)
    expect(report.ok).toBe(false)
    const shown = {
      foreign: lyingImpls,
      rewritePolicy: Expr.RewritePolicy.verified(report.evidence),
    }
    expect(owesWalk(Transition.commutes(Step, Step, shown))).toBe(true)
    expect(owesWalk(Transition.idempotent(Step, shown))).toBe(true)

    expect(Verdict.isTrue(Transition.commutes(Step, Step, trusted))).toBe(true)
    expect(Verdict.isTrue(Transition.idempotent(Step, trusted))).toBe(true)
  })

  it('lists a combine pair as owed in /pairs without a policy, and decided under one', () => {
    const machine = Machine.make({ state: State, transitions: { Grant } })
    expect(Pairs.owed(machine).map(({ name }) => name)).toEqual(['Grant/Grant'])
    expect(Pairs.owed(machine, verified)).toEqual([])
  })

  it('steps in memory with foreign implementations and preserves combine through lift', () => {
    const stepped = Transition.step(Grant, { granted: 1 }, { bit: 4 }, undefined, {
      foreign: impls,
    })
    expect(Result.isSuccess(stepped) && stepped.success.state.granted === 5).toBe(true)

    const Outer = Schema.Struct({ perms: State })
    const $outer = Path.forSchema(Outer)
    const lifted = Transition.lift($outer.perms, Grant)
    expect(Transition.wayOf(lifted.writes[0]!)._tag).toBe('combine')
    const liftedStepped = Transition.step(
      lifted,
      { perms: { granted: 1 } },
      { bit: 4 },
      undefined,
      { foreign: impls },
    )
    expect(Result.isSuccess(liftedStepped) && liftedStepped.success.state.perms.granted === 5).toBe(
      true,
    )
  })
})
