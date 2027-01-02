# Design & Security Review: W12 Item 54 (`metakit-lowering-store-DESIGN.md`)

**Date:** 2026-12-14  
**Reviewed:** [metakit-lowering-store-DESIGN.md](../../metakit-lowering-store-DESIGN.md), [item-54.md](../workstreams/W12/item-54.md), [row 248](../decisions/248.md), [row 249](../decisions/249.md)  
**Verified against source:** `packages/metakit/src/{artifactEvidence,evidenceStore,hash,sqlStored,sqlStoredCompile,sqlPipeline,sqlStatements,sqlText,sqlRender,sqlPieces,compile,compileStep,compileJsPipeline,compileLower,vite,transitionHash,definitionHash,machineTypes,interpreterPrepare,pairsEvidence,proofKey,prove}.ts`, `packages/metakit/src/passes/{target,pass,pipeline,front,held}.ts`, `packages/metakit/src/prove/{evidence,machine,fn,change,solve,frontPipelines}.ts`, `packages/metakit/test/{hash,semantics-claims-hashes}.test.ts`.

---

## Verdict: Request Changes

The overall architecture — one `KeptOutput<A>` envelope with `outputHash` (`metakit/output@1`), `Target.identity` (`metakit/target@1`) entering `Artifact.evidenceKey` via `reader.version`, keeping `metakit/evidence@2` unchanged for `interpreterPrepare` and `pairsEvidence`, and splitting synchronous `@doeixd/metakit/compile` from store-backed `@doeixd/metakit/compile/stored` — is directionally sound and well-aligned with MetaKit's rules.

However, verifying every claim against the real codebase reveals **7 High**, **4 Medium**, and **3 Low** findings that must be resolved in the design before implementation begins. Several are direct security or soundness defects: a server-only arm leak in `CompileStored.machineClient`, proof-cache poisoning via omitted `options.facts`, `SqlTemplate` unsoundness on `null`/`Option`/numeric casts/SQLite lists, a Vite SSR dual-instance failure on `LoadablesOptions.store`, and an unspecified `'verify'`-mode bypass on corrupt JSON.

---

## High Findings

### H1. `CompileStored.machineClient` key omits arm visibility (`isAnswerArm` / `isInternalArm`), leaking server-only arms to clients
- **Where:** Design §2.2, §5.1, §6; verified in `definitionHash.ts:201-209`, `transitionHash.ts:122-185`, `compileLower.ts:424-427`, `machineTypes.ts:192-210`.
- **Vulnerability:** `machineExecutable` (`metakit/machine@3`) hashes `{ state, arms: [[tag, transitionFingerprint(transition)], ...] }`. Neither `machineExecutable` nor `transitionFingerprint` includes `answerStates` (`asAnswer`) or `internal` (`asInternal`). Meanwhile, `lowerMachine` with `{ clientOnly: true }` filters arms via `isClientArm(transition)`.
  - **Attack / failure scenario:** Machine `M1` declares arm `settle` as a normal client arm. `CompileStored.machineClient(M1)` lowers and caches a client bundle containing `settle`. A security fix marks `settle` as `asInternal(settle)` or `asAnswer(settle, ['Running'])` to produce `M2`. `M2` has the **exact same** `metakit/machine@3` hash as `M1`. `CompileStored.machineClient(M2)` computes the **exact same `EvidenceKey`** and serves `M1`'s cached client bundle, **exposing the server-only `settle` arm on the client**.
- **Concrete fix:**
  1. **Preferred (sound at the root):** Bump `domains.machine` to `metakit/machine@4` and include each arm's visibility (`isClientArm(transition)` or `'client' | 'answer' | 'internal'`) in `machineExecutable` (or, if avoiding a golden migration right now, **require** `CompileStored.machineClient` to include the sorted list of client-visible arm tags in `assumptions` — e.g. `clientArms: entries.map(([tag]) => tag).sort().join(',')` — and record a follow-up to fold arm visibility into `machine@4`).
  2. Add a security test and mutation in `test/lowering-store.mutations.ts`: marking an arm `asInternal` or `asAnswer` MUST miss `CompileStored.machineClient` and omit the arm from the returned module.

