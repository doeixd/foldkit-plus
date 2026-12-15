# Design & Security Review: W9 Steps 1–2 (`metakit-tooling-cli-DESIGN.md`)

**Date:** 2026-12-15  
**Target:** [`docs/design/metakit-tooling-cli-DESIGN.md`](../../metakit-tooling-cli-DESIGN.md)  
**Scope:** Security, soundness (including reader review of `Certainty.Exact` claims and `impact` completeness), hash domain completeness, and MetaKit architecture/boundary invariants (`entry-closures.test.ts`, `base-boundary.test.ts`, `import-graph.test.ts`, `valuesAndReaders.ts`, Rules 17/22/23/26).  
**Verdict:** **Revise — 7 High, 4 Medium, 2 Low**

---

## Verdict Summary

The overall architecture—splitting pure browser-safe indexing (`@doeixd/metakit/tooling`), Z3-capable verification (`@doeixd/metakit/tooling/verify`), and a zero-dependency Node CLI (`metakit`), naming definitions by `Kit.Ref` (Row 203 B), deriving `DefinitionKind` from `hash.ts` (Row 203 C), and unifying claims into a 7-state `ClaimStatus` (Row 210 E)—is directionally sound and well-aligned with W9.

However, cross-checking the proposal against live HEAD (`packages/metakit/src/`) reveals **7 High**, **4 Medium**, and **2 Low** issues that must be resolved in the design before implementation begins.

---

## High Findings

### H1 (Security): `Schema.Redacted` Secret Leakage in `Refuted.witness`, `reproducer`, and `toolingFormat.ts`

- **Where:** §2.3 (`ClaimStatus.Refuted`), §2.4 (`verify`), §2.6 item 4 ("No secrets leaked").
- **Issue:**
  1. §2.6 item 4 claims: *"All witness, state, and history values printed by `toolingFormat.ts` pass through `redactedJson` / `stopWhyWire` / `REDACTED_MARKER` so `Schema.Redacted` fields are never printed to stdout/stderr or JSON output."*
  2. In live HEAD, `redactedJson(schema: Schema.Top)` (`packages/metakit/src/redactedJson.ts:61`) **requires the `Schema.Top`**. `toolingFormat.ts` only receives `ObligationsReport` / `VerifyReport` and does **not** have the `Schema.Top` for each definition, so it cannot call `redactedJson`.
  3. In live HEAD, `witnessReport` (`packages/metakit/src/prove/witness.ts:321–337`) constructs:
     ```ts
     reproducer: `Transition.run(${tag}, ${JSON.stringify(before)}, ${JSON.stringify(input)})`
     ```
     and returns raw `before`, `input`, `after` objects. `Prove.machine`'s `formatEntry` (`packages/metakit/src/prove/machine.ts:69–73`) also calls `JSON.stringify(w.before)` directly. If `toolingVerify.ts` stores raw `WitnessReport` or `Verdict.False` flat witness fields in `ClaimStatus.Refuted.witness` / `reproducer`, secrets can leak both to programmatic callers of `VerifyReport` and into formatted text/JSON output.
- **Fix:**
  1. Scrub witness values **at construction time** in `toolingVerify.ts` where the definition's `Schema.Top` (`stateSchema`, `inputSchema`, `suppliedSchema`, `rowSchema`, `principalSchema`, `fromSchema`, `toSchema`) is in scope: encode `before`, `input`, `after`, and flat witness slices through `redactedJson(schema)` before storing them in `ClaimStatus.Refuted.witness`.
  2. **Rebuild `reproducer`** in `toolingVerify.ts` from the scrubbed `before`/`input` JSON values (never blindly forward `witnessReport.reproducer` when any schema contains `Schema.Redacted`).
  3. Add a defense-in-depth recursive sanitizer in `toolingFormat.ts` that replaces any runtime `Redacted.isRedacted(v)` value with `REDACTED_MARKER` (`{ _id: 'metakit/Redacted' }`), safely encodes `Option` / `BigInt` / circular references, and never calls bare `JSON.stringify` on unscrubbed values.

---

### H2 (Security): CLI Dynamic `import()` Path/Symlink/Scheme/UNC Validation Gaps & Mixed-Mode `diff`

