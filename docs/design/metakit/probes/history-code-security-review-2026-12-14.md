# Code Security Review: W12 Item 63 `History` (`packages/metakit/src/history*.ts`)

**Date:** 2026-12-14
**Scope:** Row 253 (`docs/design/metakit/decisions/253.md`), `docs/design/metakit-history-DESIGN.md`, all 13 `packages/metakit/src/history*.ts` modules, and `packages/metakit/test/history.test.ts`.
**Probe scripts:** `probe-redaction.ts`, `probe-trust-boundary.ts`, and `probe-extra.ts` (executed via `npx tsx`).

## Verdict: **Fix before shipping**

The implementation establishes a solid structural foundation (private symbol brands, AST-level redaction codecs, pre-parse `maxBytes`/`maxDepth` checks, core-ops-only expression decoding, and `wholeCheck` in-memory place stopping). However, live probes uncovered **7 High**, **5 Medium**, and **3 Low** security findings—including a full `Made` brand bypass via prototype inheritance, three independent bypasses of redaction/secret-flow enforcement (`Rec.make`, shared AST `seen` sets, and registered `SymbolField` places), prototype pollution in `unescapeWireValue`, live `Redacted` leakage into `fromHost`, and `verify` budget bypasses. All High findings (and M1–M4) must be fixed before shipping.

---

## High Findings

### H1. Prototype-chain forgery bypasses the `Made` brand in `replay`, `cut`, and `adopt`
- **Where:** `packages/metakit/src/historyTypes.ts:255-258`
- **Issue:** `isBrandedHistory` checks `(value as Readonly<Record<symbol, unknown>>)[MADE_SYMBOL] === true` via ordinary property lookup rather than `Object.hasOwn(value, MADE_SYMBOL)`.
- **Exploit (Probe T1):** Holding any benign branded history `anyBranded = History.author(Bank, { a: 0, b: 0 }).done()`, an attacker wraps an untrusted `Decoded<M>` with `Object.assign(Object.create(anyBranded), decoded)`.
  - `History.replay(Bank, forged)` **succeeded** and installed forged state `{ a: 999999, b: 0 }`.
  - `History.cut(Bank, forged, 0)` **succeeded** and minted a fresh own-branded `Recorded<M>`.
  - `History.adopt(forged)` **succeeded**.
- **Fix:** Use `Object.hasOwn(value, MADE_SYMBOL) && (value as ...)[MADE_SYMBOL] === true` (or a module-private `WeakSet<object>` of branded instances, which cannot be spoofed through prototypes or property descriptors at all).

### H2. `replay` and `cut` do not check `history._tag` at runtime, allowing branded `Witness` histories to be replayed or laundered into `Generated`
- **Where:** `packages/metakit/src/historyReplay.ts:28-33, 84-108`
- **Issue:** `replayPrefix` checks `isBrandedHistory(history)` and `previous` for `Recorded`, but never verifies `history._tag === 'Recorded' || history._tag === 'Generated'`. In `cut`, any non-`Recorded` branded history falls through `if (history._tag === 'Recorded')` and is re-branded as `Generated`.
- **Exploit (Probe T2):** Passing a branded `Witness` (which by construction reaches an invariant-breaking state) to `History.replay(BadBank, w)` **succeeded** and returned `{ a: 5, b: 0 }`. Passing it to `History.cut(BadBank, w, 0)` **succeeded** and returned a freshly branded history with `_tag: 'Generated'`.
- **Fix:** Reject any `history._tag !== 'Recorded' && history._tag !== 'Generated'` at runtime in `replayPrefix` (and in `cut`) with a typed `ReplayError`.

