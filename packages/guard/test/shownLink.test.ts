/**
 * What a page takes a missing link for. It was sent what its reader may see:
 * a link to a row hidden from them reads as null, and a hidden row as none,
 * while a rule is judged over the row as stored. So where the Entity a link
 * leads to may hide rows, "nothing there" decides no rule in a page; where it
 * hides none, it does.
 */
import { Option, Schema } from 'effect'
import { Verdict } from '@doeixd/metakit'
import { Entity, Expr, Held, Relation, type AnyEntity } from 'foldkit-entity'
import { describe, expect, it } from 'vitest'
import { Condition, type Condition as AnyCondition } from '../src/condition.js'
import { Guards } from '../src/index.js'

const Fields = Schema.Struct({ id: Schema.String, open: Schema.Boolean })
const Base = {
  /** Has a Read rule. */
  Person: Entity.define('Person', Fields),
  /** Has guards, and none of them about reading it, in a set that allows what is not ruled. */
  Team: Entity.define('Team', Fields),
  /** Has guards, and none about reading it, in a set that denies what is not ruled. */
  Vault: Entity.define('Vault', Fields),
  /** Has no guards. */
  Tag: Entity.define('Tag', Fields),
  Doc: Entity.define('Doc', Fields),
}
const one = { optional: true } as const
const E = Entity.relate(Base, {
  Doc: {
    person: Relation.one(Base.Person, one),
    team: Relation.one(Base.Team, one),
    vault: Relation.one(Base.Vault, one),
    tag: Relation.one(Base.Tag, one),
  },
  Team: { lead: Relation.one(Base.Person, one) },
  Person: { doc: Relation.one(Base.Doc, one) },
  Tag: { doc: Relation.one(Base.Doc, one) },
})
const Asker = Schema.Struct({ id: Schema.String })
const { person, team, vault, tag } = E.Doc.relations
const G = Guards.declare(
  'Shown',
  Asker,
  guard => ({
    readable: guard.row(E.Person, () => Expr.eq(E.Person.fields.open, true)),
    teamOpen: guard.row(E.Team, () => Expr.eq(E.Team.fields.open, true)),
    noPerson: guard.row(E.Doc, () => Expr.isNull(person)),
    noTeam: guard.row(E.Doc, () => Expr.isNull(team)),
    noVault: guard.row(E.Doc, () => Expr.isNull(vault)),
    noTag: guard.row(E.Doc, () => Expr.isNull(tag)),
    noOpenPerson: guard.row(E.Doc, () => Expr.isNull(Expr.path(person, E.Person.fields.open))),
    noOpenTeam: guard.row(E.Doc, () => Expr.isNull(Expr.path(team, E.Team.fields.open))),
    noLead: guard.row(E.Doc, () =>
      Expr.isNull(Expr.path(team, Expr.path(E.Team.relations.lead, E.Person.fields.open))),
    ),
    noPersonOfIt: guard.row(E.Doc, () => Expr.not(Expr.exists(E.Person.relations.doc))),
    noTagOfIt: guard.row(E.Doc, () => Expr.not(Expr.exists(E.Tag.relations.doc))),
    personOfIt: guard.row(E.Doc, () => Expr.exists(E.Person.relations.doc)),
  }),
  { key: asker => asker.id, unguarded: 'allow' },
)
const Closed = Guards.declare('Closed', Asker, () => ({}), {
  key: asker => asker.id,
  unguarded: 'deny',
})
E.Person.pipe(Guards.attach(G, { row: { Read: [G.readable] } }))
E.Team.pipe(Guards.attach(G, { row: { Update: [G.teamOpen] } }))
E.Vault.pipe(Guards.attach(Closed, {}))

type Values = Readonly<Record<string, unknown>>
const row = (id: string, more: Values = {}): Values => ({ id, open: true, ...more })
const unlinked = { person: null, team: null, vault: null, tag: null }

/** The rule over the doc `doc`, held with every row given: what the page takes it to be. */
const taken = (
  guard: unknown,
  doc: Values,
  others: ReadonlyArray<readonly [AnyEntity, ReadonlyArray<Values>]> = [],
): 'holds' | 'refused' | 'cannot tell' => {
  const given = new Map<AnyEntity, ReadonlyArray<Values>>([
    [E.Person, []],
    [E.Team, []],
    [E.Tag, []],
    ...others,
  ])
  const rows = Held.rows([
    { entity: E.Doc, rows: [doc] },
    ...[...given].map(([entity, held]) => ({ entity, rows: held })),
  ])
  const condition = {
    _tag: 'Row',
    guard,
    context: { viewer: Option.none(), now: Option.none() },
  } as AnyCondition
  return Verdict.match(Condition.judge(condition, rows.rows(E.Doc)[0]!, rows), {
    True: () => 'holds' as const,
    False: () => 'refused' as const,
    Unknown: () => 'cannot tell' as const,
  })
}

describe('a rule over a link shown as null', () => {
  const doc = row('d', unlinked)
  it.each([
    ['whose Entity has a Read rule', G.noPerson, 'cannot tell'],
    ['whose Entity has guards and none for Read, where that allows', G.noTeam, 'holds'],
    ['whose Entity has guards and none for Read, where that denies', G.noVault, 'cannot tell'],
    ['whose Entity has no guards', G.noTag, 'holds'],
    ['which a path leaves by, to an Entity with a Read rule', G.noOpenPerson, 'cannot tell'],
    ['which a path leaves by, to an Entity without', G.noOpenTeam, 'holds'],
  ])('%s', (_, guard, answer) => {
    expect(taken(guard, doc)).toBe(answer)
  })

  it('on the row a path reaches', () => {
    const led = (lead: string | null) =>
      taken(G.noLead, row('d', { ...unlinked, team: 't' }), [
        [E.Team, [row('t', { lead })]],
        [E.Person, [row('p')]],
      ])
    expect(led(null)).toBe('cannot tell')
    expect(led('p')).toBe('refused')
  })

  it('is judged where it is shown', () => {
    expect(taken(G.noPerson, row('d', { ...unlinked, person: 'p' }))).toBe('refused')
  })
})

describe('a rule over a row that is not there', () => {
  it('cannot be told where that row may be hidden', () => {
    const gone = row('d', { ...unlinked, person: 'p', team: 't' })
    expect(taken(G.noOpenPerson, gone)).toBe('cannot tell')
    expect(taken(G.noOpenTeam, gone)).toBe('holds')
  })

  it('that would point at this one', () => {
    const doc = row('d', unlinked)
    expect(taken(G.noPersonOfIt, doc)).toBe('cannot tell')
    expect(taken(G.noTagOfIt, doc)).toBe('holds')
    // One that is shown is there, whatever else is hidden.
    expect(taken(G.personOfIt, doc, [[E.Person, [row('p', { doc: 'd' })]]])).toBe('holds')
  })
})
