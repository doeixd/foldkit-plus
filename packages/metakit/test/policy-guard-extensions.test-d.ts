/**
 * Type tests for W12 Item 22 (Row 255) policy extensions: wider environment,
 * non-weakening composition, four-way decisions, scoped relations, and
 * `StoredSqlOptions` cache-key isolation.
 */
import { Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Bool, Eq, Expr, Num, Verdict } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Policy from '@doeixd/metakit/policy'
import * as Relation from '@doeixd/metakit/relation'
import type * as Node from '../src/node.js'
import type { StoredSqlOptions } from '../src/sqlStoredCompile.js'

const Task = Schema.Struct({
  id: Text.schema,
  projectId: Text.schema,
  tenantId: Text.schema,
  ownerId: Text.schema,
  priority: Schema.Int,
})

const Project = Schema.Struct({
  id: Text.schema,
  tenantId: Text.schema,
})

const Principal = Schema.Struct({
  id: Text.schema,
  tenantId: Text.schema,
  limit: Schema.Int,
})

const Input = Schema.Struct({
  amount: Schema.Int,
})

const projectTasks = Relation.define({
  name: 'projectTasks',
  from: Task,
  to: Project,
  key: p => p.id,
  by: t => t.projectId,
})

type TaskT = typeof Task.Type
type PrincipalT = typeof Principal.Type
type InputT = typeof Input.Type

declare const task: TaskT
declare const principal: PrincipalT
declare const input: InputT

describe('Policy Row 255 type inference (zero casts)', () => {
  it('preserves 3-arg Policy<Row, Principal, Rules> backward compatibility', () => {
    const pol = Policy.make({
      row: Task,
      principal: Principal,
      rules: ({ row, principal }) => ({
        Read: Eq.is(row.ownerId, principal.id),
      }),
    })
    const acceptLegacy = <R extends Readonly<Record<string, Expr.Expr<never, boolean>>>>(
      p: Policy.Policy<TaskT, PrincipalT, R>,
    ) => p
    const legacy: Policy.Policy<TaskT, PrincipalT, typeof pol.rules> = acceptLegacy(pol)
    expectTypeOf(legacy.rules).toEqualTypeOf<typeof pol.rules>()
  })

  it('requires next and input slices only for rules that read them', () => {
    const pol = Policy.make({
      row: Task,
      principal: Principal,
      input: Input,
      always: ({ row, principal }) => ({
        tenant: Eq.is(row.tenantId, principal.tenantId),
      }),
      rules: ({ row, next, principal, input }) => ({
        Read: Eq.is(row.ownerId, principal.id),
        Update: Bool.and(Eq.is(row.ownerId, principal.id), Eq.is(next.ownerId, row.ownerId)),
        Spend: Num.lte(input.amount, principal.limit),
      }),
    })

    // Read needs only { row, principal }
    expectTypeOf(
      Policy.decide(pol, pol.rules.Read, { row: task, principal }),
    ).toEqualTypeOf<Policy.PolicyDecision>()
    expectTypeOf(
      Policy.allow(pol, pol.rules.Read, { row: task, principal }),
    ).toEqualTypeOf<boolean>()
    expectTypeOf(Policy.can(pol, pol.rules.Read, { principal })).toEqualTypeOf<
      Verdict.Verdict<Node.Refusal>
    >()

    // Update requires `next`
    Policy.allow(pol, pol.rules.Update, { row: task, next: task, principal })
    // @ts-expect-error: Update reads `next`, so omitting `next` is a compile-time error
    Policy.allow(pol, pol.rules.Update, { row: task, principal })

    // Spend requires `input`
    Policy.allow(pol, pol.rules.Spend, { row: task, principal, input })
    // @ts-expect-error: Spend reads `input`, so omitting `input` is a compile-time error
    Policy.allow(pol, pol.rules.Spend, { row: task, principal })
  })

  it('omits input from RuleEnv when input schema is not provided', () => {
    Policy.make({
      row: Task,
      principal: Principal,
      rules: env => {
        // @ts-expect-error: no input schema was declared
        void env.input
        return { Read: Eq.is(env.row.ownerId, env.principal.id) }
      },
    })
  })

  it('types Policy.compose and Policy.restrict with typed rule references', () => {
    const a = Policy.make({
      row: Task,
      principal: Principal,
      always: ({ row, principal }) => ({ tenant: Eq.is(row.tenantId, principal.tenantId) }),
      rules: ({ row, principal }) => ({ Read: Eq.is(row.ownerId, principal.id) }),
    })
    const b = Policy.make({
      row: Task,
      principal: Principal,
      input: Input,
      rules: ({ input, principal }) => ({ Spend: Num.lte(input.amount, principal.limit) }),
    })

    const composed = Policy.compose(a, b)
    Policy.allow(composed, composed.rules.Read, { row: task, principal })
    Policy.allow(composed, composed.rules.Spend, { row: task, principal, input })

    const restricted = Policy.restrict(a, {
      keep: [a.rules.Read],
      rules: ({ next }) => ({ Read: Eq.is(next.ownerId, task.ownerId) }),
    })
    Policy.allow(restricted, restricted.rules.Read, { row: task, next: task, principal })
    // @ts-expect-error: restricted Read now reads `next`
    Policy.allow(restricted, restricted.rules.Read, { row: task, principal })

    Policy.restrict(a, {
      // @ts-expect-error: always rule is not a RuleOf<Rules>
      keep: [a.always.tenant],
    })
  })

  it('types Policy.readable and Policy.allRows for Relation.* and forbids double-wrapping', () => {
    const taskPol = Policy.make({
      row: Task,
      principal: Principal,
      rules: ({ row, principal }) => ({ Read: Eq.is(row.ownerId, principal.id) }),
    })
    const readable = Policy.readable(projectTasks, taskPol, taskPol.rules.Read)
    const all = Policy.allRows(projectTasks, { disclosure: 'audit' })

    Policy.make({
      row: Project,
      principal: Principal,
      rules: ({ row }) => ({
        CountReadable: Num.gt(Relation.count(row, readable), 0),
        CountAll: Num.gt(Relation.count(row, all), 0),
      }),
    })

    // @ts-expect-error: cannot double-wrap a ScopedRelation
    Policy.allRows(readable, { disclosure: 'double' })
    // @ts-expect-error: cannot double-wrap a ScopedRelation
    Policy.readable(all, taskPol, taskPol.rules.Read)
  })

  it('excludes implementations and rewritePolicy from StoredSqlOptions', () => {
    type Opts = StoredSqlOptions<'postgres'>
    expectTypeOf<'implementations' extends keyof Opts ? true : false>().toEqualTypeOf<false>()
    expectTypeOf<'rewritePolicy' extends keyof Opts ? true : false>().toEqualTypeOf<false>()
  })
})
