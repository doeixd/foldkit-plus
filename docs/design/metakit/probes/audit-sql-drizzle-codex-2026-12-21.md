# MetaKit SQL and Drizzle soundness review

**W12 item 80(d) · Read-only retroactive audit · 2026-12-21**

## 1. Executive summary

**Verdict — Changes required.** The SQL readers have substantial semantic safeguards, but I would not sign off on their soundness or close this part of W12 item 80.

I found two independently reproducible SQLite semantic discrepancies, a stored-template identity collision, and several additional concerns at the rendering and configuration boundaries.

| Severity | Findings | Principal risk |
|---|---:|---|
| High | 3 | Incorrect constraint admission, incorrect relation selection, reuse of an incompatible update template |
| Medium | 3 | Inconsistent option snapshots, Drizzle column naming, incomplete identifier validation |
| Low | 2 | Duplicated check lowering and incomplete seam documentation |

Two High findings were reproduced against SQLite 3.50.4 using an in-memory database. The remaining findings are source-derived. I could not execute the MetaKit evaluator or its PostgreSQL and Drizzle integration suites because the sandbox denied access to required package files.

### Reader verdicts

| Reader | Verdict |
|---|---|
| `Sql.toWhere` / `Sql.toValue` | Conditional. SQLite name resolution can change expression and relation semantics. |
| `Sql.toCheck` | Unsound for otherwise valid SQLite column names. |
| `Sql.toUpdate` | Exposed to the same SQLite boolean-expression problem. |
| `Sql.migration*` | Exposed to the same boolean-expression problem. Additional maintenance risk from duplicated check lowering. |
| `SqlStored.*` | Stored update identity needs correction. Configuration snapshotting needs review. |
| `Drizzle.toWhere` | Shares SQL lowering risks and has its own relation-column rendering concern. |
| `Drizzle.toCheck` | Shares the SQLite CHECK discrepancy. |
| `Drizzle.toUpdate` | Shares SQL update semantics and their SQLite risks. |
| PostgreSQL | No independently demonstrated wrong answer in the documented storage domain. Execution verification remains outstanding. |

All source citations below are relative to `packages/metakit/src/` unless otherwise specified.

---

## 2. High-severity findings

### H1. SQLite can resolve generated boolean constants as column references

**Status:** Reproduced  
**Affected:** SQLite SQL and Drizzle readers, including CHECK, UPDATE, related predicates and migration predicates.

#### Evidence

| Location | Behavior |
|---|---|
| `sqlStatements.ts:162–164` | Emits `TRUE` or `(rules) IS TRUE` for CHECK. |
| `sqlStatements.ts:1442–1446` | Uses `TRUE` and `FALSE` in conditional write validation. |
| `sqlStatements.ts:1535` | Uses `IS TRUE` when deciding whether checked conditions failed. |
| `sqlStatements.ts:1761` | Uses `IS TRUE` and `FALSE` in emit refusal handling. |
| `sqlRefusal.ts:254–279` | Uses boolean constants in refusal propagation and conditional branches. |
| `sqlOperators.ts:187,214` | Emits `FALSE` for empty membership candidates. |
| `sqlRender.ts:224,245–260` | Uses `IS TRUE` when filtering related rows. |
| `sqlMigration.ts:253,270,299–301` | Uses boolean constants in migration admission and refusal. |
| `drizzle.ts:367–394` | Renders the shared CHECK lowering. |

SQLite allows identifiers named `TRUE` and `FALSE`. When a matching column exists in scope, these tokens can resolve to the column.

The generated SQL consequently depends on unrelated fields of the row.

#### Minimal counterexample

Consider a schema representing a row with an integer field `x`, a boolean field named `TRUE`, and a refinement requiring `x > 0`.

The reference refinement rejects:

```ts
{ x: 0, TRUE: false }
```

The relevant SQL shape is:

```sql
CREATE TABLE t (
  x INTEGER,
  "TRUE" INTEGER
);

INSERT INTO t VALUES (0, 0);

SELECT (x > 0) IS TRUE AS result
FROM t;
```

**Executed result**

| Expression | SQLite result | Required result |
|---|---:|---:|
| `(x > 0) IS TRUE` | `1` | `0` |
| `(x > 0) IS 1` | `0` | `0` |

This is a direct failed-rule-to-success discrepancy. The reference treats a failed guard or rule as failed regardless of the value of a sibling field.

