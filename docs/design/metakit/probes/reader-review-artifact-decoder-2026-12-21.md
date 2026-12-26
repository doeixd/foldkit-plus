# Outside Reader + Security Review: `Artifact.decodeExpr`, `Artifact.decodeForSchema`, and `Artifact.decodeBundle`

- **Date:** 2026-12-21
- **Commit:** `8d81566e5`
- **Scope:** Wave 2 — Outside Reader + Security Review of `/artifact` answering readers (`Artifact.decodeExpr`, `Artifact.decodeForSchema`, `Artifact.decodeBundle`; inventory row at `packages/metakit/docs/inventory.md#L1018`, Plan §8 Entry 3, Rules 13, 20, 24, 32, 34, 35, 36).
- **Modules reviewed in full:**
  - `packages/metakit/src/artifactDecode.ts`
  - `packages/metakit/src/artifactClaims.ts`
  - `packages/metakit/src/bundleDecode.ts`
  - `packages/metakit/src/bundleSchema.ts`
  - `packages/metakit/src/bundleSlots.ts`
  - `packages/metakit/src/artifactSchema.ts`
  - `packages/metakit/src/writeHoldsCodec.ts`
  - Supporting modules inspected for exact cross-checks: `artifactEntry.ts`, `artifactWire.ts`, `artifactKinds.ts`, `artifactResult.ts`, `artifactCalls.ts`, `artifactTable.ts`, `artifactRegistry.ts`, `artifactEncode.ts`, `bundle.ts`, `bundleLoadable.ts`, `writeHolds.ts`, `writeHoldsOf.ts`, `ops/rec.ts`, `ops/recSchema.ts`, `ops/eval.ts`, `ops/rows.ts`, `ops/str.ts`, `ops/table.ts`, `exprMatch.ts`, `hash.ts`, `pathSchema.ts`, `heldRead.ts`, `passes/shapeKind.ts`, `abstract/recordFits.ts`.
- **Verdict:** **FAIL (Rework Required)** — **11 High**, **6 Medium**, **4 Low** findings across soundness, honest round-trip agreement with the reference, carried-claim enforcement, and Rule 13 / Rule 35 security hardening.

---

## Summary of Findings

