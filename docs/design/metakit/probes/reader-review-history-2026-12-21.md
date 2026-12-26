# Outside Reader + Security Review: `History.encode`, `History.decode`, and `History.schema`

- **Date:** 2026-12-21
- **Commit:** `9287abcc1`
- **Scope:** Wave 2 — Outside Reader + Security Review of `/history` answering readers (`History.encode`, `History.decode`, `History.schema`; inventory row at `packages/metakit/docs/inventory.md#L1019`, Plan §8, Rules 13, 20, 24, 32, 34, 35, 36).
- **Modules reviewed in full:**
  - `packages/metakit/src/history.ts`
  - `packages/metakit/src/historyCodec.ts`
  - `packages/metakit/src/historyEncode.ts`
  - `packages/metakit/src/historyEscape.ts`
  - `packages/metakit/src/historySchema.ts`
  - `packages/metakit/src/historyRedact.ts`
  - `packages/metakit/src/historyWire.ts`
  - `packages/metakit/src/historyFlow.ts`
  - `packages/metakit/src/historyRedactedMarkers.ts`
  - `packages/metakit/src/historyTypes.ts`
  - `packages/metakit/src/historyVerify.ts`
  - `packages/metakit/src/historyRunner.ts`
  - `packages/metakit/src/historyRecord.ts`
  - `packages/metakit/src/historyBuild.ts`
  - `packages/metakit/src/historyAuthor.ts`
  - `packages/metakit/src/historyReplay.ts`
  - `packages/metakit/src/historyWitness.ts`
  - `packages/metakit/src/historyMigrate.ts`
  - `packages/metakit/src/historyBudget.ts`
  - `packages/metakit/src/historyExpect.ts`
  - `packages/metakit/src/historyPretty.ts`
  - `packages/metakit/src/historySignature.ts`
  - `packages/metakit/src/historyVerifyContract.ts`
  - Supporting modules inspected for exact cross-checks: `redactedFlow.ts`, `redactedMarker.ts`, `transitionObserve.ts`, `transitionObserveSchema.ts`, `loweredObservedTable.ts`, `hash.ts`, `setHeld.ts`, `keyedList.ts`, `test/history-codec-conformance.test.ts`, `test/history-security.test.ts`.
- **Verdict:** **FAIL (Rework Required)** — **10 High**, **7 Medium**, **4 Low** findings across honest round-trip parity with `Machine.dispatch`/`History.runner`, `History.schema` public contract and secret redaction, untrusted wire validation, and Rule 13 / Rule 32 / Rule 35 hardening.

---

## Summary of Findings

| ID | Severity | Area | Summary |
| --- | --- | --- | --- |
| **H1** | High | Security / Contract | `History.schema(M)` exposes the raw intermediate wire schema: retains live plaintext `Redacted` values in `Sent.input`/`Sent.supplied` (while `toCodecJson(History.schema(M))` fails to encode them), decodes `Authored`/`Witness` expressions as raw `PortableArtifact` that dies in `verify`/`encode`, and skips all `History.decode` security guards |
| **H2** | High | Soundness (Honest Round-Trip) | `rewriteAst` overrides `Arr.keyed`'s `toCodecJson` with `decode: rows => rows` (plain `Array`); Effect's Declaration check rejects it, so **100% of honest `Arr.keyed` histories fail `History.decode` on their own `History.encode` output** |
| **H3** | High | Soundness (Honest Round-Trip) | Allowlisted built-in declarations (`Schema.Date`, `Schema.ReadonlyMap`, `Schema.URL`, `Schema.BigDecimal`) break round-trip or lose data in `ObservedWrite` (`Map` encodes as `{}`, `Date`/`URL` stay strings -> `verify` reports `Differs`; `BigDecimal` stack-overflows `History.record`); `Schema.Class` is always rejected by `validateAst` as `custom-codec` |
| **H4** | High | Soundness + Security | `History.encode` skips `ac.emitted` on `Authored` `Expect.admitted({ emitted })`, breaking decode & `History.hash` for any emit containing `Option`/`Date`/`Set`/`Keyed`; `History.decode` skips the zero-emit check there, accepting forged emits on zero-emit arms |
| **H5** | High | Soundness (Honest Round-Trip) | `withEscapes` runs `Schema.toCodecJson` before `escapeWireValue`; `Schema.Union([Schema.Number, Schema.String])` silently corrupts honest strings `"NaN"`, `"Infinity"`, `"-Infinity"` into `number` on round-trip, while `metakit/NonFinite` `NaN` is refused for `Schema.Number` |
| **H6** | High | Security / Wire Validation | Forged `ObservedWrite` in `History.decode` bypasses `DefinedValue` via single-escaped `metakit/Undefined` / `metakit/NonFinite` (injecting raw `undefined` and `NaN` into `Decoded<M>`), and skips target value-Schema, `delete`-on-required, and `keyed-field`-on-plain-array validation |
| **H7** | High | Security + Parity | `GeneratedSchema` uses raw `Schema.Number`: `History.decode` accepts `"NaN"`/`"Infinity"`/`"-Infinity"` strings into `seed`/`bounds`/`assumptions`, which `History.encode` silently corrupts to `null` (invalid JSON); `-0` is admitted by `History.generated` and breaks `History.hash` / `Verified` minting |
| **H8** | High | Parity + Security | `childElementAst` ignores `Union`/`Option`, rejecting honest writes into `NullOr(Array)` / `NullOr(Arr.keyed)` and double-escaping redacted markers inside them; `childFieldAst` exposes Option's internal `'value'` key so `isValidWritePlace` accepts forged `['box', 'value', 'a']` |
| **H9** | High | Security (Rule 35 / DoS) | `History.encode` and `History.schema` die with untracked Defects (`DIE=true`) on throwing getters, cyclic objects (`escapeWireValue` / `unescapeWireValue` / `sanitizeWriteValue` lack cycle/depth guards), and `BigInt` in `Raw.message` |
| **H10** | High | Soundness / Security | `Authored` state invariants reading a `Schema.Redacted` field pass `History.encode`/`History.decode` and are evaluated by `History.verify` against decoded `Option.none()` without checking taint — falsely minting a `Verified` certificate for a false invariant (`Opt.isNone(st.secret)`) |
| **M1** | Medium | Parity / Row 267 H | `History.encode` (`withEscapes`) encodes without `{ onExcessProperty: 'error' }` or `holdsOnlyDeclared`, silently stripping excess keys and coercing undeclared `Option.some(1)` at non-Option struct places |
| **M2** | Medium | Redaction / Seam Consistency | `History.encode` serializes live `Redacted` in `Raw.message`/`Raw.supplied` via `Redacted.toJSON()` as `"<redacted>"` instead of `REDACTED_MARKER` or refusing |
| **M3** | Medium | Security / Wire Validation | `History.decode` accepts forged `Recorded` `Rejected` arms (non-existent or host-only in `client` mode) and step-1 `WhyWire` refusals (`Input`, `Supplied`, `UnknownMessage`, `Unreadable(Input, non-empty at)`) on `Recorded` `Sent` entries |
| **M4** | Medium | Security / Wire Validation | `History.decode` accepts `Witness.claim.Ensures` naming unknown arms and leaves `Witness.claim.StateInvariant.at` and `Outcome.Refused.why` unstopped past redacted ancestors |
| **M5** | Medium | Rule 32 Concept Duplication | `historyFlow.ts` and `historyEscape.ts` duplicate `redactedFlow.ts` (`collectRedactedPaths`, `nodeReadsRedacted`, `expandNonNullBranches` without cycle guard, `isRedactedAst`/`isNullOrRedacted`/`isOptionOfRedacted`), omitting `Sets.of`; `historyRecord.ts` and `historyEncode.ts` duplicate write sanitization |
| **M6** | Medium | Security / Fail-Closed | `armCodec` (`historySchema.ts:251-259`) silently catches `recordsSchemaOf(rawArm)` errors into `Option.none()`, disabling emitted-record Schema validation on `History.decode` |
| **M7** | Medium | Parity / Error Typing | `History.encode` emits `null` for non-finite `Generated` metadata on `Decoded<M>` without failing, and returns `HistorySchemaError` instead of `HistoryEncodeError` when encoding a `Decoded<M>` with an unknown arm |
| **L1** | Low | Rule 34 / De-slop | Unused exports: `containsRedacted` (`historyRedact.ts:51`) and re-exported `isRedactedBranch` (`historyWire.ts:23`) have zero external importers |
| **L2** | Low | Seam Map Drift | `seams.md` makes inaccurate claims for History codec under "Key identity" (contradicted by **H2**) and "Numeric and text portability" (`-0` and non-finite encoding) |
| **L3** | Low | Inventory Drift | `inventory.md#L1019` still lists `#905` as open even though `start` refusal by name was fixed in `historySchema.ts:147-155` and `historyEncode.ts:183-191`; boundary shapes remain undrawn |
| **L4** | Low | Canonicality | `historyWire.ts:354-375` (`equalWhyWire` / `sameSegments` / `sameOrigin`), `historyWitness.ts:411`, and `historyBuild.ts:335` compare `SegmentWire.Key` records via `JSON.stringify` instead of `canonical`, making comparison key-order-sensitive |