The same problem reaches a generated empty-membership predicate. `FALSE` can cease to be a constant when evaluated in a row containing a field with that name.

Reference behavior is established by `transitionStep.ts:353–363` and `packages/metakit/docs/semantics.md:18–25`.

#### Recommended repair

Close the whole class through the SQL representation.

- Represent boolean constants and truth observations explicitly in the SQL lowering.
- Render SQLite boolean constants using numeric SQL constants.
- Give SQLite a truth-observation operation that preserves the required three-valued semantics without relying on identifier-resolvable keywords.
- Retain PostgreSQL-native boolean expressions.
- Route CHECK, UPDATE, migration, refusal guards, membership and related-row rendering through that same representation.

A local change to `lowerCheckPartial` would leave multiple independent instances behind.

**Regression coverage:** Generate schemas containing `TRUE`, `FALSE`, `true`, `False` and mixed-case equivalents. Exercise every truth-bearing SQL reader against rows where the unrelated field disagrees with the intended constant.

**Row 296:** Independent. This is a SQL rendering defect.

---

### H2. SQLite relation aliases can capture the outer row

**Status:** Reproduced  
**Affected:** SQLite correlated relations in SQL and Drizzle.

#### Evidence

- `sqlRender.ts:52–62` — `selfAliases` reserves identifiers through a JavaScript `Set<string>`.
- `sqlText.ts:114–117` — reserves outer and related table names.
- `sqlText.ts:187–209` — selects the correlation target and creates an alias.
- `sqlText.ts:248–253` — constructs the correlated key comparison.
- `drizzle.ts:146–155` — uses the same alias allocator.
- `drizzle.ts:350–355` — renders the related and parent key references.
- `sqlExact.ts:57–58` — supplies the key comparison collation.

The allocator compares JavaScript strings exactly. SQLite resolves identifiers case-insensitively, including quoted identifiers.

A table named `__REL_0` therefore fails to reserve the generated alias `__rel_0`.

#### Minimal counterexample

The parent has ID `1`. The only child references parent `2`.

The reference relation contains no rows for parent `1`, so `any` must answer false.

```sql
CREATE TABLE "__REL_0" (id INTEGER);
INSERT INTO "__REL_0" VALUES (1);

CREATE TABLE child (
  id INTEGER,
  parent INTEGER
);

INSERT INTO child VALUES (2, 2);
```

The generated correlation shape is:

```sql
SELECT EXISTS (
  SELECT 1
  FROM child AS "__rel_0"
  WHERE "__rel_0"."parent" COLLATE BINARY
      = "__REL_0"."id"
) AS result
FROM "__REL_0";
```

**Executed result**

| Query | Result |
|---|---:|
| Generated alias shape | `1` |
| Same query with distinct alias `c` | `0` |
| Reference relation semantics | `false` |

SQLite resolves both qualifiers against the inner alias. The comparison becomes a comparison between two child columns.

This can affect `any`, `every`, `count`, `countDistinct`, `the`, `sum`, and other reductions using the affected relation. It also applies to composite correlations and nested relation scopes.

#### Recommended repair

Introduce dialect-aware identifier identity in the shared SQL renderer.

The alias allocator should reserve identifiers according to the database's identifier-equivalence rules. SQLite requires ASCII case-insensitive matching here. PostgreSQL quoted identifiers have different semantics.

Use the same identifier identity for:

- Generated relation aliases.
- Outer and nested relation scope reservations.
- Table identity where self-relations are recognized.
- Column-name collision detection where the names represent physical SQLite identifiers.

Preserve the existing quoting operation separately.

**Regression coverage:** Run the relation fixture under several outer and inner names equivalent to generated aliases, including mixed case, nested relations and composite keys.

**Row 296:** Independent. This is a SQL scope and identifier-resolution defect.

---

### H3. `SqlStored.toUpdate` conflates an absent selector with an empty field name

**Status:** Source-confirmed identity collision. End-to-end execution outstanding.  
**Affected:** `SqlStored.toUpdate`, both dialects.

#### Evidence

