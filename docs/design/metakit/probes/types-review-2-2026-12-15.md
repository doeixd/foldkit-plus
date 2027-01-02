# Fresh confirming types review of public MetaKit types, 2026-12-15

Confirming **types** review owed in [reviews.md](../reviews.md) after the fixes to the two Highs (H1, H2) and Mediums (M1–M5) from the [2026-12-05 types review](./types-review-2026-12-05.md).

- **Commit reviewed:** `5380919c0`
- **Verdict:** **Approve** (0 High; 3 Medium — M4 Partial, M5 Partial, N1 New; 5 Low — L2 Partial, L3/L4/L5/L7 Open)
- **Tools run:**
  - `pnpm typecheck:fast packages/metakit` (`tsrs` `7.1.0-rc.1`): clean in 3.3 s.
  - `pnpm --filter @doeixd/metakit exec vitest run test/state-tree-budget.test.ts`: 2/2 passed (7.3 s).
  - Five fresh `.test-d.ts` area probes + unannotated diagnostic probe (`tsrs` `7.1.0-rc.1`), runtime H1 probe (`tsx`), and depth 1..10 scaling + hover probe (`typescript-6` checker API + single-file `tsc` 7 declaration emit). All temporary probe files were deleted before commit.

## Disposition of 2026-12-05 findings

| ID | Summary | Status | Evidence at `5380919c0` |
|---|---|---|---|
| **H1** | Extra keys & child keys in `to` unchecked at type & runtime | **Closed** | `StateEntry` (`machineMakeStateTypes.ts:179-214`) uses `Refused<R, Shape[N]>`. Extra keys (alone or beside valid fields, entering or staying) and child keys (alone or beside valid fields, entering or staying) all error on the exact offending property. Runtime `checkGiven` (`machineMakeStates.ts:212-227`) throws at definition time for `entered`, `changed`, and `choose` (6/6 runtime cases threw). |
| **H2** | Nested machine `.d.ts` grows ~10x/level; TS7056 from depth 5 | **Closed** | `StatesMachine<Shape, Specs>` + `ArmSpec` (`machineMakeStateShapeTypes.ts:190-254`) keeps `.d.ts` linear (~450–770 B/level): depth 5 is 2,473 B, depth 10 is 6,078 B (no TS7056), `statesCart.d.ts` is 3,634 B (was 35 kB). Held by `test/state-tree-budget.test.ts` (ceiling 6,800 B). |
| **M1** | Type-check instantiations grow quadratically with depth | **Closed** | Linear across depths 1..10 under `typescript-6`: ~2,140–2,390 instantiations/level (`depth 1`: 5,524; `depth 5`: 14,261; `depth 10`: 25,806; types: 2,792 → 7,186). Held by `state-tree-budget.test.ts` (per-level ceiling 2,520, total 28,200). |
| **M2** | Writing a child from parent not named as such | **Closed** | Error lands on the child property (alone or beside valid fields) and reads `Property ''Machine.make: a child is written only by its own transitions'' is missing...`. |
| **M3** | `Machine.each` over non-`Arr.keyed` Schema doesn't name `Arr.keyed` | **Closed** | Unified `each` signature (`machineEach.ts:411-414`) reports one error on the list argument: `Property ''Machine.each places a machine over a list declared with Arr.keyed'' is missing...`. |
| **M4** | `Keyed` methods take `unknown`; page table cannot read by key | **Partial** | **Closed for reads:** `@doeixd/metakit/lowered` exports typed `rowOf(table, key): Row \| null` (`loweredRows.ts:568-577`, refuses wrong key type); `@doeixd/metakit/keyed` exports typed `Keyed.get`, `Keyed.has`, `Keyed.indexOf`, `Keyed.keys`, `Keyed.toArray` (`keyedList.ts:470-515`, refuse wrong key types). **Still open for writes/methods:** `Keyed` class methods (`list.get`, `list.replace`, `list.append`, `list.remove`, `list.setAt`, `list.move`, `list.rebuild`) still take `unknown`, and there are no typed `Keyed.replace` / `Keyed.append` / `Keyed.remove` functions. |
| **M5** | Hover/errors print spec, `NoInfer`, and whole child machines | **Partial** | **Fixed in `Machine.states`:** `NoInfer` moved outside `StatesEnv<Shape>` (`machineMake.ts:104-107`); `StateRefs` errors and `Checkout.transitions.Pay` / `Cart.transitions.Pay` hover contain no `NoInfer` and replace whole child machines with `ChildValue<StateOf<...>>`. **Remaining:** `Machine.dispatch` / `Machine.update` (`machineRun.ts:117`) type `M extends WireMessageOf<NoInfer<Transitions>>`, so wrong-message diagnostics still print `WireMessageOf<NoInfer<{ readonly Add: ArmFrom<StateOf<...>> ... }>>`. |
| **L1** | Misspelled state in `to` gives three cascading errors | **Closed** | `EntryFor` (`machineMakeStateTypes.ts:222-232`) collapses bad targets to a single error on `state.Payng` (`Property 'Payng' does not exist on type 'StateRefs<...>'. Did you mean 'Paying'?`), with no cascading callback/`input` errors. |
| **L2** | Unsimplified intersections in hover | **Partial** | `KeyedInput` (`machineEachInput.ts:61-74`) flattens via `Flat<T>`, so `Cart.transitions.Add` input hovers as `{ readonly id: string }` (no `{} &`). Emitted records (`Machine.records(t).cases.<Tag>.Type`) still hover as `{ readonly _tag: "Reserved"; } & { readonly qty: number; }`. |
| **L3** | `Machine.messages(m).members` typed as whole-union codec | **Open** | `machineMessages.ts:50` types `members: ReadonlyArray<MessageCase<Transitions, keyof Transitions & string>>`. Because `MessageCase` is not distributive over `K`, `(typeof msgs.members)[number]` is still identical to `Schema.Codec<typeof msgs.Type, unknown, never, never>`. |
| **L4** | `Arr.byKey(list, key)` returns `Expr`, not a `Path` | **Open** | `Arr.byKey($.items, 'a').qty` is still a type error (`arrKeyed.ts:354-363`). |
| **L5** | `Policy.allow(policyA, policyB.rules.read, …)` compiles with same Schemas | **Open** | `Policy.Rules` (`policyMake.ts:102-112`) carries no policy brand; cross-policy rule with matching Schemas still compiles and is caught only at runtime by `ruleOf`. |
| **L6** | Non-scalar key error doesn't state rule; `/lowered` `keyed` unconstrained | **Closed** | `Arr.keyed(Item, each => each.meta)` errors on `each.meta` with `'Arr.keyed: use Key.by for a structured key'`; `keyed('meta', [{ meta: { x: 1 } }])` (`loweredRows.ts:541-565`) errors on `'meta'` with `'keyed: a key must be text, a number, a boolean or null'`. |
| **L7** | Separate row array widens literals before `keyed('id', rows)` | **Open** | Ordinary TypeScript behavior; inline `keyed('id', [{ id: 'a', status: 'open' }])` preserves literals while a separate `const rows = [...]` widens `'open'` to `string`. |