### H3. `Rec.make` completely bypasses `checkMachineSecretFlow`
- **Where:** `packages/metakit/src/historyFlow.ts:176-186` (vs `packages/metakit/src/ops/rec.ts:268`)
- **Issue:** `checkWrite` special-cases `node.op.id === 'rec.make'` by iterating `node.args` in `(key, val)` pairs (`i += 2`) expecting string-literal keys. However, `Rec.make` actually encodes its call as `Node.Call({ op: makeOp, args: [Node.Lit({ value: spec }), ...values] })` where `spec` is `ReadonlyArray<FieldSpec>`.
  - Even-indexed values (`args[2]`, `args[4]`, …) are skipped completely by the loop.
  - Odd-indexed values (`args[1]`, `args[3]`, …) get `fieldName = '*'` because `keyNode` is not a string literal; `isRedactedStateTarget([...target, '*'], stateRedacted)` then treats `'*'` as matching any redacted sibling field via `pathMatchesPrefix`.
- **Exploit (Probe 4):** `Transition.set(state.box, Rec.make(BoxSchema, { secret: state.box.secret, plain: Eq.is(state.box.secret, state.box.secret) }))` passed `History.schema(M)` with no error (`rejected: false`), leaking secret-derived data into a plain field.
- **Fix:** Parse `node.args[0]` as the `FieldSpec[]` literal (`spec[k].name` paired with `node.args[k + 1]`). If `args[0]` is not a valid `FieldSpec[]` literal or lengths mismatch, fail closed by checking the whole node with `nodeReadsRedacted`. Also never treat a write-target `'*'` as matching a redacted target in `isRedactedStateTarget`.

### H4. Shared AST `seen` sets silently bypass `validateAst` (`unwrapped-redacted`) and `collectRedactedPaths` (`secret-flow`)
- **Where:** `packages/metakit/src/historyRedact.ts:107-114`, `packages/metakit/src/historyFlow.ts:26-33`
- **Issue:** Both recursive AST walkers pass a single mutable `seen: Set<SchemaAST.AST>` across sibling branches instead of tracking only the active ancestor stack (add on entry, delete on exit) for cycle breaking.
- **Exploits:**
  - **Probe 2 (`validateAst`):** `const SharedRed = Schema.Redacted(Schema.String)` placed in `{ ok: Schema.Option(SharedRed), leakedUnwrapped: SharedRed }` was accepted (`schemaRejected: false`), bypassing `unwrapped-redacted`.
  - **Probe 3 (`collectRedactedPaths`):** `const Sub = Schema.Struct({ pw: Schema.Option(Schema.Redacted(Schema.String)) })` placed in `{ primary: Sub, backup: Sub, flag: Schema.Boolean }` rejected reading `state.primary.pw` into `flag` (`primaryRejected: true`) but **allowed** reading `state.backup.pw` into `flag` (`backupRejected: false`).
- **Fix:** Use an ancestor-stack `Set` (add before recursing into children, delete in `finally`/after recursing) in both `validateAst` (or key memoization by `(ast, allowRedactedHere)`) and `collectRedactedPaths`.

### H5. Registered `SymbolField` leaks inner secret keys past redacted ancestors in `WhyWire`
- **Where:** `packages/metakit/src/historyWire.ts:224, 267`
- **Issue:** `stopWirePlaceAtRedacted` and `segmentsToWire` map `SymbolField: () => []`. When a struct has a registered-symbol property (`Symbol.for('probe.vault')`) holding `Schema.Option(Schema.Redacted(Schema.Record(Schema.String, Schema.Int)))`, `next` becomes `[]`, stopping AST traversal while continuing to emit all remaining path segments.
- **Exploit (Probe 10):** `History.whyToWire` on `Invalid` at `[Field(Symbol.for('probe.vault')), Key('sk_live_SYM_SECRET')]` returned `at: [{ _tag: 'SymbolField', key: 'probe.vault' }, { _tag: 'Key', key: 'sk_live_SYM_SECRET' }]` (`leaksSecretKey: true`).
- **Fix:** Add `stepAstSymbolField(current, Symbol.for(key))` matching `prop.name === Symbol.for(key)` on `SchemaAST.isObjects`, and fail closed (stop at the unknown segment rather than emitting deeper segments) if a schema step cannot be resolved when `stateAst` contains any redacted node.

