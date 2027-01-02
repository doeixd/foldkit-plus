/**
 * A refusal of `Sql.toUpdate` names the transition that asked (#716): a
 * machine's arm carries the tag it was registered under, so in a machine of
 * many arms the reader learns which one SQL cannot lower, not only which
 * operator. An arm lifted into a parent is named by the parent's tag.
 * `pnpm mutate packages/metakit-drizzle/test/sql-716-transition-name.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { sqliteTable, integer, text } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Drizzle from '../src/index.js'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Sql from '@doeixd/metakit/sql'
import { expectRefusedNode, reasonOf } from '../../metakit/test/support/refusal.js'

const Units = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const fits = Operation.define({
  id: 'name716.fits',
  version: 1,
  args: [Units, Units],
  returns: Schema.Boolean,
})

const Meter = Schema.Struct({ used: Units })
const Spend = Transition.make({
  state: Meter,
  input: Schema.Struct({ amount: Units }),
  when: ({ state, input }) => fits(state.used, input.amount),
  apply: ({ state, input }) => [Transition.set(state.used, Num.add(state.used, input.amount))],
})
const Meters = Machine.make({ state: Meter, transitions: { Spend } })

const Account = Schema.Struct({ id: Schema.String, api: Meter })
const Accounts = Machine.compose({
  state: Account,
  transitions: {},
  children: { Api: Machine.lift(Path.from(Account).api, Meters) },
})

describe('a SQL refusal names the transition (#716)', () => {
  it('names a machine’s arm beside the operator and the dialect', () => {
    const reason = expectRefusedNode(
      Sql.toUpdate('meters', Meters.transitions.Spend, { amount: 1 }, { dialect: 'sqlite' }),
      Path.nodeOf(Meters.transitions.Spend.when),
    )
    expect(reason).toContain('the transition "Spend"')
    expect(reason).toContain('no sqlite lowering of "name716.fits@1"')
  })

  it('names an arm lifted into a parent by the parent’s tag', () => {
    const reason = expectRefusedNode(
      Sql.toUpdate(
        'accounts',
        Accounts.transitions.ApiSpend,
        { amount: 1 },
        { dialect: 'postgres', whereId: { field: state => state.id, value: 'a' } },
      ),
      Path.nodeOf(Accounts.transitions.ApiSpend.when),
    )
    expect(reason.startsWith('the transition "ApiSpend": ')).toBe(true)
    expect(reason).toContain('no postgres lowering of "name716.fits@1"')
  })

  it('names the arm in a refusal of the lowering itself, not only of a missing operator', () => {
    const Noop = Transition.make({ state: Meter, input: Schema.Struct({}), apply: () => [] })
    const machine = Machine.make({ state: Meter, transitions: { Noop } })
    expect(reasonOf(Sql.toUpdate('t', machine.transitions.Noop, {}))).toBe(
      'the transition "Noop": cannot lower a transition with no writes to a SQL UPDATE',
    )
  })

  it('names the arm in Drizzle.toUpdate too', () => {
    const table = sqliteTable('meters', { id: text('id').primaryKey(), used: integer('used') })
    const reason = expectRefusedNode(
      Drizzle.toUpdate(Meters.transitions.Spend, { amount: 1 }, table, { dialect: 'sqlite' }),
      Path.nodeOf(Meters.transitions.Spend.when),
    )
    expect(reason).toContain('the transition "Spend"')
  })

  it('names nothing for a transition no machine registered, and passes an input refusal on as it is', () => {
    const reason = expectRefusedNode(
      Sql.toUpdate('meters', Spend, { amount: 1 }, { dialect: 'sqlite' }),
      Path.nodeOf(Spend.when),
    )
    expect(reason).toContain('no sqlite lowering of "name716.fits@1"')
    expect(reason).not.toContain('the transition')
    const refused = Sql.toUpdate('meters', Meters.transitions.Spend, { amount: -1 })
    expect(Result.isFailure(refused) && refused.failure._tag).toBe('Refused')
  })
})