| Location | Behavior |
|---|---|
| `sqlStoredCompile.ts:370–383` | Represents a missing `whereId` field as `''`. |
| `sqlStoredCompile.ts:385–398` | Includes that string in the stored template's evidence key. |
| `sqlStoredCompile.ts:407–414` | Passes the actual optional field into template lowering. |
| `sqlTemplate.ts:219–239` | Generates a selector only when the optional field is present. |
| `sqlTemplateSlots.ts:466–490` | Binds only the slots contained by the retrieved template. |
| `evidenceStore.ts:374,454–459` | Default trust permits reuse of an existing matching entry. |
| `fieldSelector.ts:35–46` | Checks for a single selected segment without excluding an empty segment. |

The evidence key loses information that the lowerer observes.

#### Minimal counterexample

Consider a state schema with an empty-string property:

```ts
Schema.Struct({
  '': Schema.String,
  enabled: Schema.Boolean,
})
```

The two update requests differ only in their selector.

| Request | Key component | Required SQL behavior |
|---|---|---|
| No `whereId` | `''` | Apply the transition guard to all rows. |
| `whereId` selecting `s['']` | `''` | Additionally restrict the update to the selected field value. |

The lowerer receives different values:

```ts
Option.none()
Option.some('')
```

The evidence-key builder records the same value for both.

For SQLite, the second request requires an additional comparison of the following form:

```sql
"" = ?
```

If the unfiltered template is stored first and reused, it contains no `WhereId` slot. `bindSlots` iterates the retrieved slots, so the newly supplied selector value cannot introduce the missing predicate.

The predicted consequence is an update affecting rows outside the requested selection.

I did not execute this through `SqlStored`. The remaining verification is to construct the empty-name path using the public accessor and run both cache orders through an in-memory evidence store.

#### Recommended repair

Preserve the selector's optional representation in the canonical key. For example, use a tagged representation distinguishing no selector from a selected field.

The lowerer and key generator should consume the same static selector descriptor.

Also:

- Invalidate incompatible previously stored templates.
- Test both cache population orders.
- Test both default trust and verification.
- Include empty and ordinary field names alongside missing selectors.

A template's static key should preserve every distinction that changes its SQL text or slots.

**Row 296:** Independent. This is a stored-reader identity defect.

---

## 3. Medium-severity findings

### M1. Stored compilation reads configuration separately for identity and lowering

**Status:** Source-confirmed multiple reads. Behavioral reproduction outstanding.

#### Evidence

`sqlStoredCompile.ts:185–218` derives expression-template identity using:

- `rowPrefix`
- `env`
- `table`
- `relations`
- `front`
- `dialect`
- Foreign lowering identities

`sqlStoredCompile.ts:234–259` subsequently reads several of those properties again when lowering and binding.

The update path similarly reads foreign lowerings at `sqlStoredCompile.ts:392` and `sqlStoredCompile.ts:413`.

#### Counterexample

A configuration whose `table` property returns two different ordinary names on successive reads can produce this disagreement.

| Observation | Value |
|---|---|
| Evidence-key construction | `accounts` |
| Correlated SQL rendering | `archived_accounts` |

The resulting template can be retained under an identity describing a different outer correlation.

A changing `dialect` can likewise disagree with the profile used for evidence storage. A changing `env` can disagree about whether template slots exist.

This is the multi-read boundary class identified by W12 item 80.

#### Recommended repair

Construct one immutable, validated compilation request before deriving the evidence key.

Both identity and lowering should consume that request. Snapshot static relation descriptors and their key lists as part of the same operation.

Keep per-call values separate from static template identity.

**Row 296:** Independent. This belongs to the read-once boundary work.

---

### M2. Drizzle relation aliases reconstruct physical column names outside Drizzle's normal renderer

**Status:** Source-derived. Requires integration verification with the installed Drizzle version.

#### Evidence

- `drizzle.ts:151–155` — `aliasedCol` constructs SQL from `col.name` using `sql.raw`.
- `drizzle.ts:177–181` — ordinary columns use Drizzle column objects.
- `drizzle.ts:213–219` — related fields use manually reconstructed aliased columns.
- `drizzle.ts:350–355` — correlation keys use the same reconstruction.

Ordinary and correlated column references follow different naming paths.

#### Counterexample

Consider a Drizzle declaration containing an implicitly named `ownerId` column and a database configuration mapping it to `owner_id`.

The ordinary Drizzle renderer may produce:

```sql
"orders"."owner_id"
```

The correlated path reconstructs a reference from the column's stored name:

```sql
"__rel_0"."ownerId"
```

If the installed Drizzle renderer applies casing only while rendering a column, the correlated query references a different physical name.

The normal outcome is a missing-column database error. A database containing both names could produce a wrong answer.

