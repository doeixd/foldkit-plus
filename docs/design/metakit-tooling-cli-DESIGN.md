# MetaKit Tooling Index Completion & 4-Command CLI (`@doeixd/metakit/tooling`) — Design

**Status:** Revised after Design & Security Review (`docs/design/metakit/probes/design-security-review-w9-2026-12-15.md` — all 7 High, 4 Medium, and 2 Low findings resolved; ready for confirming review).  
**Workstream:** W9 Steps 1–2 ([`docs/design/metakit/workstreams/W9.md`](./metakit/workstreams/W9.md)).  
**Governing decisions & ledger:** Ledger T15, Row 64, Row 82 ([`082.md`](./metakit/decisions/082.md)), Row 203 ([`203.md`](./metakit/decisions/203.md)), Row 210 ([`210.md`](./metakit/decisions/210.md)), Row 260 ([`260.md`](./metakit/decisions/260.md)), Row 261 ([`261.md`](./metakit/decisions/261.md)); Plan Rules 1, 2, 4, 5, 9, 10, 11, 12, 15, 16, 17, 18, 22, 23, 26, 28, 29.  
**First consumer:** W11 (contract-first builds authored with `Transition.contract`, `History.author`, and verified through the CLI and `SemanticIndex`).

---

## 0. Executive Summary

W9 completes MetaKit's standalone semantic tooling in two steps:

1. **Step 1 (T15 Completion):**
   - Index all remaining first-class MetaKit definitions (`Language`, `Policy`, `Relation`, `Kept`) alongside the seven already indexed (`Expr`, `Transition`, `TransitionContract`, `Fn`, `Operation`, `Machine`, `Migration`).
   - Derive `DefinitionKind` directly from `hash.ts`'s `definitionDomains` (Row 203 C), adding canonical hash domains for `policy@1`, `kept@1`, and `language@1` (reusing existing `relation@1`), and widening `DefinitionFingerprint` to `Digest<DefinitionKind | 'signature'>` for primitive operations.
   - Replace raw string `DeclarationId` inputs on `Definition.*` constructors and `SemanticIndex` queries with `Kit.Ref` handles (Row 203 B, Rule 22), using `ref.address` (`AddressText`) as the canonical entry id.
   - Replace hand-written `dependsOn` in `SemanticIndex` with derived dependency & fact edges carrying an explicit closed set of exported typed `RelationKind` values (`FactKind`, `DependencyEdgeKind`, `DataFlowEdgeKind`, `EdgeKind`; Row 82, Rule 22) and sound `Certainty` (`Exact | May | Unknown`, aligned with W12 item 2 / `Footprint.Access`).
   - Settle the T15 path-format probe by normalizing read/write paths by root (`state`, `row`, `bare`, etc.) and reading `Footprint.of(transition)`, with strict `SchemaAST` identity (`a === b`) required for `Certainty.Exact` cross-definition matching and transitive `unknown` propagation in `impact()`.

2. **Step 2 (4-Command CLI over Pure Index Functions):**
   - Expose four commands layered strictly across three closures:
     - `@doeixd/metakit/tooling` (browser-safe, Z3-free, Node-free): `context`, `obligations`, `manifest`, `semanticDiff`, and pure text/JSON formatters.
     - `@doeixd/metakit/tooling/verify` (Effect-native, Z3-capable via `./prove.js` dynamic import, no SQL/Node): `verify` and `diffDirection`.
     - `metakit` CLI (`src/toolingCli.ts`, Node-only `bin`, zero new runtime dependencies): pure arg parser (`src/toolingCliParse.ts`), hardened path/symlink/UNC/scheme/extension validator, fd-based size/depth/integrity-checked manifest decoder, zero-dep Node `KeyValueStore` adapter for `--evidence-dir`, and `Schema.Redacted` witness scrubbing at construction time.
   - Four commands:
     - `context <definition>` — contract summary, attached histories, derived facts, dependencies & dependents, each edge tagged `Exact | May | Unknown`.
     - `obligations [definition]` — unified 7-state report across all readers (`Tested`, `Proven`, `Refuted`, `Unknown`, `Unsupported`, `Trusted`, `Unimplemented`) with histories/seeds, proof tier, scrubbed witnesses, or obligations.
     - `verify [definition]` — executes contracts, histories, provers, and `Temporal.discharge` under clamped per-proof and total timeouts, producing a structured `VerifyReport` and deterministic CI exit codes (`0 | 1 | 2`).
     - `diff <before> <after>` — `Tooling.semanticDiff` (for `.json` manifests) or live entries + Item 11's `Prove.diffDirection` (`Equal | Weaker | Stronger | Incomparable | Unknown`) under bounded `--timeout` and `--total-timeout`.

---

## 1. W9 Step 1: Tooling Index Completion (T15)

### 1.1 Audit: Already Built vs Still Owed

| Capability | Current State (`packages/metakit/src/tooling*.ts`) | Status / Gap |
|---|---|---|
| Indexed kinds | `Expr`, `Transition`, `TransitionContract`, `Fn`, `Operation`, `Machine`, `Migration` | **Owed:** `Language`, `Policy`, `Relation`, `Kept` (including `JoinOp`) |
| `DefinitionKind` source of truth | Hand-written 7-member union in `toolingDefinitions.ts` | **Owed (Row 203 C):** Derive from `hash.ts` `definitionDomains`; add hash domains for `policy`, `kept`, `language` (reuse `relation`) |
| Definition naming | Raw `DeclarationId = string` on `Definition.*` and `SemanticIndex.*` | **Owed (Row 203 B, Rule 22):** Constructors take `Kit.Ref`; `entry.id = ref.address`; remove string id parameter |
| `manifest` & `semanticDiff` | Built (`toolingManifest.ts`, `metakit/manifest@2`); derives operation & machine-arm references; matches by contract hash first (T16) | **Owed:** Support new kinds + primitive ops (`nodes` & `referents` specified), `Kit.Ref` ids, split `semanticDiff` into `toolingDiff.ts` (Rule 17), guard missing map entries |
| `dependsOn` / `impact` / `dependencies` | Walks hand-written `DefinitionOptions.dependsOn`; misses derived op calls, machine arms, relations, contract links | **Owed (T15, Row 82):** Derive all dependency edges from definitions; remove hand-written `dependsOn`; propagate `unknown` transitively in `impact()` |
| Derived fact certainty | Flat `reads: string[]` (using `'*'` sentinel) and `writes: string[]`; no certainty on edges | **Owed (Row 82, W12 item 2):** Every derived fact & edge carries sound `Certainty` (`Exact \| May \| Unknown`) |
| Relationship kinds | Raw string union `'depends-on' \| 'shared-read' \| 'writes-read-field'` | **Owed (Row 82, Rule 22):** Closed set of exported typed `RelationKind` values (`FactKind`, `EdgeKind`) |
| Path-format probe (T15) | `writesOf` prepends `'state.'`; `readsOfExpr` formats raw path (`'balance'` vs `'state.balance'`), causing missed `writes-read-field` matches | **Owed (T15):** Root-aware path normalization + `Footprint.of(transition)` + `SchemaAST` identity rule |
| Open obligations & `MK005` | Built (`ObligationStatus`: `Unimplemented \| Opaque \| Unsupported`, `MK005`) | **Owed (Step 2, Row 210 E):** Clean replacement with unified 7-state `ClaimStatus`; suppress `MK005`/`Unimplemented` when implemented |

---

### 1.2 Single List of Kinds Derived from `hash.ts` (Row 203 Part C)

In `packages/metakit/src/hash.ts`, partition the hash domains into **indexed definition domains** (`definitionDomains`) and **auxiliary domains** (contract hashes, evidence, schema, signature, target, output), while preserving `export const domains = { ...definitionDomains, ...auxiliaryDomains } as const` so zero existing hash tags or callers break.

#### Derived `DefinitionKind` & `DefinitionFingerprint`

