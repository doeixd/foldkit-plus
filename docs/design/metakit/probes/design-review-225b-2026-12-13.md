# Design review of part (b)'s first optimization · 2026-12-13

Reviewed: [the design](./design-225b-incremental-2026-12-13.md) of row 225 B's first optimization (the `Written` stage checks what a step changed), by Codex gpt-6.3-astra, against Effect 4.2.0 and the implementation in progress in the working tree. Probes in `packages/metakit/.r225b/` (`differential.ts`, `stage.ts`, `key-alias.ts`, `declarations.ts`, `forms.ts`, `speculation.ts`, `sweep.ts`, `trees.ts`), run with `npx tsx` from `packages/metakit`.

## Round 1, at `0bd624234`

**Verdict: five Highs. The certify-or-fallback architecture stands; its premises did not.** Codex's report, as it gave it:

| Finding | Reproduction | Required correction |
|---|---|---|
| **H1. Numeric properties escape `Fields`.** | `Schema.Record(Schema.Literal(0), Positive)` accepts `{0:1}`. Writing `{0:-1}` succeeds incrementally and fails the oracle. | Normalize numeric property names to JavaScript property keys and preserve every matching schema obligation. |
| **H2. Key projection can create duplicates.** | A row declaring both `"0"` and numeric `0` can decode stored keys `1` and `2` to the same key `0`. Both rows pass independently. The incremental insert succeeds. | Require a unique, identity-preserving declaration for each key field, including aliases. Otherwise use `Whole`. |
| **H3. A keyed table's index need not match its rows.** | `Keyed.fromTable(keyedStructured(...))` can produce a table indexed under a different interpretation. An insert then creates duplicate scalar keys. A frozen array with a custom iterator reproduces the same defect through `Keyed.make`. | Establish index coherence at construction and conversion. Require that guarantee before using `Rows`. |
| **H4. An `Option` annotation cannot prove identity.** | A synchronous declaration carrying the `Option` representation annotation maps `Some(1)` and `Some(2)` to `Some(0)`. The certifier accepts both rows together. | Require trusted parser identity or conservatively exclude such declarations from key projection. |
| **H5. Equal own keys and prototypes do not establish equal presence.** | A frozen proxy with no own keys reports an optional positive field as present with value `-1`. The incremental step succeeds and the oracle refuses. | Explicitly restrict the admitted value domain or establish the parser's presence and value observations. |

H1 also showed the memo taking the invalid state: a later transition accepted it by identity and refused a shallow copy of it.

Further findings (Mediums):
- **Speculative checks change what is thrown.** A candidate with an invalid first field and a throwing getter in a later filtered field is `Invalid` under the oracle and throws under the certifier. Checking the state before the step can throw during a repair that part (a) takes.
- **L0 needs stronger wording.** Wiping a frozen `Redacted` (`Redacted.wipeUnsafe`) changes the oracle's answer without changing the wrapper's identity. The obligation must cover state held outside the object and the life of cached verdicts.

Verification: 7,560 seeded differential comparisons gave 186 disagreements, all in the numeric-property group; 3,002 persistent-tree comparisons (moves, splits, removals, repeated relabelling) matched a full row scan.

### How each was answered (the design's round-1 revision)

- **H1, H2.** A struct's declared fields are keyed by the property key a value holds them at (a number name as its text). A struct where two declarations name one key is `Whole`, as is a row whose struct is. Probe: `differential.ts` `numeric` and `alias`, `key-alias.ts`, now unsure and refused.
- **H3.** Two parts. `keyedFromRows` reads rows by index, as `partsOf` places them (the custom iterator made the index disagree with the rows: a defect of `Keyed.make` itself, fixed). And a list is `Rows` only between two lists this module vouches for: made from rows here, or by a write from one (`keyedByRows`); a page's table read by `fromTable` is not, since a page may key it otherwise. A new row must also be held by the key `rowKey` reads of it. Probe: `differential.ts` `fromTable` and `iterator`, now refused.
- **H4.** "Parses to itself" admits scalars and unions of them only: no declaration, whatever its annotations. A key field holding an `Option` makes its list `Whole`. Probe: `declarations.ts`, now refused.
- **H5.** For each declared field the certifier reads what the parse reads (`name in`, its value) and what the walk reads (own or not), on both values, besides the own-key and data-property tests. A value whose answers to those reads change from one read to the next (a proxy whose traps are not functions of the target) is outside the oracle's domain (L0), as it is outside part (a)'s. Probe: `differential.ts` `proxy` and `stage.ts` `proxy`, now refused.
- **Speculation.** The check of `before` and the certifier run inside one guard: anything they throw makes the owner unsure, and part (a) answers. `stage.ts` `repair old getter` now succeeds as part (a) does.
- **L0.** Restated: nothing a checked value reaches changes after it is checked, including state held outside it (a `Redacted`'s hidden value, which `wipeUnsafe` clears).