### H2. `lowerMachine` iterates `machine.transitions` in insertion order while `machineExecutable` sorts by tag — causing non-determinism and false `relower-mismatch`
- **Where:** Design §3.1, §4.2, §5.1; verified in `compileLower.ts:425` vs `definitionHash.ts:195-198`.
- **Defect:** `armsOf(machine)` in `definitionHash.ts:198` sorts arms by UTF-16 code-unit order (`byCodeUnits`). `lowerMachine` in `compileLower.ts:425` iterates `Object.entries(machine.transitions)` in JS insertion order. Reordering two arms in `Machine.make({ transitions: { b, a } })` vs `{ a, b }` produces the **same `EvidenceKey`** (`metakit/machine@3`) but **different hoisted variable names and object key order** (`a0`/`a1`, `m = { b: a0, a: a1 }` vs `{ a: a0, b: a1 }`).
  - This violates §3.1 ("A kept output must be a pure function of what its `EvidenceKey` covers") and triggers spurious `EvidenceMismatchError('relower-mismatch')` under `trust: 'verify'`.
- **Concrete fix:** Sort `entries` in `compileLower.ts:425` by tag using UTF-16 code-unit order (`byCodeUnits`, matching `definitionHash.ts:198`) before hoisting arms. Add a test lowering two machines with reversed arm declaration order and asserting identical `EvidenceKey`, identical bytes, and identical `outputHash`.

### H3. `Prove.machine` and `Prove.fn` omit `options.facts` (and `options.front`) from `EvidenceKey`; `prove/machine.ts`, `prove/fn.ts`, and `prove/change.ts` are missing from §7
- **Where:** Design §2.1, §7 (line 416), §8 Phase 3; verified in `prove/machine.ts:137-146`, `prove/fn.ts:59-68`, `prove/change.ts:51-63,95-100`, `prove/evidence.ts:38-46,79-85`, `prove/solve.ts:453`.
- **Vulnerability:**
  1. `ProveOptions` (`prove.ts:69,74`) accepts both `front` and `facts`, and `refute` reads `options?.facts` (`prove/solve.ts:453`). Yet **neither `prove/machine.ts` nor `prove/fn.ts` passes `factAssumptions`** to `throughStore` (only `prove/change.ts:62` does!). Proving a machine or function with `Prove.assume(...)` writes a `Verdict.True` entry under a key **without** `facts`; a subsequent caller with **no `facts`** gets a cache hit and falsely receives `Proved`.
  2. `ProofSubject` (`prove/evidence.ts:38-46`) has no `front` field. Updating only `prove/evidence.ts` (§7 line 416) cannot thread `options?.front` from `prove/machine.ts` and `prove/fn.ts` into `Target.identity`.
  3. `throughStore` (`prove/evidence.ts:84`) returns `Effect.Effect<{ value: A; reused: boolean }, E>` with **no `EvidenceStore` requirement** (`Effect.serviceOption`) and **no `EvidenceMismatchError`** in `E`. `Prove.machine` (`prove/machine.ts:101`) and `Prove.fn` (`prove/fn.ts:57`) have public error channel `SolverUnavailableError` only. Switching `prove/evidence.ts` to `resolveKept` either breaks `Prove.machine`/`Prove.fn` signatures (widening `E` to `SolverUnavailableError | EvidenceMismatchError`) or must explicitly define how `throughStore` handles `EvidenceMismatchError` (e.g. `Effect.orDie`, matching `evidenceStore.ts:18` store defect semantics, or widening `E` explicitly and listing it as a breaking change).
- **Concrete fix:**
  1. Add `front?: Front.Front` to `ProofSubject` and thread `options?.front` from `prove/machine.ts`, `prove/fn.ts`, and `prove/change.ts`.
  2. Thread `factAssumptions: factAssumptionsKey(options.facts)` in `prove/machine.ts` and `prove/fn.ts` whenever `options?.facts` is non-empty.
  3. Add `prove/machine.ts`, `prove/fn.ts`, and `prove/change.ts` to §7's file layout and §2.2's table (including `Change.plan` decider proofs, which take `metakit/expr@4`).
  4. Decide and document how `EvidenceMismatchError` surfaces from `Prove.machine` / `Prove.fn` / `Prove.changeDecider`.
  5. Add a test + mutation verifying a proof stored with `options.facts` never hits when `options.facts` is absent or changed.

