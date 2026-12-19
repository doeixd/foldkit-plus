/**
 * Relations showcase (W12 item 62 part h):
 * - Typed two-ended `Relation.define` and `Relation.inverse`
 * - Named predicates (`Overdrawn`, `atLeastThreeAccounts`)
 * - Parallel edges (`Relation.count` vs `Relation.countDistinct`), unique reads (`Relation.the`),
 *   model-held folds (`Relation.over`), and correlated nested reads
 * - Incremental retraction (`Kept.countDistinct` and `Kept.distinct`)
 * - Guarded edge transitions (`PromoteEmployment`, `ReassignAccount`)
 * - Prover slot facts (`Prove.whole`, `Prove.assume`)
 */
import { Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import { Id } from '@doeixd/metakit/domain'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'

// --- Branded identifiers ---

export const PersonId = Id.make('Person')
export const CompanyId = Id.make('Company')
export const EmploymentId = Id.make('Employment')
export const CustomerId = Id.make('Customer')
export const AccountId = Id.make('Account')

// --- Row Schemas ---

export const Person = Schema.Struct({
  id: PersonId,
  name: Schema.String,
})
export type Person = typeof Person.Type

export const Company = Schema.Struct({
  id: CompanyId,
  name: Schema.String,
})
export type Company = typeof Company.Type

export const Employment = Schema.Struct({
  id: EmploymentId,
  personId: PersonId,
  companyId: CompanyId,
  title: Schema.String,
  active: Schema.Boolean,
})
export type Employment = typeof Employment.Type

export const Customer = Schema.Struct({
  id: CustomerId,
  name: Schema.String,
})
export type Customer = typeof Customer.Type

export const Account = Schema.Struct({
  id: AccountId,
  customerId: CustomerId,
  balance: Schema.Int,
})
export type Account = typeof Account.Type

// --- Typed two-ended relations and their inverses ---

export const EmploymentsOfPerson = Relation.define({
  name: 'Employment.person',
  from: Employment,
  by: e => e.personId,
  to: Person,
  key: p => p.id,
})

export const EmploymentsOfCompany = Relation.define({
  name: 'Employment.company',
  from: Employment,
  by: e => e.companyId,
  to: Company,
  key: c => c.id,
})

export const AccountsOfCustomer = Relation.define({
  name: 'Account.customer',
  from: Account,
  by: a => a.customerId,
  to: Customer,
  key: c => c.id,
})

export const PersonOfEmployment = Relation.inverse(EmploymentsOfPerson)
export const CompanyOfEmployment = Relation.inverse(EmploymentsOfCompany)
export const CustomerOfAccount = Relation.inverse(AccountsOfCustomer)

// --- Named predicates ---

export const Overdrawn = <E>(account: { readonly balance: Path.Expr<E, number> }) =>
  Ord.lt(account.balance, 0)

export const atLeastThreeAccounts = <E, EL = unknown>(
  customer: Path.Expr<E, Customer>,
  accounts: Relation.RelationSource<Customer, Account, EL> = AccountsOfCustomer,
) => Ord.gte(Relation.count(customer, accounts), 3)

// --- Query expressions ---

export const $person = Path.from(Person)
export const $customer = Path.from(Customer)

export const employmentCount = Relation.count($person, EmploymentsOfPerson)
export const distinctEmployerCount = Relation.countDistinct(
  $person,
  EmploymentsOfPerson,
  e => e.companyId,
)
export const uniqueTitle = Relation.the($person, EmploymentsOfPerson, e => e.title)
export const uniqueActiveTitle = Relation.the(
  $person,
  EmploymentsOfPerson,
  e => e.title,
  e => e.active,
)

export const hasCoworker = Relation.any($person, EmploymentsOfPerson, e1 =>
  Relation.any(e1, CompanyOfEmployment, c =>
    Relation.any(c, EmploymentsOfCompany, e2 => Bool.not(Eq.is(e2.personId, $person.id))),
  ),
)

export const customerAccountCount = Relation.count($customer, AccountsOfCustomer)
export const customerHasAtLeastThreeAccounts = atLeastThreeAccounts($customer)
export const customerHasOverdrawnAccount = Relation.any($customer, AccountsOfCustomer, Overdrawn)

// --- Model-held graph schemas and expressions (Relation.over) ---

export const DirectoryQueryEnv = Schema.Struct({
  person: Person,
  employment: Employment,
  people: Schema.Array(Person),
  companies: Schema.Array(Company),
  employments: Schema.Array(Employment),
})

const $dir = Path.from(DirectoryQueryEnv)

export const employmentsOverList = Relation.over(EmploymentsOfPerson, $dir.employments)
export const personOfEmploymentOverList = Relation.over(PersonOfEmployment, $dir.people)
export const companyOfEmploymentOverList = Relation.over(CompanyOfEmployment, $dir.companies)

export const employmentCountOverList = Relation.count($dir.person, employmentsOverList)
export const distinctEmployerCountOverList = Relation.countDistinct(
  $dir.person,
  employmentsOverList,
  e => e.companyId,
)
export const personNameOfEmployment = Relation.the(
  $dir.employment,
  personOfEmploymentOverList,
  p => p.name,
)
export const companyNameOfEmployment = Relation.the(
  $dir.employment,
  companyOfEmploymentOverList,
  c => c.name,
)

// --- Kept incremental specifications ---

export const distinctEmployersFold = Kept.countDistinct(Employment, e => e.companyId)

export const EmploymentPair = Schema.Struct({
  personId: PersonId,
  companyId: CompanyId,
})
export type EmploymentPair = typeof EmploymentPair.Type

export const distinctEmploymentPairs = Kept.distinct(Employment, e =>
  Rec.make(EmploymentPair, { personId: e.personId, companyId: e.companyId }),
)

// --- State machines & guarded edge transitions ---

export const People = Arr.keyed(Person, p => p.id)
export const Companies = Arr.keyed(Company, c => c.id)
export const Employments = Arr.keyed(Employment, e => e.id)

export const DirectoryState = Schema.Struct({
  people: People,
  companies: Companies,
  employments: Employments,
})
export type DirectoryState = typeof DirectoryState.Type

export const PromoteEmployment = Transition.make({
  state: DirectoryState,
  input: Schema.Struct({
    employmentId: EmploymentId,
    newTitle: Schema.String,
  }),
  when: ({ state, input }) =>
    Arr.any(state.employments, e => Bool.and(Eq.is(e.id, input.employmentId), e.active)),
  apply: ({ state, input }) => [
    Transition.patch(state.employments, input.employmentId, () => ({ title: input.newTitle })),
  ],
})

export const DirectoryMachine = Machine.make({
  state: DirectoryState,
  transitions: { PromoteEmployment },
})

export const Customers = Arr.keyed(Customer, c => c.id)
export const Accounts = Arr.keyed(Account, a => a.id)

export const BankingState = Schema.Struct({
  customers: Customers,
  accounts: Accounts,
})
export type BankingState = typeof BankingState.Type

/**
 * Reassign a non-overdrawn account to a different existing customer.
 * Guarded by `Overdrawn` so delinquent accounts cannot be transferred.
 */
export const ReassignAccount = Transition.make({
  state: BankingState,
  input: Schema.Struct({
    accountId: AccountId,
    toCustomerId: CustomerId,
  }),
  when: ({ state, input }) =>
    Bool.and(
      Arr.any(state.customers, c => Eq.is(c.id, input.toCustomerId)),
      Arr.any(state.accounts, a =>
        Expr.all(
          Eq.is(a.id, input.accountId),
          Bool.not(Overdrawn(a)),
          Eq.isNot(a.customerId, input.toCustomerId),
        ),
      ),
    ),
  apply: ({ state, input }) => [
    Transition.patch(state.accounts, input.accountId, () => ({ customerId: input.toCustomerId })),
  ],
})

export const BankingMachine = Machine.make({
  state: BankingState,
  transitions: { ReassignAccount },
})

export const BankingCustomerQueryEnv = Schema.Struct({
  customer: Customer,
  accounts: Accounts,
})
const $bank = Path.from(BankingCustomerQueryEnv)

export const accountsOverModel = Relation.over(AccountsOfCustomer, $bank.accounts)
export const customerMeetsThreeAccountThreshold = atLeastThreeAccounts(
  $bank.customer,
  accountsOverModel,
)

// --- Fixture data ---

export const personId = (raw: string) => Id.value(PersonId, raw)
export const companyId = (raw: string) => Id.value(CompanyId, raw)
export const employmentId = (raw: string) => Id.value(EmploymentId, raw)
export const customerId = (raw: string) => Id.value(CustomerId, raw)
export const accountId = (raw: string) => Id.value(AccountId, raw)

export const samplePeople: ReadonlyArray<Person> = [
  { id: personId('p-ada'), name: 'Ada' },
  { id: personId('p-grace'), name: 'Grace' },
  { id: personId('p-linus'), name: 'Linus' },
]

export const sampleCompanies: ReadonlyArray<Company> = [
  { id: companyId('c-acme'), name: 'Acme' },
  { id: companyId('c-beta'), name: 'Beta' },
]

/**
 * Ada holds two Employment edges at Acme with different titles ("Engineer" inactive,
 * "Tech Lead" active); Grace holds one active edge at Acme; Linus holds one active edge at Beta.
 */
export const sampleEmployments: ReadonlyArray<Employment> = [
  {
    id: employmentId('e-ada-1'),
    personId: personId('p-ada'),
    companyId: companyId('c-acme'),
    title: 'Engineer',
    active: false,
  },
  {
    id: employmentId('e-ada-2'),
    personId: personId('p-ada'),
    companyId: companyId('c-acme'),
    title: 'Tech Lead',
    active: true,
  },
  {
    id: employmentId('e-grace-1'),
    personId: personId('p-grace'),
    companyId: companyId('c-acme'),
    title: 'Staff Engineer',
    active: true,
  },
  {
    id: employmentId('e-linus-1'),
    personId: personId('p-linus'),
    companyId: companyId('c-beta'),
    title: 'Maintainer',
    active: true,
  },
]

export const initialDirectoryState: DirectoryState = {
  people: Keyed.make(People, samplePeople),
  companies: Keyed.make(Companies, sampleCompanies),
  employments: Keyed.make(Employments, sampleEmployments),
}

export const sampleCustomers: ReadonlyArray<Customer> = [
  { id: customerId('cust-alice'), name: 'Alice' },
  { id: customerId('cust-bob'), name: 'Bob' },
]

export const sampleAccounts: ReadonlyArray<Account> = [
  { id: accountId('acct-1'), customerId: customerId('cust-alice'), balance: 500 },
  { id: accountId('acct-2'), customerId: customerId('cust-alice'), balance: -25 },
  { id: accountId('acct-3'), customerId: customerId('cust-bob'), balance: 100 },
  { id: accountId('acct-4'), customerId: customerId('cust-bob'), balance: 250 },
]

export const initialBankingState: BankingState = {
  customers: Keyed.make(Customers, sampleCustomers),
  accounts: Keyed.make(Accounts, sampleAccounts),
}
