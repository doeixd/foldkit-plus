# Design review: MetaKit adapter packages (row 306)

**Subject:** the first version of `docs/design/metakit-adapter-packages-DESIGN.md`, and `docs/design/metakit/decisions/306.md`
**Reviewer:** Codex (gpt-6.3-astra, high reasoning effort), read only: it ran no build, test or typecheck
**Not reviewed:** the package-resolution experiment, the other optional peers, and `foldkit-remote-drizzle`’s own renderer
**Edited:** the words are the reviewer’s. The answer to each finding is in [the note](../../metakit-adapter-packages-DESIGN.md).
**Date:** 2026-12-21

**Verdict: adopt with changes.** Keep the package split and the single renderer. Revise the writer contract before building it. The largest problems are preserving parameter identity, making column resolution trustworthy, and retaining the meaning of relation bindings.

I reviewed the two draft documents directly because neither exists in commit `11a45c9c`. I used that commit for the implementation, ignoring unrelated working-tree changes. I also read the installed Drizzle `1.0.0-rc.5`, Kysely `0.29.5`, and postgres.js `3.4.9` sources.

No files changed. I ran no builds, tests, typechecks, installs or Git writes. The inference conclusions below are from source and TypeScript reasoning, without compiler confirmation.

Source references below are relative to `packages/metakit/src` unless otherwise indicated. **Design** means `docs/design/metakit-adapter-packages-DESIGN.md`.

## Findings at a glance

| Severity | Finding |
|---|---|
| **High** | Final text order alone cannot reproduce today's aggregate parameters and PostgreSQL placeholders. |
| **High** | The proposed table snapshot leaves live references and executable lookups outside the snapshot. |
| **High** | The representation conflates trusted SQL expressions with physical column identifiers. |
| **High** | Relation resolution lacks sufficient identity and default-key semantics. |
| **High** | Sharing the existing text pipeline changes Drizzle's transition rewrite behavior. |
| **Medium** | Declared SQL type plus `isEnum` loses information and requires a more precise contract. |
| **Medium** | Late parameter counting can move refusals and remove an early resource bound. |
| **Medium** | The generic foreign-lowering interface cannot distinguish SQL strings from arbitrary string-valued writer output. |
| **Medium** | The writer's inference depends on a typed table descriptor that the example leaves unspecified. |
| **Medium** | The update result and table model impose Drizzle conventions on other libraries. |
| **Low** | Some claimed benefits of retaining Drizzle columns need narrower wording. |

---

## 1. What can reach `text`?

The promise at Design:82 is too strong.

### The routes

| Source | Current behavior | Trust boundary |
|---|---|---|
| Ordinary scalar values | `literal` validates, `bound` converts, renderer binds | Caller data |
| Arrays | PostgreSQL binds one array, SQLite binds JSON text | Caller data |
| `CHECK` literals | Inlined and quoted | Caller data inside generated SQL |
| Default column paths | Joined with `_`, validated and quoted | Caller-provided names |
| Custom `ColumnName` | Returned string inserted verbatim | **Trusted application SQL** |
| Custom operation lowering | Template strings emitted verbatim | **Trusted application SQL** |
| Relation table and key names | Validated and quoted by text renderer | Caller-provided names |
| Generated aliases | Constructed by MetaKit | Internal |
| Drizzle column declarations | Inspected for comparison semantics | Trusted schema metadata, potentially mutable |
| Writer callbacks | Can construct arbitrary output | **Trusted adapter code** |

### High — `ColumnName` is already an SQL escape hatch

**Evidence:** `sqlText.ts:87–117,154–159,190–195`, `sqlRender.ts:229–245`, `sqlPipeline.ts:207–214`.

`ColumnName` returns SQL, despite its name. Only the default implementation passes through `quoteIdentFor`. A custom implementation goes through collision tracking and is then written directly.

For example, a caller can legitimately supply a function returning an expression such as `lower("email")`. That expression is neither an unquoted physical name nor a column reference.

The proposed `SqlColumn` requires a physical `name` and an update `key` (Design:21–30). Neither describes that expression correctly. Qualifying it with a table name in a related-row context is also unsound.

**Proposed change:** Separate physical identifier resolution from trusted SQL expression overrides. Prefer making the ordinary text naming callback return an unquoted identifier, quoted exclusively by MetaKit. If raw expression support remains, assign it an explicitly trusted interface and define which contexts accept it. A computed expression cannot silently become a writable target or a relation key.

This is a worthwhile breaking change given the project's stated priorities.

### Medium — `CHECK` escaping requires an explicit database assumption

**Evidence:** `sqlPieces.ts:281–332`, `sqlRender.ts:167–175`, `sqlCheckExact.ts:526–549`, `sqlStatements.ts:153–166`.

The ordinary path is sound for supported primitive literals.

- Booleans use the dialect's fixed tokens.
- Numbers pass finite and safe-range checks.
- Strings have apostrophes doubled.
- Null becomes the SQL token `NULL`.
- Unsupported inline values are refused.
- Schema literal checks containing lone surrogates are omitted and consequently refused by exact checking.