### H4. `SqlTemplate` / `SqlParamSlot` is unsound for `null`, `Option`, numeric casts, SQLite `json(?)`, SQLite `COLLATE BINARY`, `unheld` validation, and `SqlParam<D>`
- **Where:** Design §3.3 (lines 132-165); verified in `sqlText.ts:47-70,121-137`, `sqlRender.ts:85-114`, `sqlPieces.ts:244-297,345-356`, `sqlPipeline.ts:228-238`, `sqlStoredCompile.ts:109-116,209-214`.
- **Defects:**
  1. **`SqlParam<D>` forbids `null`:** `sqlText.ts:47-51` states *"Null is never bound: it is written `NULL` or `IS NULL`"*, `asParam(null)` throws (`sqlText.ts:69`), and `Param` in `sqlStoredCompile.ts:109-114` excludes `Schema.Null`. Yet §3.3 line 155 proposes emitting `IS NOT DISTINCT FROM $1` / `IS ?` for nullable `whereId` (which requires binding `null` in `params`) without addressing `SqlParam<D>` or nullable `Input`/`Env` slots!
  2. **Value-dependent SQL text cannot be parameterized blindly:**
     - **Numeric casts:** On Postgres, `2` renders `$1::bigint` while `2.5` renders `$1::double precision` (`sqlPieces.ts:351-354`). On SQLite, `2` renders `CAST(? AS INTEGER)` while `2.5` renders `?` (`sqlRender.ts:91-93`). A template for a `Schema.Number` slot cannot emit `CAST(? AS INTEGER)` (silently truncates `2.5` to `2` on SQLite!) or omit it (breaks exact integer division on SQLite!) or emit `$1::bigint` (fails at Postgres runtime on `2.5`!).
     - **Arrays on SQLite:** Arrays render as `json(?)` with `JSON.stringify(value)`, whereas scalars render `?` (`sqlText.ts:133`, `sqlRender.ts:108`).
     - **`whereId` SQLite collation:** `sqlPipeline.ts:234` emits `COLLATE BINARY` based on `typeof value === 'string'`. A template must derive textness from `transition.stateSchema` at `whereId.field` (and refuse if unknown/union), never from `whereId.value`.
     - **`Option` values:** `Option.some(x)` / `Option.none()` in `input` are objects, not SQL scalars. `bindSlots` must read paths via MetaKit's own `readSegments` (which also prevents prototype pollution via `constructor`/`__proto__`!) and unwrap `Option`.
  3. **Bind-time `unheld` / `-0` validation missing:** `stepAdmits(transition, input)` only checks `transition.inputSchema` — it does **not** reject `NaN`, `Infinity`, `-0`, numbers past `±(2^53 - 1)`, or `\u0000` in strings unless the Schema explicitly constrains them, and it does **not** check `whereId.value` at all! Uncached `Sql.toUpdate` rejects all of these in `literal()` (`sqlPieces.ts:244-263`) and normalizes `-0` -> `0` in `Front`. If `bindSlots` does not run the same `unheld` checks, `-0` normalization, and `bound(value, dialect)` conversion, `SqlStored.toUpdate` will diverge from `Sql.toUpdate` or fail/corrupt at the DB driver.
  4. **`SqlStored.toWhere` / `toValue` with `env` has no `envSchema`:** `Sql.toWhere(expr, { env })` takes an untyped `Record<string, unknown>`. Unless every referenced `env` `Path` node carries a statically known, monomorphic, non-null `ast` (e.g. `Schema.Int`, `Schema.String`, `Schema.Boolean`), the template cannot statically choose casts, `json(?)`, or `COLLATE BINARY`.
  5. **Key omission in §3.3 for `toWhere` / `toValue`:** `sqlStoredCompile.ts:209-214` includes `rowPrefix`, `table`, and `relations` (with `relationFingerprint`) in the key. §2.1 line 42 and §3.3 lines 161-164 omit `rowPrefix` and `relations` from `assumptions` — omitting either would serve SQL referencing the wrong columns or join tables.
