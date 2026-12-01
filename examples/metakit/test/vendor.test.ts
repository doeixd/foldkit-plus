/**
 * The third-party fixture (W5 step 4, #597): a vendor's operator, declared
 * through the public API, used in a child transition's guard, lifted into a
 * parent, and compiled for SQLite first without its lowering and then with it.
 */
import { DatabaseSync } from 'node:sqlite'
import { Result } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { Account, AccountMachine, Spend, fits, js, sql } from '../src/vendor/index.js'

type Account = typeof Account.Type

const account = (id: string, apiUsed: number, apiLimit: number): Account => ({
  id,
  api: { used: apiUsed, limit: apiLimit },
  storage: { used: 1, limit: 10 },
})

/** [name, the account, the amount spent from its api meter, `api.used` afterwards, or null where the guard refuses] */
const cases = [
  ['well under the limit', account('v0', 3, 10), 2, 5],
  ['exactly to the limit', account('v1', 3, 10), 7, 10],
  ['one over the limit', account('v2', 3, 10), 8, null],
  ['spending nothing', account('v3', 10, 10), 0, 10],
] as const

const ApiSpend = AccountMachine.transitions.ApiSpend

const toUpdate = (id: string, amount: number) =>
  Sql.toUpdate(
    'accounts',
    ApiSpend,
    { amount },
    { dialect: 'sqlite', whereId: { field: state => state.id, value: id } },
  )

const toUpdateLowered = (id: string, amount: number) =>
  Sql.toUpdate(
    'accounts',
    ApiSpend,
    { amount },
    { dialect: 'sqlite', foreign: sql, whereId: { field: state => state.id, value: id } },
  )

describe('a vendor operator in a lifted transition', () => {
  it('is declared outside the package, and lifted under the parent as ApiSpend and StorageSpend', () => {
    expect(fits.descriptor.id).toBe('quota.fits')
    expect(Object.keys(AccountMachine.transitions)).toEqual(['ApiSpend', 'StorageSpend'])
    expect(ApiSpend.name).toBe('ApiSpend')
    expect('name' in Spend).toBe(false)
  })

  it.each(cases)('evaluates %s, moving only the lifted meter', (_name, state, amount, used) => {
    const result = Transition.run(ApiSpend, state, { amount }, undefined, { foreign: js })
    expect(Result.isSuccess(result) ? result.success.api.used : null).toBe(used)
    if (Result.isSuccess(result)) expect(result.success.storage).toBe(state.storage)
  })

  it('is refused by evaluation where no implementation is bound, naming the operator', () => {
    const result = Transition.run(ApiSpend, account('a', 3, 10), { amount: 2 })
    expect(JSON.stringify(Result.isFailure(result) ? result.failure : null)).toContain(
      'quota.fits@1: no implementation was given',
    )
  })
})

describe('compiled for SQLite', () => {
  const refusal = () => {
    const result = toUpdate('a', 2)
    return Result.isFailure(result) ? result.failure.reason : ''
  }

  it('is refused without the lowering, naming the operator and the target', () => {
    const reason = refusal()
    expect(reason).toContain('quota.fits@1')
    expect(reason).toContain('sqlite')
  })

  // The refusal does not say which transition asked for the operator (#716).
  it.fails('is refused without the lowering, naming the transition too', () => {
    expect(refusal()).toContain('ApiSpend')
  })

  describe('with the lowering', () => {
    const db = new DatabaseSync(':memory:')

    beforeAll(() => {
      db.exec(
        `CREATE TABLE accounts ("id" TEXT PRIMARY KEY, "api_used" INTEGER, "api_limit" INTEGER, "storage_used" INTEGER, "storage_limit" INTEGER)`,
      )
      for (const [, row] of cases) {
        db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?)').run(
          row.id,
          row.api.used,
          row.api.limit,
          row.storage.used,
          row.storage.limit,
        )
      }
    })

    afterAll(() => db.close())

    it.each(cases)('runs %s and agrees with evaluation', (_name, state, amount, used) => {
      const written = Result.getOrThrow(toUpdateLowered(state.id, amount))
      db.prepare(written.text).run(...written.params.map(bindable))
      const row = db
        .prepare('SELECT "api_used", "storage_used" FROM accounts WHERE "id" = ?')
        .get(state.id)
      expect(row?.['api_used']).toBe(used ?? state.api.used)
      expect(row?.['storage_used']).toBe(state.storage.used)
    })
  })
})

const bindable = (value: unknown): string | number | null => {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value
  throw new Error(`a parameter SQLite does not bind: ${String(value)}`)
}