I could not inspect the installed Drizzle implementation sufficiently to establish whether this exact configuration is affected by its current version. Treat this as a verification-required finding.

#### Recommended repair

Use Drizzle's own aliased-column representation for relation bodies and correlation keys, or establish one physical-name resolution operation shared with the ordinary column renderer.

Test implicit names, explicit names, configured casing, nested relations and composite keys.

**Row 296:** Independent.

---

### M3. Identifier quoting and identifier validity are separate concerns

**Status:** Source-confirmed validation gap.

#### Evidence

- `sqlText.ts:83–88` — default identifier quoting doubles embedded quotation marks.
- `sqlPipeline.ts:257` — quotes the update table.
- `sqlTemplate.ts:245` — quotes the stored update table.
- `drizzle.ts:150–155` — independently quotes reconstructed aliases and columns.
- `sqlRender.ts:130–142` — detects duplicate column names using exact strings.

The default quote operation correctly addresses embedded quotation marks. It does not establish that the resulting identifier is representable by the selected dialect.

#### Counterexample

An identifier containing an embedded NUL cannot be represented as an ordinary database identifier. A JavaScript string passed to the quoting operation can nevertheless produce SQL text containing that character.

The same distinction applies to identifiers whose Unicode representation changes during driver encoding.

The discrepancy is between a successful SQL-lowering result and a statement that the database cannot interpret as the intended identifier.

#### Recommended repair

Introduce a shared dialect-aware identifier constructor that validates the identifier before quoting and supplies the identifier-equivalence operation required by H2.

Apply it consistently to:

- Table names.
- Default column names.
- Relation key names.
- Generated aliases.
- Stored-template static names.

Explicit custom SQL-rendering functions should retain their documented role as SQL-producing callbacks.

This finding concerns functional input validation. I did not perform offensive injection testing.

**Row 296:** Independent.

---

## 4. Low-severity findings

### L1. Migration and CHECK maintain separate SQL implementations of check kinds

**Status:** Confirmed duplication. No current differing result demonstrated.

#### Evidence

`sqlCheckExact.ts:330–371` defines:

- Safe-integer checks.
- Finite-number checks.
- NUL exclusion.
- Check-identity interpretation through `readCheck`.

`sqlMigrationPrep.ts:219–239` separately switches over the same kinds and constructs corresponding expressions.

`sqlMigration.ts:220` consumes the migration-specific implementation.

`schemaChecks.ts:30–34` declares the shared taxonomy and identity lookup.

#### Example

For a finite-number check, the two paths independently construct comparisons against the largest representable JavaScript number.

For NUL exclusion, both independently distinguish SQLite from PostgreSQL.

Their current expressions appear aligned, including the migration-specific allowance for null. A new check kind or changed portability rule would require coordinated edits.

#### Recommended repair

Extract a shared SQL check-kind lowering function.

It should produce the predicate for a supplied SQL value. Each consumer can then apply its own absence and observation rules.

Keep the identity lookup centralized in `schemaChecks.ts`.

**Row 296:** Independent. This is a seam-duplication concern under rules 32 and 47.

---

### L2. The Drizzle seam entries understate its independent rendering responsibilities

**Status:** Confirmed documentation gap.

The Drizzle column in `packages/metakit/docs/seams.md:22–30` repeatedly identifies `lowerUpdate` as its consumed implementation.

That is accurate for transition updates, but incomplete for other entrypoints and renderer-specific decisions.

Examples include:

- `drizzle.ts:151–155` — alias-qualified field rendering.
- `drizzle.ts:183–202` — literal and parameter rendering.
- `drizzle.ts:334–355` — relation key validation and comparison.
- `drizzle.ts:367–394` — CHECK lowering.
- `drizzle.ts:397–432` — expression specialization and predicate lowering.
- `drizzleColumns.ts:23–65` — declared PostgreSQL column-type handling.

The seam map should identify the common lowering and the renderer-specific obligations separately.

---

## 5. Semantic-conformance assessment

### 5.1 Absence, three-valued logic and refusal precedence