- **Concrete fix:**
  1. Specify static slot typing in `SqlParamSlot`: each `Input`/`Env`/`WhereId` slot carries its statically determined SQL scalar/array kind (`'int' | 'float' | 'text' | 'boolean' | 'int[]' | ...`) and nullability derived from the Schema / `Path.ast`. Refuse (`LowerUnsupportedError`) any slot whose Schema is ambiguous across SQL representations (e.g. `Schema.Number` without `Int`, `string | number` union, untyped `env` path, or nullable slot if `SqlParam<D>` remains non-null; or explicitly widen `SqlParam<D>` to include `null` with driver-tested `IS NOT DISTINCT FROM` / `IS` semantics).
  2. Specify `bindSlots` to use `readSegments` (own-property safe, `Option`-unwrapping), normalize `-0` -> `0`, enforce `unheld()` (`NaN`, `Infinity`, `> MAX_SAFE_INTEGER`, `\u0000`) on every bound value including `whereId.value`, and apply `bound(value, dialect)`.
  3. Explicitly retain `rowPrefix`, `table`, and `relations` (via `relationFingerprint`) in `SqlStored.toWhere` / `toValue` keys, and add mutations for dropping `rowPrefix` and `relations`.

### H5. `Target.identity` design conflicts with existing `Target` / `Pass` / `Pipeline` structures (double-counted `front`, undeclared `Pass.Fact`s, delimiter ambiguity, missing capabilities/endings)
- **Where:** Design §2.1 (lines 50-78), §3.3 (line 151), §7 (lines 408, 411, 416); verified in `passes/target.ts:22-64`, `passes/pass.ts:14-60`, `compileJsPipeline.ts:85-127`, `sqlPipeline.ts:304-313`, `prove/solve.ts:409-414`.
- **Defects:**
  1. **Duplicate / inconsistent `front` passes:** `jsTarget.capabilities.lowerStep` (`jsTransitionPipeline`) and `sqlTarget.capabilities.lowerStep` (`sqlStepPipeline`) ALREADY bake `Front.standard` (`Normalize.pass`) into `pipeline.passes`, whereas `z3Target.capabilities.prove` has NO front passes. Passing `front` to `Target.identity(target, capability, front, ...)` will either duplicate `Normalize.pass` or mix `customFront` with `Front.standard`.
  2. **No source of truth for `facts`:** Neither `Pass`, `Pipeline`, nor `Target` declares which `Pass.Fact`s it reads (`compileLower.ts:412` calls `annotated.fact(heldOfTransition)` dynamically). Without declaring `facts?: ReadonlyArray<Pass.Fact<any, any>>` on `Pass` (or `Target`), `Target.identity` cannot discover `heldOfTransition` / `heldOfMachine` / `heldOfExpr` versions, making silent omission of a bumped `Pass.Fact` almost guaranteed.
  3. **Delimiter ambiguity in `TargetIdentity`:** §2.1 line 46 rightly rejects delimiter-joined strings (`a+b`, `a/b@c`), yet lines 68-70 put `${pass.meta.id}@${pass.meta.version}` and `${fact.meta.id}@${fact.meta.version}` strings into the hashed payload!
  4. **Missing `lowerStepTemplate` capability and `'text'` ending:** §3.3 line 151 calls `Target.identity(sqlTarget, 'lowerStepTemplate', front, 'text')`, but §7 line 408 only adds `Capabilities.lowerMachine` to `passes/target.ts`, and `sqlTarget` (`sqlPipeline.ts:311`) has `endings: {}`.