## Newly discovered findings

### Medium

**N1. `Machine.states` `choose` does not reject extra keys or child keys in `with` at the type level.**
`packages/metakit/src/machineMakeStateTypes.ts:244-289` (`StateChoiceWith`, `StateAlternative`, `StateOtherwise`).

- In `from(state.Open).choose(() => [{ when: true, to: state.Open, with: { note: 'x', nte: 'typo' } }])` and `from(state.Empty).choose(() => [{ when: true, to: state.Open, with: { note: 'x', tag: 'b', checkout: Checkout.states.Paying({ orderId: 'o1' }) } }])`, both `nte: 'typo'` and `checkout: ...` compile with zero type errors.
- Cause: `StateAlternatives` is a union over all target states `N`, and `StateChoiceWith` types `with` as `Partial<Given<...>>` / `Given<...>` without `Refused<R, Shape[N]>`; TypeScript skips excess property checking on object literals returned inside a callback against a union member.
- Severity is **Medium** (not High) because runtime `entered`/`changed` call `checkGiven` and throw at machine definition time (`[metakit] Machine.make: the transition into Open gives ...`), so no invalid state is silently produced.
- *Fix:* mirror `to`'s `Refused` check for `choose` (e.g. a per-alternative helper or mapped `never` keys on `ChildKeys<Shape[N]>` at minimum, and a generic `choose` return capture for unknown keys).

## Area verification summary

- **Area 1 (`Machine.states`, placement, `answers`):** Positive inference on `Cart`, `Checkout`, `optionalKey`, and `answers` (`Machine.messages` excludes answer arms; `Machine.answers` includes only them) is exact. H1/H2/M1/M2/M3/L1 all closed; N1 found in `choose`.
- **Area 2 (`Machine.messages`, `.cases`, `Machine.records`):** Exact per-arm case types, cast-free dispatch, `MessageServicesOf<Cart>` is `never`, `Machine.records` types each emitted case and refuses mismatched tags. L2 partial, L3 open.
- **Area 3 (Rule 26 readers):** `Machine.update`, `Machine.dispatch`, `Fn.run`, `Policy.allow`, and `Rows.evaluate` all infer without annotations and reject wrong argument types, unknown tags, string rule names, and bad row shapes. L5 open; M5 residual `NoInfer` in `Machine.dispatch`/`update`.
- **Area 4 (`Compile.Held<State>`, `keyed`, `rowOf`):** Cast-free page state with inline `keyed('id', rows)` and interpreter `Keyed` state; `rowOf(table, key)` returns `Row | null` and refuses wrong key types; `keyed` refuses non-scalar and unknown keys with clear messages (L6 closed).
- **Area 5 (`Arr.keyed`, `Keyed`, `KeyedArray`):** `Keyed.get`/`has`/`indexOf`/`keys`/`make`/`empty` are strictly typed and reject wrong key/row types; `Arr.byKey` enforces key type on paths. M4 partial (class mutation methods remain `unknown`), L4 open.

## Depth scaling & declaration size (`5380919c0`)

Measured with `typescript-6` (`getInstantiationCount`, `getTypeCount`) and root `tsc` 7 single-file declaration emit:

| Fixture | Types | Instantiations | Delta / level | Check ms | `.d.ts` size |
|---|---:|---:|---:|---:|---:|
| Depth 1 | 2,792 | 5,524 | — | 568 | 453 B |
| Depth 2 | 3,389 | 7,663 | +2,139 | 429 | 886 B |
| Depth 3 | 3,896 | 9,928 | +2,265 | 407 | 1,367 B |
| Depth 4 | 4,366 | 12,078 | +2,150 | 408 | 1,896 B |
| Depth 5 | 4,836 | 14,261 | +2,183 | 426 | 2,473 B |
| Depth 8 | 6,246 | 21,062 | +2,267 | 466 | 4,492 B |
| Depth 9 | 6,716 | 23,413 | +2,351 | 437 | 5,261 B |
| Depth 10 | 7,186 | 25,806 | +2,393 | 458 | 6,078 B |
| `test/support/statesCart.ts` | — | — | — | — | 3,634 B |