| Concern | Observed implementation | Assessment |
|---|---|---|
| `null`, `undefined`, omitted keys, `Option.none()` | `absence.ts:46–71` | Shared absence classification and normalization are present. |
| Nullable and optional parameter slots | `sqlTemplateSlots.ts:181–205,395–405` | Conservative named refusal rather than an ambiguous parameterization. |
| Held writes | `sqlStatements.ts:977–986`, `writeHolds.ts:691–747` | Consumes the shared hold-plan machinery. |
| Refusal before ordinary absence | `sqlRefusal.ts:65–147,239–279` | Explicit refusal propagation exists. SQLite boolean rendering undermines it in H1. |
| `If` with null condition | `ops/eval.ts:245–250`, `sqlLowering.ts:315–333` | Two guarded branches preserve a null result. |
| `Match` | `ops/eval.ts:223–235`, `sqlLowering.ts:384–425`, `sqlRefusal.ts:373–430` | Separate subject refusal and typed branch handling are present. |
| CHECK omissions | `sqlStatements.ts:90–179` | Exact CHECK rejects reported omissions. Partial CHECK exposes the omission list. |

The reference evaluator's null and refusal behavior is intentionally more expressive than SQL's single `NULL` value. The SQL implementation recognizes this distinction and carries additional refusal conditions where SQL would absorb a refusal.

I did not find evidence supporting a wholesale replacement of that approach.

### 5.2 Numbers and text portability

| Concern | Source | Assessment |
|---|---|---|
| NaN and infinity literals | `sqlPieces.ts:254–304` | Explicit literal admission boundary. |
| Non-finite computed values | `sqlBuilders.ts:187–220` | Runtime SQL operand screening is present. |
| Safe integer range | `sqlCheckExact.ts:326–345` | Uses range comparisons avoiding absolute-value overflow. |
| Integer division | `sqlIntegerDivision.ts:54–77` | Explicit widening and rounding logic. |
| Remainder by zero | `sqlIntegerDivision.ts:104` | Returns SQL null. |
| SQLite numeric bindings | `sqlRender.ts:91–119` | Integer casts compensate for drivers binding JavaScript numbers as REAL. |
| Negative zero | `sqlPieces.ts:289–295`, `sqlLowering.ts:747–756` | Front normalization and targeted result normalization. |
| Embedded NUL in values | `sqlPieces.ts:254–304`, `sqlHas.ts:72–110` | Explicit screening is present. |
| Lone surrogates | `sqlElementAt.ts:42–68`, `sqlCheckExact.ts` | Additional handling exists at JSON extraction and CHECK boundaries. |
| String ordering | `sqlBuilders.ts:471–488` | Explicit code-point collation. |
| String equality | `sqlBuilders.ts:490–517`, `sqlExact.ts:60–87` | Dialect-specific exact comparisons. |

The ordinary string operations use `substr`, `LEFT`, `RIGHT`, `instr` and `strpos` in `sqlOperators.ts`, avoiding wildcard interpretation for `startsWith`, `endsWith` and `contains`.

I found no demonstrated wildcard-escaping discrepancy in those operators. An unrepresentable Schema pattern is expressly covered by the exact-versus-partial CHECK contract in `sql.ts:85–97`.

PostgreSQL collation conformance still depends on the documented storage requirements in `packages/metakit/docs/targets.md:114–116`. In particular, deterministic text/varchar columns are a stated assumption. I have not classified unsupported nondeterministic storage configurations as confirmed reader defects.

### 5.3 Arrays, sets and keyed representations

| Feature | Source | Assessment |
|---|---|---|
| SQLite JSON array parameters | `sqlRender.ts:111–123` | JSON serialization and `json(...)` handling are centralized. |
| SQLite array element access | `sqlElementAt.ts:42–68` | Explicit JSON extraction. |
| Array membership | `sqlHas.ts:19–110` | Handles absence, element screening and correlated JSON-column naming. |
| PostgreSQL nested lists | `sqlOperators.ts:81–91` | Refuses lengths whose representation loses empty nested lists. |
| Key declarations | `sqlKeyed.ts:117,333` | Uses the shared key-declaration machinery. |
| Inserted read forms | `sqlKeyed.ts:402` | Uses `Node.formsInserted`. |
| Unsupported list/set writes | `sqlOperators.ts`, final operator table | Named unsupported lowering is used for unsupported operations. |

The SQL reader's responsibility is to consume the logical values supported by its storage representation. The broader question of whether arrays, sets, keyed rows and their optimized representations are observationally equivalent belongs to Row 296.

A SQL implementation should not independently invent conversions between those representations while that decision is being implemented.

### 5.4 Transitions and machines