### H6. `fromHost` leaks live `Redacted` values via `Raw` commands, falls back to identity encoders, and skips `emitted` validation
- **Where:** `packages/metakit/src/historyRunner.ts:246-285, 345-352`
- **Issues:**
  1. `if (stateRedacted.length > 0 || ...)` sits inside `for (const tag of arms)`. When verifying an `Authored` history containing only `Raw` commands, `arms` is `[]`, so the check never runs and `host.run` is invoked on a redacted machine with an unredacted `Raw` command.
  2. Lines 270–284 silently fall back to `(v) => v` if `buildHistoryValueCodec` fails on an arm's `inputSchema` or `suppliedSchema`.
  3. Lines 345–352 call `unescapeWireValue(item)` with `ast = undefined` and never validate `parsed.emitted` against `ac.emitted` with `onExcessProperty: 'error'`.
- **Exploits (Probe T6 & Extra 2):**
  - A `Raw` command carrying `Redacted.make('LIVE_RAW_SECRET')` on a machine with a redacted state was delivered to `spyHost.run`, which extracted `"LIVE_RAW_SECRET"` directly via `Redacted.value`.
  - `forgedEmittedHost` returned `{ _tag: 'Transferred', amount: 5, EVIL_EXCESS: true, marker: { _id: 'metakit/Redacted' } }` in `emitted` and `verify` returned `Agreed`.
- **Fix:** Check `stateRedacted.length > 0` before the `for (const tag of arms)` loop (and reject `Raw` commands if `stateRedacted.length > 0` or if `command.message`/`supplied` contains any `Redacted` value); fail `prepare` with `refusal` whenever `buildHistoryValueCodec` fails for any arm's input/supplied/emitted schema; decode `parsed.emitted` strictly through `ac.emitted` with `onExcessProperty: 'error'` and pass the record AST to `unescapeWireValue`.

### H7. Prototype pollution in `unescapeWireValue` via `__proto__`
- **Where:** `packages/metakit/src/historyRedact.ts:510, 535`
- **Issue:** Unlike `escapeWireValue` (lines 428–435), `unescapeWireValue` assigns `out[k] = sub.success` directly. When `k === '__proto__'` and `sub.success` is an object, JavaScript mutates `Object.getPrototypeOf(out)` instead of defining an own property.
- **Exploit (Probe Extra 1):** Decoding an `Authored` history with `"command":{"_tag":"Raw","message":{"__proto__":{"isAdmin":true}}}` produced a decoded `message` whose prototype was `{ isAdmin: true }` (`msg.isAdmin === true`).
- **Fix:** Use `Object.defineProperty(out, k, { value: sub.success, enumerable: true, writable: true, configurable: true })` whenever `k === '__proto__'` (or construct `out` via `Object.create(null)` where appropriate and define `__proto__` safely) at both lines 510 and 535.

---

## Medium Findings

### M1. `escapeWireValue` fails to escape plain user data `{ _id: 'metakit/Redacted' }`
- **Where:** `packages/metakit/src/historyRedact.ts:410-424`
- **Issue:** `escapeWireValue` defaults to `preserveRedactedMarker = true`, returning any 1-key plain object `{ _id: 'metakit/Redacted' }` unescaped even at non-redacted schema positions.
- **Exploit (Probe 6):** Encoding a plain state `{ payload: { _id: 'metakit/Redacted' } }` produced unescaped `{ "_id": "metakit/Redacted" }`, which then failed `History.decode` with `unescaped metakit/Redacted marker at a non-redacted schema position`. In untyped positions (`Raw`, `writes`, `emitted`), user data collides directly with the redaction marker.
- **Fix:** Perform `metakit/` escaping inside the rewritten Schema codec (or pass `ast` into `escapeWireValue` and only preserve `REDACTED_MARKER` at redacted AST nodes, escaping `{ _id: 'metakit/Redacted' }` everywhere else).

