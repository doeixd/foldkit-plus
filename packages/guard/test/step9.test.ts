// @vitest-environment node
/**
 * A guard that cannot be decided never allows. A row guard is read through
 * `foldkit-entity/lowering` and judged by metakit, so a refusal inside one
 * (text holding a NUL, NaN, a sum past the safe integer range) refuses that
 * rule, and all `Guards.all` joins it to, and takes nothing from a rule beside
 * it in the list, which is a grant of its own: on the server's judge, on a
 * write, on `Policy.decide`, and in the page's hint, which never claims a yes
 * the server would not give. No proof of a data invariant assumes a guard.
 */
import { Effect, Option, Schema } from 'effect'
import { Entity, Expr, Held, Relation, Write } from 'foldkit-entity'
import { Laws } from 'foldkit-entity/laws'
import { Mutation } from 'foldkit-remote'
import { RemoteServer, type MemoryStore } from 'foldkit-remote-server'
import { Expr as MetaExpr, Verdict } from '@doeixd/metakit'
import { StoredRow } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { GuardCheck } from '../src/check.js'
import { Condition, Guards, type RuleFor } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

const NUL = '\u0000'
/** The largest integer metakit adds without refusing; one more is past the range. */
const top = Number.MAX_SAFE_INTEGER

const Fields = {
  Team: Entity.define('Team', Schema.Struct({ id: Schema.String, open: Schema.Boolean })),
  Item: Entity.define(
    'Item',
    Schema.Struct({
      id: Schema.String,
      ownerId: Schema.String,
      title: Schema.String,
      stock: Schema.Number,
      revision: Schema.Number,
    }),
  ),
}
const Related = Entity.relate(Fields, { Item: { team: Relation.one(Fields.Team) } })
const { ownerId, title, stock, revision } = Related.Item.fields

const User = Schema.Struct({ id: Schema.String })
type User = typeof User.Type
const G = Guards.declare(
  'Stock',
  User,
  guard => ({
    isOwner: guard.row(Related.Item, p => Expr.eq(ownerId, p.id)),
    titled: guard.row(Related.Item, () => Expr.eq(title, 'open')),
    stocked: guard.row(Related.Item, () => Expr.gt(stock, 0)),
    summed: guard.row(Related.Item, () => Expr.gt(Expr.add(stock, revision), 0)),
    inTeam: guard.row(Related.Item, () => Expr.eq(Related.Item.relations.team, 't1')),
    anonymous: guard.row(Related.Item, p => Expr.isNull(p.id)),
    ownerInOpenTeam: guard.row(Related.Item, p =>
      Expr.and(
        Expr.eq(Expr.path(Related.Item.relations.team, Related.Team.fields.open), true),
        Expr.eq(ownerId, p.id),
      ),
    ),
    inOpenTeam: guard.row(Related.Item, () =>
      Expr.eq(Expr.path(Related.Item.relations.team, Related.Team.fields.open), true),
    ),
  }),
  { key: user => user.id, unguarded: 'deny' },
)
const Policy = GuardPolicy.implement(G, {})
const ada = Option.some<User>({ id: 'ada' })

const row = { id: 'i1', ownerId: 'ada', title: 'open', stock: 1, revision: 1, team: 'Team:t1' }
/** Whether ada may update `over`, an Item guarded by `update`. */
const lets = (
  update: ReadonlyArray<ItemRule>,
  over: Readonly<Record<string, unknown>> = row,
  asker = ada,
) =>
  Condition.holds(
    conditionOf({ Update: update }, asker),
    StoredRow.of(over),
    Policy.inputOf(asker),
    () => false,
    Policy.operators,
  )

/** Each value that makes metakit refuse one guard, the others still allowing. */
const refusing = [
  { what: 'text holding a NUL', guard: G.titled, values: { ...row, title: `op${NUL}en` } },
  { what: 'NaN', guard: G.stocked, values: { ...row, stock: Number.NaN } },
  { what: 'a sum past the safe range', guard: G.summed, values: { ...row, stock: top } },
] as const

type ItemRule = RuleFor<User, 'Stock', 'Item'>