| ID | Severity | Area | Summary |
| --- | --- | --- | --- |
| **H1** | High | Security / Soundness | Forged `HoldPlanDescriptor` in `rec.make` is hydrated and executed without validation against `result` Schema; violates `result` (`Option`, `Set`, stripped `Fields`) and leaks internal `Symbol(metakit/Absent)` |
| **H2** | High | Security / Soundness | `recordFits` in `artifactResult.ts` allows `rec.make` to bypass `Option` wrapping (`option: false`), struct-level `checks`, and non-nullable field constraints (via `If` or `Path` under `NullOr`) |
| **H3** | High | Soundness (Honest Round-Trip) | Honest `Rec.make` over `Schema.Union([Schema.Option(Int), Schema.String])` drops `OptionBeside` (`beside`) during encode/hydrate and evaluates differently from the reference (`Option.some(1)` vs `1`) |
| **H4** | High | Soundness / Keying (Rule 36) | `collectKeyedConstructors` keys `Key.by` builders only by `S:<field>`, colliding distinct composite key Schemas that share projection field names; honest decoded `Rec.make` refuses with `ill-typed` |
| **H5** | High | Security / Soundness (`#875`) | Inside `Match` narrowing, `chooseRead` and `checkForms` accept `[narrowed, wide]` independently; splicing narrowed `read` (`Unknown`) with wide `forms` (`'option'`) bypasses `#875` and unwraps undeclared Effect `Option` |
| **H6** | High | Security / Soundness (`#875`) | `narrowedRead` applies `readerAst` before `checkForms`, collapsing `Sets.of` / `Arr.keyed` from `'value'` to `'exact'` inside `Match` cases and permitting tampered `'option'`/`'storage'` forms |
| **H7** | High | Soundness + Security | `Rows` over `If` / `Related` / non-`keepsList` leaves `elementAst = None`: breaks ALL honest `Relation.*` and `Arr.*(If(...))` decodes with `ArtifactClaimError`, while letting forged `bound: 0, read: null` bypass `allowUntypedReads: false` and `#875` |
| **H8** | High | Soundness (Honest Round-Trip) | Dead-code branch ordering in `inferNodeKind` (`op.returns === 'operand'` before `arr.append`/`arr.include`/`arr.exclude`/`arr.move`) yields `'mixed'`, rejecting all honest decodes of those 4 core ops |
| **H9** | High | Soundness | `fitsResult` ignores list/set Schema checks (`isMinLength`, `isMaxLength`, `Expr.refine`, uniqueness) on `Rows(keep)`, `arr.with`, `arr.append`, `set.difference`, `set.intersect`, `set.union` |
| **H10** | High | Security / Canonicality | `decodeBundle` never calls `callsProblem`, accepting `Core` `Call` entries with arbitrary `calls` payloads and producing distinct accepted fingerprints for identical semantics |
| **H11** | High | Security (Rule 35) | `decodeExpr`, `decodeForSchema`, and `decodeBundle` read caller-supplied `raw` up to 3 times without isolating getters: throwing getters die as untracked Defects; changing getters bypass `boundJson` via TOCTOU |
| **M1** | Medium | Security / Wire Validation | `PortableLiteral` (`Schema.Record`) coerces non-plain class instances (`Date`, `Set`, `Map`, `Option.some`, `Option.none`) into plain objects `{}` / `{ value: 1 }` before `copyLiteral` runs, contradicting `docs/semantics.md` |
| **M2** | Medium | Soundness / Parity | `decodeBundle` runs `checkCaseLabels` in `rebuild` without `Match` narrowing scope, accepting invalid case labels on nested tagged unions that `decodeExpr` rejects |
| **M3** | Medium | Soundness (Honest Round-Trip) | `resolveRawSegments` does not unwrap `SchemaAST.isSuspend`, rejecting honest artifacts over suspended/recursive Schemas |
| **M4** | Medium | Soundness / Parity | `artifactDecode.ts` derives `PathNode.set` from wide `raw` instead of narrowed variant, dropping `PathNode.set` on `Sets.of` inside a `Match` case when a sibling variant declares `Schema.Array` |
| **M5** | Medium | Security / Wire Validation | `hydrateHoldPlan` accepts excess keys, non-boolean optional flags, and inconsistent/duplicate `Absence`/`Fields`/`Variants` descriptors |
| **M6** | Medium | Soundness / Wire Validation | `decodeExpr` does not validate `Rows.set` field names against `elementAst` (accepts undeclared fields and `'__proto__'`), and `valueFits` accepts excess undeclared keys on `Lit` structs |
| **L1** | Low | Canonicality | `decodeBundle` accepts non-canonical `requires: []` on transition writes even though `encodeTransitionBundle` omits `requires` when empty |
| **L2** | Low | Documentation Drift | `docs/semantics.md:107` and `docs/bundles.md:193` falsely claim `Path.read = null` passes by default |
| **L3** | Low | Rule 34 / De-slop | `bundleSlots.ts:129` exports unused `byCodeUnits` (0 importers), while 11 modules keep private copies of `byCodeUnits` |
| **L4** | Low | Consistency | `bundleDecode.ts:425` calls `boundJson` with `from = 0` and unfloored `maxStringLength` (unlike `artifactDecode.ts:115`'s `from = -3` and `Math.max(..., 80)`) |

---

## Rule 36 Census (`git grep` Evidence)

### 1. Who else decodes an expression, path, read claim, hold plan, or bundle?

Command:
```powershell
git grep -n -E "decode(Expr|ForSchema|Bundle|Loadable|Wire)|PortableArtifact|PortableBundle|hydrateHoldPlan|describeHoldPlan|ArtifactEntry" -- packages/metakit/src
```

Key results:
- **Expression / Artifact decoding:**
  - `packages/metakit/src/artifactDecode.ts:74,116,649,674` — primary `decodeExpr` / `decodeForSchema` (`Schema.decodeUnknownEffect(PortableArtifact)`).
  - `packages/metakit/src/historySchema.ts:11,415,447` — `decodeCoreStateExpr` / `decodeCorePostExpr` delegate to `decodeForSchema` and `decodeExpr` with `allowlist: { foreign: [] }`.
  - `packages/metakit/src/syntax.ts:103` — round-trip test harness delegates to `Artifact.decodeExpr`.
  - `packages/metakit/src/artifactCanonical.ts:22-56` — `fingerprint(PortableArtifact)` reads a `PortableArtifact` table via `tableProblem` + `tableHashes` without full claim/limit validation (documented as content-hash only).
- **Bundle / Loadable decoding:**
  - `packages/metakit/src/bundleDecode.ts:53,417,426` — primary `decodeBundle` (`Schema.decodeUnknownEffect(PortableBundle)`).
  - `packages/metakit/src/bundleLoadable.ts:108,116` — `decodeLoadable` delegates to `decodeBundle`.
  - `packages/metakit/src/hostJs.ts:156,189,488,494` — `jsHost` executes `PortableBundle` inside `BatchRequest<PortableBundle>` via `decodeBatchRequest(PortableBundle, ...)` without calling `decodeBundle` (assumes host transport schema + `codecVersion` check at line 363; does not run `checkReads` or `tableProblem`).
  - `packages/metakit/src/interpreterLoad.ts:288,347` — `Interpreter.load` reads `ArtifactEntry` directly from a `Loadable` (documented as trusting build output or prior `decodeLoadable`).
- **HoldPlan decoding / comparison:**
  - `packages/metakit/src/writeHoldsCodec.ts:95` — `hydrateHoldPlan` (sole wire decoder of `HoldPlanDescriptor`, called only from `artifactDecode.ts:269`).
  - `packages/metakit/src/abstract/recordFits.ts:18-22` — `holdCompatible` compares `describeHoldPlan(compiled.plan)` against `hold.descriptor` (only caller checking `rec.make` hold descriptor compatibility — **not used by `artifactDecode.ts` or `artifactResult.ts`**, which is root cause of **H1**!).
- **Wire value (non-AST) decoders (separate domain):**
  - `loweredObservedTable.ts:127,386`, `transitionObserveSchema.ts:289`, `hostWire.ts:445`, `historyEscape.ts:262` — decode runtime data wire escapes, not `Expr`/`Bundle` definitions.

### 2. What reads caller-supplied wire JSON / untrusted inputs, and does it enforce depth/size/prototype-pollution/claim limits (Rules 13 & 35)?

Command:
```powershell
git grep -n -E "decodeUnknown(Effect|Result|Sync)|JSON\.parse|boundJson|codecVersion" -- packages/metakit/src
```

Summary for the audited decoder boundary:
- `artifactDecode.ts:96-129`: checks `codecVersion` (`try/catch`), runs `boundJson(raw, ..., -3)` (depth + value count + string floor 80), then `decodeWire(raw, { onExcessProperty: 'error' })`, then `boundStrings(nodes, limits.maxStringLength)`, `tableProblem`, `callsProblem`, `measureTable`.
  - **Rule 35 failure (H11):** reads `raw` 3 times (`codecVersion` -> `boundJson` -> `decodeWire`) without copying once through a single-read traversal; throwing getters die as untracked Defects and changing getters bypass `boundJson`.
  - **Rule 13 failure (H1, H5, H6, H7, M1):** `HoldPlanDescriptor` is unchecked against `result`; `Schema.Record` coerces class instances to plain objects before `copyLiteral`; `Rows` over `If`/`Related` bypasses `allowUntypedReads: false` and `checkForms`; `Match` narrowing leaks `'option'`/`'exact'` forms.
- `bundleDecode.ts:423-496`: checks `codecVersionError(raw)`, runs `boundJson(raw, profile.limits)`, then `decodeWire(raw, { onExcessProperty: 'error' })`, checks `slots`/`writes`/`emits`/`interfaceSize` counts, `boundStrings(bundle.nodes, ...)`, `tableProblem`, `measureTable`, `checkExprBundle`/`checkTransitionBundle`, `slots` equality, `tableHashes` + `fingerprint`.
  - **Rule 35 failure (H11):** same 3-read pattern; `boundStrings` does not re-check bundle-level strings (`fingerprint`, `profile`, `slots`, `writes`, `emits`, `state`/`input`/`supplied`) after `decodeWire` re-reads `raw`.
  - **Missing canonicality check (H10):** `callsProblem` is never called.
- **Prototype-pollution defenses:** `decodeExpr` uses `Object.hasOwn(options.env, slice)` (`artifactDecode.ts:661`), `Object.hasOwn(coreOps, id)` (`ops/table.ts:80`), `propertySignatures.find` (`artifactKinds.ts:32`), and `setOwn` via `Object.defineProperty` (`artifactWire.ts:74-85`) — **Probe E3** confirmed `__proto__` in `Lit` stays an own property and does not pollute `Object.prototype`. However, `Rows.set` accepts `'__proto__'` and undeclared field names without checking `elementAst` (**M6**).

### 3. Concept Census in the Decoder Modules (Rule 32)

Command:
```powershell
git grep -n -E "Option\.isOption|Option\.getOrNull|SchemaAST\.is(Null|Undefined|Optional)|Schema\.is\(|isPlain|__proto__|Object\.entries|Object\.keys|Object\.values|Object\.fromEntries|Reflect\.get" -- packages/metakit/src/artifactDecode.ts packages/metakit/src/artifactClaims.ts packages/metakit/src/bundleDecode.ts packages/metakit/src/bundleSchema.ts packages/metakit/src/bundleSlots.ts packages/metakit/src/artifactSchema.ts packages/metakit/src/writeHoldsCodec.ts packages/metakit/src/artifactWire.ts packages/metakit/src/artifactEntry.ts packages/metakit/src/artifactKinds.ts packages/metakit/src/artifactResult.ts
```

Findings from concept census:
- **Absence / nullability:** `bundleSlots.ts` consumes `absenceOf` (`absence.ts`), `artifactClaims.ts` consumes `formOf` (`pathSchema.ts`) and `formAt` (`heldRead.ts`). However, `artifactKinds.ts` (`lines 13, 44, 49, 91, 202-206`) and `artifactResult.ts` (`lines 44, 76, 224, 235`) inspect `SchemaAST.isNull` / `SchemaAST.isUndefined` / `SchemaAST.isOptional` directly rather than going through `absenceOf` (e.g., `artifactResult.ts:235` checks `SchemaAST.isOptional(type)` for `omitNull` instead of `absenceOf(type).absentWrite === 'omit'`, and `artifactKinds.ts:13` ignores `SchemaAST.isSuspend`).
- **Plain object check:** `artifactWire.ts:69` defines its own private `isPlainObject`, while `writeHoldsCodec.ts:10` imports `isPlainRecord` from `writeHoldRun.ts`, and `build.ts` exports `isPlainObject` from `plain.ts` (three copies of plain-object recognition across the codebase).
- **Schema.is:** `artifactResult.ts:48` calls `Schema.is(Schema.make(ast))(value)` only for scalar primitives (`Number`, `String`, `Boolean`), consistent with `seams.md`'s stated exception.

### 4. Export Consumer Census (Rule 34)

Command:
```powershell
git grep -n -E "^export " -- packages/metakit/src/artifactDecode.ts packages/metakit/src/artifactClaims.ts packages/metakit/src/bundleDecode.ts packages/metakit/src/bundleSchema.ts packages/metakit/src/bundleSlots.ts packages/metakit/src/artifactSchema.ts packages/metakit/src/writeHoldsCodec.ts
```
Cross-checked against all imports in `packages/`, `examples/`, and `skills/`:
- **`artifactDecode.ts`**: `decodeExpr`, `decodeForSchema` — re-exported by `artifact.ts`, consumed by `historySchema.ts`, `syntax.ts`, examples, tests.
- **`artifactClaims.ts`**: `Narrowing`, `narrowedRead`, `caseNarrowings`, `codecVersionError`, `narrowingProjector`, `chooseRead`, `checkForms`, `checkRead`, `checkCalls` — all consumed by `artifactDecode.ts` and/or `bundleDecode.ts`.
- **`bundleDecode.ts`**: `decodeBundle` — re-exported by `artifact.ts`, consumed by `bundleLoadable.ts`, examples, tests.
- **`bundleSchema.ts`**: `PortableSlot`, `PortableExprBundle`, `WriteRequirement`, `PortableAbsence`, `PortableTransitionBundle`, `PortableBundle`, `BundleWrite`, `BundleRefusedError`, `Refusal`, `BundleError` — all consumed across `artifact.ts`, `bundle.ts`, `bundleDecode.ts`, `bundleSlots.ts`, `bundleLoadable.ts`, `conformanceVectors.ts`, `hostJs.ts`, `interpreterLoad.ts`.
- **`bundleSlots.ts`**: `Part`, `Checked`, `checkParts`, `WriteTerm`, `predicateRefusals`, `writeOf` — consumed by `bundle.ts` and `bundleDecode.ts`. **`byCodeUnits` (`bundleSlots.ts:129`) has ZERO external consumers** (Finding **L3**).
- **`artifactSchema.ts`**: all 15 exports consumed across `artifact.ts`, `artifact*.ts`, `bundle*.ts`, `historySchema.ts`, `schemaInterface.ts`, `*Hash.ts`.
- **`writeHoldsCodec.ts`**: `KeyedConstructor`, `collectKeyedConstructors`, `hydrateHoldPlan` — all consumed by `artifactDecode.ts`.

### 5. Map / Table / Registry Keying Census (Rule 36)

Command:
```powershell
git grep -n -E "new (Weak)?Map|new Set|keyedLookupKey|memoKey|narrowingKey|pathKey|byKey|entryKey" -- packages/metakit/src/artifactDecode.ts packages/metakit/src/artifactClaims.ts packages/metakit/src/bundleDecode.ts packages/metakit/src/bundleSlots.ts packages/metakit/src/writeHoldsCodec.ts packages/metakit/src/artifactRegistry.ts packages/metakit/src/artifactEntry.ts packages/metakit/src/artifactTable.ts
```

| Structure | File & Line | Key | Collision / Correctness Assessment |
| --- | --- | --- | --- |
| `cachedKeyedConstructors` | `writeHoldsCodec.ts:20-31`, `artifactDecode.ts:242` | `keyedLookupKey(field, structured)` = `` `${structured ? 'S' : 'K'}:${field}` `` | **DEFECT (H4):** Drops key Schema identity; two distinct `Key.by` lists with the same projected field names collide on `S:<field>`. |
| `memo` (DAG decode) | `artifactDecode.ts:208-218` | `[index, narrowingKey(index, narrowed), ...freeBinderIds].join(',')` | Safe: `narrowingKey` uses `:` and `|`, never `,`; binder IDs are unique ints. |
| `done` (bundle `checkReads`) | `bundleDecode.ts:174,193` | `` `${index},${narrowingKey(index, narrowed)}` `` | Safe: no binders in bundles (`outsideProfile` rejects `bound !== undefined`). |
| `prefixByKey` | `artifactClaims.ts:152` | `JSON.stringify(prefix)` | Safe: injective for `ReadonlyArray<string>`. |
| `byKey` (`tableProblem` / `tableWith`) | `artifactEntry.ts:91,110`, `artifactTable.ts:133` | `entryKey(entry)` = `canonical(entry)` | Safe (except `-0` falls back to `JSON.stringify`, though `tableProblem` catches mismatch). |
| `found` (`pathsOf`) | `bundleSlots.ts:128,136` | `pathKey(segments)` = `JSON.stringify(segments)` | Safe: injective for `ReadonlyArray<string>`. |
| `OperationRegistry.operations` | `artifactRegistry.ts:42,73` | `Node.foreignName({ id, version })` (`id@version`) + secondary match on `calls` digest for generic instantiations | Safe: rejects conflicting non-generic registrations; disambiguates generic instantiations by signature digest. |
| `receiverReads` | `artifactDecode.ts:200` | `WeakMap<Node.PathNode, Option<AST>>` | Safe: keyed by newly constructed `PathNode` identity. |

---

## Detailed Findings

### High Findings

#### H1 — Unvalidated forged `HoldPlanDescriptor` on `rec.make` violates `result` Schema and leaks internal `Symbol(metakit/Absent)`
- **Locations:**
  - `packages/metakit/src/artifactDecode.ts:242-271` (`restoreRecMakeSpec`)
  - `packages/metakit/src/artifactResult.ts:210-237` (`recordFits`)
  - `packages/metakit/src/ops/rec.ts:91-97` (`makeOp.evaluate`)
- **Class:** Rule 13 (untrusted wire data trusted without validation against receiver's Schema); Rule 32 (hold compatibility check exists in `abstract/recordFits.ts:18-22` as `holdCompatible` but is not invoked by the artifact decoder).
- **Description:**
  `restoreRecMakeSpec` hydrates any wire `HoldPlanDescriptor` found in the 4th element of a `rec.make` field tuple (`[name, option, omitNull, descriptor]`) and attaches it onto `FieldHoldKey` via `attachFieldHold`. Neither `restoreRecMakeSpec` nor `fitsResult`/`recordFits` checks that the hydrated `HoldPlan` matches `writePlanOf(fieldType, [])` for the receiver's `result` Schema.
  An attacker controlling wire JSON can inject arbitrary `HoldPlanDescriptor`s onto any `rec.make` field:
  1. Injecting `{ _tag: 'Option', inner: { _tag: 'Absence', write: 'null', forms: ['null'], inner: null } }` onto a `Schema.Int` field passes `decodeForSchema(..., { result: Schema.Struct({ x: Schema.Int }) })` and evaluates to `{ x: Option.some(42) }`, violating `result` (**Probe A1**).
  2. Injecting `{ _tag: 'Absence', write: 'omit', forms: ['omitted'], inner: null }` onto a nullable field with `omitNull: false` and `Lit(null)` passes decode and executes `meta.hold(null)` -> returns the internal sentinel `leftOut` (`Symbol(metakit/Absent)`). Because `ops/rec.ts:92-95` does not check `value === leftOut`, the sentinel leaks directly into the returned JS object as `{ x: Symbol(metakit/Absent) }` (**Probe A2**).
  3. Injecting `{ _tag: 'Set', element: null }` onto a `Schema.Array(Schema.Int)` field or `{ _tag: 'Fields', fields: [], rest: null, known: [], closed: true }` onto a `Schema.Struct({ a: Schema.Int })` field passes decode and returns `{ xs: Set { 1, 2 }, sub: {} }` (**Probe A3**).
- **Minimal reproduction:** Probes A1, A2, A3 below.

#### H2 — `recordFits` in `artifactResult.ts` allows `rec.make` to bypass `Option` wrapping, struct-level checks, and non-nullable field constraints
- **Locations:**
  - `packages/metakit/src/artifactResult.ts:210-237` (`recordFits`)
  - `packages/metakit/src/artifactResult.ts:242` (`fits` on `Lit(null)`)
- **Class:** Soundness of `fitsResult` (`decodeExpr` / `decodeForSchema` promises: *"The expression must be proven to give only values of `result`"*).
- **Description:**
  1. **Unwrapped `Option` field (`Probe A4`):** At `artifactResult.ts:236`, `if (option !== true) return fieldFits(value, type)`. When `type` is `Schema.Option(Schema.Int)` and the wire spec sets `option: false`, `valueFits(42, Schema.Option(Schema.Int))` unwraps `optionInner` (`artifactResult.ts:42`) and returns `true`! Decode succeeds for `result: Schema.Struct({ opt: Schema.Option(Schema.Int) })`, and evaluation returns `{ opt: 42 }` (`Option.isOption` is `false`, `Schema.is(Target)` is `false`).
  2. **Ignored struct-level checks (`Probe A5`):** `recordFits` never checks `(member.checks ?? []).length > 0` (unlike `valueFits` at line 79). For `Schema.Struct({ a: Schema.Int }).check(PositiveA)`, `rec.make([['a', false]], -999)` decodes and evaluates to `{ a: -999 }`.
  3. **Nullable non-`Lit` field values (`Probe A6`):** `fieldFits` only rejects `Lit(null)`; for any non-`Lit` node (`If(true, null, 1)` or `Path('maybe.x')` where `maybe` is `NullOr(Struct({ x: Int }))`), `fits(value, Schema.Int)` returns `true` because `fitsResult` ignores `null` outcomes. `rec.make` then builds a non-null record `{ a: null }` that violates `Schema.Struct({ a: Schema.Int })`.
- **Minimal reproduction:** Probes A4, A5, A6 below.

#### H3 — Honest round-trip divergence: `Rec.make` over `Schema.Union([Schema.Option(Int), Schema.String])` drops `beside` and evaluates differently after decode
- **Locations:**
  - `packages/metakit/src/writeHolds.ts:48-50,755-759` (`HoldPlan.Option.beside`, `describeHoldPlan`)
  - `packages/metakit/src/writeHoldsCodec.ts:119-123` (`hydrateHoldPlan` `'Option'` arm)
- **Class:** Reader-agreement failure (decoded expression disagrees with `Expr.evalResult` of the original honest expression).
- **Description:**
  `writeHoldsOf.ts` attaches `beside: OptionBeside` onto `HoldPlan.Option` for unions combining `Option` with non-`Option` members (`Schema.Union([Schema.Option(Schema.Int), Schema.String])`). `describeHoldPlan` omits `beside`, and `hydrateHoldPlan` leaves `beside: undefined`. At evaluation time (`writeHolds.ts:265`), `onlyIfOption === true && beside === undefined` returns the raw value unwrapped instead of calling `storedInside`.
  Encoding `Rec.make(Schema.Struct({ u: Schema.Union([Schema.Option(Schema.Int), Schema.String]) }), { u: row.n })` and decoding it with `decodeExpr` succeeds, yet on `{ row: { n: 1 } }`:
  - Original evaluates to `{ u: Option.some(1) }` (`Schema.is` = `true`)
  - Decoded evaluates to `{ u: 1 }` (`Schema.is` = `false`)
- **Minimal reproduction:** Probe A7 below.

#### H4 — Honest round-trip failure: `collectKeyedConstructors` keys `Key.by` builders only by `S:<field>`, colliding distinct composite key Schemas
- **Locations:**
  - `packages/metakit/src/writeHoldsCodec.ts:20-31,144` (`keyedLookupKey`, `collectKeyedConstructors`, `hydrateHoldPlan`)
  - `packages/metakit/src/artifactDecode.ts:239-250` (`getKeyedConstructors`)
- **Class:** Rule 36 keying collision (table keyed by partial name instead of full identity).
- **Description:**
  `keyedLookupKey(field, structured)` returns `` `${structured ? 'S' : 'K'}:${field}` ``. When `rootAst` and/or `options.result.ast` contain two `Arr.keyed(..., Key.by(...))` lists with the same projected field names (e.g., `RowA = { a: Int, b: Boolean }` and `RowB = { a: Boolean, b: Int }`, both `Key.by(r => [r.a, r.b])`), `collectKeyedConstructors` overwrites `'S:a,b'` with the second list's key codec. Hydrating `Rec.make` then binds `xs` to `ys`'s `Key.by` codec; evaluating the decoded expression on honest data refuses with `Refusal { reason: 'ill-typed', at: 'keyed', detail: 'expected a key admitted by Key.by, got an array' }` while the original succeeds.
- **Minimal reproduction:** Probe A8 below.

#### H5 — `Match` narrowing + `checkForms` cross-candidate splice bypasses `#875` and unwraps undeclared Effect `Option`
- **Locations:**
  - `packages/metakit/src/artifactDecode.ts:299-301,327-331`
  - `packages/metakit/src/bundleDecode.ts:199-208`
  - `packages/metakit/src/artifactClaims.ts:262-287` (`checkForms`)
- **Class:** Security / Soundness (`#875` carried-form claim bypass; `chooseRead` and `checkForms` validate against the union of candidates independently rather than against the single matched candidate).
- **Description:**
  Inside a `Match` case on a union's tag, `chooseRead` accepts a `Path.read` matching EITHER `narrowed` OR `wide`, and `checkForms` independently checks each position's form against `[narrowed, wide]` (`own.some(form => form === claimed || form === 'exact')`).
  For a tagged union `A: { _tag: 'A', x: Schema.Unknown }` (`'value'`) | `B: { _tag: 'B', x: Schema.Option(Schema.Int) }` (`'option'`), an attacker sends `Path(['u', 'x'])` inside case `'A'` with `read = interface(Unknown)` (matching `narrowed`) and `forms = ['exact', 'exact', 'option']` (matching `wide`). Both `chooseRead` and `checkForms` pass! Evaluating the decoded expression on `{ u: { _tag: 'A', x: Option.some(99) } }` unwraps the undeclared `Option` and returns `Success(99)` instead of refusing `unsupported` (`an Effect Option where its Schema declares none`).
- **Minimal reproduction:** Probe B2 below.

#### H6 — `narrowedRead` applies `readerAst` before `checkForms`, turning `Sets.of` / `Arr.keyed` from `'value'` into `'exact'` inside `Match` cases
- **Locations:**
  - `packages/metakit/src/artifactClaims.ts:57,262-287` (`narrowedRead`, `checkForms`)
  - `packages/metakit/src/artifactDecode.ts:300`
  - `packages/metakit/src/bundleDecode.ts:207`
- **Class:** Security / Soundness (`#875` carried-form claim bypass; raw vs reader AST confusion).
- **Description:**
  `narrowedRead` resolves segments with `resolveAstSegments` (which applies `readerAst`, converting `Sets.of` and `Arr.keyed` `SchemaAST.Declaration` nodes into `SchemaAST.Arrays`). `formOf` returns `'value'` for `Declaration` (raw AST, as `Path.from` computes) but `'exact'` for `Arrays` (reader AST). Because `checkForms` treats `'exact'` as accepting any claimed form (`form === 'exact'`), tampering the `forms` of a narrowed `Sets.of` or `Arr.keyed` path inside a `Match` case from `'value'` to `'option'` or `'storage'` passes both `decodeExpr` and `decodeBundle`.
  On `{ row: { u: { _tag: 'A', tags: Option.some(['x']) } } }`, the honest expression refuses with `unsupported` (`an Effect Option where its Schema declares none`), while the tampered decoded expression evaluates to `Success(1)`!
- **Minimal reproduction:** Probe B3 below.

#### H7 — `Rows` fold over `If` / `Related` / non-`keepsList` leaves `elementAst = None`, breaking honest round-trips AND bypassing `allowUntypedReads: false` & `#875`
- **Locations:**
  - `packages/metakit/src/artifactDecode.ts:442-460,512-555` (`resolvePath`, `rebuildRows`)
  - `packages/metakit/src/artifactResult.ts:116-135` (`listAstOf`)
- **Class:** Soundness (honest round-trip failure) + Security (claim & untyped-read bypass).
- **Description:**
  `rebuildRows` only populates `elementAst` when `rows.over._tag === 'List'` and `listAstOf(source)` succeeds (which handles only `Path`, `keepsList` core ops, and `keep`/`patch` folds). For `RowsOver.Related` (`Relation.*`), `If(cond, listA, listB)`, `Match`, `arr.include`, `arr.exclude`, or `Lit([...])`, `elementAst` stays `Option.none()`. This causes two opposite failures:
  1. **Every honest `Relation.*` fold and `Arr.*(If(...))` fails `decodeExpr` (`Probes B1a, B5`):** The encoder writes the element's real `read` and `forms` (`['exact', 'exact']`) on bound paths, and `decodeExpr` refuses them with `ArtifactClaimError` (`path "qty" carries the form exact at position 0, where a read with no Schema reads storage`). Directly contradicts `docs/semantics.md:97` ("Round-trips all non-`Opaque` nodes").
  2. **Forged bound paths bypass `allowUntypedReads: false`, field existence, and `#875` (`Probe B1b`):** Inside `Rows` over `If(flag, a, b)` where `a, b: Array(Struct({ secret: Unknown }))`, an attacker sends `{ _tag: 'Path', segments: ['secret'], bound: 0, read: null }` (forms stripped). Because `wide` is `Option.none()`, `allowUntypedReads: false` does NOT trigger, segment existence is NOT checked, and `forms` defaults to `'storage'`, silently unwrapping an undeclared `Option.some('leaked')`!
- **Minimal reproduction:** Probes B1a, B1b, B5 below.

#### H8 — Dead-code branch ordering in `inferNodeKind` rejects ALL honest `arr.append`, `arr.include`, `arr.exclude`, `arr.move` expressions
- **Locations:**
  - `packages/metakit/src/artifactKinds.ts:141-155` (`inferNodeKind`)
- **Class:** Soundness / Logic defect (unreachable code).
- **Description:**
  In `inferNodeKind`, `if (op.returns === 'operand')` (lines 141–143) precedes `if (op.id === 'arr.append' || op.id === 'arr.include' || op.id === 'arr.exclude' || op.id === 'arr.move' || op.id === 'set.union' || op.id === 'set.intersect' || op.id === 'set.difference')` (lines 144–155). Because all 7 operators declare `returns: 'operand'`, lines 144–155 are completely unreachable! For `arr.append(xs, 9)`, `arr.include(xs, 9)`, `arr.exclude(xs, 9)`, and `arr.move(xs, 0, 1)`, `joinKinds('array', 'number')` evaluates to `'mixed'`, causing `kindCompatible('mixed', Array(Int))` to return `false` and reject every honest encoded artifact with `ArtifactDecodeError (phase: 'type', 'decoded expression has kind "mixed"')`.
- **Minimal reproduction:** Probe C2 below.

#### H9 — `fitsResult` ignores list/set-level Schema checks on `Rows(keep)`, `arr.with`, `arr.append`, `set.difference`, `set.intersect`, `set.union`
- **Locations:**
  - `packages/metakit/src/artifactResult.ts:276-308` (`fitsResult`)
- **Class:** Soundness of result-Schema proof (`decodeExpr` / `decodeForSchema`).
- **Description:**
  `fitsResult` approves `Rows(keep)`, `set.difference`, `set.intersect`, `arr.move` whenever the source list fits `target`, and approves `arr.with` / `arr.append` whenever the source list fits `target` and the new element fits `arrayElementAst(target)`. None of these arms check whether `target` carries length, uniqueness, or refinement checks (`(readerAst(target).checks ?? []).length > 0`).
  - `Arr.keep(row.xs, () => false)` on `Schema.Array(Schema.Int).check(Schema.isMinLength(2))` decodes and returns `[]` (**Probe C1**, `Schema.is(Min2)` is `false`).
  - `set.difference(row.xs, row.xs)` on `Schema.Array(Schema.Int).check(Schema.isMinLength(1))` decodes and returns `[]` (**Probe C2c**, `Schema.is(Min1)` is `false`).
- **Minimal reproduction:** Probes C1, C2c below.

#### H10 — `decodeBundle` omits `callsProblem`, accepting non-canonical `Core` `Call` entries with arbitrary `calls` values and altered fingerprints
- **Locations:**
  - `packages/metakit/src/bundleDecode.ts:482-484` (missing `callsProblem` loop that `artifactDecode.ts:122-125` performs)
- **Class:** Security / Canonicality (two decoders of `ArtifactEntry` diverge on wire invariants).
- **Description:**
  `ArtifactEntry`'s `Call` schema marks `calls` as `Schema.optionalKey(Calls)` with comment *"Present exactly when `op` is foreign."* `decodeExpr` enforces this via `callsProblem(entry)`. `decodeBundle` never calls `callsProblem(entry)`. Because `tableHashes` hashes the entire `ArtifactEntry` including `calls`, an attacker can attach any `calls: 'forged-core-calls-payload'` (or `calls: null`) to a `Core` `Call` entry, recompute `fingerprint`, and pass `decodeBundle` with a bundle that `encodeExprBundle` / `encodeTransitionBundle` could never produce — giving the same semantic expression/transition arbitrarily many valid accepted fingerprints!
- **Minimal reproduction:** Probe D1 below.

#### H11 — Rule 35 violation: `decodeExpr`, `decodeForSchema`, and `decodeBundle` read `raw` up to 3 times without isolating getters (untracked Defects + TOCTOU bypass of `boundJson`)
- **Locations:**
  - `packages/metakit/src/artifactDecode.ts:96-116`
  - `packages/metakit/src/bundleDecode.ts:423-428`
  - `packages/metakit/src/artifactWire.ts:26-66` (`boundJson`)
- **Class:** Rule 35 (caller-supplied value read multiple times; getter not isolated) + Rule 13 (resource-limit TOCTOU).
- **Description:**
  1. **Untracked Defects (`Probe E1`):** Only `codecVersion` is read inside `try/catch`; `boundJson` invokes `Object.entries(at)` and array iteration with no `try/catch`. Passing `{ codecVersion: 3, get nodes() { throw new Error('getter-exploded') } }` causes both `decodeExpr` and `decodeBundle` to **die** (`Cause.hasDies === true, Cause.hasFails === false`) instead of failing with `ArtifactDecodeError`.
  2. **TOCTOU bypass of `boundJson` (`Probe E2`):** `raw` is traversed once by `boundJson` and a second time by `decodeWire` (`Schema.decodeUnknownEffect`). A getter that returns a benign value on read 1 and a hostile payload on read 2 completely bypasses `boundJson`:
     - In `decodeExpr`, an 80-deep object enters `decodeWire` past `boundJson` (`maxDepth: 5`), only caught later by `measureTable`.
     - In `decodeBundle`, a 200 KB `fingerprint` string passes `boundJson` on read 1 and is read by `decodeWire` on read 2; because `boundStrings` only inspects `bundle.nodes`, the 200 KB string escapes ALL limit checks and is echoed verbatim into `BundleRefusedError.refusals[0].detail`!
- **Minimal reproduction:** Probes E1, E2 below.

---

### Medium Findings

#### M1 — `PortableLiteral` (`Schema.Record`) silently coerces class instances (`Date`, `Set`, `Map`, `Option`) into plain objects instead of rejecting them
- **Locations:** `packages/metakit/src/artifactSchema.ts:132-139`, `packages/metakit/src/artifactDecode.ts:116`, `packages/metakit/src/bundleDecode.ts:426`, `packages/metakit/src/artifactWire.ts:69,131`
- **Description:** `Schema.decodeUnknownEffect(PortableArtifact)` decodes `Schema.Record(Schema.String, PortableLiteral)` by iterating enumerable own string keys of any non-null object and constructing a new plain object. Thus `new Date(0)`, `new Set([1])`, `new Map([['a', 1]])`, and `Option.none()` silently become `{}`, and `Option.some(1)` silently becomes `{ value: 1 }` BEFORE `copyLiteral`'s `isPlainObject` check ever runs! This directly contradicts `docs/semantics.md:107` ("class instances are always rejected").
- **Minimal reproduction:** Probe E4 below.

#### M2 — `decodeBundle` runs `checkCaseLabels` in `rebuild` without `Match` narrowing scope
- **Locations:** `packages/metakit/src/bundleDecode.ts:144-156` vs `packages/metakit/src/artifactDecode.ts:386-403`
- **Description:** `bundleDecode.ts` runs `checkCaseLabels` inside `rebuild`, which has no `scope.narrowed` and resolves every `Path` against the wide root AST. On nested tagged unions where an outer `Match` narrows `u.inner._tag` to `'X' | 'Y'` (while sibling variant `B` has `'Z' | 'W'`), `decodeBundle` accepts an inner `Match` arm `'Z'` under case `'A'`, whereas `decodeExpr` rejects it as `"Z" is not a value of u.inner._tag`.
- **Minimal reproduction:** Probe D3 below.

#### M3 — `resolveRawSegments` does not unwrap `SchemaAST.isSuspend`
- **Locations:** `packages/metakit/src/artifactKinds.ts:8-15,27-62`
- **Description:** `unwrapNullable` calls `readerAst` and `optionInner` but never calls `unwrapSuspend` (unlike `artifactResult.ts:16`). Any honest expression reading through a `Schema.suspend(() => ...)` field encodes cleanly via `encodeExpr` and then fails `decodeExpr` / `decodeForSchema` with `ArtifactDecodeError (phase: 'scope', 'does not exist in the target environment Schema')`.
- **Minimal reproduction:** Probe B4 below.

#### M4 — `artifactDecode.ts` computes `PathNode.set` from wide `raw` instead of the narrowed variant
- **Locations:** `packages/metakit/src/artifactDecode.ts:332`
- **Description:** Inside a `Match` case where variant `A` declares `tags: Sets.of(Schema.String)` and variant `B` declares `tags: Schema.Array(Schema.String)`, `raw` is the union of both so `readOf(raw.value).set` is `undefined`. The decoded `PathNode` drops `.set` (`origPathA.set defined: true, decPathA.set defined: false`), which is read by `ops/partial.ts:382`, `ops/leftover.ts:72`, and `Path.set`.
- **Minimal reproduction:** Probe B6 below.

#### M5 — `hydrateHoldPlan` accepts excess properties, non-boolean optional flags, and inconsistent `Absence`/`Fields`/`Variants` descriptors
- **Locations:** `packages/metakit/src/writeHoldsCodec.ts:95-248`
- **Description:** Unlike `PortableArtifact` (`onExcessProperty: 'error'`), `hydrateHoldPlan` ignores unknown keys on every `HoldPlanDescriptor` tag, silently coerces non-boolean `onlyIfOption`/`fallbackOnIllTyped`/`closed` (e.g., `'not-a-bool'` -> `undefined`/`false`), and does not validate `Absence.forms` canonicality/uniqueness or consistency with `Absence.write`.
- **Minimal reproduction:** Probe A9 below.

#### M6 — `decodeExpr` does not validate `Rows.set` field names against `elementAst`, and `valueFits` accepts excess keys on `Lit` structs
- **Locations:** `packages/metakit/src/artifactDecode.ts:582-584`, `packages/metakit/src/artifactResult.ts:68-82`
- **Description:** `rebuildRows` accepts any string key in `rows.set` (including undeclared field names and `'__proto__'`; **Probe E3** confirms `patch` adds `undeclared` and an own `'__proto__'` key to patched rows, though `Object.prototype` is not polluted). Separately, `valueFits` checks only declared `propertySignatures` on `Lit` objects, admitting `{ a: 1, extra: 'undeclared' }` for `Schema.Struct({ a: Schema.Int })` (**Probe C3**), outside the `covers` domain.

---

### Low Findings

#### L1 — `decodeBundle` accepts non-canonical `requires: []` on transition writes
- **Location:** `packages/metakit/src/bundleDecode.ts:404-415`
- **Description:** `writeOf` (`bundleSlots.ts:407`) omits `requires` when empty, but `decodeBundle` compares `JSON.stringify(write.requires ?? []) === JSON.stringify(given.requires ?? [])`, accepting non-canonical `requires: []` (**Probe D2**).

#### L2 — Stale documentation claims `read: null` passes by default
- **Locations:** `packages/metakit/docs/semantics.md:107`, `packages/metakit/docs/bundles.md:193`
- **Description:** Both documents state that a `Path` carrying `read: null` claims no Schema and passes. Since the 2026-12-15 security fix, `decodeExpr`/`decodeForSchema` refuse `read: null` unless `allowUntypedReads: true` is passed, and `decodeBundle` always refuses `read: null` whenever `env` resolves a Schema.

#### L3 — Unused export `byCodeUnits` in `bundleSlots.ts` (Rule 34)
- **Location:** `packages/metakit/src/bundleSlots.ts:129`
- **Description:** `export const byCodeUnits` has zero importers in the repository (11 other files define their own local `const byCodeUnits`). Remove `export` or centralize into a leaf helper.

#### L4 — Asymmetric `boundJson` depth offset and string floor between `decodeExpr` and `decodeBundle`
- **Locations:** `packages/metakit/src/artifactDecode.ts:115` vs `packages/metakit/src/bundleDecode.ts:425`
- **Description:** `decodeExpr` passes `from = -3` and `maxStringLength: Math.max(limits.maxStringLength, 80)` to `boundJson`, whereas `decodeBundle` passes `from = 0` and unfloored `profile.limits.maxStringLength`. Custom profiles with small `maxStringLength` (< 71) fail on valid `sha256:` fingerprints, and literals at depth `maxDepth - 2` are rejected at `boundJson` despite passing `measureTable`.

---

## Verbatim Probe Execution Log

Temporary probe file `packages/metakit/test/zz-probe-review-artifact-decode.test.ts` (28 tests across Groups A–E) was executed with:
```powershell
npx vitest run packages/metakit/test/zz-probe-review-artifact-decode.test.ts --project unit
```
and deleted immediately after logging (`Test-Path` returned `False`).

```text
 RUN  v5.1.2 C:/Users/Patrick/ui-sdk-work

stdout | Group A > A1: forged Option HoldPlanDescriptor on Schema.Int field passes decodeForSchema and violates result Schema
PROBE A1 exit: SUCCESS
PROBE A1 eval: {
  _id: 'Result',
  _tag: 'Success',
  success: { x: { _id: 'Option', _tag: 'Some', value: 42 } }
} isOption: true Schema.is(Target): false

stdout | Group A > A2: forged Absence(omit) HoldPlanDescriptor leaks Symbol(metakit/leftOut) into result object
PROBE A2 exit: SUCCESS
PROBE A2 eval: {
  _id: 'Result',
  _tag: 'Success',
  success: { x: Symbol(metakit/Absent) }
} typeof x: symbol Schema.is(Target): false

stdout | Group A > A3: forged Set and closed-empty Fields HoldPlanDescriptor on rec.make
PROBE A3 exit: SUCCESS
PROBE A3 eval: {
  _id: 'Result',
  _tag: 'Success',
  success: { xs: Set(2) { 1, 2 }, sub: {} }
} xs instanceof Set: true sub: {} Schema.is(Target): false

stdout | Group A > A4: rec.make with option:false on Schema.Option(Schema.Int) field bypasses recordFits
PROBE A4 exit: SUCCESS
PROBE A4 eval: { _id: 'Result', _tag: 'Success', success: { opt: 42 } } isOption: false Schema.is(Target): false

stdout | Group A > A5: rec.make ignores struct-level checks on result Schema
PROBE A5 exit: SUCCESS
PROBE A5 eval: { _id: 'Result', _tag: 'Success', success: { a: -999 } } Schema.is(Target): false

stdout | Group A > A6: rec.make accepts non-Lit nullable expression for required non-nullable field
PROBE A6(If) exit: SUCCESS
PROBE A6(If) eval: { _id: 'Result', _tag: 'Success', success: { a: null } } Schema.is(Target): false
PROBE A6(Path) exit: SUCCESS
PROBE A6(Path) eval: { _id: 'Result', _tag: 'Success', success: { a: null } } Schema.is(Target): false

stdout | Group A > A7: HONEST round-trip divergence on Rec.make with Union([Option(Int), String]) losing beside
PROBE A7 orig: {
  _id: 'Result',
  _tag: 'Success',
  success: { u: { _id: 'Option', _tag: 'Some', value: 1 } }
}
PROBE A7 decoded: { _id: 'Result', _tag: 'Success', success: { u: 1 } }
PROBE A7 orig isOption: true dec isOption: false

stdout | Group A > A8: Key.by structured keyed constructor collision in collectKeyedConstructors (keyed only by field name)
PROBE A8 orig: OK
PROBE A8 decoded: {
  reason: 'ill-typed',
  at: 'keyed',
  detail: 'expected a key admitted by Key.by, got an array',
  _tag: 'Refusal'
}

stdout | Group A > A9: hydrateHoldPlan accepts excess keys and invalid non-boolean flags
PROBE A9 exit: SUCCESS

stdout | Group B > B1a: HONEST Rows fold over If(flag, listA, listB) fails decodeExpr with ArtifactClaimError!
PROBE B1a exit: {"_tag":"ArtifactClaimError","fact":"read","at":"x","detail":"path \"x\" carries the form exact at position 0, where a read with no Schema reads storage"}

stdout | Group B > B1b: FORGED Rows fold over If(flag, listA, listB) bypasses allowUntypedReads=false and unwraps undeclared Option!
PROBE B1b exit: SUCCESS
PROBE B1b eval (undeclared Option unwrapped!): { _id: 'Result', _tag: 'Success', success: true }

stdout | Group B > B2: Match narrowing + checkForms cross-candidate splice allows Option unwrap on Unknown variant!
PROBE B2 exit: SUCCESS
PROBE B2 eval on A with undeclared Option.some(99): { _id: 'Result', _tag: 'Success', success: 99 }

stdout | Group B > B3: narrowedRead applies readerAst before checkForms, turning Sets.of from value into exact inside Match!
PROBE B3 honest Path nodes: [
  { _tag: 'Path', segments: [ 'row', 'u', '_tag' ], read: { _tag: 'Union', checks: [], types: [Array] }, forms: [ 'storage', 'exact', 'exact', 'exact' ] },
  { _tag: 'Path', segments: [ 'row', 'u', 'tags' ], read: { _tag: 'Arrays', checks: [], elements: [], rest: [Array] }, forms: [ 'storage', 'exact', 'exact', 'value' ] },
  { _tag: 'Path', segments: [ 'row', 'u', 'n' ], read: { _tag: 'Number', checks: [Array] }, forms: [ 'storage', 'exact', 'exact', 'exact' ] }
]
PROBE B3 tampered exit: SUCCESS
PROBE B3 honest eval: {
  _id: 'Result',
  _tag: 'Failure',
  failure: {
    reason: 'unsupported',
    at: 'path',
    detail: 'an Effect Option where its Schema declares none',
    _tag: 'Refusal'
  }
}
PROBE B3 tampered eval: { _id: 'Result', _tag: 'Success', success: 1 }

stdout | Group B > B4: resolveRawSegments fails on Schema.suspend
PROBE B4 encode: SUCCESS
PROBE B4 decode: ArtifactDecodeError (phase: 'scope')

stdout | Group B > B5: HONEST RowsOver.Related (Relation.any) fails decodeExpr with ArtifactClaimError
PROBE B5 honest Related exit: {"_tag":"ArtifactClaimError","fact":"read","at":"qty","detail":"path \"qty\" carries the form exact at position 0, where a read with no Schema reads storage"}

stdout | Group B > B6: Sets.of inside Match case when sibling variant has plain Array loses PathNode.set on decode
PROBE B6 origPathA.set defined: true decPathA.set defined: false
PROBE B6 origEval: { _id: 'Result', _tag: 'Success', success: true } decEval: { _id: 'Result', _tag: 'Success', success: true }

stdout | Group C > C1: Arr.keep violates Schema.isMinLength(2) in fitsResult
PROBE C1(keep MinLength) exit: SUCCESS
PROBE C1 eval: { _id: 'Result', _tag: 'Success', success: [] } Schema.is(Min2): false

stdout | Group C > C2: inferNodeKind dead-code bug rejects honest arr.append/arr.include/arr.exclude/arr.move, AND set.difference violates refined array/set checks in fitsResult
PROBE C2(arr.append -> Array(Int)): {"_tag":"ArtifactDecodeError","phase":"type","path":"$","detail":"decoded expression has kind \"mixed\", which is incompatible with expected result Schema (array)"}
PROBE C2(arr.include -> Array(Int)): {"_tag":"ArtifactDecodeError","phase":"type","path":"$","detail":"decoded expression has kind \"mixed\", which is incompatible with expected result Schema (array)"}
PROBE C2(arr.exclude -> Array(Int)): {"_tag":"ArtifactDecodeError","phase":"type","path":"$","detail":"decoded expression has kind \"mixed\", which is incompatible with expected result Schema (array)"}
PROBE C2c(set.difference Min1) exit: SUCCESS
PROBE C2c eval: { _id: 'Result', _tag: 'Success', success: [] } Schema.is(Min1): false

stdout | Group C > C3: Lit with excess undeclared keys passes valueFits for closed Struct
PROBE C3(excess keys Lit) exit: SUCCESS

stdout | Group D > D1: decodeBundle accepts Core Call carrying arbitrary calls field (missing callsProblem)
PROBE D1 decodeBundle: SUCCESS fp=sha256:51efe49c8b7850c503264f6c4e346db12934d695fae5cfec28cf543d3a08ff9f (orig=sha256:9490f172bd4ecf14373cee2f1656080920c927f3dc4b59230973d9239a324071)
PROBE D1 decodeExpr: ArtifactDecodeError (schemaError at artifactDecode.ts:127)

stdout | Group D > D2: decodeBundle accepts non-canonical requires: [] on transition write
PROBE D2(requires:[]) exit: SUCCESS

stdout | Group D > D3: decodeBundle rebuild checkCaseLabels uses wide AST instead of narrowed AST on nested Match
PROBE D3(nested Match bad label) decodeBundle: SUCCESS
PROBE D3(nested Match bad label) decodeExpr: ArtifactDecodeError (checkCaseLabels at artifactDecode.ts:399)

stdout | Group D > D4: -0 in Index / node / args passed directly (non-JSON JS object)
PROBE D4(args:[-0]) decodeExpr: ArtifactDecodeError (tableProblem)
PROBE D4(args:[-0]) decodeBundle: ArtifactDecodeError (tableProblem)

stdout | Group D > D5: tampered absence descriptor, way, kind, requires, duplicate write targets, duplicate emit fields
PROBE D5(badAbsence): BundleRefusedError
PROBE D5(dupForms): BundleRefusedError
PROBE D5(dupTarget): ArtifactDecodeError

stdout | Group E > E1: Rule 35 throwing getter on raw causes untracked Defect in decodeExpr and decodeBundle
PROBE E1 decodeExpr: hasDies=true hasFails=false
PROBE E1 decodeBundle: hasDies=true hasFails=false

stdout | Group E > E2: Rule 35 changing getter TOCTOU bypasses boundJson in decodeExpr and decodeBundle
PROBE E2(TOCTOU depth=80 vs maxDepth=5) reads: 2 exit: ArtifactLimitError (caught only later at measureTable)
PROBE E2(bundle TOCTOU 200KB fingerprint) bReads: 2 exit: BundleRefusedError (escaped boundJson & boundStrings; echoed 200KB)

stdout | Group E > E3: Prototype-polluting keys (__proto__, constructor, toString) in Lit, Path, Match, Rows.set
PROBE E3(proto Lit) exit: SUCCESS (own __proto__: true, proto intact: true, global polluted: undefined)
PROBE E3(proto Path) exit: ArtifactDecodeError
PROBE E3(proto Rows.set) exit: SUCCESS (eval: [ { a: 1, ['__proto__']: [Object], undeclared: [Object] } ], global polluted: undefined, item proto: true)

stdout | Group E > E4: Row 78 edge values & Row 267 H representation shapes in Lit
PROBE E4 badLit(NaN|Infinity|-Infinity|-0|BigInt|Symbol|Function|List with NaN/List with -0/List with undefined): REFUSED
PROBE E4 badLit(Date): UNEXPECTED SUCCESS -> eval={"_id":"Result","_tag":"Success","success":{}}
PROBE E4 badLit(Set): UNEXPECTED SUCCESS -> eval={"_id":"Result","_tag":"Success","success":{}}
PROBE E4 badLit(Map): UNEXPECTED SUCCESS -> eval={"_id":"Result","_tag":"Success","success":{}}
PROBE E4 badLit(Option.some(1)): UNEXPECTED SUCCESS -> eval={"_id":"Result","_tag":"Success","success":{"value":1}}
PROBE E4 badLit(Option.none()): UNEXPECTED SUCCESS -> eval={"_id":"Result","_tag":"Success","success":{}}
PROBE E4 okLit(null|MAX_SAFE_INTEGER|MIN_SAFE_INTEGER): decodeExpr=OK decodeBundle=OK
PROBE E4 okLit(NUL string|lone surrogate|past safe int|plain Some|list of awkward): decodeExpr=OK decodeBundle=REFUSED

 ✓  unit  packages/metakit/test/zz-probe-review-artifact-decode.test.ts (28 tests) 270ms
 Test Files  1 passed (1)
      Tests  28 passed (28)
```