### M2. `verify` budget bypass via `Rejected`/tainted entries and unbudgeted `Witness` claim evaluation
- **Where:** `packages/metakit/src/historyVerify.ts:74-106, 220-253, 469, 474`
- **Issue:**
  1. `Rejected`, `redacted`, and `tainted` entries `continue` before checking/incrementing `stepsUsed` (and tainted entries execute `applyObserved`).
  2. `Witness` claim evaluation (`Ensures` and `Predicate`) calls `evalNode` directly instead of `evalBool`, bypassing `budget.evaluations`.
  3. Budget validity (`!Number.isFinite(...)`) is checked at line 95, *after* `checkIdentity` has already hashed the state schema and all arms.
- **Exploit (Probe T5):** A `Recorded` history with 5,000 `Rejected` entries ran to completion (`Partial`, `skipped.rejected: 5000`) under `budget: { steps: 1, evaluations: 1 }`. A `Witness` with an `Ensures` claim returned `Agreed` under `budget: { steps: 5, evaluations: 0 }`.
- **Fix:** Validate `budget` first (before `checkIdentity`/`prepare`), charge `stepsUsed` on every entry in the loop (including skipped/rejected entries), and route `Witness` `Ensures`/`Predicate` evaluation through `evalBool`.

### M3. `History.hash` trusts an unbranded `{ history, hash }` shape and hashes `Recorded` histories at runtime
- **Where:** `packages/metakit/src/historyCodec.ts:490-494`, `packages/metakit/src/historyTypes.ts:281-293`
- **Issue:** `VERIFIED_SYMBOL` is attached by `brandVerified` but never checked anywhere. `hash` branches on `'history' in history ? Effect.succeed(history.hash) : hashAny(...)`, returning any attacker-supplied `hash` string without verifying `VERIFIED_SYMBOL`. Additionally, `hash` does not enforce §4's runtime rule against publishing a hash of a `Recorded` history.
- **Exploit (Probe T3):** `History.hash(Bank, { history: {}, hash: 'sha256:FORGED_HASH_0000' } as any)` returned `'sha256:FORGED_HASH_0000'`. `History.hash(Bank, recorded as any)` returned the `Recorded` history's hash.
- **Fix:** Export `isVerifiedHistory` (using `Object.hasOwn(v, VERIFIED_SYMBOL)` / `WeakSet`) and require it before trusting `.hash`; refuse `_tag === 'Recorded'` in public `hash` (keep `hashAny` internal for segment chaining and `Verified`).

### M4. `RecordedSchema` allows `Rejected` commands with `Invalid` places/writes, and `History.schema(M)` does not redact `Sent` inputs/emitted directly
- **Where:** `packages/metakit/src/historySchema.ts:275-332`, `packages/metakit/src/historyCodec.ts:359, 430-436`
- **Issues:**
  1. `RecordedSchema` types `entries` as `{ command: Sent | Rejected, outcome: ExactOutcome | RejectedOutcome }`, allowing a `Rejected` command to carry an `Invalid` refusal with a place (`SECRET_PASSWORD_KEY`) or an `Admitted` outcome (**Probe T4c** confirmed).
  2. `Authored` `expect: Admitted` `emitted` is neither unescaped nor decoded through `ac.emitted`.
  3. `History.schema(M)` uses `Schema.Unknown` for `SentCommand.input`, `supplied`, and `emitted`, so calling `Schema.encodeSync(Schema.toCodecJson(History.schema(M)))` directly fails on redacted inputs instead of writing markers as §2.6 promises (**Probe 1** confirmed).
- **Fix:** Discriminate `Recorded` entries as `Union([Struct({ command: SentCommandSchema, outcome: ExactOutcomeSchema }), Struct({ command: RejectedCommandSchema, outcome: RejectedOutcomeSchema })])`; decode `Authored` `Admitted.emitted` through `ac.emitted`; wire arm codecs into `History.schema(M)` (or document/restrict direct encoding).