- **Where:** §2.5 (`diff` CLI), §2.6 (`CliCommand`, "Safe Module Loading & Path Validation").
- **Issue:**
  1. **Scheme blocklist & Windows UNC bypass:** Rejecting only `http:`, `https:`, `data:`, `node:` misses `file:`, `blob:`, `ftp:`, and Windows UNC paths (`\\server\share\evil.mjs` or `//server/share/evil.mjs`), which can trigger remote SMB code execution or NTLM credential leaks on Windows.
  2. **`--evidence-dir` lacks root-escape containment:** §2.6 bullet 3 enforces workspace-root containment only on `--entry`, `--before`, `--after`, leaving `--evidence-dir` able to escape the workspace root via `..` or symlinks.
  3. **Ambiguous `lstat`/`realpath` order & prefix-check pitfall:** `fs.lstat` on a symlink returns `isSymbolicLink() === true` (not `isFile()`). The design must specify exact resolution order and containment check using `path.relative(realRoot, realTarget)` (checking `!rel.startsWith('..') && !path.isAbsolute(rel)` to handle Windows cross-drive paths and avoid `/workspace-evil` prefix bugs).
  4. **Mixed-mode `diff` executes arbitrary JS:** §2.5 says *"If `<before>` and `<after>` end in `.json`, decode both as `Manifest`... Otherwise load both as entry modules."* Passing `metakit diff before.json after.mjs` falls into "Otherwise" and attempts `import()` on both!
  5. **Undocumented `--allow-outside-root` in parser:** §2.6 bullet 3 references `--allow-outside-root`, but `CliCommand` variants and §2.2–2.5 CLI usage lines omit `allowOutsideRoot: boolean`.
  6. **Missing explicit trust-boundary statement & extension allowlist:** Dynamic `import()` executes arbitrary top-level ESM code. Entry modules must be allowlisted to JS/TS extensions (`.js`, `.mjs`, `.cjs`, `.ts`, `.mts`) and the design must state explicitly that entry modules are trusted local code while `.json` manifests are untrusted data never passed to `import()`.
- **Fix:**
  1. Reject control chars / NUL (`[\0-\x1f]`), UNC paths (`/^(?:\\\\|\/\/)/`), and any URI scheme (`/^[a-zA-Z][a-zA-Z0-9+.-]*:/`) except single-letter Windows drive prefixes (`/^[a-zA-Z]:[\\/]/`).
  2. Resolve `realRoot = await fs.realpath(process.cwd())` and `realTarget = await fs.realpath(resolved)`; verify `stat(realTarget)` is a regular file (entry/manifest) or directory (`--evidence-dir`, or nearest existing parent if creating); enforce containment via `const rel = path.relative(realRoot, realTarget); if (rel.startsWith('..') || path.isAbsolute(rel))` unless `--allow-outside-root` is set. Apply the same containment check to `--evidence-dir`.
  3. Reject mixed `.json` / non-`.json` arguments in `diff` with `CliUsageError` (exit `2`), and require an explicit extension allowlist for entry modules.
  4. Add `allowOutsideRoot: boolean` to `CliCommand` (`Context`, `Obligations`, `Verify`, `Diff`) and CLI usage docs.

---

### H3 (Security): Manifest JSON Depth-Bomb DoS, TOCTOU Size Cap, Prototype Pollution & `semanticDiff` Crash

- **Where:** §2.5 (`diff`), §2.6 item 3 ("Manifest JSON decoding"), and live `packages/metakit/src/toolingManifest.ts:419`.
- **Issue:**
  1. **Unvalidated manifest crashes `semanticDiff`:** In live HEAD (`toolingManifest.ts:419`), `semanticDiff` does:
     ```ts
     if (ownForm(beforeDefs.get(previous)!) === ownForm(afterDefs.get(contract)!))
     ```
     A crafted `.json` manifest whose `names` references a `contract` digest missing from `definitions` passes structural Schema decoding and throws `TypeError: Cannot read properties of undefined (reading 'canonical')`!
  2. **JSON nesting depth bomb:** A file under 16 MiB can contain millions of nested `[` / `{` tokens causing a V8 stack overflow inside `JSON.parse` before Effect `Schema` runs.
  3. **TOCTOU on size check:** Checking `stat().size <= 16 MiB` before `readFile(path)` is vulnerable to FIFOs/pipes or concurrent file growth.
  4. **Prototype pollution / excess keys:** Untrusted manifest JSON must refuse `__proto__`, `constructor`, `prototype` keys and excess struct properties.
- **Fix:**
  1. Open manifest files via `fs.open(realPath, 'r')`, check `fh.stat()` (`isFile()` and `size <= 16 MiB`), and read with a hard byte cap (`16 * 1024 * 1024 + 1` bytes; fail if exceeded).
  2. Pre-scan the JSON text (or use a lightweight bracket/brace depth scanner outside string literals) rejecting nesting depth > 64 before calling `JSON.parse`, and reject forbidden keys (`__proto__`, `constructor`, `prototype`) via `JSON.parse` reviver or post-walk.
  3. Decode with strict Effect `Schema` (`onExcessProperty: 'error'`), validating:
     - `format === 'metakit/manifest@2'`
     - `kind` is a valid `DefinitionKind`
     - `hash`, `contract`, and `references` match `/^sha256:[0-9a-f]{64}$/`
     - **Referential integrity**: unique `contract` hashes in `definitions`, unique names in `names`, and every `contract` in `names` (and `references`) exists in `definitions`.
  4. Also harden `semanticDiff` against missing map entries (fail cleanly or guard instead of `!`).