/** The Update rule of an Item guarded by `update`, as decided for ada. */
const conditionOf = ({ Update }: { readonly Update: ReadonlyArray<ItemRule> }, asker = ada) =>
  Effect.runSync(
    Policy.writable(Related.Item.pipe(Guards.attach(G, { row: { Update } })), asker, 'Update'),
  ).condition

describe('a refusal inside a guard', () => {
  it.each(refusing)(
    'of $what grants nothing, and takes nothing from a rule beside it',
    ({ guard, values }) => {
      expect(lets([G.isOwner, guard], row)).toBe(true)
      expect(lets([guard], values)).toBe(false)
      expect(lets([G.isOwner, guard], values)).toBe(true)
      expect(lets([guard, G.isOwner], values)).toBe(true)
      expect(lets([guard, G.isOwner], { ...values, ownerId: 'bo' })).toBe(false)
      expect(lets([Guards.all(G.isOwner, guard)], values)).toBe(false)
      expect(lets([Guards.all(G.isOwner, guard), G.isOwner], values)).toBe(true)
    },
  )

  it.each(refusing)(
    'of $what leaves the write’s statement the rules beside it, and none it is joined to',
    ({ guard, values }) => {
      const left = (update: ReadonlyArray<ItemRule>, over: Readonly<Record<string, unknown>>) =>
        Condition.residual(
          conditionOf({ Update: update }),
          StoredRow.of(over),
          Policy.inputOf(ada),
          Policy.operators,
        )
      const either = [G.inOpenTeam, Guards.all(G.isOwner, guard)]
      expect(left(either, row)).toBe(Condition.always)
      expect(left(either, values)).toMatchObject({ _tag: 'Row', guard: { name: 'inOpenTeam' } })
      expect(left([Guards.all(G.inOpenTeam, guard)], values)).toBe(Condition.never)
    },
  )

  it.each(refusing)('of $what is a no from Policy.decide, not a crash', ({ guard, values }) => {
    expect(
      Effect.runSync(
        Policy.decide(guard, { principal: ada, interaction: 'Update', row: StoredRow.of(row) }),
      ),
    ).toBe(true)
    expect(
      Effect.runSync(
        Policy.decide(guard, { principal: ada, interaction: 'Update', row: StoredRow.of(values) }),
      ),
    ).toBe(false)
  })

  it('is like a rule one row cannot judge: neither holds, and a rule beside it may', () => {
    expect(lets([G.isOwner])).toBe(true)
    expect(lets([G.inOpenTeam])).toBe(false)
    expect(lets([G.isOwner, G.inOpenTeam])).toBe(true)
    expect(lets([Guards.all(G.isOwner, G.inOpenTeam)])).toBe(false)
  })

  it('of a link that is no ref key is a no, not a crash', () => {
    const holds = (team: string) =>
      Condition.holds(
        conditionOf({ Update: [G.inTeam] }),
        StoredRow.of({ ...row, team }),
        Policy.inputOf(ada),
        () => false,
        Policy.operators,
      )
    expect(holds('Team:t1')).toBe(true)
    expect(holds('t1')).toBe(false)
  })

  it('leaves a visitor out of a rule over the principal, even one a visitor’s nothing meets', () => {
    const ask = (principal: Option.Option<User>) =>
      Effect.runSync(
        Policy.decide(G.anonymous, { principal, interaction: 'Update', row: StoredRow.of(row) }),
      )
    expect(ask(Option.none())).toBe(false)
  })

  it('in a principal’s own fields refuses each rule that reads them, and no other', () => {
    const nul = Option.some<User>({ id: `a${NUL}` })
    expect(lets([G.isOwner], row, nul)).toBe(false)
    expect(lets([G.isOwner, G.titled], row, nul)).toBe(true)
    expect(lets([G.isOwner, G.titled], { ...row, title: 'shut' }, nul)).toBe(false)
    expect(lets([Guards.all(G.isOwner, G.titled)], row, nul)).toBe(false)
  })
})