- **Concrete fix:**
  1. Hash structured `{ id: string, version: number }` objects (never `${id}@${version}` strings) in the `metakit/target@1` payload for `passes`, `facts`, and `ending`.
  2. Add optional `readonly facts?: ReadonlyArray<PassMeta>` (or `ReadonlyArray<Fact<never, unknown>>`) to `Pass` so `Target.identity` automatically collects and sorts every `Pass.Fact` declared by the passes in the capability pipeline (and test that `lowerTransitionPass` / `lowerMachinePass` / `lowerExprPass` declare `heldOfTransition` / `heldOfMachine` / `heldOfExpr`).
  3. Define clearly how `front` composes with a `Target`'s capability (e.g. strip/replace the default front or make capability pipelines front-free and compose `front` uniformly via `Target.identity({ target, capability, front, ending, backend })` using an options object rather than 5 positional args with `undefined` holes).
  4. Reconcile `sqlTarget` capabilities/endings (`lowerStepTemplate` vs `lowerStep`, `'text'` ending) in §7 so every `Target.identity(...)` call typechecks.

### H6. `resolveKept` in `'verify'` mode leaves corrupt JSON handling unspecified (tamper-detection bypass) and drops `Unhashable` from its error channel
- **Where:** Design §4.1–4.2 (lines 204-250).
- **Defects:**
  1. **Corrupt JSON bypass in `'verify'` mode:** Line 239 says *"Miss (`undefined` or undecodable JSON/Schema in `'trust'` mode)"* and line 250 explains `'trust'` mode, but **neither specifies what `'verify'` mode does when a stored entry is present yet fails JSON.parse or `KeptOutput` Schema decode**. If `'verify'` treats corrupt text as a miss, an attacker can silently bypass tamper detection by mangling the JSON envelope; if `'verify'` fails, `EvidenceMismatchError.reason` (`'key-mismatch' | 'self-hash-mismatch' | 'relower-mismatch'`) has no variant for it.
  2. **`Unhashable` missing from `resolveKept` signature:** `outputDigest` returns `Effect.Effect<OutputDigest, Unhashable>` (line 222), yet `resolveKept` (line 231) returns `Effect.Effect<StoredResult<A>, E | EvidenceMismatchError, EvidenceStore | R>` — dropping `Unhashable`! Note that `Hash.canonical` (`hash.ts:111`) rejects `-0` with `Unhashable('leaf', 'the number -0')`, and `JSON.parse('-0')` produces `-0` in JS.
- **Concrete fix:**
  1. Add `'corrupt-entry'` to `EvidenceMismatchError.reason`. When `raw !== undefined` and JSON/Schema decode fails: in `'trust'` mode treat as miss and overwrite; in `'verify'` mode fail with `EvidenceMismatchError({ reason: 'corrupt-entry', ... })`.
  2. Either include `Unhashable` in `resolveKept`'s error channel OR explicitly document that `outputDigest` hashes the canonical JSON of `Schema.encodeUnknownSync(Schema.toCodecJson(schema))(value)` and dies on `Unhashable` as a schema-codec defect (and reject `-0` in stored values).

### H7. `vite.ts` SSR evaluator boundary breaks `LoadablesOptions.store: Layer.Layer<EvidenceStore>` (dual module instance hazard)
- **Where:** Design §5.2 (lines 338-374); verified in `vite.ts:76-83,218-281`.
- **Defect:** `write()` in `vite.ts:76-83` loads `effect`, `@doeixd/metakit/artifact`, `@doeixd/metakit/compile`, etc. through `evaluating.ssrLoadModule(...)` so they share module instances with the user's `*.loadable.ts` file. If a user passes `store: EvidenceStore.layerMemory` (a `Layer.Layer<EvidenceStore>` constructed in the **host** `vite.config.ts` process) and `write()` runs `CompileStored.*` inside the **SSR evaluator's** Effect/Artifact copy, `Context.Service` tag identity and Effect runtime internals can differ across the boundary — causing `Service not found: @doeixd/metakit/EvidenceStore` or runtime crashes!
- **Concrete fix:**
  1. Bridge `EvidenceStore` across the evaluator boundary as a plain async `{ get(key: string): Promise<string | undefined>, set(key: string, value: string): Promise<void> }` adapter: resolve the host `Layer<EvidenceStore>` (or filesystem/memory store) once in the host plugin into a `KeyValueStore`, then wrap those plain `get`/`set` callbacks into `Artifact.EvidenceStore.layer` using the **evaluator's** `Artifact` and `Effect` instances inside `write()`.
  2. Also fix the deferred wrapper in §5.2 lines 340-341:
     - Return a **callable function** (not a plain object `{ [deferredTag]: ... }`) that lazily invokes `__compile.<kind>(definition, options)` on first call, with `[deferredTag]: { kind, definition, options }` attached, and forward `options` (currently `vite.ts:256` drops `options`, breaking `Compile.transition(t, { front })`!).
     - Ensure `Compile.isCompiled(deferred)` and `Compile.source(deferred)` also work if invoked during `*.loadable.ts` module init.