| Crossing | Source | Assessment |
|---|---|---|
| Step stage ordering | `sqlStatements.ts:709` | Iterates shared `StepOrder`. |
| Lifted or nested state checks | `sqlStatements.ts:977–1047` | Uses the shared hold plan and absence information. |
| Whole-record and variant replacement | `sqlStatements.ts:1617–1713` | Includes field validation and accumulated refusal conditions. |
| Emit refusal | `sqlStatements.ts:1737–1761` | Explicitly screens emitted fields and firing conditions. |
| `Machine.each` | `sqlRelatedRows.ts:20–50` | Refuses specialized fold semantics that differ from the ordinary kernel fold. |
| Machine-arm errors | `drizzle.ts:450–489` | Preserves transition-specific error context. |

The most important positive observation is that `Machine.each`'s specialized fold behavior is recognized as semantically distinct. Ordinary relation lowering cannot safely implement it merely because a fold has a familiar name.

I did not execute combined `Machine.states` × `Transition.lift` × `Transition.replace` scenarios. Their full cross-family agreement remains unverified.

### 5.5 Correlated relations

| Fold | Reference or lowering | Assessment |
|---|---|---|
| `any` / existence | `sqlRender.ts:243–244` | Uses `EXISTS`. H2 affects correlation. |
| `every` | `sqlRender.ts:245–262` | Checks for a counterexample whose predicate is not true. H1 and H2 apply. |
| `count` | `sqlRender.ts:264–265` | Uses `COUNT(*)`. H2 applies. |
| `countDistinct` | `ops/folds.ts:362–381`, `sqlRender.ts:266–273` | Scalar restriction and null exclusion match the intended shape. |
| `the` | `ops/folds.ts:383–396`, `sqlLowering.ts:770–781` | Additional cardinality check accompanies `LIMIT 1`. |
| `sum` | `sqlLowering.ts:605–610`, `sqlRender.ts:148–185,287–303` | Refuses fraction-order dependence and implements exact integer accumulation. |
| Composite key correlation | `sqlText.ts:209–253`, `drizzle.ts:263–355` | Validates column counts and constructs pairwise comparisons. H2 remains applicable. |

The `LIMIT 1` used for `the` is not by itself evidence of an ambiguity bug. The accompanying refusal test for more than one selected row is essential and exists.

Similarly, the SQLite integer sum implementation deliberately decomposes values into smaller limbs to avoid intermediate integer accumulation overflow.

### 5.6 Decoded values and redaction

`sqlStoredForm.ts:17–24,60–68` identifies storage representations requiring decoding, including leaf declarations such as `BigDecimal` and `DateTimeUtc`, and records them as omissions when their validity cannot be established from SQL alone.

`sqlMigration.ts:96–142` screens redacted reads, redacted destinations and supplied values. `sqlMigrationPrep.ts:59–66` independently refuses redacted target columns.

These are appropriate conservative boundaries.

I did not establish complete SQL agreement for `Date`, `DateTime.Utc`, `BigDecimal`, nested `Option` within unions, or redacted values passing through every transition composition. Those cases should remain explicit verification obligations.

---

## 6. Seam-map comparison

The following compares the working-tree version of `packages/metakit/docs/seams.md:18–30` with the observed source.

| Concept | SQLite and PostgreSQL map | Drizzle map | Observed source | Verdict |
|---|---|---|---|---|
| Absence and written null | Consumes `absenceOf`, `holdPlanOf` | Consumes `lowerUpdate` | `sqlStatements.ts:986,1047,1325,1425` | Consistent |
| Step stages | Consumes `StepOrder` | Consumes `lowerUpdate` | `sqlStatements.ts:709` | Consistent |
| Domain / `covers` | Does not meet | Does not meet | `sqlStoredForm.ts:37–75` establishes narrower stored-form checks | Reasonable, with storage assumptions |
| Equality | Acknowledged own copy | Consumes `lowerUpdate` | `sqlOperators.ts`, `sqlBuilders.ts:490–517`, `sqlExact.ts:60–87` | Map understates renderer responsibility |
| Read forms | Consumes shared operations | Consumes `lowerUpdate` | `sqlStatements.ts:560`, `sqlBuilders.ts:89`, `sqlCheckExact.ts:87,385,544`, `sqlKeyed.ts:402` | Consistent |
| Refusal and order | Acknowledged own copy | Consumes `lowerUpdate` | `sqlRefusal.ts:65–458`, `sqlRelatedRows.ts:133–150` | H1 affects the concrete representation |
| Numeric and text portability | Shared portability helpers | Consumes `lowerUpdate` | `sqlPieces.ts:254–304`, `sqlElementAt.ts:42–68`, `drizzleColumns.ts:23–65` | Drizzle-specific behavior should be recorded |
| Key identity | Shared key declaration | Consumes `lowerUpdate` | `sqlKeyed.ts:117,333` | Logical keys consistent. SQL identifier identity is missing |
| Redaction | Does not print stored secrets | Renders SQL lowering | `sqlMigration.ts:96–128` | Migration-specific refusal deserves documentation |
| Check identity | No dedicated matrix row observed | No dedicated matrix row observed | `sqlCheckExact.ts:334–371`, `sqlMigrationPrep.ts:219–239` | L1 |
| SQL identifier identity | Not represented | Not represented | `sqlRender.ts:52–62,130–142`, `drizzle.ts:150–155` | H2 and M3 |
| Stored template identity | Not represented | Not applicable | `sqlStoredCompile.ts:185–218,370–398` | H3 and M1 |