---

## Rule 32–36 Census (`git grep` Evidence)

### 1. Who else encodes/decodes histories, escapes JSON values, or checks write-places/redactions? (Rule 32 & 36)

Command:
```powershell
git grep -n -E "escapeWireValue|unescapeWireValue|decodeWriteWire|encodeWriteWire|buildHistoryValueCodec|getMachineCodecs|validateJsonLimits|History\.(encode|decode|schema)|historySchema" -- packages/metakit/src
```

Key callers and parallel implementations:
- **Primary `/history` codec modules:**
  - `historyCodec.ts:35,63` (`decodeWriteWire`, `decode`)
  - `historyEncode.ts:140,176,389` (`encodeWriteWire`, `encodeValue`, `encode`)
  - `historySchema.ts:37,196,463` (`validateJsonLimits`, `getMachineCodecs`, `schema`)
  - `historyEscape.ts:174,213` (`escapeWireValue`, `unescapeWireValue`)
  - `historyRedact.ts:377` (`buildHistoryValueCodec`)
- **Other consumers of the `/history` codec internals:**
  - `journalCodec.ts:7-10,142,220,322,423,456,476` — delegates to `decode`, `decodeWriteWire`, `encodeValue`, `encodeWriteWire`, `getMachineCodecs`, `validateJsonLimits`.
  - `journalVerify.ts:11,196` and `historyVerify.ts:18,163` — call `buildHistoryValueCodec(machine.stateSchema, 'state')`.
  - `historyRunner.ts:285,337,351,370,401-480` (`fromHost`) — calls `buildHistoryValueCodec`, `escapeWireValue`, `unescapeWireValue`.
  - `historyPretty.ts:9-12,81,92` — calls `getMachineCodecs` and `buildHistoryValueCodec`.
  - `temporalBfs.ts:211`, `temporalShrink.ts:196`, `temporalDiagnose.ts:251`, `historyRecord.ts:77`, `historyMigrate.ts:154`, `journalOps.ts:10` — gate on `History.schema` / `getMachineCodecs`.
- **Parallel wire-escape / non-finite sentinel implementations (Rule 32):**
  Command:
  ```powershell
  git grep -n -E "WIRE_REDACTED_ID|REDACTED_MARKER|isRedactedMarker|WIRE_ESCAPE_ID|WIRE_NON_FINITE_ID|WIRE_UNDEFINED_ID|decodeWireLeaf|encodeNonFinite|isWireEscape" -- packages/metakit/src
  ```
  - `loweredObservedTable.ts:95-149` — kernel leaf sentinels (`WIRE_UNDEFINED_ID`, `WIRE_NON_FINITE_ID`, `WIRE_ESCAPE_ID`, `encodeNonFinite`, `decodeWireLeaf`, `isWireEscape`), consumed by `historyEscape.ts`, `transitionObservePrepare.ts`, and `transitionObserveSchema.ts`.
  - `hostWire.ts:24-34,109,175-302` — keeps its own separate copy of `WIRE_UNDEFINED_ID`, `WIRE_NON_FINITE_ID`, `WIRE_ESCAPE_ID`, and `encodeNonFinite`.
  - `redactedMarker.ts:8-28` — kernel `REDACTED_MARKER` / `isRedactedMarker`, consumed across `historyEscape.ts`, `historyFlow.ts`, `historyRedactedMarkers.ts`, `historyWitness.ts`, `journalRedactNormalize.ts`, `journalVerify.ts`, `redactedJson.ts`, `valueJson.ts`, `valueScrub.ts`.

### 2. Concept Census inside `packages/metakit/src/history*.ts` (Rule 32)

Command:
```powershell
git grep -n -E "Option\.isOption|Option\.getOrNull|SchemaAST\.is(Null|Undefined|Optional)|Schema\.is\(|isPlain|__proto__|Reflect\.get|Object\.fromEntries|JSON\.parse|JSON\.stringify|decodeUnknown" -- packages/metakit/src/history*.ts
```

