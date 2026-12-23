/**
 * W4 step C6, second consumer: SQL kept in an `EvidenceStore` under the
 * executable hash of what it compiles and the compiler's identity.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Node, Num, Ord, Path, Transition } from '../src/index.js'
import { Front, Normalize, Pass, Pipeline } from '../src/kit.js'
import * as Artifact from '../src/artifact.js'
import * as Expr from '../src/expr.js'
import * as Operation from '../src/operation.js'
import * as Relation from '../src/relation.js'
import { lowering, lowerings, piece } from '../src/operationSql.js'
import * as Sql from '../src/sql.js'
import * as SqlStored from '../src/sqlStored.js'
import { Refused } from '../src/transition.js'
import { readerOf, sqlCompiler, storedWith } from '../src/sqlStoredCompile.js'

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})

const depositOf = (cap: number) =>
  Transition.make({
    state: Account,
    input: Schema.Struct({ amount: Schema.Int }),
    when: ({ state, input }) => Ord.lte(Num.add(state.balance, input.amount), cap),
    apply: ({ state, input }) => [
      Transition.set(state.balance, Num.add(state.balance, input.amount)),
    ],
  })

const richOf = (floor: number) => Expr.in({ row: Account }, ({ row }) => Ord.gt(row.balance, floor))

const Part = Schema.Struct({ id: Schema.String, ownerId: Schema.String })
const Owner = Schema.Struct({ id: Schema.String, parts: Schema.Array(Part) })
const Parts = Relation.define({
  name: 'Part.ownerId',
  from: Part,
  to: Owner,
  by: part => part.ownerId,
  key: owner => owner.id,
})
const busy = Ord.gt(Relation.count(Path.forSchema(Schema.Struct({ row: Owner })).row, Parts), 2)
const busyIn = (table: string) =>
  SqlStored.toWhere(busy, {
    table: 'owners',
    relations: [[Parts, { table, foreignKey: 'owner_id' }]],
  })

/** Run `effects` in order against one in-memory store. */
const inOneStore = <A, E>(effects: ReadonlyArray<Effect.Effect<A, E, Artifact.EvidenceStore>>) =>
  Effect.runPromise(Effect.all(effects).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)))

const reusedOf = (results: ReadonlyArray<{ readonly reused: boolean }>) =>
  results.map(({ reused }) => reused)

/** Whether each of `effects`, run in order against one store, was served from it. */
const reusedIn = async (
  effects: ReadonlyArray<
    Effect.Effect<{ readonly reused: boolean }, unknown, Artifact.EvidenceStore>
  >,
) => reusedOf(await inOneStore(effects))