describe('a principal’s field no reader agrees on', () => {
  const nul = Option.some<User>({ id: `a${NUL}` })

  it('is never handed to the statement in a rule kept for it', () => {
    const left = (update: ReadonlyArray<ItemRule>, asker: typeof nul) =>
      Condition.residual(
        conditionOf({ Update: update }, asker),
        StoredRow.of(row),
        Policy.inputOf(asker),
        Policy.operators,
      )
    expect(left([G.ownerInOpenTeam], ada)).toMatchObject({ _tag: 'Row' })
    // Kept, the guard would reach the statement only to be refused when it is compiled.
    expect(left([G.ownerInOpenTeam], nul)).toBe(Condition.never)
    expect(left([G.ownerInOpenTeam, G.inOpenTeam], nul)).toMatchObject({
      _tag: 'Row',
      guard: { name: 'inOpenTeam' },
    })
    expect(left([G.titled, G.ownerInOpenTeam], nul)).toBe(Condition.always)
  })

  const Ranked = Guards.declare(
    'Ranked',
    Schema.Struct({ id: Schema.String, rank: Schema.Number }),
    guard => ({
      outranks: guard.row(Related.Item, p => Expr.gte(stock, p.rank)),
      titled: guard.row(Related.Item, () => Expr.eq(title, 'open')),
    }),
    { key: user => user.id, unguarded: 'deny' },
  )
  const RankedPolicy = GuardPolicy.implement(Ranked, {})

  it.each([Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY])(
    'refuses a rule given %s, which SQL cannot compile, and no other',
    rank => {
      const asker = Option.some({ id: 'ada', rank })
      const ruled = Related.Item.pipe(
        Guards.attach(Ranked, { row: { Update: [Ranked.outranks, Ranked.titled] } }),
      )
      const holds = (principal: typeof asker, title = 'shut') =>
        Condition.holds(
          Effect.runSync(RankedPolicy.writable(ruled, principal, 'Update')).condition,
          StoredRow.of({ ...row, title }),
          RankedPolicy.inputOf(principal),
          () => false,
          RankedPolicy.operators,
        )
      expect(holds(Option.some({ id: 'ada', rank: 0 }))).toBe(true)
      expect(holds(asker)).toBe(false)
      expect(holds(asker, 'open')).toBe(true)
    },
  )
})

describe('a guarded write whose rule metakit refuses', () => {
  const Item = Fields.Item.pipe(
    Guards.attach(G, {
      row: { Read: [G.isOwner], Update: [Guards.all(G.isOwner, G.summed)] },
    }),
  )
  const Restock = Mutation.write(
    'Restock',
    Write.update(
      Entity.input(
        Item,
        Schema.Struct({ id: Schema.String, revision: Schema.Number, title: Schema.String }),
      ),
      { id: 'id', expect: 'revision' },
    ),
  )
  const open = (stocked: number) => {
    let held: Readonly<Record<string, unknown>> = { ...row, stock: stocked }
    const store: MemoryStore = {
      rows: name => (name === 'Item' ? [held] : []),
      write: (_name, _id, values) => {
        held = { ...held, ...values }
      },
      remove: () => undefined,
    }
    const server = RemoteServer.make<Option.Option<User>>({
      entities: [],
      mutations: [
        RemoteServer.write(
          Restock,
          GuardServer.writer(Item, Policy, RemoteServer.memoryWriter(store, Item), {
            revision: 'revision',
          }),
        ),
      ],
    })
    return Effect.runPromise(
      RemoteServer.handlers(server, ada)
        .FoldkitRemoteMutate({
          requestId: 'r',
          mutation: 'Restock',
          input: { id: 'i1', revision: 1, title: 'renamed' },
        })
        .pipe(Effect.result),
    )
  }

  it('is Forbidden, though its owner would be let, and says nothing of why', async () => {
    expect((await open(1))._tag).toBe('Success')
    const refused = await open(top)
    expect(refused).toMatchObject({ _tag: 'Failure', failure: { _tag: 'Forbidden' } })
    expect(JSON.stringify(refused)).not.toMatch(/num\.add|unsafe|safe integer/)
  })
})