Findings from concept census:
- **Redacted AST / secret-flow duplication (Finding M5):**
  - `historyFlow.ts:28-206` duplicates `collectRedactedPaths`, `pathMatchesPrefix`, `nodeReadsRedacted`, `isRedactedLeafAst`, `expandNonNullBranches`, and `isRedactedStateTarget` from `redactedFlow.ts:19-302`. Unlike `redactedFlow.ts`, `historyFlow.ts` omits `setListOf` (`Sets.of`) in `collectRedactedPaths` and omits cycle protection (`seen`) in `expandNonNullBranches`.
  - `historyEscape.ts:38-49` duplicates `isRedactedAst`, `isNullOrRedacted`, and `isOptionOfRedacted` from `redactedFlow.ts:19-33`.
  - `historyRecord.ts:127-169` (`redactWriteValue`) and `historyEncode.ts:78-120` (`sanitizeWriteValue`) duplicate recursive value sanitization; `redactWriteValue` keeps Effect `Option` while `sanitizeWriteValue` converts `Option` to plain `{ _tag: 'Some' | 'None' }`, and neither has cycle protection (causing `BigDecimal` stack overflow in `redactWriteValue`, **H3**).
- **Direct `Option.isOption` usage:** `historyAuthor.ts:107` (schema vs `Option<Schema>` helper), `historyEncode.ts:80` (`sanitizeWriteValue`). Elsewhere absence goes through `absenceOf` (`build.ts`) / `optionInner` (`absenceShape.ts`) / `plainOption` (`plainOption.ts`).
- **Prototype-pollution handling:** `historyEscape.ts:109` (`setOwnSafe`), `historyReplay.ts:181`, `historyEncode.ts:70` (`putOwn`), `historyRecord.ts:119` (`putOwn`), `historyFlow.ts:25` (`FORBIDDEN_KEYS`). **Probe D5** confirmed `__proto__` in JSON `Record` positions stays an own property and does not pollute `Object.prototype`.
- **`JSON.stringify` structural equality (Finding L4):** `historyWire.ts:355-374,397`, `historyBuild.ts:335`, `historyWitness.ts:411`.

### 3. Export Consumer Census (Rule 34)

Commands:
```powershell
git grep -n -E "^export " -- packages/metakit/src/historyCodec.ts packages/metakit/src/historyEncode.ts packages/metakit/src/historyEscape.ts packages/metakit/src/historySchema.ts packages/metakit/src/historyRedact.ts packages/metakit/src/historyWire.ts packages/metakit/src/historyFlow.ts packages/metakit/src/historyRedactedMarkers.ts
git grep -n -E "isRedactedBranch|containsRedacted|failSchema" -- packages/metakit/src packages/metakit/test
```

All exports accounted for across `packages/`, `examples/`, and `skills/`, with two stranded exports (**Finding L1**):
- `packages/metakit/src/historyRedact.ts:51` — `export const containsRedacted`: **0 external importers** (used only inside `historyRedact.ts`).
- `packages/metakit/src/historyWire.ts:23` — `export { isRedactedBranch, ... }`: **0 importers from `historyWire.ts`** (all external consumers import `isRedactedBranch` directly from `redactedFlow.ts`).

### 4. Map / Set / Cache Keying Census (Rule 36)

Command:
```powershell
git grep -n -E "new (Weak)?Map|new (Weak)?Set" -- packages/metakit/src/history*.ts
```

| Structure | File & Line | Key | Assessment |
| --- | --- | --- | --- |
| `machineCodecsCache` | `historySchema.ts:172` | `WeakMap<object, MachineCodecs>` keyed by `machine` reference | Safe (machines are immutable definitions; dies with machine). |
| `armCache` | `historySchema.ts:209` | `Map<string, ArmCodecs>` keyed by own `tag` in `machine.transitions` | Safe (`Object.hasOwn` checked before lookup/set). |
| `memo` (`rewriteAst`) | `historyRedact.ts:308` | `Map<SchemaAST.AST, SchemaAST.AST>` | Safe for DAGs; relies on `Suspend.recur` being lazy. |
| `visiting` (`validateAst`, `collectRedactedPaths`, `findRedactedPlacesInStart`, `valueHasRedactedForAst`) | `historyRedact.ts:382`, `historyFlow.ts:32,337`, `historyWitness.ts:165` | `Set<SchemaAST.AST>` ancestor stack | Safe (deleted in `finally`). **Missing** in `historyFlow.ts:157` (`expandNonNullBranches`) and `escapeWireValue`/`unescapeWireValue`/`sanitizeWriteValue`/`redactWriteValue` (**H3, H9, M5**). |
| `brandedHistories` / `verifiedHashes` | `historyTypes.ts:237,288` | `WeakSet<object>` / `WeakMap<object, Digest<'history'>>` | Safe (immune to prototype-chain brand forgery). |
| `tainted` | `historyVerify.ts:80` | `Set<string>` keyed by `JSON.stringify(segments)` (`pathKey`) | Safe (injective for `ReadonlyArray<string>`). |

---

## Detailed Findings

### High Findings

#### H1 — `History.schema(M)` fails its public contract: retains live `Redacted` secrets on encode, decodes raw `PortableArtifact` that dies in `verify`/`encode`, and bypasses all `History.decode` security guards
- **Locations:**
  - `packages/metakit/src/historySchema.ts:272-383,463-467` (`SentCommandSchema`, `ExactOutcomeSchema`, `ExpectationSchema`, `WitnessClaimSchema`, `AuthoredSchema`, `WitnessSchema`, `schema`)
  - `packages/metakit/src/historyRedact.ts:4-6` (documented security promise)
- **Class:** Rule 13 (public schema boundary fails to enforce validation and redaction); Type-vs-runtime contract violation (`Decoded<M>`).
- **Description:**
  `History.schema(machine)` returns `codecs.historySchema` directly as `Schema.Codec<Decoded<M>, unknown>`, while `historyRedact.ts:4-6` promises: *"Redaction lives inside the rewritten Schemas so every encoding path—this module's own encoder or a caller's `Schema.toCodecJson(History.schema(M))`—writes `{ "_id": "metakit/Redacted" }` and never a secret's plain text."* In reality, `History.schema(machine)` is only the partial intermediate wire schema that `History.decode` runs *before* its real decoding passes:
  1. **Redaction leak / broken JSON encode (`Probe A1`):** `SentCommandSchema` types `input: Schema.Unknown` and `supplied: Schema.Record(Schema.String, Schema.Unknown)`. Encoding a `Recorded` history through `Schema.encodeUnknownExit(History.schema(SecM))` succeeds while leaving **live `Redacted` plaintext instances** (`INPUT_SECRET_456`, `SUPPLIED_SECRET_789`) intact in `command.input` and `command.supplied`. Encoding through `Schema.toCodecJson(History.schema(SecM))` fails outright with `SchemaError: Expected JSON value at ["entries"][0]["command"]["input"]`.
  2. **Type-violating decode / crashes in `verify` & `encode` (`Probes A2, A3`):** `AuthoredSchema`, `ExpectationSchema`, and `WitnessClaimSchema` declare `PortableArtifact` directly instead of transforming to/from `Expr`. Encoding an honest `Authored` history with an invariant/predicate via `toCodecJson(History.schema(M))` fails; decoding valid `Authored` JSON returns raw `{ codecVersion, nodes }` objects (`'node' in inv === false`), which **die (`DIE=true`)** when passed to `History.verify` or `History.encode`.
  3. **Bypassed security guards (`Probe A4`):** Decoding through `History.schema(M)` accepts 0-entry `Witness` histories, unknown arms, host-only arms in `client` mode, invalid `input`/`supplied`/`emitted` values, `__proto__` write places, and unescaped `metakit/Fake` / `metakit/Redacted` envelopes.