---

### H4 (Soundness): Unsound `Certainty.Exact` Claims in Derived Facts & Edges (Reader Review)

- **Where:** §1.4 (`Certainty`), §1.5 (derived facts/edges table), §1.6 (T15 path-format matching rule).
- **Issue:** W9 explicitly requires a **reader review of every derived fact that claims `Exact`**. §1.4 defines `Exact` as *"Statically guaranteed to hold on every admitted execution"*, which is violated in four places:
  1. **Short-circuiting `CallsOperation` / `UsesRelation` in `Expr` (§1.5):** Claiming `Exact` for calls outside `If`/`Match`/`Rows` ignores short-circuiting core operators (`bool.and`, `bool.or`, `opt.coalesce`) and refusal short-circuiting (earlier argument refuses -> later argument never runs). Either distinguish *structural certainty* (for static edges like `ContainsArm`, `IncludesOperation`, `ImplementsContract`) from *execution certainty* (`Must`/`May`/`Unknown` for `ReadsPath`, `WritesPath`, `CallsOperation`), or mark any call in a short-circuitable / post-refusable position as `May`.
  2. **`Policy` `ReadsPath` across multiple rules (§1.5):** A `Policy` contains multiple independent rules (`read`, `update`, `delete`). Evaluating `policy.rules.read` does not execute `policy.rules.delete`. Policy-level `ReadsPath` cannot be `Exact` unless the path is read unconditionally by `always` (or every rule); rule-specific reads are `May` at policy level (or scoped per rule).
  3. **`Kept` row reads & missing `KeptReduceSpec.op` (§1.5):**
     - A `KeptPipeline` over an empty collection executes its `Filter`/`Map`/`Sort`/`Group`/`Distinct` row expressions zero times, so row-field `ReadsPath` is `May`, never `Exact` (only reading the source collection itself is `Exact`).
     - `KeptReduceSpec` (`keptMakeFolds.ts:146–154`) carries `op: Node.ForeignOp`, which §1.5 omits from `CallsOperation`.
  4. **`WritesReadField` & `SharedRead` `Exact` matching (§1.6):**
     - *"Both have the same root (`'state'` & `'state'`) ... (or both untyped)"*: Two untyped definitions from different domains both touching `state.id` have no proof they share a state type; matching untyped paths must be `May`, never `Exact`.
     - **Wildcard & non-`Must` paths:** `meets(w, r)` returns `true` for wildcard overlaps (`items.*.price` vs `items.0.price`) and `May` writes/reads. `WritesReadField` can only be `Exact` when `w` is `Exact` (`must`), `r` is `Exact` (`must`), root `SchemaAST`s are **identical (`a === b`)**, AND neither path contains `EVERY` (`*`) unless the write overwrites the whole container. Otherwise it must be `joinCertainty(w.certainty, r.certainty, Certainty.May())`.
     - **Structural-only `schemaInterface` equality:** Two unrelated domain Schemas (`Invoice` vs `Payment`) can share a `schemaInterface`; cross-root (`'state'` vs `'bare'`/`'row'`) match by `schemaInterface` without `SchemaAST` identity (`a === b`) should be `May`, not `Exact`.
  5. **`Transition.ensures` vs `Footprint.of(transition)`:** In live HEAD (`packages/metakit/src/footprint.ts:202–256`), `Footprint.of(transition)` does **not** walk `transition.ensures`. The design must state whether `ensures` reads are included as `ReadsPath` (and with what certainty, noting `next.*` reads are post-state reads, not pre-state reads!).
- **Fix:** Revise §1.4–1.6 with a formal soundness rule for every `Exact` claim:
  - `ReadsPath` / `WritesPath`: `Exact` only from `Footprint`'s `must` sets (and `Relation`'s `from.<by>` / `to.<key>`). Row-level `Kept` reads and per-rule `Policy` reads are `May` at container level unless in `always` / every rule.
  - `CallsOperation` / `UsesRelation`: `Exact` only when in strictly unconditional evaluation position (not under `If`, `Match`, `Rows`, or non-first operand of `bool.and`/`bool.or`/`opt.coalesce`, and not after a refusable operand if execution-certainty is meant); otherwise `May`. Include `KeptReduceSpec.op` and `Node.Rows.op` (`fold.id === 'reduce'`).
  - `WritesReadField` / `SharedRead`: `Exact` only when both facts are `Exact`, both share identical `SchemaAST` (`a === b`), and overlap is exact (no wildcard `EVERY` mismatch). Untyped or `schemaInterface`-only matches are `May`.

---