---

## Medium Findings

### M1. `EvidenceStore.layerFileSystem` needs atomic writes, symlink protection, key validation on direct calls, and payload size limits
- **Where:** Design §6 (line 395); verified in `evidenceStore.ts:32-34`.
- **Risks:**
  1. **Direct non-`EvidenceKey` calls:** `EvidenceStore` exposes `KeyValueStore.KeyValueStore`, whose `get(key: string)` accepts arbitrary strings. The filesystem wrapper MUST validate `/^ev:sha256:[0-9a-f]{64}$/` on every `get`/`set`/`remove`/`has` (failing/dying on invalid keys, never silently stripping characters into colliding filenames).
  2. **Non-atomic writes (concurrent builds / tests):** Plain `writeFile` allows concurrent Vite/Vitest processes sharing `.vite/metakit-evidence` to observe half-written JSON. Write to a unique sibling temp file (`<name>.<pid>.<rand>.tmp`) and atomically `rename` into place (replacing any pre-existing symlink rather than writing through it).
  3. **Symlink reads & oversized files:** Check `lstat` (refuse symlinks) and enforce a maximum entry byte size (e.g., 16 MiB) before `JSON.parse` to prevent OOM DoS from a corrupt or untrusted cache file.

### M2. `vite.ts` `hotUpdate` early-cutoff cannot work without eagerly re-evaluating reached modules and comparing `outputHash` before invalidating
- **Where:** Design §4.3 (line 260), §5.2 (lines 375-379); verified in `vite.ts:376-401`.
- **Defect:** Currently `hotUpdate` blindly invalidates every `\0metakit-loadable:*@<reached>`, `<reached>` itself, and `\0metakit-loadables` (the index) BEFORE `load()` runs. Merely storing `lastOutputHash` in `load()` will NOT prevent Vite from invalidating downstream importers during `hotUpdate`!
- **Concrete fix:** In `hotUpdate`, after clearing `written` and closing the evaluator for `lastChange.reaches`, re-run `writtenOf(reached)` inside `hotUpdate`, compare each export's new `outputHash` against `lastOutputHash`, and only add a virtual module `\0metakit-loadable:<name>@<reached>` to `stale` if its `outputHash` changed (or it was added/removed). Only invalidate `<reached>` if the export name list changed, and only invalidate `\0metakit-loadables` if the `{ hash -> (file, name) }` map changed.

### M3. `vite.ts` is already 17,569 chars — adding store + early cutoff will violate Rule 17 (<20,000 chars)
- **Where:** Design §7 (line 417 estimates `~13k chars`); verified on disk (`packages/metakit/src/vite.ts` is currently **17,569 bytes**).
- **Concrete fix:** Extract the store bridging, deferred compile resolution, and `write()` logic into a dedicated internal module (e.g. `packages/metakit/src/loadableStore.ts`, ~6k chars) so both `vite.ts` and `loadableStore.ts` stay comfortably under 20,000 characters.

### M4. Public API symmetry & Rule 23: do not export test-only `storedWith` / `JsCompiler` from `@doeixd/metakit/compile/stored`, and resolve `compileStoredLower.ts`'s private `jsPipelines` import
- **Where:** Design §5.1 (lines 275-279, 320-326), §7 (line 412); verified in `sqlStored.ts:10-29`, `compile.ts:26`, `compileJsPipeline.ts:103`.
- **Issues:**
  1. `@doeixd/metakit/sql/stored` (`sqlStored.ts`) does **not** export `storedWith` publicly — it keeps `storedWith` internal in `sqlStoredCompile.ts` for tests. Exporting `storedWith` and `JsCompiler` from `@doeixd/metakit/compile/stored` solely for tests violates AGENTS.md De-slop and breaks symmetry with `/sql/stored`.
  2. §7 line 412 claims `compileStoredLower.ts` "Imports only public entries (Rule 23)", yet `jsPipelines(front)` is private to `compileJsPipeline.ts` (only `jsTarget` with `Front.standard` baked in is exported from `compile.ts:26`). Without H5's fix (making `Target` run a capability with a given `front`), `compileStoredLower.ts` would have to import private `compileJsPipeline.ts`, violating Rule 23.