describe('the page’s hint', () => {
  const held = (values: Readonly<Record<string, unknown>>) => {
    const rows = Held.rows([
      { entity: Related.Team, rows: [{ id: 't1', open: true }] },
      { entity: Related.Item, rows: [{ ...values, team: 't1' }] },
    ])
    return { item: Option.getOrThrow(rows.row(Related.Item, 'i1')), rows }
  }

  it.each(refusing)(
    'says no over $what, carrying the refusal, and yes by a rule beside it, as the server does',
    ({ guard, values }) => {
      const judged = (update: ReadonlyArray<ItemRule>, over: Readonly<Record<string, unknown>>) => {
        const { item, rows } = held(over)
        return Condition.judge(conditionOf({ Update: update }), item, rows)
      }
      expect(Verdict.isTrue(judged([guard], row))).toBe(true)
      const verdict = judged([guard], values)
      expect(Verdict.isFalse(verdict) && Option.isSome(verdict.witness)).toBe(true)
      expect(Verdict.isTrue(judged([guard, G.inTeam], values))).toBe(true)
      expect(Verdict.isFalse(judged([Guards.all(guard, G.inTeam)], values))).toBe(true)
    },
  )

  it('takes a yes beside a rule over who asks, which cannot take it back', () => {
    const { item, rows } = held(row)
    const judged = (update: ReadonlyArray<ItemRule>) =>
      Condition.judge(conditionOf({ Update: update }), item, rows)
    expect(Verdict.isTrue(judged([G.isOwner, G.titled]))).toBe(true)
    // Alone, or joined to the yes, it is the server's to say.
    expect(Verdict.isUnknown(judged([G.isOwner]))).toBe(true)
    expect(Verdict.isUnknown(judged([Guards.all(G.isOwner, G.titled)]))).toBe(true)
  })

  it('follows a path it holds, and says nothing of one it does not', () => {
    const condition = conditionOf({ Update: [G.inOpenTeam] })
    const { item, rows } = held(row)
    expect(Verdict.isTrue(Condition.judge(condition, item, rows))).toBe(true)
    const lone = Held.rows([
      { entity: Related.Item, rows: [{ ...row, team: 't1' }], complete: false },
    ])
    expect(
      Verdict.isUnknown(
        Condition.judge(condition, Option.getOrThrow(lone.row(Related.Item, 'i1')), lone),
      ),
    ).toBe(true)
  })
})

describe('a proof of a data invariant', () => {
  const Ledger = Entity.define(
    'Ledger',
    Schema.Struct({ id: Schema.String, balance: Schema.Int }),
  ).pipe(Entity.invariant('floor', ({ after }) => Expr.gte(after.balance, 0), { message: 'Floor' }))
  const L = Guards.declare(
    'Ledgers',
    User,
    guard => ({ funded: guard.row(Ledger, () => Expr.gte(Ledger.fields.balance, 10)) }),
    { key: user => user.id, unguarded: 'deny' },
  )
  const Guarded = Ledger.pipe(Guards.attach(L, { row: { Update: [L.funded], Read: [L.funded] } }))
  const withdraw = (entity: typeof Ledger) =>
    Write.update(
      Entity.input(entity, Schema.Struct({ id: Schema.String, by: Schema.Int }), {
        by: Entity.unmapped,
      }),
      { id: 'id', increment: { balance: 'by' } },
    )

  it('reads no guard: Laws.check says the same with the guards attached', () => {
    const verdicts = (entity: typeof Ledger) =>
      Laws.check({ writes: [{ name: 'Withdraw', write: withdraw(entity) }] }).pairs.map(
        pair => [pair.invariant, pair.verdict._tag] as const,
      )
    expect(verdicts(Guarded)).toEqual(verdicts(Ledger))
    expect(verdicts(Guarded)).not.toContainEqual(['floor', 'Kept'])
  })

  it('GuardCheck.policy assumes the invariants of the row, and no guard', () => {
    const { definition } = GuardCheck.policy(Guarded, 'balance')
    expect(MetaExpr.refinementsOf(definition.rowSchema)).toHaveLength(1)
  })
})
