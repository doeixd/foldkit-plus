import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import {
  $customer,
  $person,
  accountId,
  AccountsOfCustomer,
  atLeastThreeAccounts,
  companyId,
  companyNameOfEmployment,
  CompanyOfEmployment,
  Customer,
  customerAccountCount,
  customerHasAtLeastThreeAccounts,
  customerHasOverdrawnAccount,
  customerId,
  customerMeetsThreeAccountThreshold,
  CustomerOfAccount,
  distinctEmployerCount,
  distinctEmployerCountOverList,
  distinctEmployersFold,
  distinctEmploymentPairs,
  employmentCount,
  employmentCountOverList,
  employmentId,
  Employments,
  EmploymentsOfCompany,
  EmploymentsOfPerson,
  hasCoworker,
  initialBankingState,
  initialDirectoryState,
  Overdrawn,
  personId,
  personNameOfEmployment,
  PersonOfEmployment,
  PromoteEmployment,
  ReassignAccount,
  sampleAccounts,
  sampleCompanies,
  sampleCustomers,
  sampleEmployments,
  samplePeople,
  uniqueActiveTitle,
  uniqueTitle,
  type Company,
  type Customer as CustomerRow,
  type Employment,
  type Person,
} from '../src/relations-showcase.js'

const evalCatch = <E, A>(expr: Expr.Expr<E, A>, env: E): A | Node.Refusal => {
  try {
    return Expr.eval(expr, env)
  } catch (err) {
    if (Node.isRefusal(err)) return err
    throw err
  }
}

const withPersonGraph = (person: Person): Person => {
  const companiesWithEmps: ReadonlyArray<Company> = sampleCompanies.map(company =>
    Relation.withRows(
      company,
      EmploymentsOfCompany,
      sampleEmployments.filter(e => e.companyId === company.id),
    ),
  )
  const empsWithCompany: ReadonlyArray<Employment> = sampleEmployments
    .filter(e => e.personId === person.id)
    .map(emp =>
      Relation.withRows(
        emp,
        CompanyOfEmployment,
        companiesWithEmps.filter(c => c.id === emp.companyId),
      ),
    )
  return Relation.withRows(person, EmploymentsOfPerson, empsWithCompany)
}

const withCustomerAccounts = (customer: CustomerRow): CustomerRow =>
  Relation.withRows(
    customer,
    AccountsOfCustomer,
    sampleAccounts.filter(a => a.customerId === customer.id),
  )

