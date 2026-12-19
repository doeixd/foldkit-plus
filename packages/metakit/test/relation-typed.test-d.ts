import { Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Bool, Eq, Ord, Path } from '@doeixd/metakit'
import { Id } from '@doeixd/metakit/domain'
import * as Relation from '@doeixd/metakit/relation'

const TenantId = Id.make('Tenant')
const PersonId = Id.make('Person')
const CompanyId = Id.make('Company')
const EmploymentId = Id.make('Employment')
const RoomCode = Id.make('RoomCode')

const Person = Schema.Struct({
  id: PersonId,
  tenantId: TenantId,
  name: Schema.String,
  managerId: Schema.NullOr(PersonId),
  mentorId: Schema.Option(PersonId),
})

const Company = Schema.Struct({
  id: CompanyId,
  tenantId: TenantId,
  name: Schema.String,
})

const Employment = Schema.Struct({
  id: EmploymentId,
  tenantId: TenantId,
  personId: PersonId,
  companyId: CompanyId,
  roomCode: RoomCode,
  salary: Schema.Int,
  active: Schema.Boolean,
})

const Desk = Schema.Struct({
  tenantId: TenantId,
  companyId: CompanyId,
  roomCode: RoomCode,
  label: Schema.String,
})

const NullableEmp = Schema.Struct({
  id: EmploymentId,
  personId: Schema.NullOr(PersonId),
  optPersonId: Schema.Option(PersonId),
  salary: Schema.Int,
})

type PersonRow = typeof Person.Type
type CompanyRow = typeof Company.Type
type EmploymentRow = typeof Employment.Type