### H5 (Soundness): `impact()` Completeness Gaps (Transitive `unknown`, `RowsOver.Related` Slot/Digest, Generic Ops)

- **Where:** §1.5 ("Resolving Targets" & "Soundness of `impact(changedRefs)`").
- **Issue:**
  1. **Missing transitive propagation of `unknown`:** If changed definition `A` writes `state.balance`, `B` has `Certainty.Unknown` reads (`Opaque` with `reads: None`, or `Kept` with `FallbackOp`), and `C` depends on `B` (e.g. `Machine` containing `B`, or `Fn` calling `B`), putting only `B` in `impact.unknown` without propagating `unknown` downstream through reverse dependency edges leaves `C` falsely classified as `unaffected`!
  2. **`RowsOver.Related` matching misses `slot` and wire `id`:** In live HEAD (`packages/metakit/src/nodeTree.ts:156–162`), `RowsOver.Related` carries `ref?: { readonly slot: symbol }` (live) and `id?: string` (`metakit/relation@1` digest, wire-decoded), NOT necessarily the `Relation` object itself. Relying only on `byObject` and `byRelationName` misses `ref.slot` and wire `id`!
  3. **Generic operation instantiations:** A `Definition.operation` entry may index one instantiation of a generic op while a caller uses another instantiation (`id@version` matches, `descriptor` differs). Matching via `byOpName` should yield `May` certainty (and `Exact` when `op.descriptor === entry.op.descriptor`) so callers are never missed.
- **Fix:**
  1. In `impact(changedRefs)`: first compute `affected` via reverse BFS over structural edges (and optionally `WritesReadField` data-flow edges). Seed `unknown` with any non-affected definition that has `Certainty.Unknown` reads/edges relevant to `changed` (e.g. `Opaque` with `reads: None` when any changed def writes, or `FallbackOp`, or unresolved `May`/`Unknown` edges), AND **propagate `unknown` transitively** along reverse dependency edges. `unaffected` is strictly `all - changed - affected - unknown`.
  2. Build `byRelationSlot: Map<symbol, DeclarationId>` (keyed on `relation.slot`) and `byRelationDigest: Map<string, DeclarationId>` (keyed on `relationFingerprint`) in `makeIndex` so live and wire-decoded `RowsOver.Related` nodes resolve with `Exact` certainty, falling back to `byRelationName` with `May`.
  3. Specify `byObject` (`Exact`) -> `byOpName` (`May` if descriptor differs, e.g. generic instantiation) for foreign calls, including `Node.Rows.op` (`reduce`) and `KeptReduceSpec.op`.

---

### H6 (Soundness / Hashing): `kept@1`, `language@1`, and `manifest` Semantic Omissions & Runtime-Value Bugs

- **Where:** §1.2 ("New Hash Domains & Canonical Payloads"), §1.5, §3.1 (`toolingManifest.ts`).
- **Issue:**
  1. **`kept@1` contradicts live `keptMake.ts` / `keptMakeFolds.ts`:**
     - `KeptPipeline.source` (`packages/metakit/src/keptMake.ts:297–328`) is `KeptSource = { readonly ast: SchemaAST.AST }`, **NOT** "path segments or root expr node hash".
     - `JoinOp` is **NOT** a member of `CollectionOp` (`keptMake.ts:101–120`). Either `Definition.kept` accepts `KeptPipeline<any, any> | JoinOp<any, any, any>` (and `kept@1` hashes both variants), or `JoinOp` must be removed from the `KeptPipeline` description.
     - `KeptReduceSpec` (`keptMakeFolds.ts:146–154`) holds runtime JS closures `implementations` and `rewritePolicy` alongside `op: Node.ForeignOp`. The payload must explicitly exclude `implementations` / `rewritePolicy` (avoiding `Unhashable('leaf')` or function leakage) and hash `op` (`descriptorFingerprint` for derived, `signature` + `foreignName` + `nulls` + `claims` for primitive).
     - `SortOp.complete`, `KeptSumSpec.integerOnly`, and `KeptMinSpec`/`KeptMaxSpec.nullable` change runtime semantics (`Incomplete` vs `Value`, overflow behavior, `Option<number>` vs `number | null`) and must be included in `kept@1`.
     - `RowTerm` from `Kept.fromExpr` carries `binder?: Node.Binder` (`keptMake.ts:404`). Hashing `term.node` directly without handling `term.binder` will either fail on unbound binders or mis-hash alpha-equivalent terms.
  2. **`language@1` collides on primitive `nulls` and `claims`:**
     - `Digest<'signature'>` (`packages/metakit/src/artifactCalls.ts:150–162`) hashes only `args` and `result` Schemas—it **excludes `op.nulls` (`'strict' | 'own'`) and `op.claims`**. Similarly `Digest<'operation'>` excludes `claims` and `ensures`. Changing a primitive op's `nulls` or algebraic claims in a `Language` would produce the same `language@1` hash!
  3. **`manifest` `nodes` & `referents` unspecified for new kinds:**
     - `semanticDiff` computes `ownForm` from `[canonical.executable, canonical.contract, ...canonical.nodes]`. §1.2 and §3.1 do not specify what `nodes` and `referents` `Policy`, `Kept`, `Relation`, and `Language` contribute in `toolingManifest.ts`. If omitted, `semanticDiff` will misclassify `affected` vs `changed`.
