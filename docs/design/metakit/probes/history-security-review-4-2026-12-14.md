# Fourth security review of the history design (W12 item 63), 2026-12-14

Subject: `docs/design/metakit-history-DESIGN.md` at `32ffd2530`, the design cut to the application's own trust domain. Checked: whether the stage 1 API alone lets an application replay or adopt bytes it did not write; whether redaction holds in every byte of a history, a `Verification`, a `Witness` and a log line; whether stage 1 still leans on §11. No code exists; claims about today's code were checked at `32ffd2530`.

**Verdict: 1 High, 4 Medium, 4 Low.** The cut removed every earlier High's boundary. One hole remains in the type that the cut rests on: the history Schema itself is a decoder that makes an installable `History<M>`.

## High

### H1. `History.schema(machine)` decodes bytes straight into an installable `History<M>`

§3 promises "no store, file reader or decoder makes one" and law 7 tests only that `History.Decoded` is refused by `replay`. But `History.schema(machine)` is a public Effect Schema (§2; law 8 even has callers run `Schema.toCodecJson(History.schema(M))`), and §2 sketches its Type side as the plain interfaces `Recorded<M> | Authored<M> | …`. So, with no cast:

```ts
const h = Schema.decodeUnknownSync(Schema.toCodecJson(History.schema(Bank)))(bytesFromAnywhere)
History.replay(h) // folds the file's writes onto the file's start; no guard runs
```

The same holds for an object literal of the right shape, since the sketched interfaces carry no brand, and for `Decoded<M>` itself if it is defined as `History<M>` plus a brand (then it is assignable where `History<M>` is asked, and law 7 fails). Result: a state installed without its checks, through the stage 1 API.

**Fix.** `History<M>` carries a private nominal brand (a module-private `unique symbol`) that only `author`, `record`, the walk, `witness`, `adopt` and `cut` set. The Type side of `History.schema(machine)` is `History.Decoded<M>`, so every decode route (the module's, a caller's own `Schema.decode*`) ends at `Decoded`; `Decoded` lacks the brand. Law 7 adds type tests: the result of `Schema.decodeUnknownSync(Schema.toCodecJson(History.schema(M)))`, an object literal, and a `History.Verified<M>` are each a compile error at `replay`, `cut` and `adopt`. `History.Verified<M>` exposes no `History<M>` (it holds the `Decoded` and the hash).

## Medium

### M1. `replay` of an `Authored` history launders any data into an installed state

`replay` takes an `Authored` whose every expectation is `Exact` (§5). An `Authored` is by definition written without running the rule, and `History.author(...).send(arm, input, Expect.exact(outcome))` accepts any outcome value. A three-line loop over a `Decoded`'s entries (or a request body decoded with the outcome Schema) builds an all-`Exact` `Authored` and `replay` installs its writes, no guard run. The brand of H1 does not stop this, because `author` sets it. A `Witness` replays too, and its admitted last entry reaches a state that by construction breaks a predicate or an `ensures`.

**Fix.** `replay` and `cut` take `Recorded` and `Generated` only (the origins whose outcomes came from running the rule in this process). Nothing in stage 1 needs to replay an `Authored` or a `Witness`: item 14's resume law cuts recorded histories, and `verify` covers the rest.

### M2. Redacted map keys: §2.3 and §2.6 contradict, and either reading breaks

§2.3 says a `ReadonlyMap` whose key is or holds a `Redacted` writes that key as the marker. §2.6 refuses, when the Schema is built, a redacted node with no absence around it, naming `Array(Redacted)` and `ReadonlySet(Redacted)`; a map key is the same case. Law 8 generates both "`ReadonlyMap` key" and "`ReadonlySet` member", so it cannot be written as stated. If map keys are allowed, two keys differing only in a redacted part encode identically: the map has duplicate wire keys, the marker "decodes as absence" where a key cannot be absent, places `[m, Key(marker)]` name several entries at once, and rows 184/192's taint "at the concrete instance" cannot be computed. No secret leaks, but `verify` can fold a skipped entry's write into the wrong entry and report `Partial` over a corrupted state.

**Fix.** Refuse a redacted node anywhere inside a map key or set member when `History.schema` is built, naming the place; delete §2.3's sentence; law 8 tests the refusal for those positions.

### M3. The place rule covers the wire, not the values a log line prints