- **Concrete fix:** Keep `storedWith` internal to `compileStoredLower.ts` (matching `sqlStoredCompile.ts`), and run `jsTarget` through public `@doeixd/metakit/pass` + `@doeixd/metakit/compile` once H5 is resolved.

---

## Low Findings

### L1. `Hash.domains` count assertions and `semantics.md` must be updated for 13 -> 15 domains
- **Where:** Design §7 (line 407); verified in `test/hash.test.ts:86-100`, `test/semantics-claims-hashes.test.ts:169-185`, `artifactEvidence.ts:52`.
- **Detail:** Adding `domains.target` (`metakit/target@1`) and `domains.output` (`metakit/output@1`) increases `Hash.domains` from 13 to 15. Both `test/hash.test.ts` and `test/semantics-claims-hashes.test.ts` assert the exact list of 13 tags and must be updated alongside `packages/metakit/docs/semantics.md` ("Content hashes"). Also fix the stale `metakit/evidence@1` doc comment in `artifactEvidence.ts:52` (it is already `metakit/evidence@2`).

### L2. Self-contradictory `StoredResult.reused` doc comment in `'verify'` mode
- **Where:** Design §4.1 (line 199) vs §4.2 (line 248).
- **Detail:** Line 199 documents `reused` as *"True when served from the store without re-running the lowering/proof"*, while line 248 returns `reused: true, verified: true` after re-running `compute` in `'verify'` mode. Update the doc comment to *"True when a matching entry was found in the store (re-run and compared when `trust === 'verify'`)"* so the doc claim matches the implementation. Also avoid double-computing `canonical` in `'verify'` mode by having an internal helper return `{ hash, bytes }`.

### L3. Explicitly record the deliberate refinement of `item-54.md` part (b) (`Compile.source` -> `@doeixd/metakit/compile/stored`) and expand mutation spec
- **Where:** Design §5.1 (line 329), §8 Phase 5 (lines 457-465); `item-54.md:10`.
- **Detail:**
  1. `item-54.md` part (b) states *"`Compile.source` asks the store before it lowers."* Moving the store-backed door to `@doeixd/metakit/compile/stored` while keeping `@doeixd/metakit/compile` synchronous is the right call under Rules 10, 11, and 29 — state this explicitly in §5.1 as a deliberate refinement of part (b).
  2. Add four mutations to §8 Phase 5 (`test/lowering-store.mutations.ts`) to cover the High findings above:
     - Dropping arm visibility (`isClientArm`) from `CompileStored.machineClient`'s key.
     - Dropping `options.facts` from `Prove.machine` / `Prove.fn`'s key.
     - Dropping `rowPrefix` or `relations` from `SqlStored.toWhere` / `toValue`'s key.
     - Treating a corrupt JSON entry as a miss in `'verify'` mode.

---

## Completeness Check against `item-54.md` "Done when"