### Recommended seam-map additions

Add three explicitly named concepts:

1. SQL identifier identity and relation scope.
2. SQL representation of Schema check kinds.
3. Static statement identity and dynamic parameter binding.

Also distinguish Drizzle's expression, CHECK and transition entrypoints. All three share SQL infrastructure, but they do not all enter through `lowerUpdate`.

---

## 7. Version and cache-key coverage

### Current coverage

`packages/metakit/test/version-keys.table.ts:585–610` registers `passes-sql` with:

- Roots `sqlPipeline.ts` and `sqlPieces.ts`.
- Dependency traversal through evaluation.
- Three pipeline version literals and the SQL lowering version.

The inspected source identifies these versions:

| Identity | Location | Version |
|---|---|---:|
| `metakit.sql.specialize` | `sqlPipeline.ts:134–135` | 2 |
| `metakit.sql.text` | `sqlPipeline.ts:274–275` | 2 |
| `metakit.sql.depth` | `sqlPipeline.ts:299–300` | 2 |
| `metakit.sql.lower` | `sqlPieces.ts:24` | 2 |

The observed version tuple is `2,2,2 2`.

### Stored-key assessment

| Static input | Source | Assessment |
|---|---|---|
| Expression fingerprint | `sqlStoredCompile.ts:200–202` | Included |
| Transition executable fingerprint | `sqlStoredCompile.ts:385–389` | Included |
| Dialect | `sqlStoredCompile.ts:203,390` | Included |
| Front passes | `sqlStoredCompile.ts:93–105,202,389` | Included |
| Row prefix | `sqlStoredCompile.ts:187–210` | Included |
| Outer table | `sqlStoredCompile.ts:210,394` | Included |
| Relation fingerprints and configuration | `sqlStoredCompile.ts:191–211` | Included |
| Environment slot structure | `sqlStoredCompile.ts:188–190,212` | Included |
| Foreign lowering identities | `sqlStoredCompile.ts:162–174,204,391` | Included |
| `whereId` field | `sqlStoredCompile.ts:380–395` | **Lossy encoding** |
| Input and selector values | `sqlStoredCompile.ts:420–426` | Correctly separated from static identity |
| Trust mode | `evidenceStore.ts:374,454–459` | Retrieval policy |

There is a clear distinction between versioning the SQL implementation and identifying an individual statement. `passes-sql` cannot prevent two distinct requests from collapsing to the same evidence key.

### Required version treatment

Any repair changing emitted SQL or template slot structure should be treated as a semantic change to stored lowering.

In particular:

- H1 changes emitted SQL.
- H2 changes generated alias selection.
- H3 changes the statement identity encoding.
- M1 changes how a request is captured before computation.

Review the relevant version identities and stored artifact compatibility together. Do not record those changes as behavior-preserving hash refreshes.

I did not execute the version-key census, so I cannot certify the transitive dependency coverage or the current recorded hashes.

---

## 8. Functional quoting, binding and validation review