describe('Relation.define two-ended type inference (zero casts)', () => {
  it('infers both ends in both property orders (by before key, key before by)', () => {
    const byFirst = Relation.define({
      name: 'Employment.person',
      from: Employment,
      by: e => e.personId,
      to: Person,
      key: p => p.id,
    })
    const keyFirst = Relation.define({
      name: 'Employment.person',
      from: Employment,
      to: Person,
      key: p => p.id,
      by: e => e.personId,
    })

    expectTypeOf(byFirst).toEqualTypeOf<Relation.Relation<PersonRow, EmploymentRow>>()
    expectTypeOf(keyFirst).toEqualTypeOf<Relation.Relation<PersonRow, EmploymentRow>>()
  })

  it('accepts Schema.NullOr and Schema.Option foreign keys against non-null target keys', () => {
    const nullFk = Relation.define({
      name: 'NullableEmp.person',
      from: NullableEmp,
      by: e => e.personId,
      to: Person,
      key: p => p.id,
    })
    const optFk = Relation.define({
      name: 'NullableEmp.optPerson',
      from: NullableEmp,
      to: Person,
      key: p => p.id,
      by: e => e.optPersonId,
    })
    expectTypeOf(nullFk).toEqualTypeOf<Relation.Relation<PersonRow, typeof NullableEmp.Type>>()
    expectTypeOf(optFk).toEqualTypeOf<Relation.Relation<PersonRow, typeof NullableEmp.Type>>()
  })

  it('infers composite keys of length 2 and 3 in both property orders', () => {
    const pairByFirst = Relation.define({
      name: 'Employment.tenantPerson',
      from: Employment,
      by: e => [e.tenantId, e.personId],
      to: Person,
      key: p => [p.tenantId, p.id],
    })
    const pairKeyFirst = Relation.define({
      name: 'Employment.tenantPerson',
      from: Employment,
      to: Person,
      key: p => [p.tenantId, p.id],
      by: e => [e.tenantId, e.personId],
    })
    const triple = Relation.define({
      name: 'Employment.desk',
      from: Employment,
      by: e => [e.tenantId, e.companyId, e.roomCode],
      to: Desk,
      key: d => [d.tenantId, d.companyId, d.roomCode],
    })

    expectTypeOf(pairByFirst).toEqualTypeOf<Relation.Relation<PersonRow, EmploymentRow>>()
    expectTypeOf(pairKeyFirst).toEqualTypeOf<Relation.Relation<PersonRow, EmploymentRow>>()
    expectTypeOf(triple).toEqualTypeOf<Relation.Relation<typeof Desk.Type, EmploymentRow>>()
  })

  it('rejects mismatched Id brands, mismatched primitives, and mismatched arity on the by line', () => {
    Relation.define({
      name: 'bad.brand.byFirst',
      from: Employment,
      // @ts-expect-error CompanyId does not match PersonId
      by: e => e.companyId,
      to: Person,
      key: p => p.id,
    })

    Relation.define({
      name: 'bad.brand.keyFirst',
      from: Employment,
      to: Person,
      key: p => p.id,
      // @ts-expect-error CompanyId does not match PersonId
      by: e => e.companyId,
    })

    Relation.define({
      name: 'bad.primitive',
      from: Employment,
      // @ts-expect-error number does not match PersonId
      by: e => e.salary,
      to: Person,
      key: p => p.id,
    })

    Relation.define({
      name: 'bad.arity',
      from: Employment,
      // @ts-expect-error 2-tuple does not match 1-field key
      by: e => [e.tenantId, e.personId],
      to: Person,
      key: p => p.id,
    })

    Relation.define({
      name: 'bad.compositeBrand',
      from: Employment,
      // @ts-expect-error second element CompanyId does not match PersonId
      by: e => [e.tenantId, e.companyId],
      to: Person,
      key: p => [p.tenantId, p.id],
    })
  })

  it('types Relation.inverse, Relation.over, folds, and withRows on To and rejects wrong-kind rows', () => {
    const EmploymentsOfPerson = Relation.define({
      name: 'Employment.person',
      from: Employment,
      by: e => e.personId,
      to: Person,
      key: p => p.id,
    })
    const PersonOfEmployment = Relation.inverse(EmploymentsOfPerson)
    expectTypeOf(PersonOfEmployment).toEqualTypeOf<Relation.Relation<EmploymentRow, PersonRow>>()
    expectTypeOf(Relation.inverse(PersonOfEmployment)).toEqualTypeOf<
      Relation.Relation<PersonRow, EmploymentRow>
    >()

    const Env = Schema.Struct({
      person: Person,
      maybePerson: Schema.NullOr(Person),
      company: Company,
      employment: Employment,
      employments: Schema.Array(Employment),
      people: Schema.Array(Person),
    })
    const $ = Path.from(Env)

    const countSlot = Relation.count($.person, EmploymentsOfPerson)
    expectTypeOf(countSlot).toEqualTypeOf<Path.Expr<typeof Env.Type, number>>()

    const countNullable = Relation.count($.maybePerson, EmploymentsOfPerson)
    expectTypeOf(countNullable).toEqualTypeOf<Path.Expr<typeof Env.Type, number | null>>()

    const overEmps = Relation.over(EmploymentsOfPerson, $.employments)
    const anyOver = Relation.any($.person, overEmps, e => e.active)
    const everyOver = Relation.every($.person, overEmps, e => Ord.gt(e.salary, 0))
    const sumOver = Relation.sum($.person, overEmps, e => e.salary)
    const minOver = Relation.min($.person, overEmps, e => e.salary)
    const maxOver = Relation.max($.person, overEmps, e => e.salary)
    expectTypeOf(anyOver).toEqualTypeOf<Path.Expr<typeof Env.Type, boolean>>()
    expectTypeOf(everyOver).toEqualTypeOf<Path.Expr<typeof Env.Type, boolean>>()
    expectTypeOf(sumOver).toEqualTypeOf<Path.Expr<typeof Env.Type, number>>()
    expectTypeOf(minOver).toEqualTypeOf<Path.Expr<typeof Env.Type, number | null>>()
    expectTypeOf(maxOver).toEqualTypeOf<Path.Expr<typeof Env.Type, number | null>>()

    const invAny = Relation.any($.employment, PersonOfEmployment, p => Bool.not(Eq.is(p.name, '')))
    expectTypeOf(invAny).toEqualTypeOf<Path.Expr<typeof Env.Type, boolean>>()

    // Wrong-kind row passed as `of`
    // @ts-expect-error Company is not assignable to Person | null
    Relation.count($.company, EmploymentsOfPerson)
    // @ts-expect-error Company is not assignable to Person | null
    Relation.any($.company, overEmps, e => e.active)
    // @ts-expect-error Person is not assignable to Employment | null for inverse
    Relation.count($.person, PersonOfEmployment)

    // Wrong-kind list passed to Relation.over
    // @ts-expect-error Person[] is not assignable to Employment[] | null
    Relation.over(EmploymentsOfPerson, $.people)

    // withRows checks both target row kind and pointing row kind
    const ada = {} as PersonRow
    const acme = {} as CompanyRow
    const emp = {} as EmploymentRow
    Relation.withRows(ada, EmploymentsOfPerson, [emp])
    // @ts-expect-error Company is not assignable to Person
    Relation.withRows(acme, EmploymentsOfPerson, [emp])
    // @ts-expect-error Company is not assignable to Employment
    Relation.withRows(ada, EmploymentsOfPerson, [acme])
  })
})