describe('W12 item 62(h) Relations Showcase', () => {
  it('distinguishes parallel edges (count = 2) from distinct employers (countDistinct = 1) and checks inverse involution', () => {
    const [ada, grace, linus] = samplePeople
    expect(ada).toBeDefined()
    expect(grace).toBeDefined()
    expect(linus).toBeDefined()

    expect(Relation.inverse(PersonOfEmployment)).toBe(EmploymentsOfPerson)
    expect(Relation.inverse(CompanyOfEmployment)).toBe(EmploymentsOfCompany)
    expect(Relation.inverse(CustomerOfAccount)).toBe(AccountsOfCustomer)

    // Ada has 2 Employment rows ("Engineer", "Tech Lead") at 1 distinct company (Acme)
    const adaWithRows = withPersonGraph(ada!)
    expect(Expr.eval(employmentCount, adaWithRows)).toBe(2)
    expect(Expr.eval(distinctEmployerCount, adaWithRows)).toBe(1)

    // Grace and Linus each have 1 employment at 1 distinct company
    expect(Expr.eval(employmentCount, withPersonGraph(grace!))).toBe(1)
    expect(Expr.eval(distinctEmployerCount, withPersonGraph(grace!))).toBe(1)
    expect(Expr.eval(employmentCount, withPersonGraph(linus!))).toBe(1)
    expect(Expr.eval(distinctEmployerCount, withPersonGraph(linus!))).toBe(1)

    // Correlated nested fold: Ada & Grace share Acme (coworkers); Linus is alone at Beta
    expect(Expr.eval(hasCoworker, adaWithRows)).toBe(true)
    expect(Expr.eval(hasCoworker, withPersonGraph(grace!))).toBe(true)
    expect(Expr.eval(hasCoworker, withPersonGraph(linus!))).toBe(false)
  })

  it('reads a unique edge property via Relation.the and refuses ambiguous when two edges match', () => {
    const [ada, grace] = samplePeople

    // Grace has a single edge -> returns her title
    expect(evalCatch(uniqueTitle, withPersonGraph(grace!))).toBe('Staff Engineer')

    // Ada has two edges ("Engineer" and "Tech Lead") -> Relation.the refuses with 'ambiguous'
    const adaAmbiguous = evalCatch(uniqueTitle, withPersonGraph(ada!))
    expect(Node.isRefusal(adaAmbiguous)).toBe(true)
    if (Node.isRefusal(adaAmbiguous)) {
      expect(adaAmbiguous.reason).toBe('ambiguous')
    }

    // Narrowing to active edges resolves Ada's unique active title ("Tech Lead")
    expect(evalCatch(uniqueActiveTitle, withPersonGraph(ada!))).toBe('Tech Lead')
  })

  it('evaluates both directions and model-held folds via Relation.inverse + Relation.over', () => {
    const [ada] = samplePeople
    const [adaEngineer, adaTechLead, graceStaff] = sampleEmployments

    const env = {
      person: ada!,
      employment: adaTechLead!,
      people: samplePeople,
      companies: sampleCompanies,
      employments: sampleEmployments,
    }

    // Model-held forward folds agree with slot-backed folds
    expect(Expr.eval(employmentCountOverList, env)).toBe(2)
    expect(Expr.eval(distinctEmployerCountOverList, env)).toBe(1)

    // Inverse direction: Employment -> Person and Employment -> Company over model-held lists
    expect(Expr.eval(personNameOfEmployment, env)).toBe('Ada')
    expect(Expr.eval(companyNameOfEmployment, env)).toBe('Acme')
    expect(Expr.eval(personNameOfEmployment, { ...env, employment: adaEngineer! })).toBe('Ada')
    expect(Expr.eval(personNameOfEmployment, { ...env, employment: graceStaff! })).toBe('Grace')
  })

  it('keeps the (Person, Company) pair counted in Kept.countDistinct and Kept.distinct until its last edge is removed', () => {
    const [adaEngineer, adaTechLead] = sampleEmployments

    // 1. Kept.countDistinct over Ada's employments: 2 edges to Acme -> 1 distinct employer
    let foldState = Kept.initFold(distinctEmployersFold, [
      [adaEngineer!.id, adaEngineer!],
      [adaTechLead!.id, adaTechLead!],
    ])
    expect(Kept.foldOutcome(foldState)).toEqual(Kept.keptValue(1))

    // Removing the first edge ("Engineer") keeps countDistinct at 1
    foldState = Kept.stepFold(foldState, [Kept.removedDelta(adaEngineer!.id, adaEngineer!, 0)])
    expect(Kept.foldOutcome(foldState)).toEqual(Kept.keptValue(1))

    // Removing the last edge ("Tech Lead") drops countDistinct to 0
    foldState = Kept.stepFold(foldState, [Kept.removedDelta(adaTechLead!.id, adaTechLead!, 0)])
    expect(Kept.foldOutcome(foldState)).toEqual(Kept.keptValue(0))

    // 2. Kept.distinct on (personId, companyId) pairs: stays present with 0 deltas until last edge goes
    const opState = Kept.initOperator(Employments, distinctEmploymentPairs, [
      [adaEngineer!.id, adaEngineer!],
      [adaTechLead!.id, adaTechLead!],
    ])
    const initialPairs = Kept.operatorEntries(opState)
    expect(initialPairs._tag).toBe('Value')
    if (initialPairs._tag === 'Value') {
      expect(initialPairs.value).toHaveLength(1)
      expect(initialPairs.value[0]?.[1]).toEqual({
        personId: personId('p-ada'),
        companyId: companyId('c-acme'),
      })
    }

    const afterFirstRemoval = Kept.stepOperator(opState, [
      Kept.removedDelta(adaEngineer!.id, adaEngineer!, 0),
    ])
    expect(afterFirstRemoval.deltas).toHaveLength(0)
    const pairsAfterFirst = Kept.operatorEntries(afterFirstRemoval.state)
    expect(pairsAfterFirst._tag).toBe('Value')
    if (pairsAfterFirst._tag === 'Value') {
      expect(pairsAfterFirst.value).toHaveLength(1)
    }

    const afterLastRemoval = Kept.stepOperator(afterFirstRemoval.state, [
      Kept.removedDelta(adaTechLead!.id, adaTechLead!, 0),
    ])
    expect(afterLastRemoval.deltas).toHaveLength(1)
    expect(afterLastRemoval.deltas[0]?._tag).toBe('Removed')
    expect(Kept.operatorEntries(afterLastRemoval.state)).toEqual(Kept.keptValue([]))
  })

  it('enforces guarded edge transitions and moves Bob across the atLeastThreeAccounts threshold on ReassignAccount', () => {
    const [alice, bob] = sampleCustomers

    // Named predicates over Customer & Account
    expect(Expr.eval(customerAccountCount, withCustomerAccounts(alice!))).toBe(2)
    expect(Expr.eval(customerHasOverdrawnAccount, withCustomerAccounts(alice!))).toBe(true)
    expect(Expr.eval(customerHasAtLeastThreeAccounts, withCustomerAccounts(alice!))).toBe(false)

    expect(Expr.eval(customerAccountCount, withCustomerAccounts(bob!))).toBe(2)
    expect(Expr.eval(customerHasOverdrawnAccount, withCustomerAccounts(bob!))).toBe(false)
    expect(Expr.eval(customerHasAtLeastThreeAccounts, withCustomerAccounts(bob!))).toBe(false)

    // Guarded Employment transition: cannot promote inactive edge ("Engineer"), can promote active edge ("Tech Lead")
    const rejectedPromo = Transition.step(PromoteEmployment, initialDirectoryState, {
      employmentId: employmentId('e-ada-1'),
      newTitle: 'Principal',
    })
    expect(Result.isFailure(rejectedPromo)).toBe(true)

    const acceptedPromo = Transition.step(PromoteEmployment, initialDirectoryState, {
      employmentId: employmentId('e-ada-2'),
      newTitle: 'Staff Tech Lead',
    })
    expect(Result.isSuccess(acceptedPromo)).toBe(true)
    if (Result.isSuccess(acceptedPromo)) {
      const updated = Keyed.get(acceptedPromo.success.state.employments, employmentId('e-ada-2'))
      expect(Option.map(updated, e => e.title)).toEqual(Option.some('Staff Tech Lead'))
    }

    // Guarded Account reassignment: acct-2 is Overdrawn (balance -25), so guard rejects transfer
    const rejectedOverdrawn = Transition.step(ReassignAccount, initialBankingState, {
      accountId: accountId('acct-2'),
      toCustomerId: customerId('cust-bob'),
    })
    expect(Result.isFailure(rejectedOverdrawn)).toBe(true)

    // Before reassignment: Bob does not meet atLeastThreeAccounts
    expect(
      Expr.eval(customerMeetsThreeAccountThreshold, {
        customer: bob!,
        accounts: initialBankingState.accounts,
      }),
    ).toBe(false)

    // Reassign healthy acct-1 from Alice to Bob -> Bob crosses the 3-account threshold
    const reassigned = Transition.step(ReassignAccount, initialBankingState, {
      accountId: accountId('acct-1'),
      toCustomerId: customerId('cust-bob'),
    })
    expect(Result.isSuccess(reassigned)).toBe(true)
    if (Result.isSuccess(reassigned)) {
      const nextAccounts = reassigned.success.state.accounts
      expect(
        Expr.eval(customerMeetsThreeAccountThreshold, {
          customer: bob!,
          accounts: nextAccounts,
        }),
      ).toBe(true)
      expect(
        Expr.eval(customerMeetsThreeAccountThreshold, {
          customer: alice!,
          accounts: nextAccounts,
        }),
      ).toBe(false)
    }

    // The same named predicate lowers cleanly to SQL
    const $row = Path.from(Schema.Struct({ row: Customer })).row
    const sqlWhere = Sql.toWhere(atLeastThreeAccounts($row), {
      dialect: 'postgres',
      table: 'customers',
      relations: [[AccountsOfCustomer, { table: 'accounts', foreignKey: 'customerId', key: 'id' }]],
    })
    expect(Result.isSuccess(sqlWhere)).toBe(true)
  })

  it('proves count >= 0 with Prove.whole and bounded counts with Prove.assume, reporting assumptions', async () => {
    const nonNegativeGoal = Ord.gte(Relation.count($customer, AccountsOfCustomer), 0)
    const maxThreeBound = Ord.lte(Relation.count($customer, AccountsOfCustomer), 3)
    const maxFiveGoal = Ord.lte(Relation.count($customer, AccountsOfCustomer), 5)

    // Without facts, slot may be absent or partial -> Unknown
    const withoutFacts = await Effect.runPromise(
      Prove.invariant(Customer, nonNegativeGoal, { timeoutMs: 10_000 }),
    )
    expect(Verdict.isUnknown(withoutFacts)).toBe(true)

    // With Prove.whole, count >= 0 proves True and records the whole-slot assumption
    const withWhole = await Effect.runPromise(
      Prove.invariant(Customer, nonNegativeGoal, {
        timeoutMs: 10_000,
        facts: [Prove.whole($customer, AccountsOfCustomer)],
      }),
    )
    expect(Verdict.isTrue(withWhole)).toBe(true)
    if (Verdict.isTrue(withWhole) && Option.isSome(withWhole.evidence)) {
      expect(withWhole.evidence.value.assumptions).toEqual([
        { kind: 'whole-slot', detail: 'whole($, Account.customer)' },
      ])
    }

    // Upper bound requires Prove.assume; without it, stays Unknown
    const withoutBound = await Effect.runPromise(
      Prove.invariant(Customer, maxFiveGoal, {
        timeoutMs: 10_000,
        facts: [Prove.whole($customer, AccountsOfCustomer)],
      }),
    )
    expect(Verdict.isUnknown(withoutBound)).toBe(true)

    // With Prove.whole + Prove.assume(count <= 3), count <= 5 proves True and reports both assumptions
    const withBound = await Effect.runPromise(
      Prove.invariant(Customer, maxFiveGoal, {
        timeoutMs: 10_000,
        facts: [
          Prove.whole($customer, AccountsOfCustomer),
          Prove.assume(maxThreeBound, 'declared', 'retail cap'),
        ],
      }),
    )
    expect(Verdict.isTrue(withBound)).toBe(true)
    if (Verdict.isTrue(withBound) && Option.isSome(withBound.evidence)) {
      expect(withBound.evidence.value.assumptions).toEqual([
        { kind: 'whole-slot', detail: 'whole($, Account.customer)' },
        { kind: 'declared', detail: `retail cap: ${Expr.show(maxThreeBound)}` },
      ])
    }
  }, 30_000)

  it('rejects wrong-end row types at compile time with zero casts', () => {
    // @ts-expect-error Person cannot be queried with AccountsOfCustomer (expects Customer)
    const _wrongEnd = () => Relation.count($person, AccountsOfCustomer)
    expect(typeof _wrongEnd).toBe('function')
    expect(typeof Overdrawn).toBe('function')
  })
})