- **Minimal reproduction:** Probes A1, A2, A3, A4 below.

#### H2 — Honest round-trip failure: 100% of `Arr.keyed` histories fail `History.decode` on their own `History.encode` output
- **Locations:**
  - `packages/metakit/src/historyRedact.ts:331-356` (`rewriteAst` `keyedListOf` branch)
- **Class:** Soundness (honest round-trip parity failure); Row 267 H `collectionForm` shape.
- **Description:**
  In `rewriteAst`, every `Arr.keyed` declaration AST has its `toCodecJson` annotation overwritten with:
  ```ts
  const arrLink = Schema.link<unknown>()(Schema.Array(rowSchema), {
    decode: SchemaGetter.transform(rows => rows),
    encode: ...
  })
  ```
  On decode, `arrLink` returns a plain JavaScript `Array` instead of rebuilding a `Keyed` held list (`keyedFromRows`). Effect's `Declaration` type guard immediately rejects the plain array (`SchemaError: Expected a keyed list by "id" at ["rows"]`). Consequently, **every** history (`Recorded`, `Authored`, `Generated`, `Witness`) for any machine with an `Arr.keyed` state/input/supplied/emitted field encodes cleanly and then **fails `History.decode` with `HistoryDecodeError (phase: 'schema')`**.
- **Minimal reproduction:** Probe B1 below.

#### H3 — Honest round-trip failure & data loss on allowlisted built-in declarations (`Date`, `ReadonlyMap`, `URL`, `BigDecimal`) in writes, plus `Schema.Class` always rejected
- **Locations:**
  - `packages/metakit/src/historyRedact.ts:40-48,227-237` (`BUILTIN_DECLARATIONS`, `validateAstInner` `classFields` branch)
  - `packages/metakit/src/historyRecord.ts:127-169` (`redactWriteValue`, `fallbackObservedWrites`)
  - `packages/metakit/src/historyEncode.ts:78-174` (`sanitizeWriteValue`, `encodeWriteWire`)
  - `packages/metakit/src/historyCodec.ts:35-55` (`decodeWriteWire`)
- **Class:** Soundness (honest round-trip parity failure) + Rule 35/DoS (`redactWriteValue` stack overflow).
- **Description:**
  `BUILTIN_DECLARATIONS` explicitly allowlists `Date`, `ReadonlyMap`, `ReadonlySet`, `URL`, and `BigDecimal`. Because `stepObserved` treats these non-plain values as `Unobservable`, `History.record` falls back to `fallbackObservedWrites`, storing raw instances in `ObservedWrite.value`. Neither `encodeWriteWire` nor `decodeWriteWire` runs the target field's `buildHistoryValueCodec`:
  - **`Schema.ReadonlyMap`:** `JSON.stringify(new Map(...))` serializes `writes[0].value` as `{}` (**total data loss**); `History.verify` reports `Differs`.
  - **`Schema.Date` and `Schema.URL`:** `writes[0].value` serializes as a string and remains a string on decode; `applyObserved` stores a string where `Date`/`URL` is required and `History.verify` reports `Differs`.
  - **`Schema.BigDecimal`:** `History.record` **crashes with `RangeError: Maximum call stack size exceeded`** inside `redactWriteValue` (`historyRecord.ts:163`, which clones own properties recursively without cycle detection). Even bypassing `record`, `History.encode` serializes the write via `BigDecimal.toJSON()` (`{ _id: 'BigDecimal', value: '25', scale: 1 }`) while `History.decode` leaves it plain, causing `History.verify` to report `Differs`.
  - **`Schema.Class`:** Effect v4 attaches a default `toCodecJson` annotation to every `Schema.Class` declaration. Because `historyRedact.ts:229` rejects any `classFields` declaration with `hasCustomCodecAnnotation(ast)`, even a plain `class Point extends Schema.Class<Point>('Point')({ x: Schema.Int, y: Schema.Int }) {}` with no custom codec and no redacted fields is **always refused** by `History.schema` as `custom-codec`.
- **Minimal reproduction:** Probe B5 below.

#### H4 — Honest round-trip failure & unvalidated emits on `Authored` `Expect.admitted({ emitted })`
- **Locations:**
  - `packages/metakit/src/historyEncode.ts:314-322` (`Authored` `expect.Admitted`)
  - `packages/metakit/src/historyCodec.ts:293-321` (`Authored` `expect.Admitted`)
- **Class:** Soundness (encoder/decoder asymmetry) + Rule 13 (missing zero-emit validation).
- **Description:**
  Unlike `encodeOutcome` (`historyEncode.ts:228-241`), which encodes emitted records via `ac.emitted`, `Authored` `Expect.admitted({ emitted })` calls bare `escapeWireValue(item)`.
  - For an honest arm emitting `{ _tag: 'Noted', note: Option.some('hi') }`, `History.encode` writes `Option.toJSON()` (`{ _id: 'Option', _tag: 'Some', value: 'hi' }`). `History.decode` then decodes `emitted` via `ac.emitted` (`onExcessProperty: 'error'`, expecting `{ _tag: 'Some', value: 'hi' }`) and **rejects its own encoded output** with `HistoryDecodeError (phase: 'schema', 'entry 0 expected emitted record does not match schema')`. `History.hash` also fails with `Unhashable ('a class instance at /1/entries/0/expect/emitted/value/0/note')`.
  - Conversely, `History.encode` fails to validate `Expect.admitted({ emitted })` against `ac.emitted`, and `History.decode` omits the `arm.emits.length === 0 && emitted.value.length > 0` check (present in `decodeOutcome` at line 182), accepting forged `emitted` records on zero-emit arms.
- **Minimal reproduction:** Probe B6 below.

#### H5 — Silent type corruption of `"NaN"` / `"Infinity"` / `"-Infinity"` strings in `Schema.Union([Schema.Number, Schema.String])`
- **Locations:**
  - `packages/metakit/src/historySchema.ts:126-157` (`withEscapes`)
  - `packages/metakit/src/historyEscape.ts:174-205,213-317`