The string printer assumes PostgreSQL's standard-conforming string behavior. PostgreSQL 17 documents that ordinary quoted strings interpret backslash escapes when that setting is disabled. See [PostgreSQL lexical structure](https://www.postgresql.org/docs/17/sql-syntax-lexical.html#SQL-SYNTAX-STRINGS-ESCAPE).

**Proposed change:** State the supported PostgreSQL string-literal contract explicitly. Preserve the existing literal spelling for stored statements. Any change to that spelling needs its own compatibility decision.

### Medium — identifier validation is necessary, and incomplete

**Evidence:** `sqlRender.ts:99–153`, `sqlText.ts:111–123,228–264`, `drizzle.ts:150–176,288–290,337–344`.

`quoteIdentFor` correctly refuses NUL, lone surrogates and empty PostgreSQL identifiers, and doubles embedded double quotes.

The installed Drizzle dialects also double embedded quotes, in `pg-core/dialect.js:17,44–46` and `sqlite-core/dialect.js:17,43–45`.

Two gaps remain.

1. PostgreSQL normally truncates identifiers past 63 bytes. Two distinct long names can therefore pass `identKey` and denote the same database identifier. See [PostgreSQL identifier rules](https://www.postgresql.org/docs/current/sql-syntax-lexical.html#SQL-SYNTAX-IDENTIFIERS).
2. Drizzle emits schema names independently of table names. Its `sql/sql.js:90–98,127–135` reads both. The proposed descriptor only supplies a table name.

**Proposed change:** Validate primitive strings at ingress, include qualified-name components in table descriptions, and establish an explicit policy for PostgreSQL identifier length. Keep identifier identity distinct from rendered SQL spelling.

### Medium — operation templates are trusted code

**Evidence:** `operationSql.ts:21–69,75–109,292–334`, `sqlPieces.ts:187–196`.

The tagged template rejects ordinary values in holes. That is useful. Its static text is deliberately unrestricted SQL.

The checks use symbol membership, and a piece exposes `strings` and `holes`. A JavaScript caller can copy a legitimate piece while replacing its contents. The type is no runtime proof of provenance.

The parenthesization and trailing-comment handling at `operationSql.ts:292–302` preserve expression grouping. They do not establish trust.

**Proposed change:** Document operation lowerings alongside writers as trusted executable extensions. If the API promises that only its constructors can create valid pieces, keep their representation private and authenticate them through module-owned storage. Preserve the template's occurrence-order traversal.

### Sound — column declarations need never become SQL text

**Evidence:** `drizzleColumns.ts:17–65`, `sqlRender.ts:177–201`, `sqlPieces.ts:364–400`, `sqlLowering.ts:298–313`.

The current declared-type string is inspected. The casts actually emitted come from fixed SQL spellings.

Keep that invariant. The proposed `type.sql` must never be interpolated into a cast, type annotation or raw expression. A custom Drizzle type can supply arbitrary declaration text (`pg-core/columns/custom.js:26–34,46–48`).

### High — the writer cannot enforce its own trustworthiness

**Evidence:** Design:44–54,82,90 and Drizzle `sql/sql.js:100–120,226–247,273–275`.

An arbitrary writer can turn a parameter into text, ignore it, duplicate it, or return output with different semantics. Drizzle itself treats certain SQL-valued parameters specially and supports explicit inlining.

The proposed Drizzle implementation correctly uses `sql.param` for ordinary validated values, including arrays. Bare arrays would otherwise be expanded by Drizzle (`sql/sql.js:207–216`).

**Proposed change:** Make the guarantee precise. MetaKit classifies every output component and invokes the appropriate writer operation. Certified writers must obey that classification. Application values must be copied into the supported primitive domain before entering the writer. A malicious writer is outside the guarantee.

---

## 2. Parameter order and byte-for-byte compatibility

**No. The proposed final numbering rule is insufficient as stated.**

### High — aggregate parameter identity is observable

**Evidence:** `aggregatesSql.ts:60–75,89–98,125–178,217–244`.

This is the decisive counterexample.

The aggregate renderer currently performs these operations in order.

1. Render contribution `x`.
2. Render its refusal expression `r`.
3. Construct SQL that places `r` **before** `x`.
4. Reuse previously rendered fragments, sometimes many times.

Suppose `x` received PostgreSQL parameter `$1` and `r` received `$2`. The resulting value can have this shape:

```sql
CASE WHEN MAX(CASE WHEN ... $2 ... THEN 1 ELSE 0 END) = 1
     THEN NULL
     ELSE MIN(... $1 ...)
END
```

Its PostgreSQL parameters remain `[x, r]`. The separately returned refusal expression can reuse both parameters and have an empty `params` array.

Flattening this expression and numbering by first textual occurrence changes the SQL.

The SQLite sum is an equally important counterexample. Its contribution occurs seven times in `value` and five times in `outside` (`aggregatesSql.ts:231–243`). PostgreSQL reuses numbers. SQLite repeats bound values.

**Proposed change:** Represent parameter identity separately from textual occurrence.

- A bound occurrence owns a binding identity.
- Reusing an already rendered aggregate fragment preserves that identity.
- Rendering the same lowering argument twice produces two identities where today's renderer does so.
- PostgreSQL numbers identities in their existing allocation order.
- SQLite emits and binds each textual occurrence.
- Multiple result fragments share a statement-level binding context.

A simpler first implementation is to preserve aggregate fragment assembly and provide a stateful text finalizer that can finish successive fragments with a shared numbering cursor. Do not rewrite aggregate assembly into naive final-order concatenation.

### Other callers

| Caller | Existing order and obligations | Assessment |
|---|---|---|
| Ordinary expressions | `sqlPipeline.ts:146–180` | Final occurrence order works if repeated occurrences remain distinct. |
| Related folds | `sqlText.ts:300–330`, `drizzle.ts:350–388` | Text renders aggregate identity, value, filter. Drizzle constructs identity, filter, value. Preserve text traversal for stored SQL. |
| Foreign calls | `operationSql.ts:85–108,188–212,304–334` | Render holes where written, including repeated and reordered arguments. Omitted arguments must allocate nothing. |
| Exact comparisons | `sqlExact.ts:60–86`, `sqlOperators.ts:112–120` | Plain and pinned comparisons deliberately repeat values. Do not deduplicate them. |
| Updates | `sqlPipeline.ts:205–264` | SET expressions first, then `whereId`, then guard and refusal. One numbering context. |
| Templates | `sqlTemplate.ts:69–114,201–250,295–333` | Dynamic slots and literal slots share numbering. Preserve slot types, order and occurrences. |
| Keyed updates | `sqlKeyed.ts:388–404,443–464` | Key is lowered early but rendered after assignments, inside the final guard. |
| Migrations | `sqlMigration.ts:333–348,396–421,444–464` | Render assignments or projections first, then the success predicate. Repeated target expressions remain repeated. |

### Medium — traversal order still matters after deferred numbering

Changing evaluation order can change more than parameter numbers.

**Evidence:** `sqlRender.ts:141–153,229–245`, `sqlText.ts:228–331`, `drizzle.ts:280–393`.

A filter and a contribution can each contain nested related-row queries. Rendering the filter first allocates its aliases first. Reversing the traversal changes which subquery receives `__rel_1` and which receives `__rel_2`.

It can also change the first reported collision, unsupported operation or missing column.

**Proposed change:** Specify traversal order independently of parameter finalization. Make the existing text traversal canonical. Record any intentional Drizzle diagnostic-order change.

### Medium — rendered and discarded parts

**Evidence:** `sqlRender.ts:365–410,464–479`, `sqlLowering.ts:728–789`, `relation.ts:475–510`.

`any`, `every` and `count` do not consume a value expression. `every` without a filter returns a constant and discards the constructed relation SQL. `reduce` has special behavior around missing values and aggregates.

The normal public constructors give the quantified folds tests and give count no contribution. I found no ordinary valid constructor demonstrating a dropped bound contribution in these cases.

Nevertheless, the piece representation permits combinations that these branches discard.

**Proposed change:** Encode fold-specific obligations in the internal representation, or determine the components needed by each fold before rendering them. Retain the existing relation validation and refusal behavior even where the resulting SQL is constant.

### Medium — preserve both parameter bounds

**Evidence:** `sqlRender.ts:28–32`, `sqlText.ts:167–179`, `drizzle.ts:214–229`, `sqlTemplate.ts:85–110`, `aggregatesSql.ts:138–157`.

The limits are 32,766 for SQLite and 65,535 for PostgreSQL.

There are two distinct checks today.

- During rendering, stop when the binding limit is exceeded.
- After aggregate assembly, account for repeated positional bindings.

A list built completely before counting can consume considerably more memory before refusal. Counting calls to `param` alone misses SQLite occurrences introduced by fragment reuse.

**Proposed change:** Track binding counts while composing fragments, with a bounded representation and a final statement-level check. Preserve the source location of the offending value.

### High — stored templates need their own output algebra

**Evidence:** `sqlTemplate.ts:84–111,237–249,313–329`, `sqlTemplateSlots.ts:32–45,81–133,456–492`.

A dynamic slot is not a `SqlParam`. It has a source, a path or field, and a declared kind. Its cast can depend on the declared kind before a runtime value exists.

In particular, `WhereId` can occur twice for PostgreSQL text equality. Both occurrences must remain in the slot list. A standalone typed array slot also has a special cast path.

**Proposed change:** Keep a private binding representation supporting literal and dynamic bindings. The public writer only receives actual driver parameters. Templates consume the same internal rendering decisions through their own finalizer.

### Stored identity

Design:93 says unchanged text implies unchanged keys. That is incomplete.

`sqlStoredCompile.ts:80–108,194–232,391–443` derives keys from target identity, including capability passes, the front and the text ending. `sqlPieces.ts:16–24` explicitly ties text-changing decisions to the lowering version.

A pipeline reorganization can change a key while leaving SQL identical. Conversely, changing SQL without updating the appropriate identity can reuse incompatible evidence.

**Acceptance gate:** Compare old and new text byte-for-byte, ordered parameters, ordered slot descriptors, reader identity, evidence key and output hash. Include stored checks, expressions and updates on both dialects. Existing same-version reuse tests alone cannot prove this.

---

## 3. Complete renderer refusal and throw inventory

The following covers the two renderer bodies, their shared rendering helpers and the entry-point checks that move when the pipelines merge.

### Shared rendering refusals

| Refusal or throw | Evidence | Destination |
|---|---|---|
| Duplicate relation name **throws** | `sqlRender.ts:44–56` | Statement relation registry. Preserve the definition error. |
| Identifier contains NUL or lone surrogate, or empty PostgreSQL identifier | `sqlRender.ts:115–134` | Shared identifier validation with role-specific diagnostics. |
| Two paths resolve to one column | `sqlRender.ts:229–245` | Per-table path and physical-name registry. |
| SQL exceeds dialect nesting limit | `sqlText.ts:145–149`, `drizzle.ts:195–199`, `sqlDepth.ts:98–111` | Shared renderer entry, preserving the current recursion boundary. |
| Unsupported inline literal kind | `sqlRender.ts:167–175` | Shared DDL literal printer. |
| Parameter limit exceeded | `sqlText.ts:167–175`, `drizzle.ts:214–221` | Shared binding allocator. |
| A related row is read outside its scope | `sqlText.ts:190–195`, `drizzle.ts:239–249` | Shared lexical alias stack. |
| Related rows reached through a nonempty path | `sqlText.ts:207–212`, `drizzle.ts:262–266` | Shared related-row resolver. |
| Missing enclosing related-row target | `sqlText.ts:222–226`, `drizzle.ts:273–276` | Shared lexical alias stack. |
| No table registered for a relation | `sqlRender.ts:155–164` | Shared relation lookup. |
| Empty foreign key | `sqlText.ts:236–241`, `drizzle.ts:294–301` | Shared key normalization. |
| Foreign and target key lengths differ | `sqlText.ts:242–254`, `drizzle.ts:302–310` | Shared key normalization. |
| Reduce lacks a contribution or identity | `sqlRender.ts:309–316` | Shared aggregate preparation. |
| Invalid reduce identity literal | `sqlRender.ts:316–318`, `sqlPieces.ts:281–332` | Existing literal admission. |
| Fold requiring a value has none | `sqlRender.ts:381–385` | Shared subquery builder. |
| Reduce lacks an aggregate lowering | `sqlRender.ts:464–467` | Shared subquery builder. |
| Foreign operation descriptor differs from registered operation | `operationSql.ts:219–234` | Existing foreign registry. |
| Missing scalar lowering for dialect | `operationSql.ts:258–273` | Existing foreign registry. |
| Missing aggregate lowering for dialect | `operationSql.ts:275–290` | Existing foreign registry. |
| Nested expression, argument, value or filter refuses | `sqlText.ts:181–199,303–331`, `drizzle.ts:231–254,345–392` | Propagate through `atPiece`, retaining source attribution. |

### Text-only refusals and throws

| Current behavior | Evidence | Required treatment |
|---|---|---|
| Invalid outer table name | `sqlText.ts:119–123,145` | Validate when supplied. |
| Invalid default flattened column name | `sqlText.ts:111–117` | Validate before quoting. Custom SQL names currently follow a different contract. |
| Missing outer table for related rows | `sqlText.ts:207–217` | Preserve for tableless statements. |
| Invalid relation table, generated alias or target name | `sqlText.ts:229–235` | Validate at relation use, preserving the role. |
| Invalid foreign or target key identifier | `sqlText.ts:255–264` | Validate each physical identifier. |
| Unsupported parameter shape **throws** | `sqlText.ts:74–85,167` | Keep as an internal lowering invariant, after caller data has been admitted. |
| An internal `onValue` override refuses | `sqlText.ts:160–164`, `sqlTemplate.ts:84–110` | Replace with the private template binding path. |

The custom `ColumnName` callback can also throw. There is currently no catch around it.

### Drizzle-only refusals

| Current behavior | Evidence | Required treatment |
|---|---|---|
| Missing own column key | `drizzle.ts:112–118,166–171` | Adapter lookup using own properties. |
| Flattened path collision | `drizzle.ts:165–170` | Shared path-to-logical-key registry. |
| Invalid physical column name | `drizzle.ts:161–164,170–173` | Shared physical identifier validation. |
| Different logical keys name one physical column | `drizzle.ts:173–179` | Separate physical-name registry. |
| Related table is already aliased | `drizzle.ts:280–287` | Adapter `from` refusal with relation and table context. Outer aliases remain allowed. |
| Invalid relation table name | `drizzle.ts:288–290` | Shared validation. |
| Composite foreign key without explicit target key | `drizzle.ts:311–317` | Preserve the specific default-key diagnostic. |
| Missing default `id` column | `drizzle.ts:332–335` | Resolve the target's logical `id` column. |
| Foreign key belongs to another table | `drizzle.ts:124–137,345–347` | Adapter-owned membership resolution. |
| Explicit target key belongs to another table | `drizzle.ts:332–348` | Resolve against the actual target table, including nested parents. |
| Invalid physical name on either join key | `drizzle.ts:337–343` | Shared validation. |
| PostgreSQL inexact declared text type | `drizzleColumns.ts:17–47`, `drizzle.ts:207–209,245–247,341` | Shared declared-type interpretation on reads and both join keys. |

The last refusal covers `char`, `character` except varying forms, `bpchar`, `citext` and a declaration containing `collate`. Preserve the structured error's path, detail and fix.

### Foreign-lowering throws

These remain in `operationSql.ts`.

| Throw | Lines |
|---|---|
| A template hole is not a SQL piece | 47–57 |
| A lowering returns an invalid root piece | 75–84 |
| A nested fragment contains an invalid hole | 95–103 |
| A lowering is registered twice | 241–253 |

An invalid operation supplied to `lowering` also throws through `bindingKey` and `namedBy` (`operationSql.ts:159`, `operationImplementations.ts:63–72,181–182`).

Neither renderer catches exceptions thrown by arbitrary supplied lowering functions. Drizzle metadata access and `getSQLType()` can also throw. Drizzle has an explicit example in `pg-core/columns/common.js:249–254`.

These are distinct from ordinary SQL refusal. The revised design should distinguish trusted extension defects from failures while inspecting caller data.

### Checks outside the renderer that must survive

| Check | Evidence |
|---|---|
| Forged or foreign expression throws through `nodeOf` | `term.ts:45–48`, `drizzle.ts:425`, `sql.ts:176–179` |
| Term depth exceeds 400 | `sqlDepth.ts:18,56–66`, `drizzle.ts:425–427,488–491`, `sqlPipeline.ts:295–318` |
| Lowered weight exceeds 500,000 | `sqlDepth.ts:76–91`, `sqlLowering.ts:590–595` |
| Environment specialization refuses | `drizzle.ts:438–444`, `sqlPipeline.ts:133–150` |
| Exact check has omissions | `sqlStatements.ts:174–192` |
| Unsupported standalone PostgreSQL array | `sqlPieces.ts:241–260` |
| Value normalization cannot establish its numeric meaning | `sqlPipeline.ts:167–175` |
| No writes, failed input or supplied admission, symbols | `sqlStatements.ts:657–676,705–762` |
| Invalid `whereId` field, structured value or mismatched kind | `sqlPipeline.ts:215–255`, `fieldSelector.ts:38–48` |
| Fold ownership, operation claims, write and emission screens | `sqlRelatedRows.ts:29–60`, `sqlLowering.ts:635–665`, `sqlStatements.ts:1599–1622,1741–1794` |

The shared lowerers should remain responsible for their full existing refusal sets. The writer has no reason to reinterpret them.

### Refusals particularly easy to lose or add accidentally

**High — `named(key)` cannot express the default key correctly.**

Text defaults to the physical identifier `"id"` (`sqlText.ts:242–247`). Drizzle looks up the logical property `id` (`drizzle.ts:332–335`).

Consider a Drizzle table with `id: integer('account_id')`. Its default target column is `"account_id"`. A generic `named(key: Key)` cannot construct an `AnyColumn` from the string `id`.

Give the descriptor a separate default-key resolver, or define an explicit lookup operation distinguishing logical default from caller-supplied key. Calling the ordinary path resolver is only correct if it preserves today's separate collision behavior.

**High — table equality and column lookup are currently entangled.**

`drizzle.ts:291,318–325` reuses the root tracker when related and outer table names compare equal. With `a.users` and `b.users`, this can validate related paths against the wrong table.

Conversely, `sqlText.ts:265–271` shares trackers by dialect-aware table name. That matters for self-relations and multiple registrations of the same physical table.

Use distinct identities for descriptor lookup, physical collision tracking and alias reservation. Schema-qualified identity belongs in this model.

**Medium — write targets are not column reads.**

`drizzle.ts:513–520` resolves a target without calling `exactColumn` or `readColumn`. Applying the declared-type reader to every lookup would refuse previously accepted writes. Applying `::text` to a writable target would be wrong.

Represent lookup purpose explicitly inside the renderer.

**Medium — preserve diagnostic provenance.**

`sqlSource.ts:83–113` attaches source locations outside serializable pieces. `drizzle.ts:253,458–461,514–523` and `sqlText.ts:198` consume them.

A writer returning `Result<_, string>` should have its failure converted to a structured SQL refusal immediately, while the piece, relation role and source node remain available.

---

## 4. Types and inference

The public signatures can be expressed cleanly. The draft needs to show them.

### Proposed signatures

These reproduce the existing Drizzle call convention and add `toValue`. The aliases refer to the repository's existing types.

```ts
type RelationBinding<Table, Key> = readonly [
  Relation.Top,
  {
    readonly table: Table
    readonly foreignKey: Key | ReadonlyArray<Key>
    readonly key?: Key | ReadonlyArray<Key>
  },
]

interface StatementOptions<Table, Key> extends ClaimOptions {
  readonly dialect?: SqlDialect
  readonly rowPrefix?: Path.AnyPath
  readonly env?: Readonly<Record<string, unknown>>
  readonly foreign?: ForeignLowerings
  readonly relations?: ReadonlyArray<RelationBinding<Table, Key>>
  readonly front?: Front
}

interface CheckOptions {
  readonly dialect?: SqlDialect
}

interface UpdateOptions extends ClaimOptions {
  readonly dialect?: SqlDialect
  readonly foreign?: ForeignLowerings
  readonly front?: Front
}

interface SqlStatements<Table, Key, Out> {
  readonly toCheck: <S extends Schema.Top>(
    schema: S,
    table: Table,
    options?: CheckOptions,
  ) => Result.Result<Out, LowerUnsupportedError>

  readonly toCheckPartial: <S extends Schema.Top>(
    schema: S,
    table: Table,
    options?: CheckOptions,
  ) => Result.Result<PartialCheck<Out>, LowerUnsupportedError>

  readonly toWhere: <Env>(
    expr: Expr.Expr<Env, boolean | null>,
    table: Table,
    options?: StatementOptions<Table, Key>,
  ) => Result.Result<Out, LowerUnsupportedError>

  readonly toValue: <Env>(
    expr: Expr.Expr<Env, unknown>,
    table: Table,
    options?: StatementOptions<Table, Key>,
  ) => Result.Result<Out, LowerUnsupportedError>

  readonly toUpdate: <State, Input, Emit, Supplied, InputServices>(
    transition: Transition<State, Input, Emit, Supplied, InputServices>,
    input: NoInfer<Input>,
    table: Table,
    ...options: SuppliedOptionsArgs<Supplied, UpdateOptions>
  ) => Result.Result<
    {
      readonly set: Readonly<Record<string, Out>>
      readonly where: Out
    },
    LowerUnsupportedError | Refused
  >
}

declare const make: <Table, Key, Ref, Out>(
  writer: SqlWriter<Table, Key, Ref, Out>,
) => SqlStatements<Table, Key, Out>
```

**Evidence:** `drizzle.ts:88–110,398–424,471–487`, `sql.ts:127–148`, `sqlStatements.ts:595–606,642–648`, `relation.ts:92–104,129`, `path.ts:62–74`.

`Relation.Top` is the existing `Relation<unknown, unknown>` alias. The current renderers accept the weaker `RelationName` projection (`sqlRender.ts:38`). Requiring a complete relation is a deliberate strengthening I recommend.

Keep the existing conditional tuple:

```ts
type SuppliedOptionsArgs<Supplied, Options> =
  [keyof Supplied] extends [never]
    ? [options?: Options]
    : [options: Options & {
        readonly supplied: NoInfer<Supplied>
      }]
```

This preserves mandatory supplied values and prevents the supplied argument from changing the inferred transition type.

### Medium — the object literal alone is insufficient evidence of inference

**Evidence:** Design:32–59,65–75.

| Parameter | Inference position | Available source |
|---|---|---|
| `Table` | Contravariant | `describe` input and `from` input |
| `Key` | Contravariant inside the returned descriptor | `describe().named` input |
| `Ref` | Covariant in descriptor results, contravariant in `column` | `describe().at` and `.named` results |
| `Out` | Covariant in producers and contravariant in `join` input | `sql.raw`, other SQL-returning functions |

The variance is workable. Contravariance does not itself prevent inference.

The missing evidence is the type of `describe`.

With a separately typed function equivalent to:

```ts
declare function describe(
  table: Table,
): SqlTable<AnyColumn, AnyColumn>
```

I expect the proposed call to infer:

```ts
SqlStatements<Table, AnyColumn, SQL>
```

without type arguments or casts at `make`.

The installed declarations support that conclusion.

- `utils.d.ts:47` returns the table's declared columns.
- `column.d.ts:7,23–26,50–55` describes the column abstraction.
- `alias.d.ts:92` requires an `AnyColumn`.
- `sql/sql.d.ts:189,198,212,227` supplies the SQL-producing functions.

An entirely contextual, unannotated `describe` cannot reliably infer a specific `Key` merely because its implementation tries to use a parameter as a Drizzle column. TypeScript does not infer an unconstrained callback parameter's desired type by examining arbitrary operations in its body.

**Proposed change:** Make a typed adapter descriptor the inference anchor. Require no annotations at the `make` call or application call sites. Add declaration-level tests ensuring that `Key`, `Ref` and `Out` have not become `unknown` or leaked Drizzle's internal `any`.

### Sound — destructuring preserves generic call signatures

With the interface above:

```ts
export const {
  toCheck,
  toCheckPartial,
  toWhere,
  toValue,
  toUpdate,
} = SqlWriter.make(writer)
```

each property remains a generic function. Destructuring does not instantiate `Env`, `State`, `Input`, `Supplied` or `InputServices`.

Avoid rebuilding those signatures through `Parameters`, `ReturnType` or a nongeneric forwarding function.

One limitation remains in the existing API. `env` is a record of unknown values. A generic `Env` on the expression preserves its inference, but does not establish compile-time correspondence between the supplied environment and the expression's non-row paths. The design should avoid promising that additional guarantee.

---

## 5. Row 298's four questions

### A. Forgery and hostile JavaScript — **High**

Design:90 claims that relations and options are already copied on entry. The implementation does not establish that claim.

- `sql.ts:156–175` reads several properties twice, including dialect, column, environment, foreign lowerings and relations.
- `sqlRender.ts:60–97` copies the relation definition and key arrays but retains the original relation object.
- `sqlRender.ts:48–55` reads `relation.name` repeatedly.
- `sqlText.ts:126–129` subsequently reads the original relation name and schema again.
- `sqlParameters.ts:105–112` caches a property read but does not catch a throwing `Reflect.get`.
- `sqlStatements.ts:647–648` uses `in` for supplied values, admitting inherited properties.

The proposed writer adds another problem. Copying a descriptor containing `at` and `named` functions does not copy the data those functions will read.

Drizzle goes further. Its SQL object retains the column and table. `sql/sql.js:90–98,127–135` reads their names later, during query construction. `alias.js:20–25,75–105,236–238` returns proxies that forward reads to the original objects.

A mutable column whose name changes after `toWhere` can therefore produce SQL different from the name MetaKit validated.

**Proposed change:**

1. Snapshot ordinary options and relation definitions through the shared ingress mechanism.
2. Resolve each table description once per statement.
3. Cache each resolved path, key and declaration in immutable statement-local data.
4. Treat opaque Drizzle handles as trusted library objects under an explicit stability contract.
5. If hostile table objects are within the supported threat model, use immutable adapter-owned references. The proposed live-reference design cannot promise that guarantee.
6. Convert failures inspecting caller data into typed refusals.

There is a further existing concern in `sqlKeyed.ts:88–104,220–245,461`. The keyed plan is stored under a symbol and includes prequoted SQL strings. It should be included in the boundary review when the text writer moves. A symbol alone does not authenticate a copied plan.

### B. Composition of transforms — **High**

The writer being downstream of lowering is a good decision. The statement that both forms can immediately run the same pipeline overlooks a material difference.

**Evidence:** `sqlPipeline.ts:188–205,330–340`, `drizzle.ts:488–510`, `sqlStatements.ts:657–695,1628–1634`, `passes/specialize.ts:57–63`.

The existing text update path runs the front over the transition in `thenOver`, then calls `lowerUpdate`, which constructs a specializing front containing the original front again.

Drizzle calls `lowerUpdate` directly.

A custom semantics-preserving rewrite that expands a term into an equivalent SQL form can therefore run twice on the text path and once on the Drizzle path. Even when both answers agree, the emitted SQL and its cost can differ.

There is also a diagnostic difference. Drizzle wraps transition depth refusal in `namingTransition` at `drizzle.ts:488–491`. The generic depth pass returns the bare error at `sqlPipeline.ts:300–310`.

**Proposed change:** Separate the common lowering and rendering machinery from the choice of pass schedule. Specify the number, order and identity of front applications. Preserve existing stored schedules until a separately reviewed change establishes their replacement.

Cross the renderer with loaded transitions, lifts, binding, `Machine.each`, `Machine.states`, stricter child schemas, custom fronts and supplied values. Ensure that the existing authorization of foreign claims and refusal screens survives every crossing.

### C. Seams duplicated — **Medium**

The centralization is well justified.

`packages/metakit/docs/seams.md:24–31` already records Drizzle as consuming shared update semantics, read forms, refusal and portability machinery. Today the renderer still duplicates several decisions.

The shared module should own:

- Parameter admission, conversion, casts and counting.
- Identifier equivalence, collision tracking and alias allocation.
- Related-row scope and composite-key normalization.
- Declared-type interpretation and comparison form.
- Rendering order and diagnostic attribution.

The adapter should own library-specific lookup, ownership checks, opaque references and SQL construction.

Three remaining copies deserve explicit accounting.

1. `sqlTemplate.ts:84–110` independently implements binding and limit decisions.
2. `aggregatesSql.ts:138–178,231–243` independently accounts for repeated bindings.
3. `conformanceLowerings.ts:90–119` constructs another fragment and parameter sequence around the text result.

The design already acknowledges the separate remote Drizzle renderer at Design:84. I agree it can remain outside this change, provided the seam map continues to identify its copied behavior.

### D. Wire surface — **Medium**

The writer itself needs no serialized representation. That part is sound.

The work nevertheless changes a producer of wire-visible evidence.

`sqlTemplateSlots.ts:32–79` defines the persisted statement and its slots. `sqlStoredCompile.ts:267–290,425–461` stores and subsequently binds them.

Keep the persisted representation limited to dialect, text and declarative slot data. Do not store writer references, callbacks, column objects, alias proxies or executable parameter encoders.

I would require a fixed corpus of existing encoded statements and evidence records. Verify that the new implementation reproduces and consumes them unchanged. The existing tampering cases in `test/lowering-store-sql.test.ts:390–414` cover a different obligation.

---

## 6. Declared types and other libraries

### Medium — `type: { sql, isEnum }` needs a stronger definition

The draft correctly identifies a real discrepancy.

| Drizzle declaration | Runtime `dataType` | `getSQLType()` |
|---|---|---|
| `text()` | `string` | `text` |
| `text({ enum: [...] })` | `string enum` | `text` |
| `varchar({ enum: [...] })` | `string enum` | `varchar` or `varchar(n)` |
| `pgEnum(...)` | `string enum` | The enum's name |
| `uuid()` | `string uuid` | `uuid` |
| `char(3)` | `string` or `string enum` | `char(3)` |

**Evidence:** Drizzle `pg-core/columns/text.js:7–9,25–27`, `varchar.js:7–10,26–28`, `enum.js:6–8,26–28,36–38,56–58`, `uuid.js:7–9,25–27`, `char.js:7–11,29–31`.

`drizzleColumns.ts:56–65` currently casts every `string enum` read and recognizes only plain `string` join keys. Thus the discrepancy affects `varchar` as well as `text`.

There are additional cases.

- A real enum can have the name of a built-in type.
- Custom declarations are arbitrary strings.
- Drizzle tracks array dimensions separately (`pg-core/columns/common.js:115–118,169–190`).
- Custom driver transformations can change what a value means.

The adapter must distinguish a native database enum from a TypeScript restriction on an ordinary text column. Inferring this from `dataType === 'string enum'` would reproduce the defect.

**Proposed change:** Report structured physical declaration facts, including native enum identity and array dimensions where available. Keep interpretation in MetaKit. Distinguish unknown declarations from verified scalar declarations. Preserve the current refusal for inexact PostgreSQL comparisons.

Also distinguish term reads from join operands. Current `readColumn` applies `::text` to UUID and enum term reads, while `drizzle.ts:366–378` compares join keys in their native representation. Applying the read cast indiscriminately changes join SQL and potentially its semantics.

The claimed removal of the `text({ enum })` cast in row 306:20 is an intentional behavior change. Include `varchar({ enum })` in the same decision and verify both against PostgreSQL.

### Medium — Kysely can implement the fragment operations

The installed Kysely implementation supplies almost exactly the necessary constructors.

| Writer operation | Kysely equivalent |
|---|---|
| `text` | `sql.raw` |
| `param` | `sql.val` |
| `column` | `sql.id` or an existing reference expression |
| `join` | `sql.join(parts, sql.raw(''))` |
| `from` | A table expression and identifier |

**Evidence:** Kysely `dist/raw-builder/sql.js:17–43,50–76`.

But Kysely does not require a runtime Drizzle-style table populated with column instances. Its update types are parameterized by database, table and column (`dist/parser/update-set-parser.d.ts:7–13`, `dist/query-builder/update-query-builder.d.ts:845`).

The proposed `Readonly<Record<string, Out>>` loses that relationship. A Kysely adapter would have to recreate runtime schema metadata or carry a separate descriptor.

### Medium — postgres.js exposes the same mismatch more clearly

**Evidence:** postgres.js `src/index.js:110–126`, `src/types.js:75–94,98–120`.

Its natural representation uses distinct identifiers, parameters, builders and query fragments. Numbering happens during recursive serialization.

A writer can accommodate this with a local union or wrapper. However, the current contract forces it to invent:

- A runtime table object.
- A column lookup and relation-key ownership model.
- String-valued update keys.
- An update result shaped for somebody else's `.set(...)`.
- A single `Out` type covering values, identifiers, fragments and completed expressions.

Those requirements are artifacts of Drizzle's integration.

### Proposed contract adjustment

Preserve the single renderer and separate three responsibilities.

1. **Binding** resolves paths and relation keys to physical column descriptions and opaque references.
2. **Rendering** emits trusted text, bound values and qualified references into composable fragments.
3. **Finishing** converts ordered assignments and a predicate into the library's update representation.

Internally, the update should retain ordered assignments of resolved target and rendered value. Drizzle can finish them into its null-prototype `set` record. The text writer can finish them into one `UPDATE`. Another adapter can finish them into native builder operations.

The existing text API also has `whereId` and table-first argument order (`sql.ts:202–232`). The proposed adapter API has neither. Share the semantic implementation while retaining separate public entry-point shapes where appropriate.

### Low — retaining Drizzle columns has narrower benefits than claimed

Design:99 says Drizzle can re-alias columns and report tables.

Its installed `alias.js:242–249` recursively remaps every column in nested SQL. That can include intentionally related aliases. It has no lexical understanding of MetaKit's scope stack.

Likewise, `sql/sql.js:611–636` collects explicit table chunks and nested SQL. It has no direct case for a bare column chunk.

Preserving native columns and tables is still valuable. Test the specific composition behavior claimed, especially a correlated subquery passed through Drizzle's alias rewriting.

---

## What I found sound

- **The package boundary.** The optional-peer conflict warrants moving the Drizzle binding into its own package.
- **The single renderer.** The two existing implementations share enough semantics to justify consolidation.
- **Keeping lowering internals private.** The adapter does not need a public operation-tree traversal API.
- **Existing scalar admission and ordinary parameter binding.** The principal conversion path is suitable for reuse.
- **Drizzle's explicit `sql.param` treatment of arrays.**
- **Dialect-aware alias reservation and the existing structured refusal machinery.**
- **Generic statement properties and destructured exports**, subject to the descriptor inference qualification above.
- **Keeping writers off the wire.**

## Conditions for adoption

Before implementation, I would amend row 306 B and the design with five explicit requirements.

1. Define binding identity, occurrence order and aggregate fragment reuse.
2. Separate physical identifiers, trusted SQL overrides and opaque library references.
3. Specify the table snapshot, qualified identity, default key, membership and read-versus-write contracts.
4. Specify the transition pass schedule and the stored-output compatibility gate.
5. Publish the complete generic signatures and demonstrate a second adapter's fragment and update finishing model.

I did not skip any requested source area. I did not independently audit the package-resolution experiment, the remaining optional-peer migrations, or `foldkit-remote-drizzle`'s separate rendering implementation. Database behavior and declaration inference remain unexecuted under the read-only instructions.

**Final verdict: adopt with changes.** The architectural direction is right. The present interface needs these corrections before it becomes a published foundation.