- **Fix:**
  1. Specify `kept@1` against the real `keptMake.ts` types: `source: SchemaInterface` (from `interfaceOfAst(pipeline.source.ast)`), `operators` (each op with `SortOp.complete`, `limit`, `orderBy`), `fold` (with `Sum.integerOnly`, `Min`/`Max.nullable`, `Reduce.op` hash excluding `implementations`/`rewritePolicy`), explicit `RowTerm.binder` normalization (e.g. substituting `binder` to a canonical bound marker or wrapping in a synthetic binder scope before `hashTable`), and explicit decision on whether `Definition.kept` also accepts `JoinOp`.
  2. In `language@1`, hash derived ops by `operationContract` (or `[operationHash, claims]`) and primitive ops by `{ opId, nulls, signature, claims }` (excluding `language.lowerings`).
  3. Specify `nodes` and `referents` for all 4 new kinds in `toolingManifest.ts` (`Policy`: `always`+`rules` nodes & derived op referents; `Kept`: operator/fold `RowTerm` nodes & derived op / `Relation` referents; `Language`: derived op referents; `Relation`: `nodes: []`, `referents: []`).

---

### H7 (Architecture & Boundaries): Missing `@effect/platform-node` for CLI `--evidence-dir`, `base-boundary.test.ts` Door, `entry-closures.test.ts`, and `DefinitionFingerprint` Type Mismatch

- **Where:** §1.2, §1.3, §2.1, §2.3, §2.4, §3.1, §3.2.
- **Issue:**
  1. **Missing `@effect/platform-node` dependency:** §2.3 & §2.4 add `--evidence-dir <dir>` to `obligations` and `verify`, while §2.6 promises *"zero runtime dependencies"*. `packages/metakit/package.json` does **not** depend on `@effect/platform-node`, which `EvidenceStore.fileSystem` needs to supply `FileSystem.FileSystem` and `Path.Path` in Node!
  2. **`base-boundary.test.ts` `prove/` door (Row 64):** Live `packages/metakit/test/base-boundary.test.ts:172–194` forbids any module outside `prove/` from importing `./prove/*.js` directly—only `./prove.js` (the published door) is allowed. §2.1 & §3.1 must explicitly route `toolingVerify.ts` through `./prove.js`, never `./prove/diffDirection.js` or `./prove/machine.js`.
  3. **`entry-closures.test.ts` gaps:**
     - `./tooling`'s `excludes` list (`entry-closures.test.ts:110–112`) does not currently include `/^node:/`; both `./tooling` and `./tooling/verify` should explicitly exclude `/^node:/`.
     - `entry-closures.test.ts:188–191` only asserts `z3-solver` is `dynamic-import`-only for `'./prove'` and `'./conformance'`; it must be extended to include `'./tooling/verify'`.
  4. **`DefinitionFingerprint` type mismatch for primitive `Operation`s:** §1.2 defines `DefinitionKind` from `definitionDomains` (excluding `signature`), so `DefinitionFingerprint = Digest<DefinitionKind>` cannot hold `Digest<'signature'>` for primitive operations (§1.3 item 4).
