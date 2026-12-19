/**
 * The type composition table for `Policy`: a policy with several rules into
 * `Policy.restrict` (W12 item 69 phase 1, design §3; row D7). Step 1 holds the
 * starting row; the rest arrive with `Policy`'s alias.
 */
import { Schema } from 'effect'
import { Eq } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Policy from '@doeixd/metakit/policy'
import { expectTypeOf } from 'vitest'
import { made, row } from './support/typeRows.js'

const Task = Schema.Struct({ id: Text.schema, ownerId: Text.schema, tenantId: Text.schema })
const Principal = Schema.Struct({ id: Text.schema, tenantId: Text.schema })
declare const task: typeof Task.Type
declare const principal: typeof Principal.Type

const several = () =>
  Policy.make({
    row: Task,
    principal: Principal,
    rules: ({ row, principal }) => ({
      Read: Eq.is(row.ownerId, principal.id),
      Write: Eq.is(row.tenantId, principal.tenantId),
    }),
  })

made(Policy.make, () => {
  several()
})

// D7: each kept rule stays typed by its own reference, and the restricted rule reads `next`.
row(Policy.restrict, () => {
  const policy = several()
  const restricted = Policy.restrict(policy, {
    keep: [policy.rules.Read, policy.rules.Write],
    rules: ({ next }) => ({ Read: Eq.is(next.ownerId, task.ownerId) }),
  })
  Policy.allow(restricted, restricted.rules.Read, { row: task, next: task, principal })
  Policy.allow(restricted, restricted.rules.Write, { row: task, principal })
  // @ts-expect-error the restricted Read rule reads `next`
  Policy.allow(restricted, restricted.rules.Read, { row: task, principal })
  expectTypeOf(restricted.rules).toHaveProperty('Write')
})