In `packages/metakit/src/hash.ts`:
```ts
export const definitionDomains = {
  expr: makeDomain('expr', 4),
  transition: makeDomain('transition', 6),
  transitionSpec: makeDomain('transition-spec', 1),
  operation: makeDomain('operation', 2),
  fn: makeDomain('fn', 2),
  machine: makeDomain('machine', 4),
  migration: makeDomain('migration', 1),
  relation: makeDomain('relation', 1),
  policy: makeDomain('policy', 1),
  kept: makeDomain('kept', 1),
  language: makeDomain('language', 1),
} as const

export type DefinitionDomainKey = keyof typeof definitionDomains
export type DefinitionKind = (typeof definitionDomains)[DefinitionDomainKey]['kind']
// 'expr' | 'transition' | 'transition-spec' | 'operation' | 'fn' | 'machine'
// | 'migration' | 'relation' | 'policy' | 'kept' | 'language'
```

`toolingDefinitions.ts` imports `type DefinitionKind` directly from `./hash.js` — no second union list exists anywhere in the codebase.

Because a primitive `Operation` (built by `Operation.define` with no MetaKit body) is fingerprinted by its signature (`metakit/signature@1`), `DefinitionFingerprint` is typed:
```ts
export type DefinitionFingerprint = Artifact.Hash.Digest<DefinitionKind | 'signature'>
```

#### Canonical Hash Payloads for New Kinds & Primitive Operations

1. **`relation` (`metakit/relation@1`)** — **already exists** in `hash.ts` and `relationHash.ts` (`relationFingerprint`).
   - Payload: `{ name, from, by, to, key }`.
   - `contract = executable`.
   - `manifest`: `nodes: []`, `referents: []`.

2. **`policy` (`metakit/policy@1`)** — new domain in `hash.ts`, reader module `packages/metakit/src/policyHash.ts`:
   - Payload:
     ```ts
     {
       row: SchemaInterface,
       principal: SchemaInterface,
       input: SchemaInterface | null,
       always: ReadonlyArray<readonly [name: string, hash: Digest<'expr'>]>, // sorted by code units
       rules: ReadonlyArray<readonly [name: string, hash: Digest<'expr'>]>,  // effective post-always rule hashes, sorted by code units
       disclosures: ReadonlyArray<{ rule: string; relation: string; disclosure: string }>, // sorted by (rule, relation, disclosure)
     }
     ```
   - `contract = executable`.
   - `manifest`: `nodes` = `nodeTexts` of all `always` + `rules` expressions; `referents` = `callsOf(allNodes)` (derived ops) + `relationsOf(allNodes)` (typed `Relation`s referenced in `RowsOver.Related`).

3. **`kept` (`metakit/kept@1`)** — new domain in `hash.ts`, reader module `packages/metakit/src/keptHash.ts`:
   - `Definition.kept` accepts `KeptPipeline<any, any> | JoinOp<any, any, any>` (matching live `keptMake.ts`, where `JoinOp` is separate from `CollectionOp`).
   - **`RowTerm.binder` normalization:** `RowTerm` from `Kept.fromExpr` carries `binder?: Node.Binder` (`keptMake.ts:404`). Before passing `term.node` to `hashTable`, `keptHash.ts` normalizes any `RowTerm` carrying `binder` by wrapping/substituting `Path` nodes bound to `term.binder` onto a canonical synthetic row binder (identical to how `Node.Rows` binders are indexed in `artifactTable.ts`), guaranteeing alpha-equivalence and preventing unbound-binder failures.
   - **Payload for `CollectionPipeline` / `FoldPipeline`:**
     ```ts
     {
       variant: 'pipeline',
       source: SchemaInterface, // interfaceOfAst(pipeline.source.ast, 'kept.source') — matches live KeptSource = { ast: SchemaAST.AST }
       operators: ReadonlyArray<KeptOpHashPayload>, // ordered:
         // Filter:   { _tag: 'Filter', predicate: exprHash }
         // Map:      { _tag: 'Map', transform: exprHash }
         // Sort:     { _tag: 'Sort', complete: boolean, limit: number | null, orderBy: [{ term: exprHash, direction, nulls }] }
         // Group:    { _tag: 'Group', key: exprHash, fold: FoldHashPayload | null }
         // Distinct: { _tag: 'Distinct', project: exprHash }
         // Fallback: fails with Unhashable({ reason: 'opaque', detail: `fallback operator "${op.name}": ${op.reason}` })
       fold: FoldHashPayload | null, // on FoldPipeline:
         // Sum:           { _tag: 'Sum', value: exprHash, where: exprHash | null, integerOnly: boolean }
         // Count:         { _tag: 'Count', where: exprHash | null }
         // Min / Max:     { _tag: 'Min' | 'Max', value: exprHash, where: exprHash | null, nullable: boolean }
         // Every / Any:   { _tag: 'Every' | 'Any', where: exprHash }
         // The:           { _tag: 'The', value: exprHash, where: exprHash | null }
         // CountDistinct: { _tag: 'CountDistinct', value: exprHash, where: exprHash | null }
         // Reduce:        { _tag: 'Reduce', op: OpRefPayload, value: exprHash, where: exprHash | null }
         //   where OpRefPayload hashes `op` (derived -> operationContract hash; primitive -> { opId, nulls, signature, claims })
         //   and explicitly EXCLUDES runtime closures `implementations` and `rewritePolicy`.
     }
     ```
   - **Payload for `JoinOp`:**
     ```ts
     {
       variant: 'join',
       relation: Digest<'relation'>, // relationFingerprint(op.relation)
       parentKeyFields: ReadonlyArray<string>,
       foreignKeyFields: ReadonlyArray<string>,
       fold: FoldHashPayload | null,
     }
     ```
   - `contract = executable`.
   - `manifest`: `nodes` = `nodeTexts` of all normalized `RowTerm` nodes; `referents` = `callsOf(allNodes)` + derived `Reduce.op` (if derived) + `JoinOp.relation` (as a `Relation` referent).

4. **`language` (`metakit/language@1`)** — new domain in `hash.ts`, reader module `packages/metakit/src/languageHash.ts`:
   - Payload:
     ```ts
     {
       families: ReadonlyArray<readonly [
         familyName: string,
         ops: ReadonlyArray<readonly [
           opName: string,
           opId: string, // `${op.descriptor.id}@${op.descriptor.version}`
           entry:
             | { readonly kind: 'derived'; readonly contract: Digest<'operation-contract'> }
             | {
                 readonly kind: 'primitive'
                 readonly nulls: 'strict' | 'own'
                 readonly signature: Digest<'signature'>
                 readonly claims: Hashable // claimsPayload(op.descriptor.claims)
               }
         ]>
       ]> // sorted by code units at both levels
     }
     ```
   - Including `operationContract` (for derived ops) and `{ nulls, signature, claims }` (for primitive ops) guarantees that changing `nulls` or any algebraic claim on a primitive operation changes the `language@1` hash. Host-specific `language.lowerings` closures are excluded (Rule 5).
   - `contract = executable`.
   - `manifest`: `nodes: []`, `referents` = derived operations in `language.operations` (via `operationReferent`).

5. **Primitive `Operation` (`Definition.operation` for `Operation.define`):**
   - For a derived operation: `executable = operationExecutable(op)` (`metakit/operation@2`), `contract = operationContract(op, executable.hash)` (`metakit/operation-contract@2`), as today.
   - For a primitive operation (no `op.descriptor.definition`):
     - `executable` = `signatureDigest(op.descriptor)` (`metakit/signature@1`).
     - `contract` = `hashed(domains.operationContract, { executable, ensures: [], obligations: [], nulls: op.descriptor.nulls, claims: claimsPayload(op.descriptor.claims) })`.
     - `manifest`: `nodes: []`, `referents: []`.

---

### 1.3 Naming by `Kit.Ref` (Row 203 Part B & Rule 22)

A `Kit.Ref<Owner, Name, Def>` (`packages/metakit/src/kitRef.ts`) already carries `owner`, `name`, `def`, `address` (`AddressText` = `["owner","name"]`), `Equal`, `Hash`, and `PrimaryKey`. A definition is named **once** at `Kit.refs(owner, { ... })` and passed directly to `Definition.*`:

```ts
const Account = Kit.refs('Account', {
  available,
  withdrawContract,
  withdraw,
  accountMachine,
  accountPolicy,
  orderLines,
  activeTotal,
  billingLang,
})

const entries = [
  Tooling.Definition.expr(Account.available, { origin }),
  Tooling.Definition.transitionContract(Account.withdrawContract),
  Tooling.Definition.transition(Account.withdraw, { implements: Account.withdrawContract }),
  Tooling.Definition.machine(Account.accountMachine),
  Tooling.Definition.policy(Account.accountPolicy),
  Tooling.Definition.relation(Account.orderLines),
  Tooling.Definition.kept(Account.activeTotal),
  Tooling.Definition.language(Account.billingLang),
]
```