| Clause in `item-54.md` | Status in Design | Notes |
|---|---|---|
| Lower cart's transitions twice from separate builds -> same bytes + same `outputHash` | Covered (§8 Ph.2) | Needs H2 fix for arm-order determinism on machines. |
| Counted test: unchanged source lowers 0; rename lowers 0; edit 1 derived op lowers exact `Tooling.semanticDiff` `affected` | Covered (§8 Ph.4) | Needs H7 (deferred callable + SSR store bridge) and M2 (`hotUpdate` early cutoff). |
| Reader version change misses every key; byte-equal output keeps `outputHash` | Covered (§8 Ph.2) | Needs H5 (`Target.identity` structure). |
| Altered store entry caught under re-lower & compare | Covered (§8 Ph.1/2/4) | Needs H6 (`'corrupt-entry'` in `'verify'` mode). |
| Prover & stored SQL keys unchanged OR changelog says invalidated and why | Covered (§8 Ph.5) | Needs H3 (`prove/machine.ts`, `prove/fn.ts`, `prove/change.ts`). |
| `loadables()` build time over `examples/metakit` before/after + method | Covered (§8 Ph.4) | Complete. |
| Two inputs -> one key + byte-equal output (JS and SQL) + mutation embedding bound value | Covered (§8 Ph.2/3/5) | **Blocked on H4** (`SqlTemplate` static typing, `null`/`Option`, `unheld`). |
| State which of the two hashes each kept kind takes (§5.1) + test adding `ensures` misses proof & keeps statement | Covered (§2.2, §8 Ph.3) | Add `Change.plan` decider proofs to §2.2 table. |
| Prerequisite `#768` fixed + `Target.identity` (row 248) | Partially covered | `#768` landed, but H1 (`machine@3` omits arm visibility) and H5 (`Target.identity` gaps) must be closed. |
| Mutation spec, changelog, bout/Jev/security reviews | Covered (§8 Ph.5) | Expand mutations per L3. |


---

## Confirming Review (2026-12-15)

**Verdict: Approve (0H, 0M)**

Re-read the revised [metakit-lowering-store-DESIGN.md](../../metakit-lowering-store-DESIGN.md) in full and verified every prior finding against the source and MetaKit rules:

- **H1–H3 (Key security & determinism):** Resolved in Phase 0 (`metakit/machine@4` arm visibility in `machineExecutable`, `byCodeUnits` arm sort in `lowerMachine`, `options.facts` + `options.front` threaded through `prove/machine.ts`, `prove/fn.ts`, and `prove/change.ts`, `Change.plan` added to §2.3, `Effect.orDie` on `EvidenceMismatchError` in `throughStore`).
- **H4 (`SqlTemplate` soundness):** Resolved in §3.3 (`SqlSlotKind` statically derived from Schema / `Path.ast`; nullable, `Option`, ambiguous, untyped `env`, and value-specialized slots refused; `SqlParam<D>` stays non-null; `bindSlots` enforces `readSegments`, `-0 -> 0`, `unheld()`, and `bound()`; `rowPrefix`, `table`, and `relations` retained in `toWhere`/`toValue` keys).
- **H5 (`Target.identity` structure):** Resolved in §2.2 (structured `PassMeta` objects with zero delimiter strings, options-object signature, `Pass.facts` declarations, front-aware `Target.capability`, `sqlTarget.lowerStepTemplate` + `text` ending, `jsTarget.lowerMachine` + `RuntimeContract`s).
- **H6 (`resolveKept` verification & error channel):** Resolved in §4.1–4.2 (`'corrupt-entry'` reason fails in `'verify'` mode; `outputDigestWithBytes` single-pass canonicalization; schema-codec `Unhashable` defect semantics explicit).
- **H7 (Vite SSR store bridge & deferred wrapper):** Resolved in §5.2 (host-to-SSR plain async `{ get, set }` bridge wrapped into evaluator's `Artifact.EvidenceStore.layer`; callable deferred wrapper forwarding `(definition, options)` for all 4 doors and supporting `isCompiled`/`source`).
- **M1–M4:** Resolved (`layerFileSystem` key regex, atomic tmp+rename, `lstat` symlink refusal, 16 MiB cap; eager `hotUpdate` re-eval + `outputHash` early-cutoff invalidation; `loadableStore.ts` split keeping `vite.ts` under Rule 17's 20k limit; internal-only `storedWith` and Rule 23 public-entry imports in `compileStoredLower.ts`).
- **L1–L3:** Resolved (`Hash.domains` 13 -> 15 test/doc updates, `artifactEvidence.ts:52` doc fix, `StoredResult.reused` doc fix, explicit note refining `item-54.md` part (b), and all 4 new mutations added to `test/lowering-store.mutations.ts`).

No new regressions found. Ready for phased implementation starting with Phase 0.