describe('SqlStored', () => {
  it('serves each statement it compiled before, and it is the statement Sql compiles', async () => {
    const options = { dialect: 'sqlite' as const }
    const twice = await inOneStore([
      SqlStored.toUpdate('accounts', depositOf(100), { amount: 5 }, options),
      SqlStored.toUpdate('accounts', depositOf(100), { amount: 5 }, options),
    ])
    expect(reusedOf(twice)).toEqual([false, true])
    expect(twice[1]!.sql).toEqual(twice[0]!.sql)
    expect(twice[1]!.sql.text).toMatch(/^UPDATE "accounts" SET "balance" = /)
    expect(twice[1]!.sql.params).toContain(5)
    expect(twice[1]!.sql.params).toContain(100)
    const where = await inOneStore([SqlStored.toWhere(richOf(10)), SqlStored.toWhere(richOf(10))])
    expect(reusedOf(where)).toEqual([false, true])
    expect(where[1]!.sql).toEqual(Result.getOrThrow(Sql.toWhere(richOf(10))))
    const value = await inOneStore([SqlStored.toValue(richOf(10)), SqlStored.toValue(richOf(10))])
    expect(reusedOf(value)).toEqual([false, true])
    expect(value[1]!.sql).toEqual(Result.getOrThrow(Sql.toValue(richOf(10))))
    const check = await inOneStore([SqlStored.toCheck(Account), SqlStored.toCheck(Account)])
    expect(reusedOf(check)).toEqual([false, true])
    expect(check[1]!.sql).toBe(Result.getOrThrow(Sql.toCheck(Account)))
  })

  it('never serves a statement kept for another definition', async () => {
    const updates = await inOneStore([
      SqlStored.toUpdate('accounts', depositOf(100), { amount: 5 }),
      SqlStored.toUpdate('accounts', depositOf(200), { amount: 5 }),
    ])
    expect(reusedOf(updates)).toEqual([false, false])
    expect(updates[0]!.key).not.toBe(updates[1]!.key)
    expect(updates[1]!.sql.params).toContain(200)
    expect(updates[1]!.sql.params).not.toContain(100)
    const wheres = await inOneStore([SqlStored.toWhere(richOf(10)), SqlStored.toWhere(richOf(20))])
    expect(reusedOf(wheres)).toEqual([false, false])
    expect(wheres[1]!.sql.params).toEqual([20])
    const Wider = Schema.Struct({ id: Schema.String, balance: Schema.Int })
    const checks = await inOneStore([SqlStored.toCheck(Account), SqlStored.toCheck(Wider)])
    expect(reusedOf(checks)).toEqual([false, false])
  })

  const deposit = depositOf(100)
  it.each([
    [
      'the dialect',
      () => SqlStored.toUpdate('accounts', deposit, { amount: 5 }, { dialect: 'sqlite' }),
    ],
    ['the table', () => SqlStored.toUpdate('other', deposit, { amount: 5 })],
    [
      'the row key field',
      () =>
        SqlStored.toUpdate(
          'accounts',
          deposit,
          { amount: 5 },
          { whereId: { field: state => state.id, value: 'a' } },
        ),
    ],
    ['the row prefix', () => SqlStored.toWhere(richOf(10), { rowPrefix: Path.root(), env: {} })],
    ['the env presence', () => SqlStored.toWhere(richOf(10), { env: { other: 1 } })],
  ] as const)('compiles again when %s changes', async (_, changed) => {
    expect(
      await reusedIn([
        SqlStored.toUpdate('accounts', deposit, { amount: 5 }),
        SqlStored.toWhere(richOf(10)),
        changed(),
      ]),
    ).toEqual([false, false, false])
    expect(await reusedIn([changed(), changed()])).toEqual([false, true])
  })

  it('keys a predicate over related rows by the table each relation reads', async () => {
    expect(await reusedIn([busyIn('parts'), busyIn('parts'), busyIn('pieces')])).toEqual([
      false,
      true,
      false,
    ])
  })

  it('refuses a predicate over a relation with one end only, and says to declare both', async () => {
    const OneEnd = Relation.make('Part.ownerId', Part)
    const many = Ord.gt(
      Relation.count(Path.forSchema(Schema.Struct({ row: Owner })).row, OneEnd),
      2,
    )
    const relations = [[OneEnd, { table: 'parts', foreignKey: 'owner_id' }]] as const
    const [refused] = await inOneStore([
      Effect.flip(SqlStored.toWhere(many, { table: 'owners', relations })),
    ])
    expect(refused?.message).toContain('"Part.ownerId" does not say both of its ends')
    expect(refused?.message).toContain('Relation.define({ name, from, to, by, key })')
  })

  it('refuses an input a fresh compile refuses, though a valid one with the same key was kept', async () => {
    const Row = Schema.Struct({ id: Schema.Int, qty: Schema.Int })
    const bump = <I extends Schema.Top>(input: I) =>
      Transition.make({
        state: Row,
        input,
        apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
      })
    const outcome = (effect: Effect.Effect<unknown, unknown, Artifact.EvidenceStore>) =>
      Effect.result(effect).pipe(
        Effect.map(result =>
          Result.isSuccess(result)
            ? 'compiled'
            : result.failure instanceof Refused
              ? 'refused'
              : 'failed',
        ),
      )
    // Inputs from outside the checker: one missing a required key, one holding `undefined` at an optional one.
    const missing: { readonly x: number | undefined } = JSON.parse('{}')
    const holding: { readonly x?: number } = {}
    Object.defineProperty(holding, 'x', { value: undefined, enumerable: true })
    // `{}` and `{ x: undefined }` write one key; each Schema admits only one of them.
    const absent = bump(Schema.Struct({ x: Schema.optionalKey(Schema.Int) }))
    expect(Sql.toUpdate('t', absent, holding).pipe(Result.isFailure)).toBe(true)
    const required = bump(Schema.Struct({ x: Schema.UndefinedOr(Schema.Int) }))
    expect(
      await inOneStore([
        outcome(SqlStored.toUpdate('t', absent, {})),
        outcome(SqlStored.toUpdate('t', absent, holding)),
        outcome(SqlStored.toUpdate('t', required, { x: undefined })),
        outcome(SqlStored.toUpdate('t', required, missing)),
      ]),
    ).toEqual(['compiled', 'refused', 'compiled', 'refused'])
  })

  it('reuses one template across different inputs and row key values', async () => {
    const updates = await inOneStore([
      SqlStored.toUpdate(
        'accounts',
        deposit,
        { amount: 5 },
        { whereId: { field: state => state.id, value: 'a' } },
      ),
      SqlStored.toUpdate(
        'accounts',
        deposit,
        { amount: 6 },
        { whereId: { field: state => state.id, value: 'b' } },
      ),
    ])
    expect(reusedOf(updates)).toEqual([false, true])
    expect(updates[0]!.key).toBe(updates[1]!.key)
    expect(updates[0]!.sql.text).toBe(updates[1]!.sql.text)
    expect(updates[0]!.sql.params).not.toEqual(updates[1]!.sql.params)
  })

  it('compiles again for another compiler', async () => {
    const next = storedWith({ ...sqlCompiler, id: `${sqlCompiler.id}-next` })
    const results = await reusedIn([
      SqlStored.toUpdate('accounts', depositOf(100), { amount: 5 }),
      next.toUpdate('accounts', depositOf(100), { amount: 5 }),
      SqlStored.toWhere(richOf(10)),
      next.toWhere(richOf(10)),
      SqlStored.toCheck(Account),
      next.toCheck(Account),
    ])
    expect(results).toEqual([false, false, false, false, false, false])
  })

  it('names each statement by structured Target.identity digest', () => {
    const versions = (['check', 'where', 'value', 'update'] as const).map(
      statement => readerOf(sqlCompiler, statement).version,
    )
    for (const version of versions) {
      expect(version).toMatch(/^sha256:[0-9a-f]{64}$/)
    }
    expect(versions[1]).toBe(versions[2])
    expect(new Set([versions[0], versions[1], versions[3]]).size).toBe(3)
  })

  it('names each pass of the front it was given, so a language’s own rewrite changes the key', () => {
    const own = Pass.rewrite({ id: 'test.own', version: 2, rewrite: (node: Node.Node) => node })
    const front = Front.standard.pipe(Pipeline.after(Normalize.pass, own))
    expect(readerOf(sqlCompiler, 'where', front).version).not.toBe(
      readerOf(sqlCompiler, 'where').version,
    )
    expect(readerOf(sqlCompiler, 'update', front).version).not.toBe(
      readerOf(sqlCompiler, 'update').version,
    )
  })

  describe('a custom operation lowering', () => {
    const fits = Operation.define({
      id: 'quota.fits',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Boolean,
    })
    const loweringOf = (strict: boolean) =>
      lowerings(
        lowering(fits, {
          sqlite: strict ? (a, b) => piece`(${a} < ${b})` : (a, b) => piece`(${a} <= ${b})`,
        }),
      )
    const spend = Transition.make({
      state: Account,
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ state, input }) => fits(input.amount, state.balance),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    })

    it('is keyed by the identity given for it', async () => {
      const compile = (strict: boolean, identity: string) =>
        SqlStored.toUpdate(
          'accounts',
          spend,
          { amount: 5 },
          {
            dialect: 'sqlite',
            foreign: loweringOf(strict),
            loweringIdentities: [[fits, identity]],
          },
        )
      const results = await inOneStore([
        compile(false, 'v1'),
        compile(false, 'v1'),
        compile(true, 'v2'),
      ])
      expect(reusedOf(results)).toEqual([false, true, false])
      expect(results[2]!.sql.text).toContain(' < ')
    })

    it('throws where a lowering has no identity', async () => {
      await expect(
        inOneStore([
          SqlStored.toUpdate(
            'accounts',
            spend,
            { amount: 5 },
            { dialect: 'sqlite', foreign: loweringOf(false) },
          ),
        ]),
      ).rejects.toThrow('the lowering of "quota.fits@1" has no identity in loweringIdentities')
    })
  })
})
