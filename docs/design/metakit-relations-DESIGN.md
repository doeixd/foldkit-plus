# MetaKit Relations: Typed Two-Ended Relations, Inverse, Model-Held Folds, `the`, and `countDistinct`

**Status:** Design note for W12 item 62 (`#753`, `#752` §3; rows 205–207). Part (a) probes completed 2026-12-14. Revised 2026-12-14 to address all 5 High, 6 Medium, and 4 Low findings from [`design-review-relations-2026-12-14.md`](./metakit/probes/design-review-relations-2026-12-14.md).

**Scope:** Stage 1 (`@doeixd/metakit/relation` and the readers of `Node.Rows`). `packages/entity`'s `Relation.one`, `Relation.many`, and `Entity.relate` are inventoried in §1.5 for Stage 3 and are not modified here.

---

## 1. Part (a) Probe Results

All five probes of item 62 part (a) were run with `npx tsx` against `packages/metakit/src` on 2026-12-14. Probe scripts are preserved in the scratch directory (`probe-item62/`).

### 1.1 Probe 1 — Same-name relations with different Schemas collide in keys, hashes, stored SQL, and slots

**Question:** Whether two relations sharing one `name` string and different Schemas share a `Node.key`, an `Artifact.fingerprint`, or a stored SQL statement (`#745`'s class).

**Evidence in source:**
- `packages/metakit/src/nodeKey.ts:137`: `Related: ({ of, relation }) => \`${at(of)}${JSON.stringify(relatedSegment(relation))}\`` — keys by the string `relation` alone.
- `packages/metakit/src/artifactSchema.ts:189-193`: `RowsOver.Related` encodes `{ of, relation: Schema.String, cardinality? }` — carries neither Schema nor key selectors.
- `packages/metakit/src/sqlRender.ts:20-39`: `RelationName = Pick<Relation<unknown>, '_tag' | 'name'>`; `relationTables` maps by `relation.name`.
- `packages/metakit/src/sqlStoredCompile.ts:200`: `relations: relations?.map(([relation, table]) => [relation.name, table]) ?? null` — keys the `EvidenceStore` entry by `relation.name`.
- `packages/metakit/src/relation.ts:186` & `packages/metakit/src/ops/rows.ts:58`: `Relation.withRows` attaches rows at `Node.relatedSegment(relation.name)` (`"<Child.parent"`).

**Observed output (`probe1-hash-collision.ts`):**
```text
=== 1. Node.key collision ===
untyped Path.of keys equal: true
  keyA: ord.gte(rows.count($[]"<Child.parent";;;),number:1)
  keyB: ord.gte(rows.count($[]"<Child.parent";;;),number:1)
same parent, diff child keys equal: true

=== 2. Artifact.fingerprint collision ===
untyped Path.of fingerprints equal: true
  fpA: sha256:80902653ce975c8f9c0e8c3397648c3194baf6d01808c0b04edbed0486e7341c
  fpB: sha256:80902653ce975c8f9c0e8c3397648c3194baf6d01808c0b04edbed0486e7341c
Path.from(ParentA) vs Path.from(ParentB) fingerprints equal: false
same parent (Path.from), diff child schemas fingerprints equal: true
  fpSameParent_A: sha256:7cf61420e6c42b03fcab2c2889fcaa3192fb18da46d5d880e962176931c8fcd4
  fpSameParent_B: sha256:7cf61420e6c42b03fcab2c2889fcaa3192fb18da46d5d880e962176931c8fcd4

=== 3. Stored SQL collision (EvidenceStore) ===
r1 (RelA) reused: false sql: ((SELECT COUNT(*) FROM "children_a" WHERE "children_a"."parent_id" = "parents"."id") >= $1::bigint)
r2 (RelA2, diff Child Schema, same name & table) reused: true sql: ((SELECT COUNT(*) FROM "children_a" WHERE "children_a"."parent_id" = "parents"."id") >= $1::bigint)

=== 4. Slot collision on withRows ===
eval countSameParent_A after RelA2 withRows: 1
slot key on row: [ 'id', 'name', '<Child.parent' ]
```

**Conclusion:** Confirmed. Two relations with the same name and different child Schemas (or untyped `Path.of` parents) produce **identical** `Node.key`s, **identical** `Artifact.fingerprint`s, **reuse each other's cached SQL** in `EvidenceStore` (`reused: true`), and **silently overwrite each other's slot** in `Relation.withRows`. Fixing this requires separating in-process identity (a unique `Symbol` slot key and `Relation` object reference, preserving Rule 26 and unhashable Schemas) from the full 256-bit `metakit/relation@1` SHA-256 contract hash computed lazily by readers (`artifactEncode`, `sqlStoredCompile`, decoded-artifact lookup; row 206 G, row 41, rule 22).

---

### 1.2 Probe 2 — Correlated body reads & nested related folds

**Question:** Why `Relation`'s body refuses a read of the row asked of, and what SQL's lowering needs to write it (including nested related folds).

**Evidence in source:**
- `packages/metakit/src/relation.ts:206-213`: `bodyOver` inspects `readsOfNode(body)` and throws if any read's first segment matches `of.segments[0]`, with message `"SQL carries no second row"`. This violates rule 5 (a valid term is refused in *all* readers because one target lacked lowering).
- `packages/metakit/src/sqlLowering.ts:460-464`: inside a `Rows` body (`Option.isSome(body)`), any `Path` under `rowPrefix` is refused (`a body over related rows reads the row it is asked of`).
- `packages/metakit/src/sqlLowering.ts:567-570`: `Option.isSome(body)` refuses any nested `Rows` (`nested rows are not lowered to SQL`).
- `packages/metakit/src/sqlRelatedRows.ts:84` & `packages/metakit/src/sqlRefusal.ts:457`: `relatedRows` accepts only `rowPrefix` (no enclosing `scopes`), so refusal lowering of nested related folds fails.
- `packages/metakit/src/sqlText.ts:103-114` & `packages/metakit/src/drizzle.ts:262-265`: `render` threads only a single `related?: { alias, column }` (not a lexical stack of enclosing aliases); `Column` renders an **unqualified** column name (`"dept"`), which inside a correlated subquery over a table that also has `"dept"` would resolve to the *inner* table; and `drizzle.ts` checks `belongsTo(columns, pk, ...)` against the root `table`'s columns only.

**Observed output (`probe2-correlated-nested.ts`):**
```text
=== 1. Constructor refusal when body reads outer row ===
constructor threw: [metakit] Relation.any: a body over Employment.person reads "row.dept", in the slice of the row it is asked of; SQL carries no second row

=== 3. Manually built correlated node: eval, judge, SQL ===
eval (match): true
eval (no match): false
judge (match): { _tag: 'True', evidence: Some({ _tag: 'Proved', tier: 'concrete' }) }
judge (partial row, dept unknown): { _tag: 'Unknown', obligation: Some({ kind: 'missing-env', detail: 'row.<Employment\\.person.*.dept, row.dept' }) }
SQL lowering of correlated read: FAILED: [sql/metakit.sql.lower@1] a body over related rows reads the row it is asked of ("row.dept")

=== 4. Nested related fold: eval, judge, SQL ===
nested eval: true
nested judge: { _tag: 'Unknown', obligation: Some({ kind: 'missing-env', detail: '<Employment\\.company.*.<Employment\\.person.*.dept' }) }
SQL lowering of nested related fold: FAILED: [sql/metakit.sql.lower@1] nested rows are not lowered to SQL
```

**Bonus finding from Probe 2:** `Expr.judge` on a **complete** nested related fold (`nestedRow` holding both levels of rows with `whole: true`) returned `Unknown` (`missing-env`), while `Expr.eval` returned `true`. **Root cause:** `lookupRead` on a plain object bound in `partialEnv[of.bound.slot]` returns `Option.none()` (treating plain objects as partial), and `ops/partialRows.ts:136` skips slot lookup whenever `of.bound !== undefined`. **Fix:** in `ops/partialRows.ts`, when `of.bound !== undefined`, read `partialEnv[of.bound.slot]`, walk `of.segments`, and read the related slot key directly.

**What SQL & Drizzle lowering need:**
1. Replace `body: Option.Option<Node.Binder>` in `sqlLowering.ts` with a lexical binder stack `scopes: ReadonlyArray<Node.Binder>` (outermost to innermost), and carry `scopes` on `LoweringContext` so `relatedRows` and `sqlRefusal.ts` both see enclosing binders.
2. Add `depth: number` to `Piece.Each` (`0` = innermost subquery, `1` = parent subquery, etc.), and qualify `Piece.Column` with the outer table name (`${quoteIdent(outer)}.${col}`) whenever rendered inside any `Rows` subquery.
3. Allow `RowsOver.Related` inside a body when `of` is either `rowPrefix` (`ofDepth: 'root'`) or a `Path` bound to any binder in `scopes` (`ofDepth: scopes.length - 1 - idx`). Always assign a fresh alias (`__rel_0`, `__rel_1`, ...) to every subquery's `FROM` clause so nested self-joins and repeated tables never collide.
4. In `packages/metakit/src/drizzle.ts`, mirror the lexical alias stack, validate `pk` via `belongsTo` against `targetTable` (`table` when `ofDepth === 'root'`, or `aliasStack[aliasStack.length - 1 - ofDepth].rel.table` when nested), and render `aliasedCol(pk, targetAlias)` when nested.

---

### 1.3 Probe 3 — Does `reduce` with `set.union` and a size state a distinct count?

**Question:** Whether `reduce` with `set.union` and a size already states a distinct count in every reader (evaluation, judge, SQL, prover, `Compile`, kept collections).

**Observed output (`probe3-distinct-reduce.ts`):**
```text
=== 1. Core Sets.union ===
typeof Sets.union: function (it is a function, not a CommutativeMonoid Operation)

=== 2. Evaluation (with custom Operation.define returning Schema.Array(Schema.String)) ===
eval REFUSED: probe.setUnion: expected a object, got an array

=== 3. Judge (whole & partial) ===
judge whole: { _tag: 'False', witness: Some(Refusal('ill-typed', 'probe.setUnion', 'expected a object, got an array')) }
judge partial (whole: false) count >= 2: { _tag: 'Unknown', obligation: Some({ kind: 'missing-env', ... }) }

=== 4. SQL (postgres & sqlite) ===
SQL (postgres): FAILED: [sql/metakit.sql.lower@1] arr.count: operand "rows.reduce" has kind unknown, which evaluation refuses as ill-typed (expected list)
SQL (sqlite): FAILED: [sql/metakit.sql.lower@1] arr.count: operand "rows.reduce" has kind unknown, which evaluation refuses as ill-typed (expected list)

=== 5. Abstract ===
Abstract: Unknown "arr.count(reduce($.<Employment.person of ...))" may be null, absent, NaN or past the safe range

=== 6. Compile ===
Compile (related) REFUSED: [js/metakit.js.lowerExpr@1] expression: the operator arr.count has no lowering
Compile (list) REFUSED: [js/metakit.js.lowerExpr@1] expression: the operator arr.count has no lowering

=== 8. Kept ===
Kept.reduce requires a ForeignOp with claims; set union has no inverse, so every removal must rescan O(n) rather than O(1) refcount retraction.

=== 9. Prove (Z3) ===
Prove: Unknown z3 lowering unsupported: the fold rows.reduce
```

**Conclusion:** `reduce` + `set.union` fails in **every** reader. Under §4.3, distinct count must be admitted as a kernel `Rows` fold (`countDistinct`).

---

### 1.4 Probe 4 — Is a Schema for the related slot worth its cost? (row 207, "Would change it")

**Question:** Whether declaring a Schema for the related slot on the parent row (so cardinality bounds become Schema length checks decoded by the host and read by the prover) is better than keeping the slot outside the row Schema and handing facts to `Prove`.

**Observed output (`probe4-slot-schema.ts`):**
```text
=== 1. Today: Schema.decodeUnknownSync strips related slot ===
keys before decode: [ 'id', 'total', '<Profile.order' ]
keys after decode: [ 'id', 'total' ]

=== 2. Putting the slot in the row Schema ===
Sql.toCheck(OrderPlain): CHECK ((("total" IS NULL OR ("total" = ROUND("total") AND "total" BETWEEN -9007199254740991 AND 9007199254740991))) IS TRUE)
Sql.toCheck(OrderWithSlot): CHECK (((("<Profile.order_rows" IS NULL) OR ((CASE WHEN ("<Profile.order_rows") IS NULL THEN NULL ELSE COALESCE(array_length("<Profile.order_rows", 1), 0) END) <= 1)) AND ("total" IS NULL OR ...))) IS TRUE)

=== 3. Prove.invariant with slot in Schema ===
count <= 1: Unknown counterexample involves opaque term
count >= 0: Unknown counterexample involves opaque term
```

**Five concrete costs of putting the related slot in the row Schema:**
1. **Pollutes DDL (`Sql.toCheck`):** Generates a `CHECK` constraint referencing a nonexistent column `"<Profile.order_rows"` on the parent table.
2. **Pollutes every row consumer:** `Order`'s TypeScript type, JSON Schema, forms, and wire codecs inherit synthetic `<Profile.order` fields that are not attributes of an `Order`.
3. **Breaks modularity and inverses:** Any module can define a new relation pointing at `Order` (or `Relation.inverse(r)`). The parent Schema cannot enumerate every relation pointing at it without circular Schema definitions or mutating `Order`.
4. **Still requires prover changes:** `Prove.invariant` still returned `Unknown` for both `count <= 1` and `count >= 0` because `lowerRows.ts` models related slots independently of the row Schema.
5. **Conflates stored row shape with fetched graph view:** A row's Schema describes the row itself; whether related rows are attached, whole, or bounded is a property of the query/store state, not of the row record.

**Conclusion:** **Not worth its cost.** Row 207 stands: keep the related slot outside the row Schema, remove `cardinality` and `onDelete` from `Relation`, and pass explicit slot facts (`Prove.whole` and `Prove.assume`) to `Prove.invariant` and `Prove.changeDecider`, reported in the verdict's assumptions (part (i)).

---

### 1.5 Probe 5 — Inventory of `packages/entity` relations against this design (for Stage 3)

**Observed usage across `packages/*/src` (excluding `metakit`, `probe5-entity-inventory.ts`):**

| Package | `Relation.one` / `many` | `Entity.relate` | `EntityRelation` | `onDelete` / `authorizedBy` / `cascading`/`restricting`/`clearing` | `cardinality` | `Expr.path` / `exists` | `Derived.count` / `exists` | `Relation.input` / `nested` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `entity` | 9 / 1 | 13 | 39 | 4 / 2 / 0 | 11 | 31 / 17 | 10 | 5 / 2 |
| `cms` | 1 / 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| `crud` | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 |
| `form` | 0 | 0 | 0 | 0 | 5 | 0 | 0 | 0 / 5 |
| `guard` | 1 / 0 | 0 | 0 | 0 / 1 / 2 | 0 | 0 | 0 | 0 |
| `remote` | 0 | 1 | 0 | 0 / 1 / 2 | 3 | 0 | 8 | 0 |
| `remote-domain` | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 |
| `remote-drizzle` | 5 / 0 | 1 | 3 | 3 / 2 / 3 | 3 | 0 | 9 | 0 |
| `remote-server` | 1 / 0 | 0 | 2 | 2 / 0 / 14 | 2 | 0 | 3 | 0 |

**Mapping to MetaKit's two-ended `Relation` for Stage 3:**

| `packages/entity` concept | MetaKit Stage 1 equivalent | Stage 3 disposition |
|---|---|---|
| `Relation.one(Target, { optional })` | `Relation.define({ name, from: Owner, by: o => o.targetId, to: Target, key: t => t.id })` (nullable `by` field when optional) | Entity wraps a MetaKit `Relation` and attaches store-level `onDelete` / `authorizedBy` metadata on the Entity layer, not on MetaKit's `Relation`. |
| `Relation.many(Target)` | `Relation.inverse(oneRel)` (or `Relation.define` from Target to Owner) | Eliminates separate `many` spec; becomes the inverse of the `one` reference, or an edge Entity with two `one` references for M:N. |
| `Entity.relate({ A, B }, ...)` | Independent `Relation.define` values (no mutual mutation needed because `Relation.define` takes Schemas, not mutated Entity objects) | Entity's graph/registry of relations can index MetaKit `Relation` values without mutating `Entity` instances. |
| `Expr.path(rel, field)` | `Relation.the(of, Relation.inverse(rel), t => t.field)` (single-hop) or nested `Relation.the` | Replaces `@relation` synthetic hop segments (`packages/entity/src/expr/relation.ts:47`) with standard `RowsOver.Related` (`the`) folds. |
| `Expr.exists(rel, where)` | `Relation.any(of, rel, where)` | Already lowers to `Node.Rows(anyFold, Related)` (`packages/entity/src/expr/relation.ts:102-112`); gains typed `To`, contract identity, and correlated reads. |
| `Derived.count(rel)` / `Derived.exists(rel, viewer)` | `Relation.count(of, rel)` / `Relation.any(of, rel, r => Eq.is(r.viewerId, viewer.id))` | Replaces custom `Derivation.Count` / `Derivation.Exists` tags with MetaKit derived expressions. |
| `onDelete` (`cascade` / `restrict` / `setNull`) & `authorizedBy` | Not in MetaKit (row 207 B; rule 90: MetaKit has no store) | Stays in `entity` + `guard` + `remote-server` + `remote-drizzle`. |
| `Relation.input` / `Relation.nested` / `cardinality` UI | Not in MetaKit | Stays in `entity` + `form` + `crud` (Stage 3 reads `optional` / key uniqueness rather than an unchecked label). |

---

## 2. API Design (Parts b–i)

The design follows AGENTS.md ("one idea explains it; great TypeScript inference with no casts; values never import readers; no object-literal namespaces") and rows 205–207.

### 2.1 Part (b): Typed Two-Ended `Relation.define` and Two-Layer Identity (Rule 26 + Row 41)

#### Type & Constructor

```ts
/** Extract the tuple of non-null value types selected by a single field or tuple of fields. */
type ValueTypesOf<Sel> =
  Sel extends Path.Expr<any, infer V>
    ? readonly [NonNullable<V>]
    : Sel extends readonly [infer Head, ...infer Tail]
      ? readonly [
          Head extends Path.Expr<any, infer V> ? NonNullable<V> : never,
          ...ValueTypesOf<Tail>,
        ]
      : readonly []

/** Exact bidirectional tuple-type equality check placed on `by` so mismatches error on the `by` line. */
type MatchingBy<BySel, KeySel> =
  [ValueTypesOf<BySel>] extends [ValueTypesOf<KeySel>]
    ? [ValueTypesOf<KeySel>] extends [ValueTypesOf<BySel>]
      ? BySel
      : {
          readonly __error: 'by field types do not match key field types (brands included)'
          readonly expected: ValueTypesOf<KeySel>
          readonly got: ValueTypesOf<BySel>
        }
    : {
        readonly __error: 'by field types do not match key field types (brands included)'
        readonly expected: ValueTypesOf<KeySel>
        readonly got: ValueTypesOf<BySel>
      }

export type RelationId = Digest<'relation'>

/**
 * A typed reference from rows of `From` (holding `by`) to rows of `To` (holding `key`).
 * Folds ask of a `To` row and iterate over the `From` rows pointing at it.
 *
 * Pure value (rule 26): imports no reader (`hash.ts`, `schemaInterface.ts`, `artifact*`).
 */
export interface Relation<To, From> extends Pipeable.Pipeable {
  readonly _tag: 'Relation'
  /** Human-readable name (e.g. `'Employment.person'`), used in diagnostics and display. */
  readonly name: string
  /**
   * Process-local unique Symbol key under which `Relation.withRows` attaches
   * `{ rows, whole }` on a `To` row. Object spread (`{ ...row }`) preserves
   * enumerable own Symbol properties, and two relations sharing `name` never
   * collide in memory — even when their Schemas are unhashable (rule 5).
   */
  readonly slot: symbol
  readonly from: Schema.Codec<From>
  readonly to: Schema.Codec<To>
  readonly by: ReadonlyArray<string>
  readonly key: ReadonlyArray<string>
}

export const define = <
  From extends Schema.Top,
  To extends Schema.Top,
  const BySel extends KeyFields<From['Type']>,
  const KeySel extends KeyFields<To['Type']>,
>(config: {
  readonly name: string
  readonly from: From
  readonly to: To
  readonly key: (to: Path.Fields<To['Type']>) => KeySel
  readonly by: (from: Path.Fields<From['Type']>) => BySel & MatchingBy<BySel, NoInfer<KeySel>>
}): Relation<To['Type'], From['Type']>
```

**Type-inference verification requirement (before freezing part (b)'s signature):**
Because sibling callbacks in an object literal can affect TypeScript's inference order when `by` is written before `key`, part (b) must include a type test verifying **both** property orders (`by` before `key` and `key` before `by`), composite tuples of length 1–3, `Schema.Option` / `Schema.NullOr` foreign keys, and `Id.make` branded types under both `tsrs` and `tsc` (no casts, no annotations).

**Definition-time checks (rule 11, throw on programmer error; rule 26, zero reader imports):**
1. `by` and `key` each resolve to non-empty lists of declared fields on `from.ast` and `to.ast` via `fieldsOf`.
2. `by.length === key.length`.
3. For every index `i`, the non-null Schema AST of `from[by[i]]` and `to[key[i]]` have compatible scalar/key kinds and matching brand identity. *(Before implementing the runtime brand check, verify how Effect 4's `Id.make` / `Schema.brand` attaches nominal identity on `SchemaAST.AST`—e.g. `annotations.identifier` vs `checks`—so it neither silently passes mismatched brands nor rejects valid ones.)*
4. `Relation.define` does **not** hash Schemas or call `schemaInterface`: a relation over a valid Schema holding a custom `Schema.filter` remains valid for in-memory evaluation, judging, and `Compile` (rule 5).

#### Two-Layer Identity (Row 41: In-Process Value Identity, Reader-Computed Full 256-Bit Wire Hash)

Following `Node.Binder` (row 41) and Rule 26 ("values never import readers"):
- **In-process (`relation.ts`, `nodeTree.ts`, `ops/rows.ts`, `ops/partialRows.ts`, `nodeKey.ts`):**
  - `RowsOver.Related` carries:
    ```ts
    Related: {
      readonly of: Node
      readonly relation: string            // display name (exprShow, diagnostics)
      readonly ref?: Relation<any, any>    // live in-process Relation value (present on constructed nodes)
      readonly id?: RelationId             // full 256-bit sha256:<hex> (present on wire-decoded nodes)
    }
    ```
  - `Relation.withRows(row, relation, rows, options)` attaches `{ rows, whole: options?.whole ?? true }` under `relation.slot` (an enumerable own `Symbol`, preserved by `{ ...row }`).
  - `ops/rows.ts` & `ops/partialRows.ts` read `row[over.ref.slot]` when `over.ref !== undefined`, or `row[Node.relatedSegment(over.id)]` (using the **full** 256-bit `RelationId`, never truncated) for wire-decoded nodes.
  - `Node.key` (`nodeKey.ts`): writes `${at(of)}${JSON.stringify(over.id ?? \`rel#${identityOf(over.ref!)}\`)}` using the existing process-local `WeakMap` `identityOf` — zero hash import in `nodeKey.ts`, zero collision between same-name relations.
- **On the wire & in hash-keyed readers (`relationHash.ts`, `artifactEncode.ts`, `artifactDecode.ts`, `sqlStoredCompile.ts`, `sqlRender.ts`):**
  - A reader module `relationHash.ts` exports `relationFingerprint(rel: Relation<any, any>): Effect.Effect<RelationId, Unhashable | EncodeError>`, memoized per `Relation` in a `WeakMap`, computing the full 256-bit SHA-256 (`domain: 'metakit/relation@1'`) over `{ name, from: schemaInterface(from), by, to: schemaInterface(to), key }`.
  - `artifactEncode.ts` computes `id = yield* relationFingerprint(over.ref)` and encodes `{ of, relation, id }` (full 256-bit `RelationId`) in `ArtifactEntry`. `artifactDecode.ts` decodes `{ of, relation, id }` with `ref: undefined`.
  - `sqlStoredCompile.ts:200` computes `yield* relationFingerprint(rel)` for each entry in `relations` and keys `EvidenceStore` by `[id, table]` (full 256-bit `RelationId`, never `relation.name`).
  - `sqlRender.ts` (`relationTables`): indexes by live `Relation` identity (`Map<Relation, R>`) for in-process nodes (`over.ref`) and by full `RelationId` (`Map<RelationId, R>`) when lowering wire-decoded nodes (`over.id`), refusing duplicate entries and refusing a `RowsOver.Related` whose relation identity is absent—even if another relation with the same `name` is present.

**Typing every fold on `To`:**
```ts
export const any = <EO, O extends To | null, To extends object, From, ER, EL = unknown>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  test: Test<From, ER>,
): Expr<EO & EL & ER, boolean | NullIn<O>>
```
Passing a `Company` row to `EmpOfPerson` (`Relation<Person, Employment>`) is a compile-time error on `of` with no cast. Passing `Person | null` compiles and propagates `| null` via `NullIn<O>`.

**`RelationTable` in `Sql` / `Drizzle` (eliminating reversed-edge bugs and `'id'` default):**
- `RelationTable` (`sqlText.ts`) makes `foreignKey` and `key` optional: when omitted, they default from `relation.by` and `relation.key` (mapped through `options.column`, never defaulted to `'id'`). When explicitly overridden (e.g. snake_case DB column names), `sqlText.ts` validates that `foreignKey.length === relation.by.length` and `key.length === relation.key.length`.
- `DrizzleRelation` (`drizzle.ts`) similarly validates `foreignKey.length === relation.by.length` and `key.length === relation.key.length` (no silent `'id'` default).

**Removals (row 206 A, row 207 B):**
- `Relation.make`, `Cardinality`, `OnDelete`, `RelationOptions.cardinality`, `RelationOptions.onDelete`, and `RowsOver.Related.cardinality` are all removed.

---

### 2.2 Part (c): `Relation.inverse`

```ts
export const inverse = <To, From>(
  relation: Relation<To, From>,
  options?: { readonly name?: string },
): Relation<From, To>
```
- Pure helper: swaps `from` ↔ `to` and `by` ↔ `key`, sets `name = options?.name ?? (relation.name.endsWith(':inverse') ? relation.name.slice(0, -8) : \`${relation.name}:inverse\`)`.
- When called without a custom `name`, memoizes the inverse pair in a `WeakMap<Relation, Relation>` so `inverse(inverse(r)) === r` (same `slot`, same object identity, same `RelationId`).
- Builds no node, adds no reader row.

---

### 2.3 Part (d): Model-Held Folds (`Relation.over`)

**Design choice (elegance + rule 29 tree-shaking):**
Rather than returning an object literal of 9 methods (forbidden by rule 29), `Relation.over` returns a plain tagged value `ListRelation<To, From, EL>` accepted directly by every `Relation.*` fold function:

```ts
/** A `Relation<To, From>` backed by a list of `From` rows held in the model (`RowsOver.List`). */
export interface ListRelation<To, From, EL> {
  readonly _tag: 'ListRelation'
  readonly relation: Relation<To, From>
  readonly list: Expr<EL, ReadonlyArray<From> | null>
}

export type RelationSource<To, From, EL = unknown> =
  | Relation<To, From>
  | ListRelation<To, From, EL>

export const over = <To, From, EL>(
  relation: Relation<To, From>,
  list: ExprInput<EL, ReadonlyArray<From> | null>,
): ListRelation<To, From, EL>
```
Every `Relation.*` fold declares `EL = unknown` so passing a plain `Relation<To, From>` leaves the returned `Expr`'s environment type untouched (`EO & unknown & ER` = `EO & ER`).

**Lowering of a `ListRelation` fold (pure helper — zero new node kinds, zero new reader rows):**
1. Construct `joinMatch(of, each)` as `Bool.and(...by.map((b, i) => Eq.is(each[b], of[key[i]])))` (since `Eq.is(null, null)` is `null` in MetaKit, null foreign/parent keys fail `where` just like SQL `fk = pk`).
2. Combine with caller's `test` if provided: `where = test ? Bool.and(joinMatch, test(each)) : joinMatch`.
3. Build `Node.Rows({ fold, over: RowsOver.List({ list }), where: Some(where), value, ... })`.
4. Wrap with null-strictness on `of`: `If(Opt.isNull(of), null, rowsNode)` so a `null` `of` returns `null` identically to `RowsOver.Related`.

**Exact $O(1)$ keyed-list pinning conditions (row 143):**
- When `list` is an `Arr.keyed` / `Key.by` list whose declared key matches `by`, `pinnedAt` (`keyedPin.ts:48, 65`) probes in $O(1)$ when:
  1. `of[key[0]]` is constant within the inner fold (currently `keyedPin.ts:48` checks `Option.isNone(Node.unbound(right))`, which holds for top-level `of`; part (d) may also widen `keyedPin.ts` to allow outer-bound variables where `bound !== innerBinder`, enabling $O(1)$ pinning inside nested folds like `Relation.any($p, EmpOfPerson, emp => Relation.the(emp, Relation.over(PersonOfEmp, $.people), p => p.name))`), AND
  2. `test` is absent or cannot refuse (`keyedPin.ts:65`). Otherwise it falls back soundly to an $O(n)$ scan.

**Conformance generator boundary (item 62 d):**
`Relation.over` joins via `Eq.is`, which refuses `NaN` and text containing `\u0000`, whereas `Relation.withRows` reads the pre-attached slot directly. The Part (d) conformance generator draws valid keys (no `NaN` or `\u0000` in key columns) and verifies that slot reading, model-held list reading, Postgres SQL, and SQLite SQL agree identically on parallel edges, self-references, empty slots, composite keys, and null foreign keys.

---

### 2.4 Part (e): Correlated Body Reads & Nested Related Folds

1. **Constructor (`relation.ts`):** Remove the `own !== undefined` throw in `bodyOver` (`relation.ts:206-213`).
2. **SQL lowering (`sqlLowering.ts`, `sqlPieces.ts`, `sqlRelatedRows.ts`, `sqlRefusal.ts`):**
   - Replace `body: Option.Option<Node.Binder>` with `scopes: ReadonlyArray<Node.Binder>` (outermost to innermost) and carry `scopes` on `LoweringContext`.
   - `Path` with `bound !== undefined`: find `idx = scopes.lastIndexOf(bound)`; refuse if `-1`; otherwise emit `Piece.Each({ segments, depth: scopes.length - 1 - idx })`.
   - `Path` with `bound === undefined` and `Path.isPrefix(rowPrefix, segments)`: allowed inside `scopes`; emits `Piece.Column({ segments: rel })`.
   - `relatedRows(rows, rowPrefix, scopes)` (used by both `sqlLowering.ts` and `sqlRefusal.ts:457`): allows `RowsOver.Related` inside `scopes` when `of` is either `rowPrefix` (`ofDepth: 'root'`) or a `Path` with `bound` in `scopes` and `segments.length === 0` (`ofDepth: scopes.length - 1 - idx`). Any other `of` is refused by name (rule 5).
3. **SQL text & Drizzle renderers (`sqlText.ts`, `drizzle.ts`):**
   - Maintain `aliasStack: ReadonlyArray<{ alias: string; column: ...; table?: Table }>`.
   - Every subquery uses a fresh alias (`__rel_0`, `__rel_1`, ...): `FROM "table" AS "__rel_0"`.
   - `Piece.Column` renders `${quoteIdent(outer)}.${col}` (or `aliasedCol(col, outer)` in Drizzle) whenever `aliasStack.length > 0`, and unqualified at top level.
   - `Piece.Each({ segments, depth })` renders against `aliasStack[aliasStack.length - 1 - depth]`.
   - `matches` joins `innerAlias.fk` against `targetAlias.pk`, where `targetAlias` is `outer` when `ofDepth === 'root'` or `aliasStack[aliasStack.length - 1 - ofDepth].alias` when nested.
   - **Drizzle column ownership (`drizzle.ts:262-265`):** Validate `pk` with `belongsTo` against `targetTable` (`table` when `ofDepth === 'root'`, or `aliasStack[aliasStack.length - 1 - ofDepth].table` when nested) and render `aliasedCol(pk, targetAlias)` when nested.
4. **Partial evaluation (`ops/partialRows.ts`):** Fix Probe 2's nested-judge `Unknown` by reading `partialEnv[of.bound.slot]`, walking `of.segments`, and reading the related slot key when `of.bound !== undefined`.

---

### 2.5 Part (f): `Relation.the` and `Relation.countDistinct` (and `Arr.the` / `Arr.countDistinct`)

Both are admitted as kernel `RowsFold`s (`'the'` and `'countDistinct'`) in `nodeTree.ts`, `ops/folds.ts`, and `artifactSchema.ts`, exposed on both `Relation` and `Arr`.

#### 1. `the` — Value at the unique matching row

```ts
export const the = <
  EO,
  O extends To | null,
  To extends object,
  From,
  EV,
  V,
  ER = unknown,
  EL = unknown,
>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  value: (each: Each<From>) => ExprInput<EV, V>,
  test?: Test<From, ER>,
): Expr<EO & EL & EV & ER, V | null>
```

**Exact semantics (`ops/folds.ts`):**
1. Null or absent source → `null`. Partial source (`whole: false`) → `Refusal('unsupported', 'rows.the', ...)`.
2. Evaluate `where` on every element (in order); if any refuses, return the first `Refusal` (rule 3).
3. Collect `passing` elements (`where === true`, or all if `where` is absent).
4. `passing.length === 0` → `null`.
5. `passing.length > 1` → `new Node.Refusal({ reason: 'ambiguous', at: 'rows.the', detail: 'expected at most one matching row, found more than one' })`. (Never silently picks the first!)
6. `passing.length === 1` → evaluate `value` on `passing[0]` and return its result (value, `null`, or `Refusal`).

**SQL lowering (`sqlLowering.ts`, `sqlRefusal.ts`, `sqlRender.ts`, `sqlText.ts`, `drizzle.ts`):**
- Refuses struct/list `value` by name.
- **Refusal check (both `sqlLowering.ts` `nullOnRefusal` AND `sqlRefusal.ts` `rowsRefusal`):**
  - `anyBodyRefusal(related, whereCheck, valueCheck, test)` **OR** `(${countPiece} > 1)`, where `countPiece` is emitted as its own `rowsPiece({ ...related, fold: 'count', where, value: Option.none() })`!
  - Putting the `count > 1` check in `rowsRefusal` guarantees absorbing operators (`Opt.isNull(Relation.the(...))`, `Opt.coalesce(...)`, `If`, `Bool.not`) treat ambiguity as a refusal, never as `null`.
  - Emitting `countPiece` as a separate `SqlPiece.Rows` inside `nullOnRefusal` (never spliced inside `relatedSubquery`) guarantees strict left-to-right `?` parameter order on SQLite.
- **Value subquery:** `(SELECT ${typedValue} FROM ${from} WHERE ${matches}${passes} LIMIT 1)`, applying `typedArm(ctx.dialect, value, sql)` on Postgres so `NULL`/scalar arms always have a known Postgres type.

#### 2. `countDistinct` — Count of distinct non-null values

```ts
/** Comparable/keyable scalar aligned with W12 item 55 (`Key`), accepting `Id.make` brands with no cast. */
export type DistinctValue = string | number | boolean

export const countDistinct = <
  EO,
  O extends To | null,
  To extends object,
  From,
  EV,
  V extends DistinctValue | null,
  ER = unknown,
  EL = unknown,
>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  value: (each: Each<From>) => ExprInput<EV, V>,
  test?: Test<From, ER>,
): Expr<EO & EL & EV & ER, number | NullIn<O>>
```

**Exact semantics (`ops/folds.ts`):**
1. Null or absent source → `null`. Partial source (`whole: false`) → `Refusal('unsupported', 'rows.countDistinct', ...)`.
2. Evaluate `where` on every element; if any refuses, return the first `Refusal`.
3. For each passing element, evaluate `value`:
   - `Refusal` → return it.
   - `null` or `undefined` → skip (matches SQL `COUNT(DISTINCT x)` and `sum`/`min`/`max`).
   - Non-finite number (`NaN`, `±Infinity`) → `Refusal('non-finite', 'rows.countDistinct', ...)`.
   - String containing `\u0000` → `Refusal('unportable', 'rows.countDistinct', ...)` (consistent with `eq.is` and `Key`, ensuring Postgres/SQLite/JS agreement).
   - Normalize `-0` to `0` and canonicalize (`typeof` tag + value) into a `Set<string>`.
4. Return `seen.size` (`0` over no passing rows or all-null values).

**SQL lowering (`sqlLowering.ts`, `sqlRefusal.ts`, `sqlRender.ts`, `sqlText.ts`, `drizzle.ts`):**
- Refuses struct/list `value` by name.
- **Refusal screening (both `sqlLowering.ts` AND `sqlRefusal.ts` `rowsRefusal`):**
  - Screens `where` refusals, `value` refusals, non-finite numbers (`numeric = true` when `value` has numeric or unknown kind, screening `NaN`/`±Infinity` so Postgres never counts `NaN` as 1 distinct value), and NUL bytes (`\u0000`) when `value` has text or unknown kind (on SQLite, screening `instr(val, char(0)) > 0`).
  - All refusal checks are emitted via `anyBodyRefusal` + `nullOnRefusal` (a sibling `EXISTS` subquery) — **never** by wrapping a correlated subquery inside a derived table in `FROM (...)`, which breaks nested correlation in both SQLite and Postgres!
- **Aggregate subquery (flat single-level correlated `SELECT`):**
  - Postgres: `(SELECT COUNT(DISTINCT ${value}) FROM ${from} WHERE ${matches}${passes})`
  - SQLite: `(SELECT COUNT(DISTINCT ${value}${textKind ? ' COLLATE BINARY' : ''}) FROM ${from} WHERE ${matches}${passes})`

---

### 2.6 Part (g): Partial-Row Lower Bound in `ops/laws.ts`, `ops/judge.ts`, and `ops/residualize.ts`

Today `ops/partialRows.ts:74-93` decides only `any` and `every` when `whole: false`.

**Soundness-preserving design (both `judgeNode` and `residualizeNode`):**
1. Add `readonly lowerBound?: (term: T) => Option.Option<number>` to `Node.View<T>` (`ops/laws.ts`) and `readonly lowerBound?: number | undefined` to `Leftover` (`ops/judge.ts:63-75`), so `residualizeNode` and `judgeNode` apply the exact same rewrite law in lockstep.
2. In `ops/partialRows.ts`, when `whole === false` and `rows.fold.id === 'count'` or `'countDistinct'`:
   - If any held element's `where` (or `value` for `countDistinct`) is a known `Refusal`, return that `Refusal` immediately (a refusal on a held row cannot be undone by unheld rows).
   - Otherwise compute `lb`:
     - For `count`: number of held elements whose `where` is known `true`.
     - For `countDistinct`: number of distinct canonical non-null values among held elements whose `where` is known `true` and whose `value` is known non-null (and valid).
   - Compute `bodyCannotRefuse`:
     - For `count`: `Option.isNone(rows.where) || cannotRefuse(rows.where.value)`.
     - For `countDistinct`: `(Option.isNone(rows.where) || cannotRefuse(rows.where.value))` **and** `cannotRefuse(rows.value.value)` **and** `value` cannot produce non-finite numbers or `\u0000` text.
     - *Explicit partial-row contract:* as with `Path` reads in `cannotRefuse`, `bodyCannotRefuse` assumes unheld rows in a `whole: false` slot conform to `relation.from`'s Schema (when `rows.where` is `Option.none()` on `count`, not even that assumption is needed).
   - Pass `lowerBound: lb` and `cannotRefuse: bodyCannotRefuse` onto the `Leftover` (and residual node metadata).
3. In `ops/laws.ts` (comparison laws for `ord.gte`, `ord.gt`, `ord.lte`, `ord.lt`):
   - **Require `view.cannotRefuse(lhs)` on ALL FOUR comparisons** (never skip `cannotRefuse` for `<` or `<=`, so `settleNode` inside `Bool.not`, `If`, or `Eq.is` can never turn a potential `Refusal` into `false` and then `true`!).
   - Given `view.lowerBound(lhs) = Some(lb)`, `view.cannotRefuse(lhs) === true`, and known finite `k`:
     - `lhs >= k` → `true` when `lb >= k`
     - `lhs > k` → `true` when `lb > k`
     - `lhs < k` → `false` when `lb >= k`
     - `lhs <= k` → `false` when `lb > k`
     - **Never** answers `lhs <= k` or `lhs < k` as `true` without `whole: true`.
   - Symmetric rules when `rhs` carries `lowerBound`.

---

### 2.7 Part (i): `Prove.whole` and `Prove.assume` Facts in `Prove.invariant` and `Prove.changeDecider`

Proof-only helpers live on `@doeixd/metakit/prove` (keeping `@doeixd/metakit/relation` free of prover types).

```ts
/** A fact handed to the prover, always recorded in `ProofEvidence.assumptions` (rule 4). */
export type ProveFact<Env = any> =
  | {
      readonly _tag: 'WholeSlot'
      readonly of: Expr<Env, object | null>
      readonly relation: Relation<any, any>
    }
  | {
      readonly _tag: 'TermFact'
      readonly label?: string | undefined
      readonly expr: Expr<Env, boolean | null>
      /** Rule 4: a caller-supplied assumption is `'declared'` or `'trusted'`, never `'proved'`. */
      readonly evidence: 'declared' | 'trusted'
    }

/** State that `relation`'s slot on `of` is held, `whole: true`, and its rows conform to `relation.from`. */
export const whole = <To extends object, From, EO>(
  of: ExprInput<EO, To | null>,
  relation: Relation<To, From>,
): ProveFact<EO>

/** State an invariant term (e.g. `Ord.lte(Relation.count($, Profiles), 1)`) as a fact for `Prove`. */
export const assume = <Env>(
  expr: Expr<Env, boolean | null>,
  options?: { readonly label?: string; readonly evidence?: 'declared' | 'trusted' },
): ProveFact<Env>
```

Add `readonly facts?: ReadonlyArray<ProveFact<S['Type']>>` to `ProveOptions` (accepted by `Prove.invariant` and `Prove.changeDecider`).

**Sound Z3 lowering (`prove/lowerRows.ts`, `prove/solve.ts`, `prove/change.ts`, `prove/evidence.ts`):**
1. **Split `slotRefused` from `bodyRefused`:**
   - `slotRefused = flagVar(\`relSlotRefused:${slotKey}\`)` — cleared (`Not(slotRefused)`) and `Not(flagVar(\`relAbsent:${slotKey}\`))` asserted ONLY when a matching `WholeSlot(of, relation)` is in `facts`.
   - `bodyRefused` — `z3.Bool.val(false)` ONLY when `bodyCannotRefuse(rows)` holds (relying on `WholeSlot`'s contract that held rows conform to `relation.from`'s Schema); otherwise an **unconstrained** `flagVar(\`relBodyRefused:${slotKey}:${bodyKey}\`)` that `WholeSlot` NEVER clears! (Prevents proving `count >= 0` on a `where` that can divide by zero.)
   - Fold refusal = `z3.Or(slotRefused, bodyRefused)` (and for `the`, `z3.Or(slotRefused, bodyRefused, matching.gt(1))`).
2. **`TermFact(expr)`:** Lower `expr` in the same Z3 context and assert `term.value === true && !term.isNull && !term.refused`.
3. **`countDistinct` in Z3:** Introduce `distinct: Int` with `0 <= distinct <= matching <= total`. Add `matching >= 1 => distinct >= 1` **only** when `rows.value` is a non-null `Path` or non-null `Lit` (never for arbitrary expressions like `If` or `Num.div` that may evaluate to `null`).
4. **`the` in Z3:** Set `isNull = z3.Or(ofTerm.isNull, slotAbsent, matching.eq(0), valueIsNull)` (since 0 matching rows yields `null`), and `refused = z3.Or(slotRefused, bodyRefused, matching.gt(1))`.
5. **`Prove.changeDecider` slice prefix (`prove/change.ts:37`):** `changeDecider` prefixes `fact.of` and `fact.expr` with `['state']` so `slotKey` matches `before`/`after`'s `$["state"]` paths.
6. **`EvidenceStore` cache keying & persistence (`prove/change.ts:50-56`, `prove/evidence.ts:22-29`):**
   - Compute canonical hashes of all `facts` (each `WholeSlot`'s `(of, relationFingerprint(relation))` and each `TermFact`'s `(fingerprint(expr), evidence, label)`) and include them in `ProofSubject.assumptions`, so a proof under `facts` is **never** recalled for an unassumed call.
   - Persist `assumptions` inside `StoredProof` and restore them on recall so cached `True` verdicts always report what they rest on.
7. **Opaque counterexample behavior:** Because `lowerRows.ts` marks `total`, `matching`, and `distinct` in `opaque` (`prove/solve.ts:177-183`), Z3 returns `Unknown('opaque')` (not a materialized `False` witness) when a goal over related folds is unprovable.
8. **Reporting in `Verdict.ProofEvidence` (rule 4):**
   ```ts
   export interface AssumedFact {
     readonly kind: 'whole-slot' | 'declared' | 'trusted'
     readonly detail: string
   }

   export interface ProofEvidence {
     readonly _tag: 'Proved'
     readonly tier: ProofTier
     readonly solver?: SolverEvidence
     readonly assumptions?: ReadonlyArray<AssumedFact>
   }
   ```
   - `facts` omitted/empty → `assumptions` omitted; `count >= 0` is `Unknown`.
   - `facts: [Prove.whole($, Profiles)]` → `count >= 0` (with refusal-free `where`) is `True`, naming `whole($, Profile.order)`.
   - `facts: [Prove.whole($, Profiles), Prove.assume(Ord.lte(Relation.count($, Profiles), 1))]` → `count <= 1` is `True`, naming both assumptions; without the bound, `count <= 1` is `Unknown`.

---

### 2.8 Part (h): The Example (`examples/metakit`)

A standalone, zero-cast, zero-`any` TypeScript example in `examples/metakit` combining `#753` §8 and `#752` §13:

```ts
const PersonId = Id.make('Person', Schema.String)
const CompanyId = Id.make('Company', Schema.String)
const EmploymentId = Id.make('Employment', Schema.String)
const CustomerId = Id.make('Customer', Schema.String)
const AccountId = Id.make('Account', Schema.String)

const Person = Schema.Struct({ id: PersonId, name: Schema.String })
const Company = Schema.Struct({ id: CompanyId, name: Schema.String })
const Employment = Schema.Struct({
  id: EmploymentId,
  personId: PersonId,
  companyId: CompanyId,
  title: Schema.String,
  active: Schema.Boolean,
})

const Customer = Schema.Struct({ id: CustomerId, name: Schema.String })
const Account = Schema.Struct({
  id: AccountId,
  customerId: CustomerId,
  balance: Schema.Int,
})

// Two references on the property-bearing edge row `Employment`:
const EmploymentsOfPerson = Relation.define({
  name: 'Employment.person',
  from: Employment,
  by: e => e.personId,
  to: Person,
  key: p => p.id,
})
const EmploymentsOfCompany = Relation.define({
  name: 'Employment.company',
  from: Employment,
  by: e => e.companyId,
  to: Company,
  key: c => c.id,
})
const AccountsOfCustomer = Relation.define({
  name: 'Account.customer',
  from: Account,
  by: a => a.customerId,
  to: Customer,
  key: c => c.id,
})

// Inverse (helper, no second row or node):
const PersonOfEmployment = Relation.inverse(EmploymentsOfPerson)

// Named predicates ("concepts" via derived operations / generic helpers, zero `any`):
const isOverdrawn = (a: Path.Fields<typeof Account.Type>) => Ord.lt(a.balance, 0)
const holdsAtLeastThreeAccounts = <E>(c: Path.Expr<E, typeof Customer.Type>) =>
  Ord.gte(Relation.count(c, AccountsOfCustomer), 3)

// 1. Two Employment rows for (Ada, Acme) with titles "Staff Engineer" and "Advisor":
//    Relation.count(ada, EmploymentsOfPerson)                           === 2
//    Relation.countDistinct(ada, EmploymentsOfPerson, e => e.companyId) === 1
// 2. Both directions + reading a property from a unique related row:
//    Relation.the(emp, Relation.over(PersonOfEmployment, $.people), p => p.name) === 'Ada'
// 3. Correlated body read & nested composition ("coworkers" excluding self):
//    Relation.any($p, EmploymentsOfPerson, e1 =>
//      Relation.any(e1, Relation.inverse(EmploymentsOfCompany), c =>
//        Relation.any(c, EmploymentsOfCompany, e2 => Bool.not(Eq.is(e2.personId, $p.id)))))
// 4. Kept distinct projection (item 24): (Ada, Acme) stays in the projected pair set when
//    "Advisor" ends, and retracts only when "Staff Engineer" (the last edge) is removed.
// 5. Guarded edge transition (promote/terminate an Employment) + Account reassignment
//    moving a Customer across the `holdsAtLeastThreeAccounts` threshold.
```

---

## 3. §4.3 Admission Table

### 3.1 Why existing constructors cannot do it

| Addition | Class (§4.3) | What existing constructors / TS / Effect cannot do |
|---|---|---|
| `Relation.define` (both ends typed + two-layer identity) | Constructor reshape (no new node) | Today's `Relation<Row>` erases `To` (wrong-kind `of` compiles) and `RowsOver.Related` carries only a name string (Probe 1 proved hash, SQL cache, and slot collisions). |
| `Relation.inverse` | **Helper** | Pure swap of `from`/`to` and `by`/`key`; adds zero reader rows. |
| `Relation.over` | **Helper** | Pure lowering to `RowsOver.List` with key-equality `where`; adds zero reader rows and reuses `Arr.keyed` pinning. |
| `the` (`Relation.the`, `Arr.the`) | **Structural form (`RowsFold`)** | `find` silently picks the first row over 2+ matches (violates rule 6 "refuse, do not approximate"); `min`/`max`/`sum` accept numbers only and cannot read a `string` title or name; writing `If(Eq.is(count, 1), find, ...)` evaluates the fold twice and cannot produce a typed refusal on `count > 1` without a second scan. |
| `countDistinct` (`Relation.countDistinct`, `Arr.countDistinct`) | **Structural form (`RowsFold`)** | Probe 3 proved `reduce` + `set.union` fails in **all** readers (core `Sets.union` is not a `CommutativeMonoid`; custom array-returning `Operation` is refused as `ill-typed` by `evalNode`; SQL, `Prove`, `Abstract`, `Compile`, and `Kept` all refuse or return `Unknown`). |

**Two consumers:** (1) Conformance & mutation test suites (`relation-conformance.test.ts` + mutations); (2) `examples/metakit` (Person/Company/Employment/Account/Customer slice) + Stage 3 `packages/entity` (`Expr.path` → `the`, `Derived.count` → `count`).

**Public constructor hides its node (`#680` §6):** `Relation.the`, `Relation.countDistinct`, `Arr.the`, `Arr.countDistinct` return `Expr<Env, A>` without exposing `Node.Rows` or `RowsFold`.

### 3.2 Every reader's answer

| Reader | `the` (slot & list) | `countDistinct` (slot & list) | Correlated / nested `Related` |
|---|---|---|---|
| **Reference `evalNode`** (`ops/folds.ts`) | Exact: `null` on 0, `value(row)` on 1, `Refusal('ambiguous')` on ≥ 2; `where` refusal wins. | Exact: `0` on empty/all-null; distinct count of canonical non-null values; refuses on `where`/`value` refusal, non-finite number, or `\u0000` text. | Exact (already works; verified in Probe 2). |
| **Partial / Judge & Residualize** (`ops/partialRows.ts`, `ops/laws.ts`, `ops/judge.ts`) | Exact when `whole: true` and all answers known; refuses immediately on ≥ 2 known passing rows even when `whole: false`; `Unknown` otherwise. | Exact when `whole: true`; emits `lowerBound` + `cannotRefuse` when `whole: false` so all four comparisons (`>=`, `>`, `<`, `<=`) decide soundly in both `judgeNode` and `residualizeNode` when `bodyCannotRefuse` holds. | Exact (fixes Probe 2 nested-judge `Unknown` by reading `partialEnv[of.bound.slot]`). |
| **SQL Postgres** (`sqlLowering.ts`, `sqlRefusal.ts`, `sqlText.ts`) | Exact: `(SELECT typedValue ... LIMIT 1)` guarded by `nullOnRefusal` + `rowsRefusal` with separate `count > 1` piece + body refusals. Refuses struct/list `value` by name. | Exact for scalar `value`: flat `(SELECT COUNT(DISTINCT val) FROM ...)` guarded by `anyBodyRefusal` + `nullOnRefusal` + `rowsRefusal` (screening non-finite numbers & `\u0000`). Refuses struct/list `value` by name. | Exact: qualified outer columns + lexical `__rel_k` alias stack + `scopes` in `relatedRows`/`sqlRefusal.ts`. |
| **SQL SQLite** (`sqlLowering.ts`, `sqlRefusal.ts`, `sqlText.ts`) | Exact: same as Postgres, with strict left-to-right `?` parameter order via separate `count > 1` `Rows` piece. | Exact for scalar `value`: flat `(SELECT COUNT(DISTINCT val COLLATE BINARY) ...)` for text, `COUNT(DISTINCT val)` for numbers/booleans, with `anyBodyRefusal` + `nullOnRefusal` + `rowsRefusal` (non-finite & `instr(..., char(0))`). | Exact: same lexical alias stack as Postgres. |
| **Drizzle** (`drizzle.ts`) | Exact (shares `sqlLowering.ts`, `sqlRefusal.ts`, `relatedSubquery`). | Exact (shares `sqlLowering.ts`, `sqlRefusal.ts`, `relatedSubquery`). | Exact (mirrors `sqlText.ts` lexical alias stack; `belongsTo` validates `pk` against `targetTable`). |
| **Abstract** (`abstract/`) | `Unknown` (sound). | `Unknown` (sound). | `Unknown` (sound). |
| **Prove / Z3** (`prove/lowerRows.ts`, `prove/change.ts`) | Splits `slotRefused` / `bodyRefused`; sets `isNull` on `matching == 0`; `refused` on `matching > 1`; uses `Prove.whole` & `Prove.assume` facts and reports `assumptions`; `EvidenceStore` keys & persists `assumptions`. | Models `0 <= distinct <= matching <= total` (`matching >= 1 => distinct >= 1` only for non-null `Path`/`Lit`); splits `slotRefused` / `bodyRefused`; reports `assumptions`. | `Unknown` for correlated `where` (sound; `matching` stays `[0, total]`). |
| **Footprints** (`footprintWalk.ts`, `ops/reads.ts`) | Walks `over`, `where`, `value` identically to `find`/`sum`. | Walks `over`, `where`, `value` identically to `sum`. | Walks outer reads in `where`/`value` (already works via `readsOfNode`). |
| **Compile** (`compileRows.ts`) | Lowers over `List` (with keyed-list $O(1)$ pin fast path); refuses `Related` by name (same as all other `Related` folds today). | Lowers over `List` via `Set` of canonical keys (checking non-finite & `\u0000`); refuses `Related` by name. | Refuses `Related` by name (list-backed `Relation.over` lowers cleanly). |
| **Kept collections** (`keptFolds.ts`, `keptMake.ts`) | `Kept.the`: maintains a keyed map of all currently matching rows (so deleting the first of 2 ambiguous rows recovers the remaining row in $O(1)$ without rescanning) plus a `refusals` table. | `Kept.countDistinct`: $O(1)$ incremental update via refcounted `Map<canonicalKey, number>` (`0 -> 1` increments, `1 -> 0` decrements) plus a `refusals` table (matching `Kept.sum`/`min`/`max`). | `Kept.join` takes `Relation<To, From>` (infers `To` automatically). |

### 3.3 Cost & Reversibility

- **Bundle cost (rules 14, 26–29):**
  - Pages that do not import `@doeixd/metakit/relation` pay **0 bytes**.
  - `relation.ts` imports **zero** reader modules (no `hash.ts`, no `schemaInterface.ts`, no `artifact*`, no `prove*`), keeping SHA-256 and `SchemaRepresentation` completely off pages that define or evaluate relations (rule 26).
  - `theFold` and `countDistinctFold` are `/* @__PURE__ */` `kernelFold` values in `ops/folds.ts`; pages that do not call `the` or `countDistinct` tree-shake both completely.
  - `Relation.over` returns a plain tagged record `{ _tag: 'ListRelation', relation, list }`, not a method bag, so unused `Relation.*` functions tree-shake completely (rule 29).
- **Type-instantiation cost:** `MatchingBy<BySel, KeySel>` recurses only over the key tuple length (1–4 fields); negligible impact on type-instantiation count (well below the 10% ceiling).
- **What evidence would widen or remove:**
  - Composite-key `countDistinct` in SQL: currently refused by name on SQLite; widens if a consumer needs multi-column `COUNT(DISTINCT ...)` in SQLite.
  - `Compile` for `Related` folds: currently refused by name across all `Related` folds; widens if Stage 2 compiles slot-backed queries directly.

---

## 4. Proposed Decision Rows & Migration / Breaking Changes

### 4.1 Proposed Decision Row (to add to §9.3 on review approval)

- **Row 254 (Admission of `the` and `countDistinct` as kernel `RowsFold`s, two-layer relation identity, `Relation.over` as `ListRelation`, and `Prove.whole`/`Prove.assume` facts):** *(Next free row after committed Rows 252 and 253.)*
  - Admits `'the'` and `'countDistinct'` into `Node.RowsFold` and `'ambiguous'` into `Refusal['reason']` (backed by Probe 3 showing `reduce` + `set.union` fails in every reader).
  - Confirms row 207 stands without a slot Schema (backed by Probe 4 showing slot Schema pollutes `Sql.toCheck` and breaks modularity without helping `Prove`).
  - Adopts two-layer relation identity (process-local `Symbol` slot & `Relation` ref in values; reader-computed full 256-bit `metakit/relation@1` SHA-256 contract hash on the wire and in `EvidenceStore`, preserving Rule 26 and unhashable Schemas).
  - Adopts `Relation.over(relation, list) -> ListRelation<To, From, EL>` accepted by the same `Relation.*` functions (tree-shakable, rule 29).
  - Adopts `Prove.whole` and `Prove.assume` (evidence `'declared' | 'trusted'`, never `'proved'`, rule 4) on `@doeixd/metakit/prove`, reported in `ProofEvidence.assumptions` and keyed/persisted in `EvidenceStore`.

### 4.2 Breaking Changes & Migration Map

| Removed / Changed | Replacement | Touchpoints |
|---|---|---|
| `Relation.make(name, row, options)` (removed) | `Relation.define({ name, from, by, to, key })` | 3 examples, `packages/plus` re-export, ~20 test files |
| `Relation.define({ name, parent, child, foreignKey, parentKey? })` | `Relation.define({ name, from, by, to, key })` (`key` required, never defaulted to `'id'`) | `packages/metakit/src/relation.ts` and callers |
| `Relation<Row>` (1 type param) | `Relation<To, From>` (2 type params; folds ask of `To`) | `relation.ts`, `keptMake.ts` (`Kept.join`), `sqlRender.ts`, `drizzle.ts` |
| `Cardinality`, `OnDelete`, `RelationOptions.cardinality`, `RelationOptions.onDelete` (removed) | Invariant terms (`Ord.lte(Relation.count($, R), 1)`) + `Prove` facts; referential actions stay in `packages/entity` | `relation.ts`, `nodeTree.ts`, `artifactSchema.ts`, `test/k14-tree-rewrites.test.ts` |
| `RowsOver.Related` payload (`{ of, relation, cardinality? }`) | `{ of, relation, ref?, id? }` in memory; `{ of, relation, id: RelationId }` (full 256-bit) on wire | `nodeTree.ts`, `nodeKey.ts`, `relationHash.ts`, `artifactSchema.ts`, `artifactEncode.ts`, `artifactDecode.ts`, golden hashes & corpus (regenerated once per row 110) |
| `Relation.withRows` slot key (`<name`) | `relation.slot` (enumerable `Symbol`) in memory; full `RelationId` segment for decoded artifacts | `relation.ts`, `ops/rows.ts`, `ops/partialRows.ts`, `packages/entity/src/expr/relation.ts` (update bridge if needed) |
| `RelationName` & `RelationTable` in `Sql` / `Drizzle` / `SqlStored` | `Relation<any, any>` keyed by identity / full `RelationId`; `foreignKey`/`key` default from `relation.by`/`relation.key` and validate counts | `sqlRender.ts`, `sqlText.ts`, `drizzle.ts`, `sqlStoredCompile.ts` |
| `Refusal['reason']` gains `'ambiguous'` | Closed union extended from 8 to 9 members | `nodeOps.ts`, `docs/semantics.md` (+ rule 19 tests), `artifactSchema.ts`, portable corpus, history (`item-63` / row 253), exhaustive matches |

### 4.3 Implementation Order for Parts (b)–(i)

1. **Part (b):** `Relation.define`, `Relation<To, From>`, `relation.slot` + reader-side `relationHash.ts`, `RowsOver.Related` payload + artifact codec + `sqlRender`/`sqlStoredCompile` + `RelationTable` defaults, remove `make`/`cardinality`/`onDelete`, update `Kept.join` and existing tests.
2. **Part (c) & (d):** `Relation.inverse` (with `WeakMap` involution), `Relation.over` (`ListRelation`), generated conformance test (`relation-conformance.test.ts`) holding slot, list, Postgres, and SQLite to evaluation.
3. **Part (e):** Remove constructor refusal in `bodyOver`, add lexical `scopes` / alias stack in `sqlLowering`/`sqlRelatedRows`/`sqlRefusal`/`sqlText`/`drizzle` (with `belongsTo` against `targetTable`), fix nested related fold judging in `partialRows.ts`.
4. **Part (f):** Add `the` and `countDistinct` folds (and `'ambiguous'` refusal reason + touchpoints) across all readers (eval, judge, SQL Postgres/SQLite, Drizzle, Abstract, Prove, Footprints, Compile, Kept) with conformance vectors and mutations.
5. **Part (g):** Partial-row `lowerBound` in `partialRows.ts` + `ops/laws.ts` + `ops/judge.ts` + `ops/residualize.ts` requiring `cannotRefuse` on all four comparisons.
6. **Part (i):** `Prove.whole` / `Prove.assume` facts in `Prove.invariant` & `Prove.changeDecider` (`['state']` prefix, split `slotRefused`/`bodyRefused`, `EvidenceStore` `assumptions` keying & persistence).
7. **Part (h):** `examples/metakit` Person/Company/Employment/Account/Customer example + changelog + relation skill reference update.

---

## 5. Revision Log (2026-12-14)

Resolved every finding from [`design-review-relations-2026-12-14.md`](./metakit/probes/design-review-relations-2026-12-14.md):

- **H1:** Removed `schemaInterface`/`hash` from `relation.ts` (preserving Rule 26 and unhashable Schemas under Rule 5). Adopted two-layer identity (row 41): enumerable `Symbol` `relation.slot` + live `ref` in memory, and reader-computed full 256-bit `RelationId` (`relationHash.ts`, no 48-bit truncation) on the wire and in `EvidenceStore`.
- **H2:** Required `cannotRefuse` on all four `lowerBound` comparisons (`>=`, `>`, `<`, `<=`), specified `bodyCannotRefuse` + the unheld-row Schema contract, and moved the law into `Node.View` / `ops/laws.ts` so `judgeNode` and `residualizeNode` stay in lockstep.
- **H3:** Added `rowsRefusal` (`sqlRefusal.ts`) coverage for `the` (`count > 1`) and `countDistinct` (non-finite + `\u0000`), replaced derived-table wrapping with flat correlated `COUNT(DISTINCT ...)` + sibling `EXISTS` refusal checks, added Postgres `typedArm` for `the`, and emitted `count > 1` as a separate `SqlPiece.Rows` for SQLite `?` parameter order.
- **H4:** Split `slotRefused` from `bodyRefused` in `prove/lowerRows.ts`; keyed and persisted `assumptions` in `ProofSubject` / `StoredProof` (`EvidenceStore`); prefixed `changeDecider` facts with `['state']`; restricted `Prove.assume` to `'declared' | 'trusted'` (rule 4); fixed `the` nullness (`matching == 0`), `countDistinct` non-null implication (only non-null `Path`/`Lit`), and opaque-counterexample wording.
- **H5:** Fixed `drizzle.ts` `belongsTo` to validate `pk` against `targetTable` on the alias stack and threaded `scopes` through `LoweringContext` into `relatedRows` / `sqlRefusal.ts`.
- **M1–M6:** Stated exact $O(1)$ pinning and `NaN`/NUL conformance boundaries for `Relation.over` (M1); required sibling-callback inference tests, `EL = unknown`, real generic `V` on `the`, and item-55-aligned `DistinctValue` (M2); listed all `'ambiguous'` `Refusal['reason']` touchpoints (M3); defaulted `RelationTable.foreignKey`/`key` from `relation.by`/`relation.key` and validated counts (M4); specified keyed matching-row map for `Kept.the` and `refusals` table for `Kept.countDistinct` (M5); stated exact `partialEnv[of.bound.slot]` root cause and fix for Probe 2's nested-judge `Unknown` (M6).
- **L1–L4:** Renumbered proposed decision row to **Row 254** (L1); moved `whole` and `assume` onto `@doeixd/metakit/prove` (L2); added Effect 4 AST brand verification note for `Relation.define` (L3); removed `any` from the §2.8 example (L4).
