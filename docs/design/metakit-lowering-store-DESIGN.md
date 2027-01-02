# One kept-output store for every lowering (W12 item 54)

**Status:** Design note for [W12 item 54](./metakit/workstreams/W12/item-54.md), written 2026-12-15 and revised to address every finding of [the design & security review](./metakit/probes/design-security-review-item54-2026-12-14.md) (H1–H7, M1–M4, L1–L3). Grounded in `packages/metakit/src/{artifactEvidence,evidenceStore,hash,sqlStored,sqlStoredCompile,sqlPipeline,sqlStatements,sqlText,sqlRender,sqlPieces,compile,compileStep,compileJsPipeline,compileLower,vite,transitionHash,definitionHash,machineTypes,interpreterPrepare,pairsEvidence,proofKey}.ts`, `passes/{target,pass,pipeline,front,held}.ts`, `prove/{evidence,machine,fn,change,solve}.ts`, and decisions [row 155](./metakit-identity-DESIGN.md), [row 248](./metakit/decisions/248.md), and [row 249](./metakit/decisions/249.md).

---

## 1. Problem and goal

MetaKit has three readers that produce deterministic, expensive outputs from definitions:

1. **The prover** (`prove/evidence.ts`, `prove/machine.ts`, `prove/fn.ts`, `prove/change.ts`) keeps `StoredProof` in `Artifact.EvidenceStore` under `EvidenceKey` (`proofKey`), but omits `Front` and `Pass.Fact` versions from the key (row 248), and `prove/machine.ts` and `prove/fn.ts` omit `options.facts` (a pre-existing cache-poisoning defect where a proof made under `Prove.assume(...)` can be served to a caller without those facts).
2. **Stored SQL** (`sqlStoredCompile.ts`) keeps `SqlFragment` and `Check` in `Artifact.EvidenceStore` under `EvidenceKey`, but:
   - hand-concatenates `${compiler.version}+${Pipeline.identity(...)}` into `reader.version`;
   - puts **instance data** (`input`, `whereId.value`, and `env` values) into `EvidenceKey` (`sqlStoredCompile.ts:211,307`), violating `#747` §6 / row 155;
   - keeps no output hash for early cutoff or integrity verification.
3. **JavaScript lowering** (`compileStep.ts`, `compileJsPipeline.ts`, `vite.ts`) uses no store at all. `Compile.*` lowers eagerly on every call, `Compile.source` prints on every call, and `loadables()` re-lowers every export of every reached `*.loadable.ts` file on every build or edit. In addition, `machineExecutable` (`metakit/machine@3`) omits arm visibility (`isAnswerArm` / `isInternalArm`), and `lowerMachine` iterates `machine.transitions` in insertion order while `machineExecutable` sorts by tag.

**Goal:** One kept-output envelope and one `EvidenceKey` discipline over `Artifact.EvidenceStore` shared by proofs, stored SQL, and JavaScript lowerings (`@doeixd/metakit/compile/stored` and `loadables()`), with:

- `Target.identity` (row 248) as the single reader/pipeline identity input;
- zero instance data in any `EvidenceKey` (`#747` §6 / row 155);
- an output content hash (`metakit/output@1`) stored beside every kept output for early cutoff and tamper detection;
- optional re-lower-and-compare verification (`trust: 'verify'`) so a kept lowering remains a claim (rule 4).

**Prerequisite gates:**
- `#768` (row 249) is already landed (`metakit/transition@6` in `transitionHash.ts:152-163` and `metakit/machine@3` in `definitionHash.ts:201-209` include `state`, `input`, `supplied`, and `carried` Schema interfaces in the executable hash).
- **Phase 0 prerequisites** (soundness fixes before storing JS lowerings or migrating proofs):
  1. Bump `domains.machine` to `metakit/machine@4` and include each arm's visibility (`'client' | 'answer' | 'internal'`) in `machineExecutable` (`definitionHash.ts`), preventing `CompileStored.machineClient` from serving a cached client bundle after an arm is restricted to server-only (`asInternal` / `asAnswer`).
  2. Sort `entries` in `compileLower.ts:425` (`lowerMachine`) by tag in UTF-16 code-unit order (`byCodeUnits`, matching `armsOf` in `definitionHash.ts:198`) so machine output is a pure function of `metakit/machine@4` regardless of arm declaration order.
  3. Thread `factAssumptions: factAssumptionsKey(options.facts)` in `prove/machine.ts` and `prove/fn.ts` whenever `options?.facts` is non-empty.
  4. Step 1 of row 248 (`Target.runtime` contracts, `Target.identity`, `Capabilities.lowerMachine` & `lowerStepTemplate`, declared `Pass.facts`, and front-aware capability resolution in `passes/target.ts`).

---

## 2. One key format: `Artifact.evidenceKey` and `Target.identity`

### 2.1 `Artifact.evidenceKey` stays `metakit/evidence@2`

**No new key format is needed.** `Artifact.evidenceKey` (`artifactEvidence.ts`, domain `metakit/evidence@2`; fix the stale `metakit/evidence@1` doc comment at `artifactEvidence.ts:52`) already takes:

| Field | Role across every reader |
|---|---|
| `fingerprint: Digest` | Definition content hash: executable hash for lowerings, contract hash for proofs, Schema interface fingerprint for `CHECK`. |
| `reader: { id, version }` | Reader entry id (`@doeixd/metakit/compile`, `@doeixd/metakit/sql`, `@doeixd/metakit/prove`, `@doeixd/metakit/vite/loadable`) and `Target.identity(...).digest` (`Digest<'target'>`). |
| `profile?: string` | Dialect (`'postgres'`, `'sqlite'`), bundle profile (`'metakit/safe-int-k3@1'`), or target mode (`'js'`). |
| `schemaFingerprint?: SchemaFingerprint` | Additional Schema interface where evidence depends on a Schema outside `fingerprint` (e.g. a machine's `stateSchema` for a transition proof, or slice Schemas for `Change.plan` decider proofs). |
| `requiredForeignOps` + `foreignIdentities` | Every foreign lowering/implementation's stable identity; any missing or `Option.none()` identity yields `Option.none()` (never cached). |
| `assumptions?: Record<string, string \| number \| boolean>` | Flat static options that affect output (`clientOnly`, `statement`, `table`, `whereIdField`, `rowPrefix`, `relations`, `envSlots`, `timeoutMs`, `factAssumptions`). |

### 2.2 `Target.identity` (`metakit/target@1`)

Today, `sqlStoredCompile.ts:79` builds `${compiler.version}+${Pipeline.identity(...)}` and `prove/evidence.ts:63` builds `${backend.name}/${backend.encoding}@${version}`. Delimiter-joined strings are ambiguous if a pass id or backend name contains `+`, `/`, or `@`, and each reader invents its own format. In addition, `jsTarget` and `sqlTarget` currently bake `Front.standard` into their capability pipelines while `z3Target` does not, and `Pass` does not declare which `Pass.Fact`s it reads.

**Design (resolving row 248 step 1 cleanly):**

1. **Declared `Pass.Fact`s on `Pass`:** Add optional `readonly facts?: ReadonlyArray<PassMeta>` to `SyncPass` and `EffectPass` (`passes/pass.ts`). Lowering passes declare the facts they read (e.g. `lowerTransitionPass` declares `[heldOfTransition.meta]`, `lowerMachinePass` declares `[heldOfMachine.meta]`, `lowerExprPass` declares `[heldOfExpr.meta]`).
2. **Uniform front composition on `Target`:** Each capability on `Target` is either a fixed pipeline (`checkSchema`, `prove`) or a front-parameterized pipeline factory `(front: Front.Front) => Pipeline` (`lowerExpr`, `lowerStep`, `lowerStepTemplate`, `lowerMachine`), accessed through one public helper `Target.capability(target, name, front?)` (defaulting to `Front.standard`) in `@doeixd/metakit/pass`. This eliminates double-counting `Front.standard` and lets `@doeixd/metakit/compile/stored` run `jsTarget` with any `front` through public entries only (Rule 23).
3. **Structured `metakit/target@1` payload (no delimiter strings):** Add `domains.target = makeDomain('target', 1)` (`Digest<'target'>`) to `hash.ts` (bringing `Hash.domains` from 13 to 15; update `test/hash.test.ts`, `test/semantics-claims-hashes.test.ts`, and `packages/metakit/docs/semantics.md`).

```ts
export interface RuntimeContract {
  readonly entry: string
  /** Version of the helpers' observable answers, not the package version (row 248). */
  readonly contract: string
}

export interface TargetBackendIdentity {
  readonly name: string
  readonly encoding: string
  readonly version: string
}

export interface TargetIdentity {
  readonly target: string
  readonly capability: Capability
  /** Structured `{ id, version }` of the ending pass, never a delimiter-joined string. */
  readonly ending: Option.Option<PassMeta>
  /** Ordered `{ id, version }` of every pass in the resolved front + capability pipeline. */
  readonly passes: ReadonlyArray<PassMeta>
  /** Deduplicated, sorted `{ id, version }` of every `Pass.Fact` declared by those passes. */
  readonly facts: ReadonlyArray<PassMeta>
  /** Sorted runtime contracts (`Target.runtime`). */
  readonly runtime: ReadonlyArray<RuntimeContract>
  readonly backend: Option.Option<TargetBackendIdentity>
  readonly evaluationVersion: number
  /** `sha256:<hex>` of canonical `[metakit/target@1, payload]`. */
  readonly digest: Digest<'target'>
}

export const identity = <Id extends string, C extends Partial<Capabilities>, E extends Readonly<Record<string, AnyPass>>>(
  options: {
    readonly target: Target<Id, C, E>
    readonly capability: keyof C & Capability
    readonly front?: Front.Front
    readonly ending?: keyof E & string
    readonly backend?: TargetBackendIdentity
  },
): TargetIdentity
```

Every reader passes `reader: { id: readerId, version: targetIdentity.digest }` to `Artifact.evidenceKey`:

- `domains.evidence` stays `metakit/evidence@2` — existing non-target callers (`interpreterPrepare.ts`, `pairsEvidence.ts`) keep unchanged keys.
- Any bump to a front pass, lowering pass, ending pass, declared `Pass.Fact`, runtime contract (`@doeixd/metakit/lowered`, `@doeixd/metakit/lowered/structured`), `EVALUATION_VERSION`, or solver backend changes `targetIdentity.digest` and invalidates every affected key automatically.
- `PACKAGE_VERSION` is not part of any target key (row 248).
- `sqlTarget` gains capability `lowerStepTemplate` and ending `text` (`renderSqlTextPass`, per row 248 point 3), and `jsTarget` gains capability `lowerMachine` (with `{ definition, clientOnly }` request) and runtime contracts `[{ entry: '@doeixd/metakit/lowered', contract: 'metakit/lowered@1' }, { entry: '@doeixd/metakit/lowered/structured', contract: 'metakit/lowered-structured@1' }]`.

### 2.3 Which definition hash each kept kind takes (§5.1)

A definition has an **executable hash** (what a reader runs, excluding `ensures`) and a **contract hash** (executable hash plus `ensures` and declared claims). Every kept kind takes the weakest hash that determines its output:

| Kept kind | Reader | Definition | Hash taken | Domain | Adding `ensures` |
|---|---|---|---|---|---|
| Machine arm proof | `Prove.machine` | `Transition` | **Contract** | `metakit/transition-contract@2` | **Misses** (re-proves) |
| Function proof | `Prove.fn` | `Fn` | **Contract** | `metakit/fn-contract@2` | **Misses** (re-proves) |
| Machine proof | `Prove.*` | `Machine` | **Contract** | `metakit/machine-contract@2` | **Misses** (re-proves) |
| Change-plan decider proof | `Prove.changeDecider` | `Question` claim `Expr` | **Executable** (`fingerprint`) + slice `schemaFingerprint` | `metakit/expr@4` | N/A (claim is an `Expr`) |
| SQL `CHECK` | `SqlStored.toCheck` | `Schema` | **Schema interface** | `metakit/schema@2` | N/A (rules are executable) |
| SQL `WHERE` / `VALUE` template | `SqlStored.toWhere`, `toValue` | `Expr` | **Executable** | `metakit/expr@4` | N/A |
| SQL `UPDATE` template | `SqlStored.toUpdate` | `Transition` | **Executable** | `metakit/transition@6` | **Keeps** (hit) |
| JS lowered transition | `CompileStored.transition` / `loadables()` | `Transition` | **Executable** | `metakit/transition@6` | **Keeps** (hit) |
| JS lowered machine | `CompileStored.machine`, `machineClient` / `loadables()` | `Machine` | **Executable** (incl. arm visibility) | `metakit/machine@4` | **Keeps** (hit) |
| JS lowered expression | `CompileStored.expr` / `loadables()` | `Expr` | **Executable** | `metakit/expr@4` | N/A |
| Loadable bundle module | `loadables()` (plain `Transition`) | `Transition` | **Executable** | `metakit/transition@6` | **Keeps** (hit) |
| Prepared plan | `Interpreter.prepare` | `Expr` | **Executable** | `metakit/expr@4` | N/A |

- Changing a state bound, input check, or machine arm visibility (`asInternal` / `asAnswer`) moves the **executable** hash -> misses proofs, SQL statements, and JS lowerings.
- Adding or editing an `ensures` clause leaves the **executable** hash identical and moves only the **contract** hash -> misses proofs while keeping SQL statements and JS lowerings.

---

## 3. Instance-free keys and parameterized SQL (`#747` §6 / row 155)

### 3.1 The invariant

An `EvidenceKey` is a function of **content identity and static target configuration only**. It never contains:

- a row's key (`whereId.value`),
- a transition's `input` or `supplied` value,
- an expression's `env` values,
- a principal, actor, tenant, or timestamp.

A kept output must be a pure function of what its `EvidenceKey` covers. Anything that depends on an instance value does not belong in `EvidenceStore` (it belongs in a revision/principal-scoped result cache, item 58).

### 3.2 JavaScript lowering

`Compile.transition`, `Compile.machine`, `Compile.machineClient`, and `Compile.expr` emit pure functions parameterized over `(state, input, supplied)` or `(env)`. With H2 fixed (arms sorted by `byCodeUnits`), lowering one transition or machine under two inputs uses one `EvidenceKey` and produces one byte-equal ES module.

### 3.3 Fixing `SqlStored`: statically typed, parameterized `SqlTemplate`

Today, `sqlStoredCompile.ts:211,307` puts `env`, `input`, and `whereId.value` into `assumptions.options`, because `Sql.toUpdate` specializes under `input` and renders bound `params`. Parameterizing SQL cannot be naive: `SqlParam<D>` forbids `null` (`sqlText.ts:47`), Postgres casts integers (`$1::bigint`) differently from floats (`$1::double precision`), SQLite renders integers (`CAST(? AS INTEGER)`), floats (`?`), arrays (`json(?)`), and strings (`COLLATE BINARY`) differently, and `Sql.toUpdate` enforces `unheld()` (`NaN`, `Infinity`, `> MAX_SAFE_INTEGER`, `\u0000`) and `-0 -> 0` normalization on every bound value.

**Fix:** Split statically typed template lowering from runtime parameter binding (`sqlTemplate.ts`):

```ts
/** Static SQL representation kind derived solely from Schema / Path AST. */
export type SqlSlotKind =
  | 'int'
  | 'float'
  | 'text'
  | 'boolean'
  | 'int[]'
  | 'float[]'
  | 'text[]'
  | 'boolean[]'

export type SqlParamSlot =
  | { readonly _tag: 'Input'; readonly path: ReadonlyArray<string>; readonly kind: SqlSlotKind }
  | { readonly _tag: 'Env'; readonly path: ReadonlyArray<string>; readonly kind: SqlSlotKind }
  | { readonly _tag: 'WhereId'; readonly field: string; readonly kind: Exclude<SqlSlotKind, `${string}[]`> }
  | { readonly _tag: 'Literal'; readonly value: SqlParam }

/** A parameterized SQL statement kept in `EvidenceStore`, independent of any instance values. */
export interface SqlTemplate<D extends SqlDialect = SqlDialect> {
  readonly dialect: D
  readonly text: string
  readonly slots: ReadonlyArray<SqlParamSlot>
}
```

1. **Static slot admission (refuse, do not guess — rule 6):**
   - Each `Input`, `Env`, or `WhereId` path's `SqlSlotKind` is derived statically from `transition.inputSchema`, `transition.stateSchema` (at `whereId.field`), or the `Path` node's `ast`.
   - `SqlParam<D>` stays non-null (`sqlText.ts:47`). `lowerUpdateTemplate` / `lowerExprTemplate` **refuses (`LowerUnsupportedError`)** any parameterized slot whose Schema:
     - admits `null`, `undefined`, or `Option` (note: identity law 8 / item 55 already refuses nullable key fields for `whereId`),
     - is ambiguous across SQL representations (e.g. `Schema.Number` without `Int`, a union of `string | number`, or an untyped `env` path with no `ast`),
     - is used in a position requiring value-level specialization (e.g. `Match` on `input.kind` selecting distinct SQL branches).
   - Such definitions are **never** cached in `EvidenceStore`; callers needing call-staged specialization use uncached `Sql.toUpdate` / `Sql.toWhere` / `Sql.toValue`.
   - Dialect-specific rendering (`$n::bigint` vs `$n::double precision`, `CAST(? AS INTEGER)` vs `?`, `json(?)`, SQLite `COLLATE BINARY` on `'text'`) is determined purely by `SqlSlotKind`, never by inspecting a runtime value.
2. **Instance-free `EvidenceKey`s:**
   - **`SqlStored.toUpdate`:**
     - `fingerprint`: `transitionHashes(transition).executable` (`metakit/transition@6`)
     - `reader`: `{ id: '@doeixd/metakit/sql', version: Target.identity({ target: sqlTarget, capability: 'lowerStepTemplate', front, ending: 'text' }).digest }`
     - `profile`: `dialect`
     - `foreignIdentities`: from `loweringIdentities`
     - `assumptions`: `{ statement: 'update-template', table, whereIdField }` (`whereIdField` is the column name `string`, or `''` when absent — **no `input`, no `whereId.value`**).
   - **`SqlStored.toWhere` / `SqlStored.toValue`:**
     - `fingerprint`: `Artifact.fingerprint(expr)` (`metakit/expr@4`)
     - `reader`: `{ id: '@doeixd/metakit/sql', version: Target.identity({ target: sqlTarget, capability: 'lowerExpr', front, ending: 'text' }).digest }`
     - `profile`: `dialect`
     - `foreignIdentities`: from `loweringIdentities`
     - `assumptions`: `{ statement, options: canonical({ rowPrefix: rowPrefix?.segments ?? null, table: table ?? null, relations: relationKeys, envSlots: sortedEnvSlotPaths }) }` — **retains `rowPrefix`, `table`, and `relations` (via `relationFingerprint`), and records only the sorted list of `env` slot paths when `env` is present, never `env` values**.
3. **Call-time execution (`bindSlots`):**
   - `SqlStored.toUpdate(table, transition, input, options)` runs `stepAdmits(transition, input)` first (`Refused` on invalid input before touching the store).
   - Recalls or lowers `SqlTemplate<D>` under the instance-free `EvidenceKey`.
   - `bindSlots(template.slots, input, env, whereIdValue, dialect)`:
     - reads `Input` / `Env` paths via MetaKit's own `readSegments` (own-property safe, preventing `__proto__`/`constructor` prototype pollution);
     - normalizes `-0 -> 0`;
     - enforces `unheld()` (`NaN`, `Infinity`, `> MAX_SAFE_INTEGER`, `\u0000`, `null`/`undefined`, kind mismatch) on **every** bound value including `whereId.value`, failing with `LowerUnsupportedError` matching `Sql.toUpdate`;
     - converts each value via `bound(value, dialect)` and `asParam`, producing `SqlFragment<D> = { text: template.text, params }`.

**Result:** Lowering one transition under `inputA` (row `'r1'`) and `inputB` (row `'r2'`) produces **one `EvidenceKey`** and **one byte-equal `SqlTemplate.text` and `outputHash`**, with only `params` differing at call time.

---

## 4. Kept-output envelope, early cutoff, and verification

### 4.1 One envelope in `evidenceStore.ts`

Add `domains.output = makeDomain('output', 1)` (`metakit/output@1`) to `hash.ts`, and export the unified store envelope and resolver from `@doeixd/metakit/artifact`:

```ts
export type OutputDigest = Digest<'output'>

/** What `EvidenceStore` stores under an `EvidenceKey`. */
export interface KeptOutput<A> {
  /** Self-binding copy of the key this entry was written under. */
  readonly key: EvidenceKey
  /** SHA-256 of canonical `[metakit/output@1, encodedValue]`. */
  readonly outputHash: OutputDigest
  /** The lowered or proved payload. */
  readonly value: A
}

/** Trust policy when reading from an `EvidenceStore`. */
export type StoreTrust = 'trust' | 'verify'

/** Result of resolving an output through `EvidenceStore`. */
export interface StoredResult<A> {
  readonly value: A
  readonly key: EvidenceKey
  readonly outputHash: OutputDigest
  /** True when a matching entry was found in the store (re-run and compared when `trust === 'verify'`). */
  readonly reused: boolean
  /** True when `trust: 'verify'` re-lowered and confirmed byte-equal output. */
  readonly verified: boolean
}

export class EvidenceMismatchError extends Schema.TaggedError<EvidenceMismatchError>()(
  'EvidenceMismatchError',
  {
    key: Schema.String,
    reason: Schema.Literals([
      'corrupt-entry',
      'key-mismatch',
      'self-hash-mismatch',
      'relower-mismatch',
    ]),
    expectedHash: Schema.String,
    actualHash: Schema.String,
    detail: Schema.String,
  },
) {}
```

**Public helpers in `@doeixd/metakit/artifact`:**

```ts
export const outputDigest = <A>(
  schema: Schema.Codec<A, unknown>,
  value: A,
): Effect.Effect<OutputDigest, Unhashable>

export const resolveKept = <A, E, R>(options: {
  readonly key: EvidenceKey
  readonly schema: Schema.Codec<A, unknown>
  readonly compute: Effect.Effect<A, E, R>
  readonly trust?: StoreTrust
  /** Predicate deciding whether a freshly computed value should be stored (e.g. only `True` proofs). Default: always store. */
  readonly shouldKeep?: (value: A) => boolean
}): Effect.Effect<StoredResult<A>, E | EvidenceMismatchError, EvidenceStore | R>
```

Internal helper `outputDigestWithBytes(schema, value)` returns `{ hash, bytes }` from a single `Hash.canonical` pass so `'verify'` mode never canonicalizes twice.

### 4.2 Read, write, and verification behavior

On `resolveKept({ key, schema, compute, trust = 'trust', shouldKeep })`:

1. Read `raw = yield* store.get(key)` (I/O error dies, matching `evidenceStore.ts:18`).
2. **Absent (`raw === undefined`):**
   - Run `compute` -> `value`.
   - Compute `{ hash: outputHash }` via `outputDigestWithBytes(schema, value)` (if a stored output's own JSON codec produces an `Unhashable` value such as `-0` or `NaN`, that is a schema-codec defect and dies via `Effect.orDie`).
   - If `shouldKeep(value)` is true, write `{ key, outputHash, value }` to `store.set(key, ...)`.
   - Return `{ value, key, outputHash, reused: false, verified: false }`.
3. **Present (`raw !== undefined`), decode fails** (corrupt JSON, wrong `KeptOutput` schema, or recalled value containing `-0` / unhashable leaf):
   - In **`'trust'` mode**: treat as a miss (recompute and overwrite, preserving backward compatibility with older format versions).
   - In **`'verify'` mode**: fail with `EvidenceMismatchError({ key, reason: 'corrupt-entry', expectedHash: '', actualHash: '', detail })` — never silently bypass tamper detection!
4. **Present and decoded (`entry: KeptOutput<A>`):**
   - **Check 1 (key binding):** if `entry.key !== key`, fail with `EvidenceMismatchError({ reason: 'key-mismatch', ... })`.
   - **Check 2 (self-hash):** compute `{ hash: actualHash, bytes: actualBytes }` of `entry.value`. If `actualHash !== entry.outputHash`, fail with `EvidenceMismatchError({ reason: 'self-hash-mismatch', ... })`.
   - **If `trust === 'trust'`:** return `{ value: entry.value, key, outputHash: entry.outputHash, reused: true, verified: false }`.
   - **If `trust === 'verify'`:** run `compute` -> `fresh`, compute `{ hash: freshHash, bytes: freshBytes }`. If `freshHash !== entry.outputHash || freshBytes !== actualBytes`, fail with `EvidenceMismatchError({ reason: 'relower-mismatch', ... })`. Otherwise return `{ value: fresh, key, outputHash: freshHash, reused: true, verified: true }`.

### 4.3 `EvidenceMismatchError` in `Prove.*` (`prove/evidence.ts`)

`Prove.machine`, `Prove.fn`, and `Prove.changeDecider` treat `EvidenceStore` as optional (`Effect.serviceOption(EvidenceStore)`) and have public error channel `SolverUnavailableError` (or `never` for `changeDecider`). Consistent with `evidenceStore.ts:18` ("A store that fails to read or write is a defect, not a miss"), `prove/evidence.ts`'s `throughStore` runs `resolveKept(..., { shouldKeep: Verdict.isTrue })` and converts `EvidenceMismatchError` via `Effect.orDie` — never silently ignoring a tampered proof, and never breaking `Prove.*`'s public error signature. Explicit stored doors (`CompileStored.*`, `SqlStored.*`, `resolveKept`) keep `EvidenceMismatchError` in their typed error channel `E`.

### 4.4 Early cutoff

When a compiler pass version bumps:

1. `Target.identity` changes -> `key_v2 !== key_v1` -> store misses `key_v2`.
2. `compute` runs, produces `value_v2`, and computes `outputHash_v2`.
3. `EvidenceStore` writes `key_v2 -> { key: key_v2, outputHash: outputHash_v2, value: value_v2 }`.
4. If `value_v2` is byte-identical to `value_v1`, then `outputHash_v2 === outputHash_v1`. Downstream consumers (`loadables()` `hotUpdate`, future `Plan.emit`) compare `outputHash` before invalidating modules/chunks, leaving unchanged chunks untouched.

---

## 5. JavaScript lowering store and `loadables()` integration

### 5.1 New subpath entry: `@doeixd/metakit/compile/stored`

**Deliberate refinement of `item-54.md` part (b):** `item-54.md` says *"`Compile.source` asks the store before it lowers."* Keeping `@doeixd/metakit/compile` (`transition`, `machine`, `machineClient`, `expr`, `source`, `isCompiled`, `jsTarget`) synchronous and zero-Effect (Rules 10 & 11) and placing the `EvidenceStore`-backed door at `@doeixd/metakit/compile/stored` (Rule 29: a subpath module of named exports, matching `@doeixd/metakit/sql/stored`) avoids pulling `EvidenceStore` / hashing into synchronous in-process callers and avoids eager lowering before the store is consulted.

Public exports of `@doeixd/metakit/compile/stored` (`src/compileStored.ts`):

```ts
export interface StoredCompileOptions extends CompileOptions {
  readonly trust?: StoreTrust
}

/** Stored ES module source, its output hash, its evidence key, and reuse/verification flags. */
export type StoredModule = StoredResult<string>

export const transition: <State, Input, Emit, Supplied>(
  definition: Transition<State, Input, Emit, Supplied>,
  options?: StoredCompileOptions,
) => Effect.Effect<
  StoredModule,
  LowerUnsupportedError<'js'> | EncodeError | Unhashable | EvidenceMismatchError,
  EvidenceStore
>

export const machine: <State, Transitions extends Readonly<Record<string, unknown>>>(
  definition: Machine<State, Transitions>,
  options?: StoredCompileOptions,
) => Effect.Effect<
  StoredModule,
  LowerUnsupportedError<'js'> | EncodeError | Unhashable | EvidenceMismatchError,
  EvidenceStore
>

export const machineClient: <State, Transitions extends Readonly<Record<string, unknown>>>(
  definition: Machine<State, Transitions>,
  options?: StoredCompileOptions,
) => Effect.Effect<
  StoredModule,
  LowerUnsupportedError<'js'> | EncodeError | Unhashable | EvidenceMismatchError,
  EvidenceStore
>

export const expr: <Env, A>(
  expression: Expr<Env, A>,
  options?: StoredCompileOptions,
) => Effect.Effect<
  StoredModule,
  LowerUnsupportedError<'js'> | EncodeError | Unhashable | EvidenceMismatchError,
  EvidenceStore
>
```

- **Rule 23 & API symmetry:** `storedWith(compiler)` (for tests simulating a compiler pass version bump) stays internal in `compileStoredLower.ts`, matching `sqlStoredCompile.ts` (never exported from the public subpath). Because `Target.capability(jsTarget, cap, front)` and `Target.identity(...)` are public on `@doeixd/metakit/pass`, `compileStoredLower.ts` imports only public entries (`@doeixd/metakit/artifact`, `@doeixd/metakit/pass`, `@doeixd/metakit/compile`, `@doeixd/metakit/kit`).
- `CompileStored.*` never calls `executeModule` — on a miss it runs the `jsTarget` capability pipeline + `printModulePass` and stores the printed ES module string + `outputHash`.

### 5.2 `loadables()` in `vite.ts` + `loadableStore.ts`

**Current defects in `vite.ts`:**
1. `metakit:loadables-compile-source` (`vite.ts:253-261`) calls `__compile.<kind>(definition)` eagerly, drops `options`, omits `machineClient`, and attaches a `Symbol.for('@doeixd/metakit/CompiledSource')` side-channel.
2. `vite.ts` is already 17,569 bytes — adding store logic directly would breach Rule 17 (<20,000 chars).
3. `hotUpdate` (`vite.ts:376-401`) blindly invalidates every virtual module and index before `load()` runs, preventing early cutoff.

**New design (split across `vite.ts` ~12k chars and `loadableStore.ts` ~7k chars):**

1. **Callable deferred wrapper in `metakit:loadables-compile-source`:**
   - Wraps all four doors (`transition`, `machine`, `machineClient`, `expr`) forwarding both `(definition, options)`.
   - Returns a **callable function** that lazily invokes `__compile.<kind>(definition, options)` only if called during module init, with a private deferred descriptor `{ kind, definition, options }` attached.
   - Also wraps `isCompiled` and `source` so calling either on a deferred handle during `*.loadable.ts` init works transparently.
2. **Host-to-SSR evaluator store bridge (eliminating dual-instance `Context.Service` mismatch):**
   - `write()` loads `effect`, `@doeixd/metakit/artifact`, and `@doeixd/metakit/compile/stored` inside Vite's SSR evaluator. Passing a host `Layer.Layer<EvidenceStore>` directly across the evaluator boundary fails if the host and evaluator hold distinct Effect/Artifact module instances.
   - Instead, `loadableStore.ts` resolves `LoadablesOptions.store` once in the host plugin into a plain async bridge `{ get(key: string): Promise<string | undefined>, set(key: string, value: string): Promise<void> }`, and wraps those callbacks into `Artifact.EvidenceStore.layer` using the **evaluator's** `Artifact` and `Effect` module instances inside `write()`.
3. **Store-backed `write()` for both compiled and plain-transition exports:**
   - Deferred compiled exports resolve through `CompileStored.<kind>(definition, { front: options?.front, trust })`. On a hit: **0 lowerings, 0 printing**.
   - Plain `Transition` exports (`Artifact.encodeLoadable`) compute `EvidenceKey` (`fingerprint: executableHash`, `reader: { id: '@doeixd/metakit/vite/loadable', version: LOADABLE_WRITER_VERSION }`, `profile: Language.safeIntK3.id`) and resolve `definitionModule(...)` through `Artifact.resolveKept` against the same `EvidenceStore`.
4. **Plugin options:**
   ```ts
   export interface LoadableEvent {
     readonly file: string
     readonly name: string
     readonly kind: 'transition' | 'machine' | 'machineClient' | 'expr' | 'loadable'
     readonly key: EvidenceKey
     readonly outputHash: OutputDigest
     readonly reused: boolean
   }

   export interface LoadablesOptions {
     /**
      * Store for kept outputs:
      * - `string`: filesystem directory (`EvidenceStore.layerFileSystem(dir)`)
      * - `Layer.Layer<EvidenceStore>`: caller-provided store (e.g. `EvidenceStore.layerMemory`)
      * - `false`: in-memory only for this plugin instance (no disk persistence)
      * - omitted: `join(resolvedConfig.cacheDir, 'metakit-evidence')` on disk
      */
     readonly store?: string | Layer.Layer<EvidenceStore> | false
     /** `'trust'` (default for local cache) or `'verify'` (re-lower and compare every hit). */
     readonly trust?: StoreTrust
     /** Optional per-export hook for build instrumentation and counted tests. */
     readonly onWrite?: (event: LoadableEvent) => void
   }

   export const loadables = (options?: LoadablesOptions): Plugin
   ```
5. **True `hotUpdate` early cutoff:**
   - Track `lastOutputs: Map<string, { names: ReadonlyArray<string>; byName: Map<string, { hash: Option.Option<string>; outputHash: OutputDigest }> }>` per `*.loadable.ts` file.
   - In `hotUpdate`, after clearing `written` and closing the evaluator for `lastChange.reaches`, **re-evaluate `writtenOf(reached)` inside `hotUpdate`**, compare each export's new `outputHash` against `lastOutputs`:
     - Add `\0metakit-loadable:<name>@<reached>` to `stale` **only** if `outputHash` changed (or the export was added/removed).
     - Add `<reached>` (the client re-export module) to `stale` **only** if the export name list changed.
     - Add `\0metakit-loadables` (the index) to `stale` **only** if the `{ hash -> (file, name) }` mapping changed.
   - Renaming a definition, moving it between files, adding comments, or editing a neighbour lowers **0** definitions; editing one derived operation lowers **exactly** the definitions `Tooling.semanticDiff` names as `affected`.

---

## 6. Security threat model of the store key and filesystem store

| Threat | Attack / failure vector | Mitigation | Verification |
|---|---|---|---|
| **Key omission (stale lowering / arm leak / proof poisoning)** | Lowering or proof depends on an input absent from `EvidenceKey` (`front`, `Pass.Fact`, `clientOnly`, arm visibility `asInternal`/`asAnswer`, `runtime` contract, `stateSchema` bounds, `options.facts`, `rowPrefix`, `relations`, derived-op body, foreign lowering identity). | `transition@6` includes all checked Schemas (`#768`); `machine@4` includes arm visibility (`client`/`answer`/`internal`); `Target.identity` (`metakit/target@1`) collects all front/capability/ending passes, declared `Pass.Fact`s, runtime contracts, backend, and `EVALUATION_VERSION`; `Prove.machine`/`fn` thread `options.facts` and `options.front`; `SqlStored` retains `rowPrefix`, `table`, `relations`, `whereIdField`, `envSlots`; foreign ops without stable identities yield `Option.none()`. | Mutation spec drops each input one at a time and asserts tests fail. |
| **Key collision / delimiter ambiguity** | Two distinct configs map to one key (e.g. `a+b` string joining, or `machine` vs `machineClient`). | Canonical JSON (RFC 8785 key order, strict `Hashable` leaves) over structured `{ id, version }` objects under distinct domain tags (`metakit/evidence@2`, `metakit/target@1`, `metakit/output@1`), SHA-256. No delimiter-joined strings in `Target.identity`. | Unit tests asserting distinct capabilities, options, dialects, and pass/fact versions produce distinct keys. |
| **Instance data in key / cache poisoning** | Row key, user input, `env` value, or principal enters `EvidenceKey` -> leaks secrets, explodes cardinality, or caches specialized output as general. | `#747` §6 invariant: no instance data in `EvidenceKey`. `SqlStored` lowers statically typed `SqlTemplate`s and refuses ambiguous/value-specialized cases; `bindSlots` uses `readSegments` + `unheld()` + `-0` normalization. | Two-input byte-equality test (JS and SQL) + mutation embedding a bound value. |
| **Non-determinism / false mismatch** | Reordering machine arms produces different output for the same `EvidenceKey`. | `lowerMachine` sorts arms by `byCodeUnits` matching `machineExecutable`. | Reversed-arm-order determinism test asserting identical key, bytes, and `outputHash`. |
| **Key-swap attack** | Attacker copies a valid entry from key `K1` to key `K2`. | `KeptOutput` embeds `entry.key`; `resolveKept` asserts `entry.key === key` on every read. | Test copies entry from `K1` to `K2` -> `EvidenceMismatchError('key-mismatch')`. |
| **In-place corruption / naive tamper** | Disk corruption or edit alters stored text without updating `outputHash`. | `resolveKept` recomputes `outputDigestWithBytes` and asserts equality with `entry.outputHash` on every read. | Test mutates stored text -> `EvidenceMismatchError('self-hash-mismatch')`. |
| **Corrupt JSON bypass in `'verify'` mode** | Attacker mangles JSON envelope hoping `'verify'` treats it as a miss. | In `'verify'` mode, decode failure on a present entry fails with `EvidenceMismatchError('corrupt-entry')`. | Test corrupts JSON under `trust: 'verify'` + mutation treating it as miss. |
| **Full forgery by untrusted store** | Untrusted store alters both value and `outputHash` to match. | `trust: 'verify'` re-lowers and compares both `outputHash` and canonical bytes -> `EvidenceMismatchError('relower-mismatch')` (rule 4). | Test forges value + `outputHash` -> caught under `trust: 'verify'`. |
| **Filesystem hazards (Windows `:`, traversal, races, symlinks, OOM)** | `ev:sha256:<hex>` fails on Windows (`:`), direct `KeyValueStore.get` accepts arbitrary strings, concurrent builds read half-written files, symlink overwrite/read, multi-GB cache file OOM. | `EvidenceStore.layerFileSystem` validates `/^ev:sha256:[0-9a-f]{64}$/` on every `get`/`set`/`remove`/`has` (dies on invalid key), maps to `ev-sha256-<hex>.json`, writes atomically via `<name>.<pid>.<rand>.tmp` + `rename`, checks `lstat` to refuse symlinks, and enforces a 16 MiB max entry size before reading/parsing. | Cross-platform `layerFileSystem` tests (Windows + Linux): invalid key rejection, symlink rejection, oversized file rejection, atomic concurrent writes. |

**Out of scope (item 54(d)):** Remote/shared stores and cryptographic signing of realisations (deferred until build time is a measured cost).

---

## 7. File layout, Rule 17, Rule 23, and Rule 26 compliance

Every new or edited file stays well under 20,000 characters (Rule 17). No value module imports any store, compile, SQL, or Vite module (Rule 26). Cross-entry imports use only public package entries (Rule 23).

| File | Action | Est. size | Role & boundary |
|---|---|---|---|
| `packages/metakit/src/hash.ts` | Edit | +10 lines | Add `target@1`, `output@1`; bump `machine` to `machine@4`. |
| `packages/metakit/src/definitionHash.ts` | Edit | +10 lines | Include arm visibility (`'client' \| 'answer' \| 'internal'`) in `machineExecutable` (`metakit/machine@4`). |
| `packages/metakit/src/compileLower.ts` | Edit | +5 lines | Sort `machine.transitions` entries by `byCodeUnits` in `lowerMachine`. |
| `packages/metakit/src/artifactEvidence.ts` | Edit | +1 line | Fix stale `metakit/evidence@1` doc comment -> `metakit/evidence@2`. |
| `packages/metakit/src/passes/pass.ts` | Edit | +15 lines | Optional `facts?: ReadonlyArray<PassMeta>` on `SyncPass`/`EffectPass`. |
| `packages/metakit/src/passes/target.ts` | Edit | ~6k chars | Row 248 step 1: `RuntimeContract`, `TargetIdentity`, `Target.identity({...})`, `Target.capability(...)`, `Capabilities.lowerMachine` & `lowerStepTemplate`. |
| `packages/metakit/src/evidenceStore.ts` | Edit | ~8k chars | `KeptOutput`, `StoredResult`, `StoreTrust`, `EvidenceMismatchError`, `outputDigest`, `resolveKept`, hardened `layerFileSystem` (key regex, Windows-safe names, atomic tmp+rename, symlink check, 16 MiB cap). |
| `packages/metakit/src/artifact.ts` | Edit | +12 lines | Re-export `EvidenceMismatchError`, `outputDigest`, `resolveKept`, and types (`KeptOutput`, `OutputDigest`, `StoredResult`, `StoreTrust`). |
| `packages/metakit/src/compileJsPipeline.ts` | Edit | +30 lines | Declare `facts` on lowering passes; add `lowerMachine` capability (front-aware) and `RuntimeContract`s on `jsTarget`. |
| `packages/metakit/src/compileStoredLower.ts` | New | ~7k chars | Key construction (`keyOf` via `Target.identity`), internal `storedWith(compiler)` for `transition`, `machine`, `machineClient`, `expr` via `resolveKept`. Public entries only (Rule 23). |
| `packages/metakit/src/compileStored.ts` | New | ~1.5k chars | Public subpath entry `@doeixd/metakit/compile/stored` (Rule 29): `transition`, `machine`, `machineClient`, `expr`, and types (no `storedWith`). |
| `packages/metakit/src/sqlTemplate.ts` | New | ~10k chars | Statically typed `SqlTemplate`, `SqlSlotKind`, `SqlParamSlot`, `lowerUpdateTemplate`, `lowerExprTemplate`, `bindSlots` (`readSegments`, `unheld`, `-0` normalization, `bound`). |
| `packages/metakit/src/sqlPipeline.ts` | Edit | +25 lines | Add `lowerStepTemplate` capability and `text` ending on `sqlTarget`. |
| `packages/metakit/src/sqlStoredCompile.ts` | Edit | ~10k chars | Migrate `readerOf` to `Target.identity`, switch `toUpdate`/`toWhere`/`toValue` to `SqlTemplate` + `resolveKept`, retain `rowPrefix`/`table`/`relations`, remove all instance data from keys. |
| `packages/metakit/src/prove/evidence.ts` | Edit | ~5k chars | Add `front?: Front.Front` to `ProofSubject`; migrate `solverKey` to `Target.identity` + `resolveKept` (`Effect.orDie` on `EvidenceMismatchError`). |
| `packages/metakit/src/prove/machine.ts` | Edit | +8 lines | Thread `options?.front` and `factAssumptions: factAssumptionsKey(options.facts)` into `throughStore`. |
| `packages/metakit/src/prove/fn.ts` | Edit | +8 lines | Thread `options?.front` and `factAssumptions: factAssumptionsKey(options.facts)` into `throughStore`. |
| `packages/metakit/src/prove/change.ts` | Edit | +4 lines | Thread `options?.front` into `throughStore`. |
| `packages/metakit/src/loadableStore.ts` | New | ~7k chars | Host-to-SSR `EvidenceStore` bridge, callable deferred compile wrapper (forwarding `options`, supporting `isCompiled`/`source`), store-backed `write()` for compiled & loadable exports. |
| `packages/metakit/src/vite.ts` | Edit | ~12k chars | `LoadablesOptions`, delegate `write()` to `loadableStore.ts`, `hotUpdate` eager re-eval + `outputHash` early-cutoff invalidation. |
| `packages/metakit/package.json` | Edit | +6 lines | Add `./compile/stored` subpath export. |
| `packages/metakit/docs/semantics.md` | Edit | +15 lines | Document `metakit/target@1`, `metakit/output@1`, `metakit/machine@4` arm visibility, and instance-free store keys. |

---

## 8. Phased implementation, test, and mutation plan

### Phase 0: Pre-existing soundness prerequisites
- **Changes:** `hash.ts` (`machine@4`), `definitionHash.ts` (arm visibility in `machineExecutable`), `compileLower.ts` (`byCodeUnits` arm sort in `lowerMachine`), `prove/machine.ts` & `prove/fn.ts` (`options.facts` in `throughStore`), `artifactEvidence.ts` doc comment fix.
- **Tests:** Golden hash update for `machine@4`; arm-visibility hash test (`asInternal`/`asAnswer` changes `machineHashes().executable`); reversed-arm-order `Compile.machine` byte-equality test; `Prove.machine`/`Prove.fn` `options.facts` cache-isolation test.

### Phase 1: `Target.identity` + hardened `EvidenceStore` envelope
- **Changes:** `hash.ts` (`target@1`, `output@1`), `passes/pass.ts` (`facts`), `passes/target.ts` (`Target.identity`, `Target.capability`, `RuntimeContract`, `lowerMachine`, `lowerStepTemplate`), `evidenceStore.ts` (`KeptOutput`, `resolveKept`, `outputDigest`, `EvidenceMismatchError`, hardened `layerFileSystem`), `artifact.ts` exports, `test/hash.test.ts`, `test/semantics-claims-hashes.test.ts`, `semantics.md`.
- **Tests:** `test/evidence-store-envelope.test.ts` (round-trip, `outputDigest` determinism, `key-mismatch`, `self-hash-mismatch`, `corrupt-entry` miss in `'trust'` vs fail in `'verify'`, forged value+hash `relower-mismatch` in `'verify'`, `layerFileSystem` invalid key rejection, symlink rejection, >16 MiB rejection, Windows-safe filenames, atomic concurrent writes). Type tests for all new public exports.

### Phase 2: `@doeixd/metakit/compile/stored`
- **Changes:** `compileJsPipeline.ts` (`jsTarget` contracts, `facts`, `lowerMachine`), `compileStoredLower.ts`, `compileStored.ts`, `package.json` (`./compile/stored`).
- **Tests:** `test/compile-stored.test.ts`:
  - Lowers the cart's transitions twice from separate builds/stores -> byte-equal modules and identical `outputHash`.
  - Lowers one transition under two inputs -> one `EvidenceKey` and byte-equal output.
  - Reversed arm declaration order in `Machine.make` -> identical `EvidenceKey`, bytes, and `outputHash`.
  - Marking an arm `asInternal` / `asAnswer` -> misses `CompileStored.machineClient` and omits the arm.
  - Adding an `ensures` clause -> JS lowering hits the store (`reused: true`); changing a state bound -> misses (`reused: false`).
  - Bumping compiler pass version via internal `storedWith` -> misses every key; byte-equal output keeps `outputHash` (early cutoff).
  - Tampered store entry caught under `trust: 'verify'` (`EvidenceMismatchError`).
  - Type tests (Rule 16) and Rule 23/26/29 boundary checks.

### Phase 3: Align `SqlStored` and `Prove` on `Target.identity` + instance-free SQL keys
- **Changes:** `sqlTemplate.ts`, `sqlPipeline.ts`, `sqlStoredCompile.ts`, `prove/evidence.ts`, `prove/machine.ts`, `prove/fn.ts`, `prove/change.ts`.
- **Tests:** `test/lowering-store-cross-reader.test.ts`:
  - Lowers one transition under two inputs and two `whereId.value`s in `SqlStored.toUpdate` -> **one `EvidenceKey`** and **byte-equal `SqlTemplate.text` / `outputHash`**, with distinct bound `params` matching `Sql.toUpdate` on Postgres and SQLite.
  - `SqlStored.toUpdate` refuses ambiguous (`Schema.Number` without `Int`), nullable, or value-specialized input slots cleanly (`LowerUnsupportedError`); `bindSlots` enforces `unheld()` (`NaN`, `Infinity`, `> MAX_SAFE_INTEGER`, `\u0000`) and `-0 -> 0` on `input` and `whereId.value`, and resists `__proto__`/`constructor` path keys.
  - `SqlStored.toWhere` / `toValue` keys change on `rowPrefix` and `relations` changes, and stay identical across two `env` value maps with the same typed `env` slots.
  - Adding an `ensures` clause -> **`Prove.machine` misses** (re-proves) while **`SqlStored.toUpdate` and `CompileStored.transition` keep** (`reused: true`).
  - Changing `Front` or `options.facts` on `Prove.machine` / `Prove.fn` / `Prove.changeDecider` -> proof misses.

### Phase 4: `loadables()` integration, `hotUpdate` early cutoff, and benchmark
- **Changes:** `loadableStore.ts`, `vite.ts`.
- **Tests:** `test/vite-loadables-store.test.ts`:
  - Host `EvidenceStore.layerMemory` works across the SSR evaluator boundary (`store: EvidenceStore.layerMemory`).
  - `Compile.transition(t, { front })` and `Compile.machineClient(m)` work in `*.loadable.ts` (including calling `Compile.isCompiled` / `Compile.source` during module init).
  - Counted test: second `loadables()` run over unchanged source lowers **0** definitions.
  - Counted test: rename, moved file, comment, or neighbour edit lowers **0** definitions and `hotUpdate` does not invalidate unchanged virtual modules.
  - Counted test: editing one derived operation lowers **exactly** the definitions `Tooling.semanticDiff` names as `affected`.
  - Tampered store entry under `trust: 'verify'` fails the Vite build with `EvidenceMismatchError`.
  - **Benchmark:** Measure and record `loadables()` build time over `examples/metakit` cold vs warm (with method, hardware, and median of N runs) in the workstream status note / changelog.

### Phase 5: Mutation spec, changelog, and reviews
- **Mutation spec:** `test/lowering-store.mutations.ts`, killing mutations for:
  1. Dropping `Target.identity` (or a pass version / `Pass.Fact` / runtime contract) from `EvidenceKey`.
  2. Dropping `clientOnly` from `machineClient` key assumptions.
  3. Dropping arm visibility (`isClientArm`) from `machineExecutable` / `CompileStored.machineClient`'s key.
  4. Dropping `options.facts` from `Prove.machine` / `Prove.fn`'s key.
  5. Dropping `rowPrefix` or `relations` from `SqlStored.toWhere` / `toValue`'s key.
  6. Using contract hash instead of executable hash for JS/SQL lowering (or executable hash instead of contract hash for proofs).
  7. Embedding a bound input value into the SQL template text or JS module text.
  8. Skipping `entry.key === key` check (key-swap).
  9. Skipping `outputDigest` self-hash check.
  10. Skipping `trust: 'verify'` re-lower comparison.
  11. Treating a corrupt JSON entry as a miss in `'verify'` mode.
  12. Eagerly calling `__compile.transition` in `loadableStore.ts`'s deferred wrapper.
- **Changelog entry:** Explicitly states that `metakit/machine@4`, moving stored SQL and kept proofs to `Target.identity` (row 248), and removing instance data from SQL keys (`#747` §6) invalidate previously stored SQL and proof keys once; `interpreterPrepare` and `pairsEvidence` keys are unchanged; adds `@doeixd/metakit/compile/stored` and `loadables()` persistence.
- **Reviews (per `item-54.md`):** Bout review, `pnpm mutate test/lowering-store.mutations.ts`, Jev preference review on published API diffs (`/artifact`, `/pass`, `/compile/stored`, `/sql/stored`, `/vite`), and a security review of the store key and tamper-verification paths.