#### Constructor Signatures & Runtime Validation (Rule 11)
- Every `Definition.<kind>(ref, options?)` constructor:
  1. Validates `Kit.isRef(ref)` at runtime; throws loudly if not a `Kit.Ref` (Rule 11).
  2. Sets `entry.id = ref.address` (`DeclarationId = AddressText`) and retains `entry.ref = ref`.
  3. Extracts the value from `ref.def` — eliminating duplicate string ids and mismatched `(ref, value)` pairs.
  4. `Definition.operation(ref, options?)` accepts any `AnyOperation` (derived or primitive), validated by `Operation.validate(ref.def)`.
- **`DefinitionOptions`** (hand-written `dependsOn` is **removed**):
  ```ts
  export interface DefinitionOptions {
    readonly origin?: SourceOrigin
    readonly description?: string
    /**
     * Explicit link from a `Transition` entry to the `TransitionContract` ref it
     * implements (for `context`, `obligations`, `diagnostics`, and `verify` -> `Prove.implements`).
     */
    readonly implements?: Kit.Ref<string, string, TransitionContract<any, any, any, any, any, any>>
    /**
     * Authored/recorded/generated/witness histories attached to a `Machine` or `Transition`
     * entry (in addition to `TransitionContract.histories`, which are read automatically).
     */
    readonly histories?: ReadonlyArray<IndexedHistory>
  }
  ```
- **Query API (Rule 22) & Boundary Resolution:**
  - `index.definition(ref)` / `index.context(ref)` / `index.references(ref, options?)` / `index.dependencies(ref)` / `index.impact(refs, options?)` / `index.explain(ref, target)` / `index.obligations({ ref?, targets?, evidence? })` accept `Kit.AnyRef`.
  - For CLI and wire/manifest boundaries where only strings exist, `index.resolveId(query: string): Effect.Effect<DeclarationId, UnknownDeclarationError | AmbiguousDeclarationError>` resolves:
    1. Exact match on canonical `AddressText` (`["Owner","name"]`), else
    2. Match on `"${ref.owner}.${ref.name}"` shorthand; if 0 matches -> `UnknownDeclarationError`, if > 1 matches (e.g., an owner containing `.`) -> `AmbiguousDeclarationError`.
  - Boundary helpers (`definitionById`, `contextById`, `referencesById`, `dependenciesById`, `explainById`, `obligations({ id })`) accept `DeclarationId` for CLI and manifest consumers.
  - **Formal error definition (`toolingDefinitions.ts`):**
    ```ts
    export class AmbiguousDeclarationError extends Schema.TaggedError<AmbiguousDeclarationError>()(
      'AmbiguousDeclarationError',
      {
        query: Schema.String,
        matches: Schema.Array(Schema.String),
        detail: Schema.String,
      },
    ) {}
    ```

---

### 1.4 Certainty (`Exact | May | Unknown`) & Typed `RelationKind` Values (Row 82, W12 Item 2)

#### Certainty Lattice

Aligned with W12 item 2 (`Footprint.Access`) and Plan Rule 2:

```ts
export type Certainty = Data.TaggedEnum<{
  /** Statically guaranteed: either a static structural membership edge, or an execution fact guaranteed on every admitted run. */
  readonly Exact: {}
  /** Statically reachable on some branch, non-empty row, short-circuit arm, dynamic key/index, or heuristic match. */
  readonly May: {}
  /** Cannot be bounded statically (e.g. `Opaque` node with `reads: Option.none()`, `FallbackOp`, unmodelled body). */
  readonly Unknown: { readonly reason: string }
}>
export const Certainty = /* @__PURE__ */ Data.taggedEnum<Certainty>()
```

Lattice join (`joinCertainty(a, b)`): `Unknown` absorbs `May` and `Exact`; `May` absorbs `Exact`.

#### Closed Set of Exported Relationship Kinds & Typed Subsets (Row 82 & Rule 22)

Built with `Kit.refs` — zero dead variants (no `MigratesMachine` until `MachineMigration` is indexed) and narrowed into disjoint subsets so `ContextFact` and `ContextEdge` cannot accept the wrong kind:

```ts
export const FactKind = Kit.refs('metakit/tooling/FactKind', {
  ReadsPath: { summary: 'Reads a state, row, input, or environment path' },
  WritesPath: { summary: 'Writes a state path' },
  RequiresGuard: { summary: 'Requires a guard or precondition clause' },
  EmitsRecord: { summary: 'Emits a tagged record' },
} as const)
export type FactKind = Kit.RefOf<typeof FactKind>

export const DependencyEdgeKind = Kit.refs('metakit/tooling/DependencyEdgeKind', {
  CallsOperation: { summary: 'Calls a derived or primitive Operation' },
  ContainsArm: { summary: 'Machine contains a Transition arm' },
  UsesRelation: { summary: 'Folds or joins over a declared Relation' },
  IncludesOperation: { summary: 'Language includes an Operation' },
  ImplementsContract: { summary: 'Transition implements a TransitionContract' },
} as const)
export type DependencyEdgeKind = Kit.RefOf<typeof DependencyEdgeKind>

export const DataFlowEdgeKind = Kit.refs('metakit/tooling/DataFlowEdgeKind', {
  WritesReadField: { summary: 'Writes a path that another definition reads' },
  SharedRead: { summary: 'Reads a path also read by another definition' },
} as const)
export type DataFlowEdgeKind = Kit.RefOf<typeof DataFlowEdgeKind>

export const EdgeKind = { ...DependencyEdgeKind, ...DataFlowEdgeKind } as const
export type EdgeKind = DependencyEdgeKind | DataFlowEdgeKind

export const RelationKind = { ...FactKind, ...EdgeKind } as const
export type RelationKind = FactKind | EdgeKind
```

Callers filter edges with `index.references(ref, { kinds: [Tooling.EdgeKind.CallsOperation, Tooling.EdgeKind.WritesReadField] })` — passing a `FactKind` like `ReadsPath` or a raw string is a compile-time error.

---

### 1.5 Formal Soundness Rules for `Certainty.Exact` & Derived Edges (`toolingRelations.ts`)

