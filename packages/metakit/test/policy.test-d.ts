import { Schema } from 'effect'
import { Eq, Expr } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import { expectTypeOf } from 'vitest'

const policy = Policy.make({
  row: Schema.Struct({ ownerId: Schema.String }),
  principal: Schema.Struct({ userId: Schema.String }),
  rules: ({ row, principal }) => ({
    Owner: Eq.is(row.ownerId, principal.userId),
    Anyone: Expr.lit(true),
  }),
})
const env = { row: { ownerId: 'u' }, principal: { userId: 'u' } }

expectTypeOf(policy.rules.Owner.name).toEqualTypeOf<'Owner'>()
Policy.allow(policy, policy.rules.Owner, env)
Policy.can(policy, policy.rules.Anyone, { row: env.row })
Policy.checkImplication(policy, policy.rules.Owner, policy.rules.Anyone)
Policy.checkConsistent(policy, policy.rules.Owner)
void Prove.policyImplies(policy, policy.rules.Owner, policy.rules.Anyone)
void Prove.policyConsistent(policy, policy.rules.Owner)
void Interpreter.allow(policy, policy.rules.Owner, env)

// @ts-expect-error a misspelt rule is an unknown property on its line
void policy.rules.Ownr
// @ts-expect-error a rule is taken, not its name
Policy.allow(policy, 'Owner', env)
// @ts-expect-error a rule is taken, not its name
Policy.checkConsistent(policy, 'Owner')
// @ts-expect-error a rule is taken, not its name
void Interpreter.allow(policy, 'Owner', env)
// @ts-expect-error an expression the policy never declared is not one of its rules
Policy.allow(policy, Expr.lit(true), env)