The place stop (§2.3) is a property of the wire converter. Every in-memory value still carries the key in clear: the `Why` that `Machine.dispatch` and `History.record`'s step result return (the appendix's probe: `JSON.stringify` writes `sk_live_AAAA`), a non-reference runner's or host's refusal before conversion, `replay`'s typed failure "for a write that does not fit", `Unrecordable` "naming the place". These are what an application logs (`Effect.logError`, `Cause.pretty`, `JSON.stringify`). "The fix for the place leak in today's checker" is listed as owed (§10) but not specified, and law 8 and the done-when check encoded bytes only.

**Fix.** Specify the checker fix as the same rule at the source: the decoded-form walk stops a place at its first redacted ancestor (`wholeCheck.ts:348-352`), so every `Why` holds the stopped place. Every typed failure the module defines holds stopped places. A host's or runner's answer is re-stopped by the converter, never trusted. Law 8 adds `JSON.stringify` and `Cause.pretty` of a refusal `Why`, `Unrecordable`, a `replay` failure and `RunFailed`, over the same generated Schemas.

### M4. Stage 1's trust boundary is a convention the API cannot see

`History.decode` takes any JSON, stage 1 has no size, depth or count limits (all moved to §11), and §11's "a `verify` budget that cannot be unlimited" implies stage 1's can be. Stage 1 also stores where an attacker may write without the application noticing: item 46's journal in a table users fill, item 50's devtool reading the page's own storage. An application that verifies those bytes in CI or a devtool runs unbounded work, and `Sql.runner` seeds attacker-chosen start values into a Postgres scratch database made with admin credentials. Nothing is installed (with H1 and M1 fixed), so this is availability and blast radius, not integrity.

**Fix.** Keep in stage 1 the cheap parts that cost no design: byte length and nesting depth before parsing, and a `verify` budget that is required and finite. State that `Sql.runner` seeds by bound parameters only. Say in §3 that a store any other party can write is outside the trust domain even when the application wrote the original bytes.

## Low

- **L1. Evidence and published hashes.** §5 says "evidence follows a pass", yet an evidence key takes any in-process `History<M>`, including an unverified `Recorded` full of personal data, whose hash then enters `metakit/evidence@2`. §4's escape for a published hash ("keyed, an HMAC under a project key") names an API that stage 1 does not have. Take only `History.Verified<M>` or an `Authored`, and say that stage 1 publishes no hash of a `Recorded` history.
- **L2. Prose inside `Verification`.** `Unsupported.refusal: LowerUnsupportedError` stores the error whole; if it carries a message or a literal, that is prose in a CI report (§2.3 forbids it). Store its tag and arm.
- **L3. The copied-secret rule.** "Must target a redacted place" refuses the safe `state.profile := { name: input.name, token: input.token }` where `profile.token` is redacted; say "flows only into redacted places". A guard or written value that reads a secret still reveals a bit through `Guard.answer` or an `Evaluation` reason (for example `non-finite` on a division by it); that is inherent in admitted versus refused, and §2.3 should say so. A `Witness` whose refuting step reads a redacted place is tainted on `verify` and cannot be reported as standing; the done-when's witness cases should avoid redacted state or say so.
- **L4. `History.fromHost`.** A host receives every plain field of a history. Say that a host is inside the trust domain; one outside it is `History.export`, §11.

## What holds

- **A `Rejected` entry stores no place**, and an unknown tag stores nothing beyond the reason (§2.2).
- **A refusal's `reason` is a closed enum** (`nodeOps.ts:90-93`), so `GuardRefused` and `Evaluation` store no value.
- **Write targets are static field paths.** Keys reach a write only through its value expression (`footprint.ts:194-227`: a `patch` with `where`, `arr.with`'s index). So a write whose key comes from a redacted input reads that input, and the copied-secret check refuses it.
- **Taint from markers in `start`** and **evidence only through `History.passed`** hold.
- **§11 is not referenced from stage 1's laws, done-when or decision items 1 to 10.** Two loose ends: §4's keyed hash (L1), and §2.4's "item 22's policy machines are marked", which no item defines.

## Proposed changes to the decision row

- Item 5: `History<M>` carries a private brand set only by the in-process constructors; the Type side of `History.schema` is `History.Decoded<M>`; law 7's type tests cover a caller's own decode, an object literal and `Verified` (H1).
- Item 7: `replay` and `cut` take `Recorded` and `Generated` only (M1); the `verify` budget is required and finite (M4).
- Item 4: a redacted node in a map key or set member is refused when the Schema is built (M2).
- Item 2: places stop at the first redacted ancestor in the checker's own `Why` and every typed failure, not only on the wire; law 8 covers log renderings (M3).
- Decoding checks byte length and depth in stage 1 (M4). An evidence key takes `History.Verified<M>` or an `Authored` (L1).