- **Class:** Soundness (invented representation mismatch: wire codec vs envelope escaping order).
- **Description:**
  `withEscapes` runs Effect's `Schema.toCodecJson` *before* `escapeWireValue`. In Effect v4, `Schema.toCodecJson(Schema.Number)` encodes `NaN`, `Infinity`, and `-Infinity` as bare JSON strings `"NaN"`, `"Infinity"`, `"-Infinity"` (so `escapeWireValue` never sees a number and never emits `metakit/NonFinite`, even though `-0` *does* emit `metakit/NonFinite`) and decodes those bare JSON strings back into numbers.
  - On `Schema.Struct({ v: Schema.Union([Schema.Number, Schema.String]) })`, encoding the honest **strings** `"NaN"`, `"Infinity"`, and `"-Infinity"` writes `{"v":"NaN"}` / `{"v":"Infinity"}` / `{"v":"-Infinity"}`, and `History.decode` **silently corrupts all three into JavaScript `number` values** (`NaN`, `Infinity`, `-Infinity`).
  - Conversely, sending `{"_id":"metakit/NonFinite","value":"NaN"}` for a `Schema.Number` field is **refused** by `History.decode` because `unescapeWireValue` turns it into `NaN`, which `Schema.toCodecJson(Schema.Number)` rejects (it expects `"NaN"`).
- **Minimal reproduction:** Probes B7 and E5 below.

#### H6 — Security: Forged `ObservedWrite` in `History.decode` bypasses `DefinedValue` (`undefined`/`NaN` injection) and skips value-Schema / write-kind checks
- **Locations:**
  - `packages/metakit/src/historyCodec.ts:90-97,171-175` (`decode`, `decodeWriteWire`)
  - `packages/metakit/src/historyFlow.ts:295-329` (`isValidWritePlace`)
  - `packages/metakit/src/transitionObserveSchema.ts:68-80` (`DefinedValue`)
