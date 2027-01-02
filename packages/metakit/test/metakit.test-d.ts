import { Effect, Schema } from 'effect'
import { Eq, Expr, Num, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int,
  reserved: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
})
type Account = typeof Account.Type

const Principal = Schema.Struct({
  userId: Schema.String,
  role: Schema.Literals(['owner', 'admin', 'guest']),
})
type Principal = typeof Principal.Type

// 1. Path<Env, A> is a subtype of Expr<Env, A>
const balancePath: Path.Path<Account, number> = Path.field<Account, 'balance'>('balance')
const balanceExpr: Expr.Expr<Account, number> = balancePath
void balanceExpr

// 2. Env contravariance: an Expr over { row } widens into { row, principal }
const rowOnly: Expr.Expr<{ readonly row: Account }, boolean> = Expr.in(
  { row: Account },
  ({ row }) => Num.gte(row.balance, 0),
)
const wider: Expr.Expr<{ readonly row: Account; readonly principal: Principal }, boolean> = rowOnly
void wider

// 3. Authority != validity by scope: Account invariant cannot reference principal
Account.pipe(
  Expr.refine($ =>
    // @ts-expect-error principal is not in Account's Env
    Eq.is($.principal, 'admin'),
  ),
)

// 4. Transition.set strictly requires a Path, not an arbitrary computed Expr
Transition.make({
  state: Account,
  input: Schema.Struct({ amount: Schema.Int }),
  apply: ({ state, input }) => [
    // @ts-expect-error computed Expr is not a Path
    Transition.set(Num.sub(state.balance, input.amount), 0),
  ],
})

// 5. Eq.is and Eq.oneOf constrain right-hand literals by the left-hand type (no widening!)
Expr.in({ row: Account }, ({ row }) =>
  Expr.all(
    Eq.is(row.status, 'open'),
    // @ts-expect-error 'typo' is not assignable to 'open' | 'frozen'
    Eq.is(row.status, 'typo'),
    // @ts-expect-error 'typo' is not assignable to 'open' | 'frozen'
    Eq.oneOf(row.status, ['open', 'typo']),
  ),
)

// 6. Heterogeneous Env intersection in Expr.all without annotations
const principalOnly = Expr.in({ principal: Principal }, ({ principal }) =>
  Eq.is(principal.role, 'admin'),
)
const combined: Expr.Expr<{ readonly row: Account } & { readonly principal: Principal }, boolean> =
  Expr.all(rowOnly, principalOnly)
void combined

// 7. Exact literal-union return type from Expr.match (not widened to string)
const statusLabel: Expr.Expr<{ readonly row: Account }, 'Active' | 'Locked'> = Expr.in(
  { row: Account },
  ({ row }) =>
    Expr.match(row.status, {
      open: 'Active',
      frozen: 'Locked',
    }),
)
void statusLabel

// 8. Path.of<Interface>() works on TypeScript interfaces with zero repeated keys
interface AppModel {
  readonly account: Account
  readonly theme: 'light' | 'dark'
}
const appBalance: Path.Path<AppModel, number> = Path.of<AppModel>().account.balance
const appTheme: Path.Path<AppModel, 'light' | 'dark'> = Path.of<AppModel>().theme
void appBalance
void appTheme

// 9. Prove.machine's `pin` and `allowUnknown` take the Machine's arms
const Deposit = Transition.make({
  state: Account,
  input: Schema.Struct({ amount: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.add(state.balance, input.amount)),
  ],
})
const AccountMachine = Machine.make({ state: Account, transitions: { Deposit } })

void Prove.machine(AccountMachine, {
  pin: [AccountMachine.transitions.Deposit],
  allowUnknown: [[AccountMachine.transitions.Deposit, 'demo']],
})

void Prove.machine(AccountMachine, {
  // @ts-expect-error a tag is not an arm
  pin: ['Deposit'],
})

void Prove.machine(AccountMachine, {
  // @ts-expect-error a Transition no machine named is not an arm
  pin: [Deposit],
})

void Prove.machine(AccountMachine, {
  // @ts-expect-error 'Typo' is not a transition of AccountMachine
  allowUnknown: [[AccountMachine.transitions.Typo, 'unknown transition']],
})

// 10. Prove.machine preserves exact literal transition tag union on report.entries
const reportEffect = Prove.machine(AccountMachine, { pin: [AccountMachine.transitions.Deposit] })
void Effect.map(reportEffect, report =>
  report.entries.map(e => {
    const okTag: 'Deposit' = e.tag
    // @ts-expect-error 'Typo' is not comparable to 'Deposit'
    const badCheck = e.tag === 'Typo'
    return [okTag, badCheck] as const
  }),
)

// 11. Graph.pruneStatic preserves Env even when mixed with Expr.lit and types liveBindings as Expr (not Path)
const $acct = Path.from(Account)
const pruned = Graph.pruneStatic(
  {
    constant: Expr.lit(1),
    balance: $acct.balance,
  },
  {
    status: 'open',
  },
)
// @ts-expect-error residualized liveBindings are Expr, not Path (no .segments)
void pruned.liveBindings.balance?.segments

Graph.pruneStatic(
  {
    constant: Expr.lit(1),
    balance: $acct.balance,
  },
  {
    // @ts-expect-error 'typo' is not a field on Account (Expr.lit must not collapse Env to unknown)
    typo: 123,
  },
)

// 12. Transition.set takes its type from the target: a wider value is refused
Transition.make({
  state: Account,
  input: Schema.Struct({ text: Schema.String, maybe: Schema.NullOr(Schema.Int) }),
  apply: ({ state, input }) => [
    // @ts-expect-error a string is wider than the status enumeration
    Transition.set(state.status, input.text),
    // @ts-expect-error null is not a balance
    Transition.set(state.balance, null),
    // @ts-expect-error a nullable number is wider than a balance
    Transition.set(state.reserved, input.maybe),
  ],
})

// 13. Expr.match refuses a key that is not a case
Expr.in({ row: Account }, ({ row }) =>
  // @ts-expect-error 'typo' is not a status
  Expr.match(row.status, { open: 1, frozen: 2, typo: 3 }),
)

// 14. Declared segments are a field. The path's own segments require its reader.
const Shadow = Schema.Struct({ segments: Schema.Int })
const shadowed: Path.Path<typeof Shadow.Type, number> = Path.from(Shadow).segments
// @ts-expect-error the field is a term, not a list of path components
const ownSegments: ReadonlyArray<string> = Path.from(Shadow).segments
void ownSegments
Path.segmentsOf(shadowed)

// 15. An operator takes a nullable operand, and its result then may be null
const Nullable = Schema.Struct({ n: Schema.NullOr(Schema.Int), m: Schema.Int })
const $nullable = Path.from(Nullable)
const maybePositive: Expr.Expr<typeof Nullable.Type, boolean | null> = Num.gt($nullable.n, 0)
void maybePositive
const surelyPositive: Expr.Expr<typeof Nullable.Type, boolean> = Num.gt($nullable.m, 0)
void surelyPositive
// @ts-expect-error a comparison over a nullable operand may be null
const notSure: Expr.Expr<typeof Nullable.Type, boolean> = Num.gt($nullable.n, 0)
void notSure