Every derived fact and edge follows these **soundness invariants** (verified by W9's reader review):

1. **Static structural edges** (`ContainsArm`, `IncludesOperation`, `ImplementsContract`) are `Exact` whenever the target resolves by object identity (`byObject`); they describe definition structure, not conditional control flow.
2. **`CallsOperation` & `UsesRelation`** (covering `Node.Call`, `Node.Rows.op` for `fold.id === 'reduce'`, `KeptReduceSpec.op`, `Node.RowsOver.Related`, and `JoinOp.relation`):
   - **`Exact`** *only* when:
     1. The call/fold is in **strictly unconditional evaluation position**: not inside `If` (`then`/`otherwise`), `Match` (arms/`otherwise`), `Rows` body (`where`/`value`/`set`), non-first operand of short-circuiting core operators (`bool.and`, `bool.or`, `opt.coalesce`), nor preceded by a refusable sibling operand (checked via `cannotRefuse` from `ops/kind.ts`), AND for `Kept` only `JoinOp.relation` (not row-level operators over a potentially empty list), AND
     2. The target resolves by exact identity (`byObject`, `byRelationSlot`, or `byRelationDigest`).
   - **`May`** in all other statically reachable positions (conditional branch, short-circuit operand, after refusable operand, inside `Rows` or `Kept` row term, generic op matched by `byOpName` with a different descriptor, or legacy `Relation` matched by `byRelationName`).
3. **`ReadsPath` & `WritesPath`:**
   - **`Expr` / `Fn` / derived `Operation` / `Migration`:** `Exact` only from `Footprint`'s `must` set; `May` from `may`; `Unknown` when `Option.isNone(reads.may)` (e.g., `Opaque` with `reads: None`).
   - **`Transition`:** `Footprint.of(transition)` supplies pre-state/input/supplied `ReadsPath` and `WritesPath` (`must` -> `Exact`, `may` -> `May`, `reads.may = None` -> `Unknown`). Because `Footprint.of(transition)` does **not** walk `transition.ensures`, `ensures` reads (including `next.*` post-state reads) are walked separately and recorded with `May` certainty and `detail: 'ensures'` (never conflated with pre-state execution `must` reads).
   - **`TransitionContract`:** `requiresClauses` reads from `Footprint` (`must` -> `Exact`, `may` -> `May`); `ensuresClauses` reads marked `May` with `detail: 'ensures'`. `EmitsRecord`: `May` per declared `emitSchemas` tag; `Unknown({ reason: 'unconstrained-emits' })` when `Option.isNone(emitSchemas)`.
   - **`Machine`:** An arm's reads/writes are `May` at machine level (a given message runs only one arm) unless present in the `must` set of *every* arm.
   - **`Policy`:** Reads from `always` (or present in *every* rule's `must` set) are `Exact`; rule-specific reads are `May` at policy level (with `detail: 'rule:<name>'`).
   - **`Kept`:** Reading the source collection itself (`source`) is `Exact`. All row-level reads inside `Filter`, `Map`, `Sort`, `Group`, `Distinct`, `Join` fold, or terminal `FoldSpec` are `May` (an empty collection executes row expressions zero times). Any `FallbackOp` emits `ReadsPath` with `Certainty.Unknown({ reason: 'fallback-op' })`.
   - **`Relation`:** `from.<by>` and `to.<key>` are `Exact` structural schema reads.
   - **Primitive `Operation`:** body is opaque -> `ReadsPath` is `Unknown({ reason: 'primitive-op' })` beyond its declared argument count.
4. **`RequiresGuard` & `EmitsRecord`:**
   - `RequiresGuard`: `Exact` when a transition's `when` (or `TransitionContract.requiresClauses`, `Fn.whereClauses`, `Migration.when`, `Policy` rules) is non-trivial (`!Lit(true)`).
   - `EmitsRecord`: `Exact` when `emit.when` is `Option.none()`; `May` when `emit.when` is `Option.some(...)`.

#### Target Resolution Tables (`makeIndex`)
During `makeIndex(entries)`, build four lookup tables so no live or wire-decoded reference is missed:
1. `byObject: Map<object, DeclarationId>` — exact object identity (`op.descriptor`, `transition`, `contract`, `relation`).
2. `byRelationSlot: Map<symbol, DeclarationId>` — keyed on `relation.slot` (matches live `RowsOver.Related.ref.slot` -> `Exact`).
3. `byRelationDigest: Map<string, DeclarationId>` — keyed on `relationFingerprint(relation)` (matches wire-decoded `RowsOver.Related.id` -> `Exact`).
4. `byOpName: Map<string, ReadonlyArray<DeclarationId>>` — keyed on `${op.id}@${op.version}` (fallback for generic instantiations with different descriptor -> `May`).
5. `byRelationName: Map<string, ReadonlyArray<DeclarationId>>` — fallback for legacy `Relation.make` string-only `RowsOver.Related` -> `May`.

#### Soundness of `impact(changedRefs)` (Transitive `unknown` Propagation)
```ts
export interface ImpactReport {
  readonly changed: ReadonlyArray<DeclarationId>
  readonly affected: ReadonlyArray<DeclarationId>
  readonly dataFlowAffected: ReadonlyArray<DeclarationId>
  readonly unknown: ReadonlyArray<DeclarationId>
  readonly unaffected: ReadonlyArray<DeclarationId>
}
```
Algorithm:
1. `affected` = reverse BFS from `changed` over `DependencyEdgeKind` edges (`CallsOperation`, `ContainsArm`, `UsesRelation`, `IncludesOperation`, `ImplementsContract`).
2. `dataFlowAffected` = reverse 1-hop + transitive structural dependents from `changed ∪ affected` over `WritesReadField` edges (when `includeDataFlow !== false`).
3. **Seed `unknown`:** every definition not in `changed ∪ affected ∪ dataFlowAffected` that either:
   - has `Certainty.Unknown` reads while any definition in `changed ∪ affected` has writes (e.g., `Opaque` with `reads: None`, `FallbackOp`, primitive op), OR
   - has an unresolved `Unknown` dependency edge.
4. **Propagate `unknown` transitively:** reverse BFS from seeded `unknown` over `DependencyEdgeKind` edges (so if `B` is `unknown` and `Machine C` contains `B`, `C` is also `unknown`, never `unaffected`!).
5. `unaffected` = strictly `all - changed - affected - dataFlowAffected - unknown`.

---

### 1.6 Settling the T15 Path-Format Probe

Every `PathFact` carries both its raw display path (`'state.balance'`, `'balance'`, `'row.balance'`) and a normalized descriptor:
```ts
export interface NormalizedPath {
  readonly root: 'state' | 'row' | 'input' | 'supplied' | 'principal' | 'next' | 'bare' | 'env'
  readonly segments: ReadonlyArray<string>
  readonly hasWildcard: boolean // true if any segment is Path.EVERY ('*')
  readonly schemaAst: Option.Option<SchemaAST.AST>
}
```

**Sound matching rule for `WritesReadField` and `SharedRead`:**
- Only pre-state/row/bare roots (`'state'`, `'row'`, `'bare'`) participate in state dataflow matching (`'input'`, `'supplied'`, `'principal'`, `'next'` are distinct slices).
- Given writer `w` and reader `r` whose `segments` overlap (`meets(w.segments, r.segments)`):
  - **`Certainty.Exact`** *only when* ALL FOUR hold:
    1. `w.certainty` is `Exact` AND `r.certainty` is `Exact`, AND
    2. Both carry `Option.some(schemaAst)` with **identical `SchemaAST` identity (`wAst === rAst`)**, AND
    3. Neither path has a wildcard mismatch (`!w.hasWildcard && !r.hasWildcard`, OR `w.segments` is a non-wildcard prefix overwriting the entire container read by `r`).
  - **`Certainty.May`** when `meets(w.segments, r.segments)` holds across untyped paths, `schemaInterface`-only matches, wildcard overlaps, or when either fact is `May`.
  - **`Certainty.Unknown`** when `r` has `Certainty.Unknown` reads and `w` writes any path.

**Probe test:** Index `Expr.over(Account, a => a.balance)` (bare root `balance`, `schemaAst === Account.ast`), `Expr.in({ state: Account }, ({ state }) => state.balance)` (`state.balance`, `schemaAst === Account.ast`), and `Transition` writing `state.balance` (`stateSchema.ast === Account.ast`). Assert BOTH expressions receive a `WritesReadField` reference from the transition with `Certainty.Exact`! Also assert an untyped or different-Schema `Expr` touching `balance` receives `Certainty.May`, never `Exact`.

---

## 2. W9 Step 2: 4-Command CLI over Pure Index Functions

### 2.1 Architectural Separation: Three Clean Closures

Because `packages/metakit/test/entry-closures.test.ts` forbids `@doeixd/metakit/tooling` from importing `prove/*`, `z3-solver`, `sql*`, `operationChecks*`, `temporal*`, or `node:*`, and `packages/metakit/test/base-boundary.test.ts` (Row 64) forbids any module outside `prove/` from importing `./prove/*.js` directly:

```text
┌──────────────────────────────────────────────────────────────────────┐
│  @doeixd/metakit/tooling  (browser-safe, Z3-free, Node-free)         │
│  • SemanticIndex: context(), obligations(), dependencies(), impact() │
│  • Tooling.manifest(), Tooling.semanticDiff() (toolingDiff.ts)       │
│  • Pure text & JSON formatters (toolingFormat.ts)                    │
└───────────────────────────────▲──────────────────────────────────────┘
                                │ imports
┌───────────────────────────────┴──────────────────────────────────────┐
│  @doeixd/metakit/tooling/verify  (Effect-native, Z3 via ./prove.js,  │
│                                   NO sql/drizzle/node:*)             │
│  • verify(index, options): imports ONLY `./prove.js` (Row 64),       │
│    `./history.js`, `./temporal.js`, `./evidenceStore.js`, `./tooling`│
│  • Scrubs all witnesses via `redactedJson(schema)` at construction   │
│  • Re-exports `Prove.diffDirection`                                  │
└───────────────────────────────▲──────────────────────────────────────┘
                                │ imports
┌───────────────────────────────┴──────────────────────────────────────┐
│  metakit CLI  (src/toolingCli.ts, Node-only `bin`, zero new deps)    │
│  • Pure arg parser (src/toolingCliParse.ts)                          │
│  • Hardened path/symlink/UNC/scheme/extension validator              │
│  • Zero-dep Node `KeyValueStore` adapter for `--evidence-dir`        │
│  • Dispatches to pure functions & prints formatted output            │
└──────────────────────────────────────────────────────────────────────┘
```

---

### 2.2 Command 1: `context <definition>`

**Pure API:**
- `index.context(ref: Kit.AnyRef): Effect.Effect<ContextReport, UnknownDeclarationError>`
- `index.contextById(id: DeclarationId): Effect.Effect<ContextReport, UnknownDeclarationError>`

**Data shape (`ContextReport`):**
```ts
export interface ContextEdge {
  readonly id: DeclarationId
  readonly kind: Option.Option<DefinitionKind>
  readonly relation: EdgeKind
  readonly certainty: Certainty
  readonly resolved: boolean
  readonly detail: Option.Option<string>
}

export interface ContextFact {
  readonly relation: FactKind
  readonly target: string
  readonly certainty: Certainty
  readonly detail: Option.Option<string>
}

export interface HistorySummary {
  readonly label: string
  readonly mode: 'authored' | 'recorded' | 'generated' | 'witness'
  readonly steps: number
  readonly hash: Option.Option<string>
}

export interface ContextReport {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly fingerprint: Option.Option<DefinitionFingerprint>
  readonly contractHash: Option.Option<Digest>
  readonly portable: boolean
  readonly origin: Option.Option<SourceOrigin>
  readonly description: Option.Option<string>
  readonly contract: ContractSummary // TaggedEnum per DefinitionKind
  readonly histories: ReadonlyArray<HistorySummary>
  readonly facts: ReadonlyArray<ContextFact>
  readonly dependsOn: ReadonlyArray<ContextEdge>
  readonly dependedOnBy: ReadonlyArray<ContextEdge>
  readonly unknownReasons: ReadonlyArray<string>
}
```

**CLI usage:**
```bash
metakit context <definition> [--entry <path>] [--allow-outside-root] [--json]
```

---

### 2.3 Command 2: `obligations [definition]`

**Pure API (clean breaking replacement of `ObligationStatus` / `DefinitionObligation` — no legacy alias):**
- `index.obligations(options?: ObligationsOptions): Effect.Effect<ObligationsReport, UnknownDeclarationError>`

**Unified 7-State `ClaimStatus` (Row 210 E + Row 261):**
```ts
export type ClaimStatus = Data.TaggedEnum<{
  /** Verified by executing authored, recorded, or generated histories/samples. */
  readonly Tested: {
    readonly histories: ReadonlyArray<string>
    readonly seeds: ReadonlyArray<number>
    readonly passed: boolean
    readonly detail: Option.Option<string>
  }
  /** Formally proven by Tier 3 (Interval/Zone) or Tier 4 (Z3) prover. */
  readonly Proven: {
    readonly tier: Verdict.ProofTier
    readonly solver: Option.Option<Verdict.SolverIdentity>
    readonly reused: boolean
    readonly assumptions: ReadonlyArray<Verdict.AssumedFact>
  }
  /** Formally refuted with a Schema-scrubbed counterexample witness. */
  readonly Refuted: {
    /** Pre-scrubbed through `redactedJson(schema)` at construction; never holds raw `Redacted` values. */
    readonly witness: Option.Option<Readonly<Record<string, unknown>>>
    /** Rebuilt from scrubbed witness JSON; never forwarded raw from `witnessReport.reproducer`. */
    readonly reproducer: Option.Option<string>
    readonly violated: ReadonlyArray<string>
  }
  /** Static reader could not decide (timeout, unmodelled feature, not-yet-verified, or allowed unknown). */
  readonly Unknown: {
    readonly reason: string
    readonly obligation: Option.Option<Verdict.Obligation>
    readonly allowedReason: Option.Option<string>
  }
  /** Refused by a specific lowering/execution target (e.g. sql:postgres, z3, js). */
  readonly Unsupported: {
    readonly target: string
    readonly path: string
    readonly detail: string
  }
  /** Accepted without proof by explicit trust boundary (Opaque, Prove.assume, FallbackOp, Policy.allRows disclosure, primitive op). */
  readonly Trusted: {
    readonly by: string
    readonly reason: string
  }
  /** Body-less `TransitionContract` with no indexed implementing `Transition` yet (Row 210 A, Row 261). */
  readonly Unimplemented: {
    readonly detail: string
  }
}>
export const ClaimStatus = /* @__PURE__ */ Data.taggedEnum<ClaimStatus>()
```

**Consistency between `diagnostics()` (`MK005`), `obligations()`, and `verify()`:**
- When a `TransitionContract` has **no** indexed `Transition` with an `ImplementsContract` edge targeting it:
  - `diagnostics()` emits `MK005`.
  - Static `obligations()` and `verify()` emit `ClaimStatus.Unimplemented`.
- When an indexed `Transition` declares `{ implements: contractRef }`:
  - `diagnostics()` **suppresses `MK005`**.
  - Static `obligations()` (without proof evidence) emits `ClaimStatus.Unknown({ reason: 'not-yet-verified', obligation: Option.some({ kind: 'prove', detail: 'contract:implements' }), allowedReason: Option.none() })` for `contract:implements` (never `Unimplemented`).
  - `verify()` runs `Prove.implements` + `History.verifyContract` and replaces that claim with `Proven | Refuted | Unknown` and `Tested`.

**Unified Report (`ObligationsReport`):**
```ts
export interface ObligationClaim {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly claim: string
  readonly status: ClaimStatus
  readonly origin: Option.Option<SourceOrigin>
}

export interface ObligationsReport {
  readonly claims: ReadonlyArray<ObligationClaim>
  readonly counts: Readonly<Record<ClaimStatus['_tag'], number>>
}
```

**CLI usage:**
```bash
metakit obligations [definition] [--entry <path>] [--target <portable|js|sqlite|postgres|z3>...] [--evidence-dir <dir>] [--allow-outside-root] [--json]
```

---

### 2.4 Command 3: `verify [definition]`

**Effect API (`@doeixd/metakit/tooling/verify`, importing `./prove.js` only per Row 64):**
```ts
export interface VerifyOptions {
  readonly ref?: Kit.AnyRef
  readonly id?: DeclarationId
  readonly targets?: ReadonlyArray<ReadinessTarget>
  /** Per-proof timeout in ms (default: 10_000, clamped to <= remaining total budget). */
  readonly timeoutMs?: number
  /** Total wall-clock budget for the entire verify run in ms (default: 60_000). */
  readonly totalTimeoutMs?: number
  /** History verification budget (default: `{ maxSteps: 10_000, timeoutMs: Math.min(timeoutMs, remainingMs) }`). */
  readonly historyBudget?: History.VerifyBudget
  /** Strict mode (default: true): fail on Refuted, failed Tested, Unsupported, Unimplemented, or disallowed Unknown. */
  readonly strict?: boolean
  /** When true (default: false), undischarged `Temporal.obligations` also fail `ok` (otherwise marked `allowedReason: 'walk-obligation'`, matching `Prove.machine`). */
  readonly strictWalks?: boolean
  /** Optional schemas for unattached Exprs / Transitions. */
  readonly schemas?: ReadonlyMap<DeclarationId, Schema.Top>
}

export interface VerifyReport {
  readonly ok: boolean
  readonly timedOut: boolean
  readonly durationMs: number
  readonly diagnostics: ReadonlyArray<ToolingDiagnostic>
  readonly obligations: ObligationsReport
}

export const verify = (
  index: SemanticIndexService,
  options?: VerifyOptions,
): Effect.Effect<VerifyReport, UnknownDeclarationError | SolverUnavailableError, never>
```

**Strict Budget Clamping & `Schema.Redacted` Witness Scrubbing:**
1. **Clamped timeouts:** Compute `deadline = Date.now() + totalTimeoutMs` and `effectivePerCheck = Math.min(timeoutMs, totalTimeoutMs)`. Before every prover or history call, compute `remaining = deadline - Date.now()`. If `remaining <= 0`, record `Unknown({ reason: 'verify total timeout exhausted', obligation: Option.some({ kind: 'budget', detail: ... }), allowedReason: Option.none() })` and set `timedOut = true`. Otherwise pass `Math.min(effectivePerCheck, Math.max(1, remaining))` as `timeoutMs` so no single check can overshoot `totalTimeoutMs`.
2. **Witness scrubbing at construction (`toolingVerify.ts`):** Whenever `Prove.*` returns `Refuted` (`Verdict.False` or `WitnessReport`), `toolingVerify.ts` has the definition's `Schema.Top` in scope (`stateSchema`, `inputSchema`, `suppliedSchema`, `rowSchema`, `principalSchema`, `fromSchema`, `toSchema`). It encodes `before`, `input`, `after`, and flat witness slices through `redactedJson(schema)` (`packages/metakit/src/redactedJson.ts`) before placing them into `ClaimStatus.Refuted.witness`, and **rebuilds `reproducer`** from the scrubbed `before`/`input` JSON values (`Transition.run(${tag}, ${JSON.stringify(scrubbedBefore)}, ${JSON.stringify(scrubbedInput)})`), never forwarding raw `witnessReport.reproducer`.
3. **`Temporal.obligations(machine)` & `Temporal.discharge`:**
   - For a `Machine`, after running `Prove.machine` and `History.verify` on all attached histories, `verify` runs `Temporal.discharge` against the verified histories.
   - Discharged walk obligations are recorded as `Tested({ histories, seeds: [], passed: true, detail: Option.some(walkObl.name) })`.
   - Remaining undischarged walk obligations are recorded as `Unknown({ reason: 'undischarged-walk-obligation', obligation: Option.some(walkObl), allowedReason: strictWalks ? Option.none() : Option.some('walk-obligation') })`. This matches `Prove.machine` (multi-arm machines pass `metakit verify` by default; `--strict-walks` turns undischarged walks into failures).

**Execution per definition kind:**
1. **`TransitionContract`**: never executed directly (Row 210 A). If linked via `ImplementsContract`, runs `Prove.implements` + `History.verifyContract` on all `contract.histories`; otherwise emits `Unimplemented`.
2. **`Transition`**: runs `Prove.transition` (if `stateSchema` present or in `options.schemas`, else `Unknown('no-schema')`) + attached histories.
3. **`Machine`**: runs `Prove.machine` (using optional `EvidenceStore` from context) + `History.verify` + `Temporal.discharge`.
4. **`Fn`**: runs `Prove.fn`.
5. **`Migration`**: runs `Prove.migration`.
6. **`Policy`**: runs `Prove.policyAllConsistent` + records `Policy.allRows` disclosures as `Trusted`.
7. **`Operation`**: checks derived `ensures` via `Prove.fn` (if derived) and reports declared primitive `claims` as `Trusted`.
8. **`Expr` / `Relation` / `Kept` / `Language`**: target readiness checks + `Trusted` for `Opaque` / `FallbackOp`.

**CLI usage & Exit Codes:**
```bash
metakit verify [definition] [--entry <path>] [--target <target>...] [--timeout <ms>] [--total-timeout <ms>] [--evidence-dir <dir>] [--no-strict] [--strict-walks] [--allow-outside-root] [--json]
```
- Exit `0`: `report.ok === true`
- Exit `1`: `report.ok === false` (verification failure: refuted, failed test, unsupported target, unimplemented under strict, or disallowed unknown)
- Exit `2`: CLI usage error, invalid path/symlink/manifest, module load error, `DuplicateDeclarationError`, `UnknownDeclarationError`, `AmbiguousDeclarationError`, `SolverUnavailableError`

---

### 2.5 Command 4: `diff`

**Pure & Prover APIs:**
- **Manifest-only (Z3-free, in `@doeixd/metakit/tooling` -> `toolingDiff.ts`):** `Tooling.semanticDiff(beforeManifest, afterManifest)` -> `ManifestDiff`. Hardened to guard missing `beforeDefs`/`afterDefs` map lookups cleanly instead of non-null assertion `!`.
- **Live-entry with semantic direction (in `./prove.js`, re-exported via `@doeixd/metakit/tooling/verify`):** `Prove.diffDirection(beforeEntries, afterEntries, options)` -> `DiffDirectionReport`, extended with:
  - `totalTimeoutMs?: number` (default `60_000` ms) clamping every per-clause/per-arm `direction`/`schemaDirection` call to `Math.min(timeoutMs, Math.max(1, deadline - Date.now()))`.
  - `TransitionContract`: `requires` + `ensures` direction when Schemas match.
  - `Policy`: per-rule direction over `{ row, principal, next, input? }`.
  - `Relation`: `from` + `to` `schemaDirection`.
  - `Operation` / `Kept` / `Language`: structural diff in `ManifestDiff`; `Unknown({ reason: '<kind>-direction-unsupported' })` cleanly.

**CLI usage:**
```bash
metakit diff <before> <after> [--no-prove] [--timeout <ms>] [--total-timeout <ms>] [--allow-outside-root] [--json]
```
- **Strict mode matching (no mixed-mode `import()`):**
  - If **both** `<before>` and `<after>` end in `.json`: decode both as untrusted `Manifest` JSON (never `import()`) and run `Tooling.semanticDiff`.
  - If **neither** ends in `.json` (and both have allowlisted JS/TS extensions): load both as entry modules and run `Prove.diffDirection` (or `manifest` + `semanticDiff` if `--no-prove`).
  - If **one** ends in `.json` and the other does not: fail immediately with `CliUsageError` (exit `2`).

---

### 2.6 CLI Entry, Argument Parsing, JSON Wire Format & Security Hardening

#### Zero New Runtime Dependencies
- `packages/metakit/package.json` adds **zero** runtime dependencies (specifically, no `@effect/cli`, no `@effect/platform-node`, no `yargs`/`commander`).
- **`--evidence-dir` without `@effect/platform-node`:** `toolingCli.ts` includes a small (~70-line) Node-only `KeyValueStore.KeyValueStore` adapter over `node:fs/promises` + `node:path` passed to `EvidenceStore.layer`, preserving all `EvidenceStore` security invariants: `ev-sha256-<64-hex>.json` filename allowlist, `lstat` symlink refusal, 16 MiB entry cap, and atomic `wx` temp-file + `rename` writes.

#### Pure Argument Parser (`src/toolingCliParse.ts`)
Parses `argv` into a `Data.TaggedEnum` `CliCommand`:
- `Context { definition: string, entry: string, allowOutsideRoot: boolean, json: boolean }`
- `Obligations { definition: Option<string>, entry: string, targets: ReadonlyArray<TargetName>, evidenceDir: Option<string>, allowOutsideRoot: boolean, json: boolean }`
- `Verify { definition: Option<string>, entry: string, targets: ReadonlyArray<TargetName>, timeoutMs: number, totalTimeoutMs: number, evidenceDir: Option<string>, strict: boolean, strictWalks: boolean, allowOutsideRoot: boolean, json: boolean }`
- `Diff { before: string, after: string, prove: boolean, timeoutMs: number, totalTimeoutMs: number, allowOutsideRoot: boolean, json: boolean }`
- `Help { topic: Option<string> }`

Validation rules:
- `--timeout` and `--total-timeout` must be finite positive integers `1 <= ms <= 3_600_000` (1 hour ceiling); `timeoutMs` is clamped to `Math.min(timeoutMs, totalTimeoutMs)`.
- Invalid flags, unknown subcommands, or mixed `.json`/JS `diff` arguments fail with `CliUsageError` -> exit `2`.

#### Hardened Path Validation & Trust Boundary (`src/toolingCli.ts`)
- **Trust boundary:** Entry modules (`.js`, `.mjs`, `.cjs`, `.ts`, `.mts`) are **trusted local project code** executed via dynamic `import()`. Manifest files (`.json`) are **untrusted data** and are never passed to `import()`.
- **Path validation algorithm** (applied identically to `--entry`, `--before`, `--after`, and `--evidence-dir`):
  1. Reject control characters / NUL (`[\0-\x1f]`).
  2. Reject UNC paths (`/^(?:\\\\|\/\/)/`).
  3. Reject any URI scheme (`/^[a-zA-Z][a-zA-Z0-9+.-]*:/`) except single-letter Windows drive prefixes (`/^[a-zA-Z]:[\\/]/`).
  4. Resolve `realRoot = await fs.realpath(process.cwd())` and `resolved = path.resolve(realRoot, rawPath)`.
  5. For files (`--entry`, `--before`, `--after`):
     - Require extension in allowlist: `.json` (manifest mode) or `.js | .mjs | .cjs | .ts | .mts` (entry module mode).
     - `realTarget = await fs.realpath(resolved)` and verify `(await fs.stat(realTarget)).isFile()`.
  6. For `--evidence-dir`:
     - If directory exists: `realTarget = await fs.realpath(resolved)` and verify `(await fs.stat(realTarget)).isDirectory()`.
     - If directory does not exist yet: resolve `realpath` of the nearest existing ancestor and verify containment of `path.join(ancestorReal, remainingSegments)`.
  7. **Containment check** (unless `--allow-outside-root` is set):
     ```ts
     const rel = path.relative(realRoot, realTarget)
     if (rel.startsWith('..') || path.isAbsolute(rel)) {
       // refuse with CliUsageError (exit 2)
     }
     ```
     (Handles Windows cross-drive paths and avoids `/workspace-evil` prefix bugs.)
  8. Load entry modules exclusively via `await import(pathToFileURL(realTarget).href)`.

#### Hardened Untrusted Manifest JSON Decoding (`toolingDiff.ts` + `toolingCli.ts`)
1. **FD-based size cap (no TOCTOU / FIFO DoS):** Open via `const fh = await fs.open(realTarget, 'r')`, check `(await fh.stat()).isFile()` and `stat.size <= 16 * 1024 * 1024`, then read at most `16 * 1024 * 1024 + 1` bytes from `fh`; fail if exceeded.
2. **Nesting depth cap (no stack-overflow DoS):** Run a linear single-pass bracket/brace depth scanner outside JSON string literals rejecting nesting depth > 64 before calling `JSON.parse`.
3. **Prototype-pollution guard:** Pass a `JSON.parse` reviver (or post-walk) rejecting own keys `'__proto__'`, `'constructor'`, and `'prototype'`.
4. **Strict Schema + Referential Integrity (`decodeManifest` in `toolingDiff.ts`):**
   - Decode with Effect `Schema` (`onExcessProperty: 'error'`), validating `format === 'metakit/manifest@2'`, `kind` in `DefinitionKind`, and all `hash`/`contract`/`references` digests matching `/^sha256:[0-9a-f]{64}$/`.
   - Verify referential integrity: unique `contract` hashes in `definitions`, unique names in `names`, and every `contract` referenced in `names` or `definitions[*].references` exists in `definitions`.

#### Clean `--json` Wire Format & Defense-in-Depth Redaction (`src/toolingFormat.ts`)
- `--json` outputs clean, stable plain JSON (no Effect internal `{ _id: 'Option', _tag: 'Some' }` or `Kit.Ref` tuple noise):
  - `Option.Option<T>` -> `T | null`
  - `RelationKind` / `FactKind` / `EdgeKind` -> `kind.name` (e.g. `'CallsOperation'`, `'WritesReadField'`)
  - `Certainty` / `ClaimStatus` -> plain `{ _tag, ... }` objects
- **Defense-in-depth sanitizer:** Before any text or JSON serialization, `toolingFormat.ts` recursively walks dynamic values (witnesses, histories), replacing any runtime `Redacted.isRedacted(v)` with `{ _id: 'metakit/Redacted' }`, safely converting `BigInt` to string and breaking circular references, so bare `JSON.stringify` is never called on unscrubbed values.
- **Clean termination:** Install `SIGINT`/`SIGTERM` handlers to interrupt the running Effect fiber and exit cleanly.

---

## 3. Architecture & Boundaries

### 3.1 Module Layout & Rule 17 (< 20,000 Chars per `src/` File)

`semanticDiff` and manifest decoding are split out of `toolingManifest.ts` into `toolingDiff.ts` so every `src/` file stays comfortably under Rule 17's 20,000-character ceiling:

| File (`packages/metakit/src/`) | Role (`valuesAndReaders.ts`) | Target Size | Responsibility |
|---|---|---|---|
| `hash.ts` | `reader` | ~7.5 KB | `definitionDomains` (`policy@1`, `kept@1`, `language@1` + existing 8); export `DefinitionKind` |
| `policyHash.ts` *(new)* | `reader` | ~3.5 KB | `policyExecutable` (`metakit/policy@1`), canonical policy payload |
| `keptHash.ts` *(new)* | `reader` | ~6 KB | `keptExecutable` (`metakit/kept@1`), `KeptPipeline` & `JoinOp`, `RowTerm.binder` normalization, `FallbackOp` -> `Unhashable('opaque')` |
| `languageHash.ts` *(new)* | `reader` | ~3.5 KB | `languageExecutable` (`metakit/language@1`), derived `operationContract` + primitive `{ nulls, signature, claims }` |
| `toolingDefinitions.ts` | `reader` | ~13 KB | `DefinitionKind` (from `hash.ts`), `DefinitionFingerprint`, `Certainty`, `FactKind`/`EdgeKind`/`RelationKind`, `ClaimStatus`, `Definition` constructors (`Kit.Ref`), `AmbiguousDeclarationError`, report types, `SemanticIndex` service |
| `toolingRelations.ts` *(new)* | `reader` | ~12 KB | Sound derived facts & edges, `byObject`/`byRelationSlot`/`byRelationDigest`/`byOpName`/`byRelationName`, root-normalized `WritesReadField`/`SharedRead`, transitive `unknown` `impact()` |
| `toolingAnalysis.ts` | `reader` | ~10 KB | `entryParts`, `readinessForEntry`, `describeEntry` (all 11 kinds + primitive ops), `analyzeEntry` |
| `toolingManifest.ts` | `reader` | ~14 KB | `manifest` (all 11 kinds + primitive ops; delegates to `*Hash.ts`) |
| `toolingDiff.ts` *(new)* | `reader` | ~6 KB | `semanticDiff` (hardened against missing map entries) + `decodeManifest` (strict Schema + referential integrity) |
| `toolingContext.ts` *(new)* | `reader` | ~9 KB | Pure `buildContextReport` (`context`) & `buildObligationsReport` (7-state aggregator, `MK005` suppression when implemented) |
| `toolingFormat.ts` *(new)* | `reader` | ~10 KB | Pure text & clean `--json` formatters + defense-in-depth `Redacted`/cycle sanitizer |
| `tooling.ts` | `reader` | ~13 KB | `makeIndex`, `layer`, `obligations`, re-exports |
| `toolingVerify.ts` *(new)* | `reader` | ~13 KB | `@doeixd/metakit/tooling/verify`: imports `./prove.js` (Row 64), `History.verify*`, `Temporal.discharge`, `EvidenceStore`, clamped timeouts, `redactedJson` witness scrubbing & rebuilt `reproducer`, re-exports `diffDirection` |
| `toolingCliParse.ts` *(new)* | `reader` | ~6.5 KB | Pure CLI argv parser, `--allow-outside-root`, timeout bounds & clamp, mixed-mode `diff` refusal |
| `toolingCli.ts` *(new)* | `reader` | ~10 KB | Node-only `bin` (`metakit`): path/symlink/UNC/scheme/extension validator, fd-capped depth-checked manifest reader, zero-dep Node `KeyValueStore` adapter for `--evidence-dir`, signal handling, exit codes `0 \| 1 \| 2` |

### 3.2 Rule 26 (`valuesAndReaders.ts`), Rule 22, Rule 23, `base-boundary.test.ts`, and `entry-closures.test.ts`

- **Rule 26 (`valuesAndReaders.ts`):** Every new file above is registered as `'reader'` in `packages/metakit/test/support/valuesAndReaders.ts`. Zero `'value'` or `'shared'` modules import any `tooling*` or `*Hash.ts` file; `debt` does not grow.
- **Rule 22 (Typed refs, no magic strings):** `Definition.*` takes `Kit.Ref`; `FactKind`/`EdgeKind`/`RelationKind` are closed `Kit.refs(...)` sets; `Certainty` and `ClaimStatus` are `Data.TaggedEnum`s; `SemanticIndex` takes `Kit.AnyRef` in TS with explicit boundary `resolveId` / `*ById` methods.
- **Rule 23 & `base-boundary.test.ts` (Row 64):** Tooling modules read only public properties of definitions. `toolingVerify.ts` imports `./prove.js` (never `./prove/*.js`).
- **`package.json` & `entry-closures.test.ts`:**
  - `packages/metakit/package.json`: add `"bin": { "metakit": "./dist/toolingCli.js" }` and `"./tooling/verify"` export (`./src/toolingVerify.ts`); zero new dependencies.
  - `packages/metakit/test/entry-closures.test.ts`:
    - `./tooling`: add `/^node:/` to `excludes` alongside existing `inMemory` (`sql`, `drizzle`, `solver`, `storeCheck`), `lawChecks`, `vite`, etc.
    - `./tooling/verify`: new entry row excluding `sql`, `drizzle`, `storeCheck`, `vite`, `/^node:/`, and added to the `z3-solver` `dynamic-import`-only assertion (`entry === './prove' || entry === './conformance' || entry === './tooling/verify'`).

---

## 4. Phased Implementation Plan

Each phase is a self-contained bout with its own tests, mutation spec (`pnpm mutate`), fast typecheck (`pnpm typecheck:fast`), and diff review before moving on.

### Phase 1: Hash Domains & `DefinitionKind` (Row 203 C)
- **Files:** `hash.ts`, `policyHash.ts`, `keptHash.ts`, `languageHash.ts`, `valuesAndReaders.ts`.
- **Work:** Add `definitionDomains` (`policy@1`, `kept@1`, `language@1` + existing 8) and export `DefinitionKind`. Implement canonical hashers for `Policy`, `Kept` (`KeptPipeline` + `JoinOp`, `RowTerm.binder` normalization, `SortOp.complete`, `integerOnly`, `nullable`, `Reduce.op` without closures, `FallbackOp` -> `Unhashable('opaque')`), and `Language` (`operationContract` for derived, `{ nulls, signature, claims }` for primitive).
- **Tests & Gates:** Determinism, sensitivity, `FallbackOp` refusal, `import-graph.test.ts`, `entry-closures.test.ts`.

### Phase 2: `Kit.Ref` Naming, New Kinds, Derived Facts/Edges & `toolingDiff.ts` (W9 Step 1 / T15)
- **Files:** `toolingDefinitions.ts`, `toolingRelations.ts`, `toolingAnalysis.ts`, `toolingManifest.ts`, `toolingDiff.ts`, `tooling.ts`, `prove/diffDirection.ts`, `examples/metakit/src/stock/describe.ts`, `valuesAndReaders.ts`.
- **Work:**
  - Switch `Definition.*` to `Kit.Ref` (`id = ref.address`); add `Definition.language`, `.policy`, `.relation`, `.kept`; widen `DefinitionFingerprint` to `Digest<DefinitionKind | 'signature'>`; add `AmbiguousDeclarationError`; remove hand-written `dependsOn`.
  - Export `Certainty`, `FactKind`, `DependencyEdgeKind`, `DataFlowEdgeKind`, `EdgeKind`, `RelationKind`.
  - Implement `toolingRelations.ts` with all H4/H5 soundness rules (`byObject`, `byRelationSlot`, `byRelationDigest`, `byOpName`, `byRelationName`, short-circuit-aware `CallsOperation`, multi-rule `Policy`, empty-list `Kept`, `SchemaAST`-identity `WritesReadField`, transitive `unknown` propagation in `impact()`).
  - Split `semanticDiff` + `decodeManifest` into `toolingDiff.ts` (Rule 17), guarding missing map entries and verifying manifest referential integrity.
  - Update existing tests and `examples/metakit/src/stock/describe.ts`.
- **Tests & Gates:** `tooling-relations.test.ts` + `.mutations.ts` (all 11 kinds, T15 path-format probe, `Exact`/`May`/`Unknown` soundness, transitive `unknown` `impact`), `tooling.test-d.ts` (positive & negative Rule 22 type tests). **Reviews:** Row 82 `RelationKind` design review; reader review of every `Certainty.Exact` fact.

### Phase 3: Pure `context`, Unified 7-State `obligations`, & Pure Formatters (W9 Step 2a)
- **Files:** `toolingContext.ts`, `toolingFormat.ts`, `toolingDefinitions.ts`, `tooling.ts`, `valuesAndReaders.ts`.
- **Work:** Implement `context` / `contextById`, clean breaking replacement of `ObligationStatus` with unified 7-state `ClaimStatus` / `ObligationsReport` (suppressing `MK005`/`Unimplemented` when implemented), and pure text + clean `--json` formatters with defense-in-depth `Redacted`/cycle sanitizer.
- **Tests & Gates:** `tooling-context.test.ts` + `.mutations.ts`, `entry-closures.test.ts` (`./tooling` Z3-free & Node-free).

### Phase 4: Verification Runner & Extended `diffDirection` (W9 Step 2b)
- **Files:** `toolingVerify.ts`, `prove/diffDirection.ts`, `package.json`, `entry-closures.test.ts`, `valuesAndReaders.ts`.
- **Work:**
  - Implement `@doeixd/metakit/tooling/verify` importing `./prove.js` (Row 64), clamping per-check timeouts to `totalTimeoutMs`, defaulting `historyBudget`, scrubbing witnesses via `redactedJson(schema)` + rebuilding `reproducer`, and running `Temporal.discharge` with `strictWalks` opt-in.
  - Extend `Prove.diffDirection` with `totalTimeoutMs` and support for `TransitionContract`, `Policy`, `Relation`, `Kept`, `Language`.
  - Update `entry-closures.test.ts` (`/^node:/` exclusions + `z3-solver` `dynamic-import`-only check for `./tooling/verify`).
- **Tests & Gates:** `tooling-verify.test.ts` + `.mutations.ts` (contract-first lifecycle, `Schema.Redacted` witness scrubbing, timeout clamping, `Temporal.discharge`, `EvidenceStore` reuse), `base-boundary.test.ts`.

### Phase 5: Thin Node CLI (`metakit`) & Security Hardening (W9 Step 2c)
- **Files:** `toolingCliParse.ts`, `toolingCli.ts`, `package.json`, `valuesAndReaders.ts`.
- **Work:**
  - Implement pure arg parser (`toolingCliParse.ts`) with `--allow-outside-root`, `--total-timeout`, `--strict-walks`, timeout caps, and mixed-mode `diff` refusal.
  - Implement Node CLI (`toolingCli.ts`) with UNC/scheme/control-char/extension/`realpath`+`path.relative` containment checks (including `--evidence-dir`), fd-based 16 MiB cap + depth-64 JSON pre-scanner + proto-key guard, zero-dep Node `KeyValueStore` adapter for `--evidence-dir`, signal handling, and exit codes `0 | 1 | 2`.
  - Wire `"bin": { "metakit": "./dist/toolingCli.js" }` in `packages/metakit/package.json`.
- **Tests & Gates:** `tooling-cli-parse.test.ts`, `tooling-cli.test.ts` (all 4 commands + security tests: UNC/scheme/symlink/outside-root refusal, mixed-mode `diff` refusal, depth-bomb & >16 MiB manifest refusal, broken-ref manifest refusal, `Schema.Redacted` witness scrubbing, exit codes `0/1/2`). **Final Review:** bout diff review, `pnpm mutate`, Jev review on `/tooling` and `/tooling/verify`, `pnpm typecheck:fast`.

---

## 5. Out of Scope (Held for W9 Steps 3–4)

Per `docs/design/metakit/workstreams/W9.md`, held until a named in-repository consumer asks:
- Vite plugin, editor/LSP integration, DevTools protocol, MCP server (Step 3).
- Incremental index invalidation & stale snapshot detection (Step 4).
- Static extraction of definitions from TypeScript source without executing modules (Step 4).
- SARIF output format and custom verification exit policy files (Step 4).
- Custom third-party definition kinds via `Kit.readerSlot` / `Kit.carry` (Row 203 D, Step 4).