- **Class:** Rule 13 (untrusted wire data bypasses Schema validation via post-decode transformation).
- **Description:**
  `History.decode` validates `ObservedWrite` (including `DefinedValue`, which forbids `undefined`, `NaN`, `Infinity`, and `-0`) *before* `decodeWriteWire` calls `unescapeWireValue`, and never validates the unescaped `w.value` against the target field's Schema or re-checks `DefinedValue`:
  1. Single-escaped `{ _id: 'metakit/Undefined' }` and `{ _id: 'metakit/NonFinite', value: 'NaN' }` pass `DefinedValue` as plain objects and are then decoded by `decodeWriteWire` into **raw JS `undefined` and `NaN`** inside `Decoded<M>.entries[0].outcome.writes[*].value` (violating `ObservedWrite`'s no-`undefined`/no-`NaN` contract).
  2. `History.decode` accepts wrong-typed values (`"NOT_AN_INT"` at a `Schema.Int` path), `kind: 'delete'` on required non-optional fields, `kind: 'keyed-field'` on plain non-keyed `Schema.Array`s with arbitrary `key.field` (`"BOGUS"`), and `kind: 'path'` at root `[]` with arbitrary untyped objects.
- **Minimal reproduction:** Probe D1 below.

#### H7 — Security + Parity: `Generated` accepts `"NaN"` / `"Infinity"` / `"-Infinity"` strings on decode (re-encoding to invalid `null`), and `-0` breaks `History.hash` / `Verified` minting
- **Locations:**
  - `packages/metakit/src/historySchema.ts:352-366` (`GeneratedSchema`)
  - `packages/metakit/src/historyEncode.ts:346-358`
  - `packages/metakit/src/historyBuild.ts:163-201,224` (`cloneFiniteBounds`, `cloneFiniteAssumptions`, `generated`)
- **Class:** Rule 13 (wire schema weaker than constructor invariant) + Soundness (`-0` canonical-hash mismatch).
- **Description:**
  `GeneratedSchema` uses unrefined `Schema.Number` for `seed`, `bounds`, and `assumptions`. Through `Schema.toCodecJson`, `History.decode` accepts `"seed": "NaN"`, `"bounds": { "maxSteps": "Infinity" }`, and `"assumptions": { "x": "-Infinity" }`, decoding non-finite values that `History.generated` explicitly forbids. Re-encoding that `Decoded<M>` with `History.encode` serializes them as `null` via `JSON.stringify`, producing invalid JSON that `History.decode` rejects.
  Separately, `History.generated` checks `Number.isFinite` (which admits `-0`) without rejecting `-0`; `History.hash` then fails with `Unhashable ('the number -0 at /1/assumptions/b')`, causing `History.verify` to silently withhold `Verified` (`verified: None`) on an honest passing `Generated` history.
- **Minimal reproduction:** Probes C4 and D2 below.

#### H8 — Parity + Security: `childElementAst` ignores `Union`/`Option` (rejecting honest writes and double-escaping redacted markers), while `childFieldAst` exposes Option's internal `'value'` key
- **Locations:**
  - `packages/metakit/src/historyEscape.ts:51-95` (`childFieldAst`, `childElementAst`)
  - `packages/metakit/src/historyFlow.ts:295-329` (`isValidWritePlace`)
- **Class:** Soundness (incomplete AST traversal across `Union`/`Option`) + Rule 13 (`isValidWritePlace` false accepts/rejects).
- **Description:**
  `childElementAst` checks `keyedListOf`, `setListOf`, `mapOf`, and `isArrays`, but **never traverses `SchemaAST.isUnion` or `optionInner`**:
  1. `isValidWritePlace` rejects valid writes into `Schema.NullOr(Schema.Array(Row))` (`path: ['items', '0', 'n']`) and `Schema.NullOr(Arr.keyed(Row, r => r.id))` (`kind: 'keyed-field', path: ['items']`) with `HistoryDecodeError (phase: 'write-place')` (**Probes B4a, B4b**).
  2. Inside `Schema.NullOr(Schema.Array(Struct({ id, secret: Option(Redacted(String)) })))`, `escapeWireValue` gets `elemAst = undefined` and **double-escapes** the redacted marker into `{"_id":"metakit/Escape","value":{"_id":"metakit/Redacted"}}`; conversely, `unescapeWireValue` rejects an unescaped `{"_id":"metakit/Redacted"}` at that legitimate redacted position (**Probe E7**).
  3. Meanwhile, `childFieldAst` (`historyEscape.ts:53`) returns `opt.value` when `field === 'value'` on `Schema.Option(Struct)`, exposing Option's internal wire wrapper field so `isValidWritePlace` **accepts** the forged write path `['box', 'value', 'a']` (**Probe B4c**).
- **Minimal reproduction:** Probes B4a, B4b, B4c, E7 below.

#### H9 — Security (Rule 35 / DoS): Untracked Defects (`DIE=true`) in `History.encode` and `History.schema` on throwing getters, cyclic objects, and `BigInt`
- **Locations:**
  - `packages/metakit/src/historyEscape.ts:174-205,213-317` (`escapeWireValue`, `unescapeWireValue`)
  - `packages/metakit/src/historyEncode.ts:78-120,298-303,394` (`sanitizeWriteValue`, `encode`)
  - `packages/metakit/src/historySchema.ts:134` (`withEscapes` decode)
- **Class:** Rule 35 (caller-supplied values with getters/cycles not isolated) + Rule 13 (unbounded recursion / unguarded `JSON.stringify`).
- **Description:**
  `escapeWireValue`, `unescapeWireValue`, and `sanitizeWriteValue` recurse with no cycle detection, no depth limit, and no `try/catch`, and `History.encode` calls `JSON.stringify` outside any error boundary:
  - `History.encode` dies (`Cause.hasDies === true, Cause.hasFails === false`) on a throwing getter in `Raw.message` (**Probe D6.2**), a cyclic object in `Raw.message` / `writes` (**Probe D6.3**, stack overflow), and a `BigInt` in `Raw.message` (**Probe E1**, `TypeError`).
  - `History.schema(M)` decode dies on a cyclic JS object (**Probe D6.4**, stack overflow) and a throwing getter on `start` (**Probe D6.7**, `unescapeWireValue` runs outside `try/catch` in `withEscapes`).
- **Minimal reproduction:** Probes D6.2, D6.3, D6.4, D6.7, E1 below.

#### H10 — Soundness / Security: `Authored` invariants reading a `Schema.Redacted` field pass `History.encode`/`History.decode` and falsely mint `Verified` on decoded `Option.none()`
- **Locations:**
  - `packages/metakit/src/historyVerify.ts:218-235` (`checkInvariants` does not check `tainted` / redacted reads)
  - `packages/metakit/src/historySchema.ts:411-422` (`decodeCoreStateExpr` does not reject redacted reads)
- **Class:** Soundness (verification certificate minted for a false invariant after redaction).
- **Description:**
  An `Authored` history with `start = { n: 1, secret: Option.some(Redacted.make('TOP_SECRET')) }` and `.invariant(st => Opt.isNone(st.secret))` fails live verification (`Differs` at `'start'`, `verified: None`). After `History.encode` -> `History.decode`, `start.secret` is replaced by absence (`Option.none()`). Because neither `decodeCoreStateExpr` nor `checkInvariants` checks whether an invariant reads a redacted/tainted path, `History.verify` evaluates `Opt.isNone(Option.none()) === true`, returns **`Agreed` (`compared: 0`)**, and **mints a `Verified` certificate (`verified: Some(...)`)** for an invariant that was false on the real state.
- **Minimal reproduction:** Probe R3 below.

---

### Medium Findings

#### M1 — `History.encode` silently strips excess keys and coerces undeclared `Option.some` at non-Option struct places
- **Locations:** `packages/metakit/src/historySchema.ts:130,149` (`withEscapes`), `packages/metakit/src/historyEncode.ts:182,199-200,231`.
- **Description:** `withEscapes` encodes via `Schema.encodeSync(codec)(val)` without `{ onExcessProperty: 'error' }` and without checking `holdsOnlyDeclared`. Excess keys on `start`/`input`/`supplied`/`emitted` are silently dropped instead of refused, and an undeclared Effect `Option.some(1)` at `Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })` (Row 267 H `undeclaredShape`) is silently encoded as `{ "_tag": "Some", "value": 1 }` (**Probe M1**).

#### M2 — `History.encode` writes `"<redacted>"` instead of `REDACTED_MARKER` for live `Redacted` in `Raw.message`/`Raw.supplied`
- **Locations:** `packages/metakit/src/historyEncode.ts:298-303`, `packages/metakit/src/historyEscape.ts:174-205`.
- **Description:** Live `Redacted.make('SECRET')` inside `Authored` `Raw.message` is ignored by `escapeWireValue` (`!isPlainRecord`) and serialized by `JSON.stringify` through `Redacted.prototype.toJSON()` as `"<redacted>"` (**Probe M2**), violating `seams.md` ("Redaction and printing": only `REDACTED_MARKER`, never `<redacted>`) and causing `History.hash` to fail `Unhashable`.

#### M3 — `History.decode` accepts forged `Recorded` `Rejected` arms and step-1 refusals on `Recorded` `Sent` entries
- **Locations:** `packages/metakit/src/historyCodec.ts:171,227`.
- **Description:** `Rejected.arm` is never validated against `machine.transitions` or `mode === 'client'`, accepting non-existent (`"GHOST"`) and host-only arms in `client`-mode histories. Likewise, `decodeOutcome` returns `outcome` immediately when `outcome._tag === 'Refused'`, accepting step-1 `WhyWire` variants (`Input`, `Supplied`, `UnknownMessage`, `Unreadable(Input, non-empty at)`) on `Recorded` `Sent` entries (**Probe M3/M4**).

#### M4 — `History.decode` accepts unknown `Witness.claim.Ensures` arms and unstopped refusal places past redacted ancestors
- **Locations:** `packages/metakit/src/historyCodec.ts:171,340-355`.
- **Description:** `Witness.claim.Ensures.arm` is never checked against `machine.transitions` (**Probe M3/M4**). Neither `Witness.claim.StateInvariant.at` nor `Outcome.Refused.why` is checked against `stopWirePlaceAtRedacted` / `stopWhyWire` on decode, admitting places past redacted ancestors and non-empty `at` on `Unreadable(Input)` / `Unavailable(Supplied)`.

#### M5 — Rule 32 Concept Duplication across `historyFlow.ts`, `historyEscape.ts`, `historyRecord.ts`, and `historyEncode.ts`
- **Locations:** `packages/metakit/src/historyFlow.ts:28-206`, `packages/metakit/src/historyEscape.ts:38-49`, `packages/metakit/src/historyRecord.ts:127-169`, `packages/metakit/src/historyEncode.ts:78-120` vs `packages/metakit/src/redactedFlow.ts:19-302`.
- **Description:** `historyFlow.ts` duplicates six functions already exported by `redactedFlow.ts` while omitting `setListOf` (`Sets.of`) in `collectRedactedPaths` and omitting cycle detection (`seen`) in `expandNonNullBranches`. `historyEscape.ts` duplicates `isRedactedAst`/`isNullOrRedacted`/`isOptionOfRedacted`. `historyRecord.ts` and `historyEncode.ts` duplicate recursive write sanitization with divergent `Option` handling and no cycle guards.

#### M6 — `armCodec` silently swallows `recordsSchemaOf(rawArm)` errors into `Option.none()`, disabling emit validation on decode
- **Locations:** `packages/metakit/src/historySchema.ts:251-259`, `packages/metakit/src/historyCodec.ts:202-209`.
- **Description:** When `recordsSchemaOf(rawArm)` throws, `armCodec` catches and sets `emittedCodec = Option.none()`, causing `History.decode` to fall back to untyped `unescapeWireValue` instead of failing closed with `HistorySchemaError` (contrast `historyRunner.ts:365`, which refuses).

#### M7 — `History.encode` silently emits `null` for non-finite `Generated` metadata and returns `HistorySchemaError` for unknown arms on `Decoded<M>`
- **Locations:** `packages/metakit/src/historyEncode.ts:194,346-358,394`.
- **Description:** `encodeValue` copies `Generated.seed`/`bounds`/`assumptions` verbatim without finite checks, so non-finite values from a `Decoded<M>` (**H7**) silently stringify to `null`; and encoding a `Decoded<M>` `Sent` command with an unknown arm fails with `HistorySchemaError (reason: 'unsupported-declaration')` instead of `HistoryEncodeError (phase: 'schema')`.

---

### Low Findings

#### L1 — Unused exports: `containsRedacted` (`historyRedact.ts:51`) and `isRedactedBranch` (`historyWire.ts:23`) (Rule 34)
- **Locations:** `packages/metakit/src/historyRedact.ts:51`, `packages/metakit/src/historyWire.ts:23`.
- **Description:** `containsRedacted` has zero external consumers (called only inside `historyRedact.ts`), and `isRedactedBranch` re-exported from `historyWire.ts` has zero importers (all external callers import from `redactedFlow.ts`).

#### L2 — `seams.md` inaccuracy for History codec ("Key identity" and "Numeric and text portability")
- **Location:** `packages/metakit/docs/seams.md` (History codec column).
- **Description:** "Key identity" claims the codec *"writes a keyed list as the rows it holds; decoding checks them with the state's Schema, which holds the key rule"* — contradicted by **H2**. "Numeric and text portability" claims it *"writes the values a step gave as JSON, which holds no NaN or infinity and reads `-0` as `0`"*, whereas `historyEscape.ts` writes `metakit/NonFinite` for `-0` and `Schema.toCodecJson(Schema.Number)` writes `"NaN"`/`"Infinity"`/`"-Infinity"` strings (**H5**).

#### L3 — `inventory.md#L1019` stale `#905` defect note and undrawn boundary shapes
- **Location:** `packages/metakit/docs/inventory.md#L1019`.
- **Description:** The `/history` row still reports `#905` (*"all 351 die in `History.encode` and in `History.schema`'s encode instead of refusing by name"*) as an open defect, although `start` refusal by name was fixed in `historySchema.ts:147-155` and `historyEncode.ts:183-191`. Meanwhile, `history-codec-conformance.test.ts` still draws none of the Row 267 H boundary shapes (`Arr.keyed`, `Sets.of`, `Option`, `NullOr(Array)`, built-in declarations, `Authored`/`Generated`/`Witness` round-trips).

#### L4 — `equalWhyWire` / `sameSegments` / `sameOrigin` compare structured `SegmentWire.Key` via key-order-sensitive `JSON.stringify`
- **Locations:** `packages/metakit/src/historyWire.ts:354-375`, `packages/metakit/src/historyWitness.ts:411`, `packages/metakit/src/historyBuild.ts:335`.
- **Description:** `JSON.stringify(a) === JSON.stringify(b)` returns `false` for `{ _tag: 'Key', key: { a: 1, b: 2 } }` vs `{ _tag: 'Key', key: { b: 2, a: 1 } }` (**Probe L4**). Use `canonical` from `hash.ts` instead.

---

## Verbatim Probe Execution Log

Temporary probe file `packages/metakit/test/zz-probe-review-history.test.ts` (14 consolidated tests covering Groups A–D, M1–M4, and L4, following exploratory runs confirming `D5` `__proto__` safety, `D7` non-string/unbalanced JSON, `D8` escaped `optionalKey(Redacted)`, `B8` `UndefinedOr`/`optionalKey`/`OptionFromNullOr`, and `B9` recursive `Schema.suspend`) was executed with:
```powershell
npx vitest run packages/metakit/test/zz-probe-review-history.test.ts --project unit
```
and deleted immediately after logging (`Test-Path` returned `False`).

```text
 RUN  v5.1.2 C:/Users/Patrick/ui-sdk-work

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group A: History.schema(M) Contract & Security Boundary (H1) > A1: History.schema(M) retains live Redacted secrets on encode & toCodecJson fails on Redacted input
PROBE A1 History.schema raw input.pw live Redacted: true plaintext: INPUT_SECRET_456
PROBE A1 History.schema raw supplied.apiKey live Redacted: true plaintext: SUPPLIED_SECRET_789
PROBE A1 toCodecJson(History.schema) encode: FAILED: SchemaError: Expected JSON value

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group A: History.schema(M) Contract & Security Boundary (H1) > A2-A3: History.schema(M) fails to encode Authored invariants and decodes raw PortableArtifact that dies in verify/encode
PROBE A3 toCodecJson(History.schema) encode Authored w/ invariants: FAILED
PROBE A2 decoded invariant[0] keys: [ 'codecVersion', 'nodes' ] has .node: false
PROBE A2 verify exit: DIE=true FAIL=false
PROBE A2 re-encode exit: DIE=true FAIL=false

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group A: History.schema(M) Contract & Security Boundary (H1) > A4: History.schema(M) accepts hostile 0-entry Witness, client host-only arm, wrong input, __proto__ write-place, unescaped markers
PROBE A4 History.schema decode 0-entry Witness: true hostile Recorded: true

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group B: Honest Round-Trip Parity (H2, H3, H4, H5, H8) > B1: Arr.keyed fails History.decode on its own History.encode output (H2)
PROBE B1 start.rows isHeldList: true
PROBE B1 History.decode Recorded: {"phase":"schema","detail":"history does not match schema","_tag":"HistoryDecodeError"}
PROBE B1 History.decode Authored: {"phase":"schema","detail":"history does not match schema","_tag":"HistoryDecodeError"}
PROBE B1 direct codec error: SchemaError: Expected a keyed list by "id" |   at ["rows"]

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group B: Honest Round-Trip Parity (H2, H3, H4, H5, H8) > B2: Sets.of round-trip control check (passes)
PROBE B2 Sets.of decode instanceof Set: true verify: Agreed

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group B: Honest Round-Trip Parity (H2, H3, H4, H5, H8) > B4 & E7: childElementAst Union omission & childFieldAst Option.value exposure (H8)
PROBE B4a NullOr(Array) index path decode: {"phase":"write-place","detail":"entry 0: write place \"items.0.n\" is not a valid place of the state Schema","_tag":"HistoryDecodeError"}
PROBE B4b NullOr(Arr.keyed) keyed-field decode: {"phase":"write-place","detail":"entry 0: write place \"items\" is not a valid place of the state Schema","_tag":"HistoryDecodeError"}
PROBE B4c Option(Struct) forged ["box","value","a"]: ACCEPTED!
PROBE E7 NullOr(Array) Redacted double-escaped: {"items":[{"id":"1","secret":{"_tag":"Some","value":{"_id":"metakit/Escape","value":{"_id":"metakit/Redacted"}}}}]}
PROBE E7 NullOr(Array) unescaped Redacted decode: {"phase":"schema","detail":"history does not match schema","_tag":"HistoryDecodeError"}

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group B: Honest Round-Trip Parity (H2, H3, H4, H5, H8) > B5: Built-in allowlisted declarations (Date, ReadonlyMap, URL, BigDecimal, Schema.Class) (H3)
PROBE B5 Date verify: {"_tag":"Differs","entry":0,"fields":[{"_tag":"State","place":[]}]}
PROBE B5 ReadonlyMap encoded write: [{"kind":"path","path":["m"],"value":{}}] verify: {"_tag":"Differs","entry":0,"fields":[{"_tag":"State","place":[]}]}
PROBE B5 URL verify: {"_tag":"Differs","entry":0,"fields":[{"_tag":"State","place":[]}]}
PROBE B5 BigDecimal History.record: RangeError: Maximum call stack size exceeded
PROBE B5 plain Schema.Class History.schema: [metakit/history] custom-codec at state.p: a Schema.Class with a custom toCodecJson or toCodec annotation is refused because it may write redacted fields in clear

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group B: Honest Round-Trip Parity (H2, H3, H4, H5, H8) > B6: Authored Expect.admitted({ emitted }) skips ac.emitted and zero-emit check (H4)
PROBE B6 encoded: {"_tag":"Admitted","predicates":[],"emitted":{"_tag":"Some","value":[{"_tag":"Noted","note":{"_id":"Option","_tag":"Some","value":"hi"}}]}}
PROBE B6 decode: {"phase":"schema","detail":"entry 0 expected emitted record does not match schema","_tag":"HistoryDecodeError"}
PROBE B6 hash: {"_tag":"Unhashable","reason":"leaf","detail":"a class instance at /1/entries/0/expect/emitted/value/0/note"}
PROBE B6 zero-emit forged decode: ACCEPTED!

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group B: Honest Round-Trip Parity (H2, H3, H4, H5, H8) > B7 & E5: Union([Number, String]) silently corrupts "NaN"/"Infinity"/"-Infinity" strings into numbers (H5)
PROBE B7 in=string:NaN wire={"v":"NaN"} out=number:NaN
PROBE B7 in=string:Infinity wire={"v":"Infinity"} out=number:Infinity
PROBE B7 in=string:-Infinity wire={"v":"-Infinity"} out=number:-Infinity
PROBE B7 in=number:NaN wire={"v":"NaN"} out=number:NaN
PROBE B7 in=number:-0 wire={"v":{"_id":"metakit/NonFinite","value":"-0"}} out=number:-0
PROBE E5 metakit/NonFinite NaN decode: REFUSED

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group C & D: Security, Forged Wire, Rule 35, Redacted Invariants (H6, H7, H9, H10, M1-M4, L4) > D1: Forged ObservedWrites bypass DefinedValue and schema/kind validation (H6)
PROBE D1 forged writes accepted count: 6 w[0].value: undefined w[1].value isNaN: true

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group C & D: Security, Forged Wire, Rule 35, Redacted Invariants (H6, H7, H9, H10, M1-M4, L4) > C4 & D2: Generated accepts "NaN"/"Infinity"/"-Infinity" (re-encodes to null) and -0 breaks hash/Verified (H7)
PROBE D2 decoded: seed=NaN bounds=Infinity assumptions=-Infinity
PROBE D2 re-encoded seed: null re-decode: FAILED
PROBE C4 Generated -0 hash: {"_tag":"Unhashable","reason":"leaf","detail":"the number -0 at /1/assumptions/b"} verified: false

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group C & D: Security, Forged Wire, Rule 35, Redacted Invariants (H6, H7, H9, H10, M1-M4, L4) > D6 & E1: Rule 35 — throwing getters, cyclic objects, BigInt die in History.encode & History.schema (H9)
PROBE D6.2 encode throwing Raw getter: DIE=true FAIL=false
PROBE D6.3 encode cyclic Raw: DIE=true FAIL=false
PROBE E1 encode BigInt Raw: DIE=true FAIL=false
PROBE D6.4 History.schema decode cyclic: DIE=true FAIL=false
PROBE D6.7 History.schema decode throwing getter: DIE=true FAIL=false

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group C & D: Security, Forged Wire, Rule 35, Redacted Invariants (H6, H7, H9, H10, M1-M4, L4) > R3: Authored invariant Opt.isNone(st.secret) is FALSE on live start yet mints Verified after encode/decode (H10)
PROBE R3 live verify: {"_tag":"Differs","entry":"start","fields":[{"_tag":"Invariant","index":0}]} verified: false
PROBE R3 decoded verify: {"_tag":"Agreed","fidelity":"full","compared":0,"reached":{"admitted":0,"refused":{}}} verified: true

stdout | packages/metakit/test/zz-probe-review-history.test.ts > Group C & D: Security, Forged Wire, Rule 35, Redacted Invariants (H6, H7, H9, H10, M1-M4, L4) > M1-M4 & L4: excess keys, undeclared Option, Raw <redacted>, forged Rejected/Witness, equalWhyWire key-order
PROBE M1 excess stripped: {"n":1,"s":"ok"} Option in plain struct: {"p":{"_tag":"Some","value":1}}
PROBE M2 Raw live Redacted: {"_tag":"Raw","message":{"pw":"<redacted>"}}
PROBE M3/M4 forged Rejected accepted: true forged Witness accepted: true
PROBE L4 equalWhyWire key-order sensitive: false

 ✓  unit  packages/metakit/test/zz-probe-review-history.test.ts (14 tests) 342ms

 Test Files  1 passed (1)
      Tests  14 passed (14)
```

Additional passing control checks verified in exploratory runs (all clean):
- **Prototype pollution (`D5`):** `__proto__` in `start`, `input`, `pins.arms`, `pins.foreign`, `bounds`, `assumptions`, `writes`, and `Raw.message` stayed an own data property (`Object.hasOwn === true`, `Object.getPrototypeOf === Object.prototype`, `Object.prototype` unpolluted).
- **Absence & text controls (`B8`, `C4`, `D7`, `D8`):** `Schema.UndefinedOr`, `Schema.optional`, `Schema.optionalKey`, `Schema.OptionFromNullOr`, lone surrogates + NUL bytes, recursive `Schema.suspend` structs, non-string `json` (fails cleanly with `HistoryDecodeError`, `DIE=false`), unbalanced braces (`phase: 'json'`), `metakit/Undefined` at `optionalKey(Int)` (refused), and `metakit/Escape` wrapping `metakit/Redacted` at `optionalKey(Redacted)` (refused).
