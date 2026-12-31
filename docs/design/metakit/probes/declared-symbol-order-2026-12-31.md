# Declared symbol fields in a set, 2026-12-31

Evidence for [W12 item 78](../workstreams/W12/item-78.md) and [W0 step 3 G](../workstreams/W0.md#step-3-g-exit-list-2026-12-30). No decision. [Semantics §1](../../../../packages/metakit/docs/semantics.md) says symbol keys compare by identity and follow text fields. It does not say which of two symbol fields has priority.

## Reproduction

At `4c496dc7c`, Node 26.5.0, run from the repository root in PowerShell. Each cell below covers both insertion orders of the set. The probe also reverses the two properties on both records together. `12` means the member holding 1 at symbol `a` and 2 at symbol `b`. The table gives the first member. Every successful result contained both members exactly once.

| Descriptions of a, b | Evaluation, fixed and indexed | Specification, fixed | Specification, indexed a first | Specification, indexed b first |
| --- | --- | --- | --- | --- |
| slot, slot | unsupported at path | 12 | 12 | 21 |
| z, a | 21 | 12 | 12 | 21 |
| a, z | 12 | 12 | 12 | 21 |

All 24 environments passed `Schema.is`. The two readers disagreed 16 times. Reversing set insertion alone changed neither answer. Reversing property insertion changed the indexed specification answer. The fixed declaration order never changed. Changing descriptions creates fresh symbols but preserves the correspondence of every field and value.

```powershell
Push-Location packages/metakit
$probe = @'
import { Result, Schema } from 'effect'
import { Expr, Path, Sets } from './src/index.ts'
import { evaluate } from './test/spec/evaluate.ts'
import { NotSpecified } from './test/spec/values.ts'

for (const [x, y] of [['slot', 'slot'], ['z', 'a'], ['a', 'z']]) {
  const a = Symbol(x)
  const b = Symbol(y)
  for (const [kind, member] of [
    ['fixed', Schema.Struct({ [a]: Schema.Int, [b]: Schema.Int })],
    ['index', Schema.Record(Schema.Symbol, Schema.Int)],
  ]) {
    const schema = Schema.Struct({ xs: Sets.of(member) })
    const { xs } = Path.forSchema(schema)
    for (const reverseKeys of [false, true]) {
      const row = (i, j) => reverseKeys ? { [b]: j, [a]: i } : { [a]: i, [b]: j }
      const members = [row(1, 2), row(2, 1)]
      for (const reverseSet of [false, true]) {
        const env = { xs: new Set(reverseSet ? members.toReversed() : members) }
        if (!Schema.is(schema)(env)) throw new Error('invalid input')
        const show = run => {
          try {
            const r = run()
            return Result.isFailure(r) ? [r.failure.reason, r.failure.at].join('@')
              : r.success.map(v => String(v[a]) + String(v[b])).join(',')
          } catch (e) {
            if (e instanceof NotSpecified) return 'unspecified'
            throw e
          }
        }
        console.log(x, y, kind, reverseKeys, reverseSet,
          show(() => Expr.evalResult(xs, env)), show(() => evaluate(xs.node, schema, env)))
      }
    }
  }
}
'@
try { node --import tsx --input-type=module -e $probe } finally { Pop-Location }
```

## Where the readers diverge

Paths below are relative to `packages/metakit`.

- Evaluation collects the symbols declared on a read in `src/logicalWalk.ts:270–284` and sorts them by the code points of their string forms. Its `setOf` passes that table to `orderFields` in `src/nodeOrder.ts:198–230`. Different descriptions can decide priority. Within one description group the comparison looks up the identical symbol in the other record and rejects conflicting directions. That signals `apart` to `setOf`, which refuses the path.
- The independent reader in `test/spec/held.ts` constructs the property list from the selected struct's signatures followed by indexed keys from the value. `test/spec/setOrder.ts` builds a Map in that order and compares the first differing value when the key sequences align. The two members in this probe always align with each other. The indexed case exposes why alignment within a single input does not establish canonical order across inputs.
- Equality in `src/valueEquality.ts` uses the identities of the detached comparison keys. It needs no precedence between symbols. The duplicate check in `canonicalizeSet` also checks `sameSymbols` for conflicting attachments. A relation slot remains an attachment even when a record declares other symbols.

## Recommendation for review

Use the same rule for fixed and indexed fields. After equal text fields, compare the same symbol identities pointwise. Equal values contribute no direction. Accept a strict direction only if every nonzero comparison agrees. Different identity sets or conflicting directions give no canonical order. Thus all rows of this probe would have the same outcome. This preserves the equal-description safeguard and removes the influence of descriptions. It would change previously successful paths with opposing directions under different descriptions. Declaration order alone would give two different lists for equivalent sets read through two reordered struct declarations and supplies no order for an index.

Keep the existing symbol references from `placeParts.ts` and `placeGuide.ts` through the single `OwnShape.fields.declared` table. Drop the description sort. Compare only the projected, detached fields, never untrusted getters, new observations of proxies, undeclared symbols or string encodings of symbols. Keep the order rule in `nodeOrder.ts` for every runtime consumer. Use the independent Map in the specification to check it, without importing the kernel. There is no new wire value or page implementation. The existing page restriction on declared symbols and host rejection of symbol keys remain.

Do not hand a partial order to sort as if incomparability meant equality. Reject a conflicting declared order at the path, preserving the existing refusal for the first row. A candidate implementation can sort with immediate refusal on an incomparable comparison, then check adjacent pairs using the same comparator. For a transitive partial order, a chain of comparable neighbors proves comparability of every pair. Verify that premise recursively for nested records and lists before relying on it. Reuse the adjacent duplicate pass and preserve its first-representative and attachment checks. This removes per-record symbol sorting and needs linear work in the symbol count per comparison with identity lookups. No bundle or timing claim was measured.

Test both readers on the permutations above, then add differing key sets, a tie followed by one decisive field, reordered declarations, nested symbols, three members with opposing directions, and identical projections with different relation rows. Keep index deduplication by identity and test that a text field deciding first still wins.