### M5. `HistoryEncodeError` / `HistoryDecodeError` quote raw Effect `SchemaError` text; `optionalKey(Redacted)` fails decode
- **Where:** `packages/metakit/src/historyCodec.ts:82, 108, 285`, `packages/metakit/src/historyRedact.ts:292-298, 328-334`
- **Issue:** `detail: String(err)` surfaces Effect's parse issue text (which prints offending runtime values). Additionally, `Schema.optionalKey(Schema.Redacted(Schema.String))` encodes to `{ _id: 'metakit/Redacted' }` but fails `History.decode` with `Expected Redacted at ["optKey"]` (**Probe 8** confirmed), and `Schema.Class` is universally refused as `custom-codec` (**Probe 7** confirmed) because Effect v4 attaches `toCodecJson` to all `Schema.Class` declarations.
- **Fix:** Sanitize encode/decode error details to path + error code (never raw runtime values); handle `optionalKey(Redacted)` by omitting the key on decode (or rewriting the enclosing `PropertySignature` rather than returning `undefined` inside `optionalRedactedLink`); distinguish Effect's built-in `Schema.Class` codec annotation from user-supplied custom codecs if `Schema.Class` support is intended.

---

## Low Findings

### L1. `History.decode` accepts `Authored` non-exact expectations with redacted commands
- **Where:** `packages/metakit/src/historyCodec.ts:424-442`
- **Issue:** Design §2.5 forbids a non-exact expectation on a redacted command; currently accepted on decode (**Probe Extra 5** confirmed).
- **Fix:** Reject `Authored` entries where `expect._tag !== 'Exact'` and `command` contains a redacted marker/place.

### L2. `validateJsonLimits` allocates full `Uint8Array` before cheap length check
- **Where:** `packages/metakit/src/historySchema.ts:57`
- **Issue:** `textEncoder.encode(json).byteLength` allocates a full copy of `json` even when `json.length > options.maxBytes`.
- **Fix:** Add `if (json.length > options.maxBytes) return Result.fail(...)` before calling `textEncoder.encode(json)`.

### L3. `adopt` throws untyped `Error` on unbranded input and omits runtime `Authored` tag check
- **Where:** `packages/metakit/src/historyAuthor.ts:271-284`
- **Issue:** Unlike `replay` (which returns `ReplayError`), `adopt` throws a raw `Error` on unbranded input and does not guard against a branded `Authored` history at runtime.
- **Fix:** Return a typed error (or consistent failure) for unbranded or `_tag === 'Authored'` inputs.

---

## Verified Controls (Passed Probes)

| Check | Probe | Result |
|---|---|---|
| `History.encode` redacts `start` & `Sent` `input` (`Option(Redacted)`) | Probe 1 | Pass — no plaintext secret in output |
| In-memory `wholeCheck` stops `Invalid.at` at redacted ancestor (`Record` & `ReadonlyMap`) | Probes 5, T7, Extra 3 | Pass — `at` stops at `vault`, no inner key leaked |
| `Array(Redacted)`, `ReadonlyMap(Redacted, _)`, `ReadonlySet(Option(Redacted))`, `Unknown`, `Json` refused | Probes 9, Extra 4 | Pass — refused with `HistorySchemaError` |
| `History.decode` `maxBytes`, `maxDepth`, `format`, `onExcessProperty: 'error'`, core-ops-only exprs, `__proto__` write-place | Probe T4a/b/d | Pass — all rejected |
| `verify` rejects `NaN`, negative, and `Infinity` budgets | Probe T5 | Pass — returns `Exceeded` |
| `fromHost` rejects unescaped `metakit/Redacted` marker in `next` | Probe T6c | Pass — returns `Failed (invalid-answer)` |