| Entry point or boundary | Observation |
|---|---|
| Default SQL identifiers | `sqlText.ts:86–88` doubles embedded double quotes. |
| Inline text literals | `sqlRender.ts:77–82` doubles embedded single quotes. |
| SQL runtime values | `sqlRender.ts:91–123` centralizes parameter casts and SQLite bindings. |
| Drizzle parameters | `drizzle.ts:183–202` uses explicit parameter construction, including array handling. |
| Parameter limits | `drizzle.ts:185–193` enforces the selected dialect's parameter ceiling. |
| Drizzle column lookup | `drizzle.ts:105–113` checks own properties. |
| Drizzle relation ownership | `drizzle.ts:119–133,326–338` verifies declared column ownership. |
| Duplicate relation configuration | `sqlRender.ts:35–49` rejects duplicate names. |
| Custom column rendering | `sqlText.ts:83–88` accepts a SQL-producing callback. Its semantics are the callback's responsibility. |
| Migration supplied values | `sqlMigration.ts:132–142` validates supplied values and screens unsupported symbols. |

The shared binding path is a strength. The major remaining functional distinction is that correct quoting does not guarantee correct identifier resolution, as demonstrated by H1 and H2.

---

## 9. What belongs to Row 296

Decision 296 establishes the distinction between logical values and representations optimized for storage or execution.

### Address directly in the SQL workstream

- SQLite boolean constants and truth observations.
- Dialect-aware relation alias allocation.
- Stored selector identity.
- Single-snapshot compilation requests.
- Drizzle physical-column rendering.
- Identifier admission.
- Shared SQL check-kind lowering.

None requires redefining logical equality or changing the evaluator's logical domain.

### Coordinate with Row 296

- Equality between optimized keyed collections and logical lists.
- Set-to-list representation boundaries.
- `Option` and plain-object distinctions.
- Normalization of structured values before operators consume them.
- Cross-representation equality and refusal congruence.
- Typed declarations whose logical domain differs from their storage encoding.

For these cases, SQL should consume the logical representation established by the shared storage boundary or refuse unsupported storage by name.

---

## 10. Executed read-only checks

| Check | Result |
|---|---|
| Initial `git status --short` | Existing unrelated work and an already-modified seam map observed. |
| Project direction and MetaKit plan inspection | Completed for the applicable direction, reference and boundary rules. |
| W12 item 80(d) inspection | Completed. |
| Decision 296 inspection | Completed for the relevant logical-domain decision. |
| SQL source inventory | Completed. SQL modules are flat under `src`; no separate `src/sql/` tree appeared in the inventory. |
| SQL, Drizzle and reference source inspection | Targeted source tracing and searches completed. |
| Seam-map inspection | Completed against the working-tree copy. |
| `passes-sql` and stored-key source inspection | Completed. |
| Node runtime | Node v24.13.0 available through the installed executable. |
| SQLite in-memory engine | SQLite 3.50.4. |
| SQLite boolean-name discrepancy | **Reproduced.** |
| SQLite correlated-alias discrepancy | **Reproduced.** |
| MetaKit TypeScript import through `tsx` | Blocked by filesystem permissions. |
| Retry with `TSX_DISABLE_CACHE=1` | Blocked by inaccessible Effect package files. |
| PostgreSQL/PGlite execution | Not completed. |
| Drizzle database execution | Not completed. |
| Vitest, mutation suite and version census | Not executed. |
| Final scoped Git status | No SQL or Drizzle source modifications. |

No files were edited, no commits were created, and no external database was contacted. The SQLite probes used only an in-memory database.

The environment restriction prevented a fully executable differential audit. The two reproduced cases test the concrete SQL fragments taken from the source. They are not claimed as complete public-API-to-database integration runs.

---

## 11. Recommended closure criteria

Before marking the SQL and Drizzle portion of W12 item 80(d) complete:

1. **Fix H1 and H2 through shared dialect-aware rendering.**
2. **Confirm and fix H3 through the stored-template identity representation.**
3. Resolve the compilation-request snapshot and Drizzle naming findings.
4. Consolidate SQL check-kind lowering and update the seam map.
5. Run differential tests against SQLite and PostgreSQL across both renderers, including the new identifier cases.
6. Exercise stored templates in both population orders, with default trust and verification.
7. Run the relevant mutation specifications and version-key census.
8. Obtain a fresh independent review after the fixes.

**Final assessment:** The central SQL lowering has meaningful protections for absence, numeric portability, conditional evaluation, refusal propagation and guarded writes. The most important outstanding defects arise where that lowering becomes database identifiers, executable predicates and reusable statement identities. Those boundaries require correction before the readers can receive a soundness sign-off.