- **Fix:**
  1. For `--evidence-dir` in `toolingCli.ts`, either provide a tiny Node `node:fs/promises` + `node:path` adapter implementing `KeyValueStore.KeyValueStore` for `EvidenceStore.fromKeyValueStore` (zero new dependencies, preserving `EvidenceStore`'s symlink/16 MiB/atomic-write invariants), or explicitly document how `FileSystem` is provided without adding runtime dependencies.
  2. Explicitly require `toolingVerify.ts` to import from `./prove.js` (not `./prove/*`), and update `entry-closures.test.ts` to exclude `/^node:/` on `./tooling` and `./tooling/verify` and assert `z3-solver` is `dynamic-import`-only on `./tooling/verify`.
  3. Widen `DefinitionFingerprint` to `Digest<DefinitionKind | 'signature'>` (or give primitive operations a dedicated `operation-primitive` domain / contract hash) and specify primitive `Operation` handling in `toolingManifest.ts`.

---

## Medium Findings

### M1 (Security / DoS): Bounded Timeout Overshoots, Missing `diff` Total Budget, and Default `historyBudget`

- **Where:** §2.4 (`verify`), §2.5 (`diff`), §2.6 (`toolingCliParse.ts`).
- **Issue:**
  1. Checking `Date.now() >= deadline` only *between* proofs allows a proof started with 100 ms remaining to run for the full `timeoutMs` (10,000 ms), overshooting `totalTimeoutMs`.
  2. `diff <before> <after>` has `--timeout <ms>` (per-proof) but **no `--total-timeout <ms>`**, allowing a diff of 100 changed definitions (2 proofs per clause/arm) to run unboundedly.
  3. CLI `--timeout` and `--total-timeout` reject non-positive/NaN values, but specify no upper bound (e.g. `Infinity` or `1e12` ms) and no `timeoutMs <= totalTimeoutMs` clamp.
  4. `VerifyOptions.historyBudget` has no documented default when omitted.
- **Fix:**
  - Pass `Math.min(timeoutMs, Math.max(1, deadline - Date.now()))` to every individual prover and history check.
  - Add `totalTimeoutMs` (default 60,000 ms) to `diffDirection` / `metakit diff --total-timeout`.
  - Cap CLI `--timeout` / `--total-timeout` to finite positive integers within a safe ceiling (e.g. `<= 3_600_000` ms) and clamp `timeoutMs = Math.min(timeoutMs, totalTimeoutMs)`.
  - Specify default `historyBudget` (e.g. `{ maxSteps: 10_000, timeoutMs: Math.min(timeoutMs, remaining) }`).

---

### M2 (Architecture / Rule 22): `RelationKind` Dead Variant, Fact/Edge Typing, and JSON Wire Format

- **Where:** §1.4 (`RelationKind`), §2.2 (`ContextReport`), §2.3 (`ObligationsReport`), §2.6 (`toolingFormat.ts`).
- **Issue:**
  1. `RelationKind.MigratesMachine` is declared in §1.4, but `MachineMigration` is not indexed in `DefinitionEntry` (§1.2) and nothing produces `MigratesMachine` (§1.5)—dead abstraction.
  2. `ContextFact.relation` and `ContextEdge.relation` both use the flat `RelationKind` union, allowing a `ContextFact` to carry `ContainsArm` or `index.references(..., { kinds })` to accept `ReadsPath`.
  3. `Kit.Ref.prototype.toJSON()` returns `[owner, name]` (`kitRef.ts:99–101`), and Effect `Option` serializes as `{ _id: 'Option', _tag: 'Some', value }`. Without an explicit JSON wire mapping in `toolingFormat.ts`, `--json` output will be noisy and couple consumers to Effect internal representations.
- **Fix:**
  - Remove `MigratesMachine` until `Definition.machineMigration` is indexed (or add `Definition.machineMigration` now).
  - Export typed subsets derived from `RelationKind`: `FactKind`, `DependencyEdgeKind`, `DataFlowEdgeKind`, `EdgeKind = DependencyEdgeKind | DataFlowEdgeKind`, and type `ContextFact.relation: FactKind` and `ContextEdge.relation: EdgeKind`.
  - Document the clean `--json` wire encoding in `toolingFormat.ts` (`relation.name`, `Option` -> `value | null`, `Certainty` / `ClaimStatus` tagged objects).

---

### M3 (Compatibility & Consistency): `MK005` / `Unimplemented` vs Implemented `TransitionContract` & Clean Break from `ObligationStatus`

- **Where:** §1.3, §2.3, §2.4, live `packages/metakit/src/tooling.ts:231, 265`.
- **Issue:**
  1. Live `tooling.ts` emits `MK005` and `Unimplemented` for *every* `TransitionContract` unconditionally. In §2.4, a `TransitionContract` with an indexed `Transition` declaring `{ implements: contractRef }` is verified via `Prove.implements` rather than reported `Unimplemented`. If `diagnostics()` (`MK005`) and static `obligations()` still report it as `Unimplemented`, the three views will contradict each other.
  2. §2.3 suggests keeping a compatibility helper/alias for the removed `ObligationStatus.Opaque` (*"with a helper or alias if needed"*), which creates two ways to represent the same status (against De-slop).
- **Fix:**
  - Suppress `MK005` and `ClaimStatus.Unimplemented` when an indexed `Transition` has an `ImplementsContract` edge targeting that `TransitionContract`; in static `obligations()` without proof evidence, emit `ClaimStatus.Unknown({ reason: 'not-yet-verified', ... })` for the `contract:implements` claim until discharged by `verify` or `EvidenceStore`.
  - Make a clean breaking replacement of `ObligationStatus` / `DefinitionObligation` with `ClaimStatus` / `ObligationClaim` / `ObligationsReport` (no legacy alias), updating `tooling.test.ts` and `tooling-obligations.test.ts` in Phase 3.

---

### M4 (Verification Semantics): `Temporal.obligations(machine)` Failing `strict: true`

- **Where:** §2.4 item 3 (`Machine` verification), live `packages/metakit/src/prove/machine.ts:35–36`.
- **Issue:** §2.4 emits every `Temporal.obligations(machine)` as `Unknown({ obligation })` until discharged by a verified history, while `strict: true` (default) fails on any disallowed `Unknown`. In live `Prove.machine`, walk obligations explicitly *do not* flip `ok`. Without running `Temporal.discharge` or marking walk obligations as allowed/separate, `metakit verify` will fail by default on every multi-arm machine whose arms touch overlapping fields.
- **Fix:** Specify either (a) running `Temporal.discharge` over attached verified histories AND setting `allowedReason: Option.some('walk-obligation')` (matching `Prove.machine`, with an opt-in `strictWalks?: boolean` to fail on undischarged walks), or (b) clearly documenting the discharge flow so contract-first multi-arm machines can pass `metakit verify`.

---

## Low Findings

### L1 (Rule 17): `toolingManifest.ts` Will Exceed the 20,000-Character File Ceiling

- **Where:** §3.1 module layout table (`toolingManifest.ts` estimated at `~17.5 KB`).
- **Issue:** Live `packages/metakit/src/toolingManifest.ts` is already **17,121 bytes**. Adding 4 new definition kinds (`Policy`, `Relation`, `Kept`, `Language`), primitive `Operation` support, and `Kit.Ref` ids will push it past Rule 17's 20,000-character limit.
- **Fix:** Split `semanticDiff` (~4 KB) into `packages/metakit/src/toolingDiff.ts` (registered as `'reader'` in `valuesAndReaders.ts`), keeping both files well under 15 KB.

---

### L2 (API Completeness): `AmbiguousDeclarationError` Needs Formal Definition & Exit-Code Mapping

- **Where:** §1.3 (`index.resolveId`), §2.4 (CLI exit codes).
- **Issue:** §1.3 references `AmbiguousDeclarationError` (for colliding `Owner.name` shorthands when an owner itself contains `.`), but it is not listed in `toolingDefinitions.ts` errors or in §2.4's exit-code `2` error list.
- **Fix:** Define `AmbiguousDeclarationError` as a `Schema.TaggedError` in `toolingDefinitions.ts` (`{ query: Schema.String, matches: Schema.Array(Schema.String), detail: Schema.String }`) and map it to CLI exit code `2`.

---

## Checklist Verification

| Area | Status | Notes |
|---|---|---|
| Security: CLI `import()` & path/symlink/UNC | **Fail (H2)** | Needs scheme/UNC regex, `realpath` + `path.relative` containment on `--evidence-dir` too, mixed-mode `diff` refusal, extension allowlist |
| Security: Manifest JSON size/depth/proto | **Fail (H3)** | Needs depth cap, fd-based size cap, proto-key guard, referential integrity check before `semanticDiff` |
| Security: `Redacted` scrubbing | **Fail (H1)** | Must scrub at construction in `toolingVerify.ts` with `Schema.Top` + rebuild `reproducer` + defense-in-depth in `toolingFormat.ts` |
| Security: Bounded verification / DoS | **Fail (M1)** | Clamp per-proof timeout to remaining total budget; add `--total-timeout` to `diff`; cap CLI timeout flags; default `historyBudget` |
| Soundness: `Exact` / `May` / `Unknown` | **Fail (H4)** | Fix short-circuit `CallsOperation`, multi-rule `Policy`, empty-list `Kept`, untyped/wildcard/`schemaInterface`-only `WritesReadField` |
| Soundness: `impact()` completeness | **Fail (H5)** | Propagate `unknown` transitively; index `RowsOver.Related` by `slot` & wire `id`; handle generic op instantiations & `KeptReduceSpec.op` |
| Soundness: `policy@1` / `kept@1` / `language@1` | **Fail (H6)** | Align `kept@1` with `KeptSource.ast`, `JoinOp`, `Reduce.op` (no closures), `complete`/`integerOnly`/`nullable`, `binder`; include `nulls`/`claims` in `language@1`; specify `manifest` `nodes`/`referents` |
| Boundaries: `entry-closures`, `base-boundary`, deps | **Fail (H7)** | No `@effect/platform-node` in `package.json`; import `./prove.js` (Row 64); add `/^node:/` & `./tooling/verify` checks; fix `DefinitionFingerprint` for primitive ops |
| Rules 17 / 22 / 23 / 26 | **Needs Fixes (M2, M3, L1)** | Split `toolingManifest.ts` (Rule 17); narrow `FactKind`/`EdgeKind` & drop dead `MigratesMachine`; clean break from `ObligationStatus` |

---

## Pass 2 — Confirming Review (2026-12-15)

**Verdict:** **Approve (0H, 0M)**

All 7 High, 4 Medium, and 2 Low findings from Pass 1 have been verified as resolved in the revised [`metakit-tooling-cli-DESIGN.md`](../../metakit-tooling-cli-DESIGN.md), with no new security, soundness, or boundary regressions introduced:

| Finding | Resolution Verified |
|---|---|
| **H1** (`Redacted` witness scrubbing) | **Resolved** — `toolingVerify.ts` encodes witness slices via `redactedJson(schema)` at construction and rebuilds `reproducer` from scrubbed JSON (§2.3, §2.4); `toolingFormat.ts` adds a defense-in-depth `Redacted.isRedacted` / `BigInt` / cycle sanitizer (§2.6). |
| **H2** (CLI path/symlink/UNC/scheme & mixed `diff`) | **Resolved** — Explicit trust boundary; control-char, UNC, URI-scheme (preserving Windows drive letters), extension allowlist, and `realpath` + `path.relative` root containment applied to `--entry`, `--before`, `--after`, and `--evidence-dir`; mixed `.json`/JS `diff` rejected with exit `2`; `--allow-outside-root` wired into `CliCommand` (§2.5, §2.6). |
| **H3** (Manifest JSON DoS, proto, `semanticDiff` crash) | **Resolved** — FD-based `16 MiB + 1` cap, linear depth-64 pre-scanner, `__proto__`/`constructor`/`prototype` guard, strict Effect `Schema` + referential integrity validation in `decodeManifest`, and guarded map lookups in `semanticDiff` (§2.5, §2.6). |
| **H4** (`Certainty.Exact` soundness) | **Resolved** — Formal soundness rules in §1.5 & §1.6: short-circuit & `cannotRefuse`-aware `CallsOperation`, `Transition.ensures` separated as `May`, multi-rule `Policy` & empty-list `Kept` row reads marked `May`, `KeptReduceSpec.op` & `Node.Rows.op` included, and `SchemaAST` identity (`wAst === rAst`) + non-wildcard required for `Exact` `WritesReadField`/`SharedRead`. |
| **H5** (`impact()` completeness) | **Resolved** — 5 target resolution tables (`byObject`, `byRelationSlot`, `byRelationDigest`, `byOpName`, `byRelationName`) and transitive reverse-BFS `unknown` propagation in `impact()` (§1.5). |
| **H6** (`kept@1`, `language@1`, `manifest` referents) | **Resolved** — `kept@1` aligned with live `KeptSource.ast`, `JoinOp`, `RowTerm.binder` normalization, `SortOp.complete`, `integerOnly`, `nullable`, and `Reduce.op` excluding closures; `language@1` includes `operationContract` (derived) and `{ nulls, signature, claims }` (primitive); `manifest` `nodes`/`referents` specified for all 4 new kinds + primitive `Operation` (§1.2). |
| **H7** (Boundaries & dependencies) | **Resolved** — Zero-dep Node `KeyValueStore` adapter for `--evidence-dir` (§2.6), `toolingVerify.ts` routed through `./prove.js` only (Row 64 / `base-boundary.test.ts`), `/^node:/` + `./tooling/verify` `dynamic-import` checks added to `entry-closures.test.ts` (§3.2), and `DefinitionFingerprint` widened to `Digest<DefinitionKind | 'signature'>` (§1.2). |
| **M1** (Timeout clamping & `historyBudget`) | **Resolved** — Per-check clamping to remaining `totalTimeoutMs`, `totalTimeoutMs` on `diffDirection`/`diff`, `1 <= ms <= 3_600_000` CLI bounds, and default `historyBudget` (§2.4–2.6). |
| **M2** (`RelationKind` subsets & JSON wire format) | **Resolved** — Dead `MigratesMachine` removed; `FactKind`/`DependencyEdgeKind`/`DataFlowEdgeKind`/`EdgeKind` narrowed; clean `--json` wire encoding documented (§1.4, §2.6). |
| **M3** (`MK005`/`Unimplemented` & clean break) | **Resolved** — `MK005`/`Unimplemented` suppressed when an indexed `Transition` implements the `TransitionContract`; clean breaking replacement of `ObligationStatus` with `ClaimStatus` (§2.3). |
| **M4** (`Temporal.obligations` under `strict`) | **Resolved** — `Temporal.discharge` executed against verified histories; undischarged walks default to `allowedReason: 'walk-obligation'` matching `Prove.machine`, with opt-in `--strict-walks` (§2.4). |
| **L1** (Rule 17 `toolingManifest.ts` split) | **Resolved** — `semanticDiff` + `decodeManifest` split into `toolingDiff.ts` (§3.1). |
| **L2** (`AmbiguousDeclarationError`) | **Resolved** — Formally defined as `Schema.TaggedError` in `toolingDefinitions.ts` and mapped to CLI exit code `2` (§1.3, §2.4). |

**Ready for phased implementation.**
