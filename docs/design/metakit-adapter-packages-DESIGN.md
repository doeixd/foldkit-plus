# MetaKit: a library of somebody else's gets a package of its own

**Status (2026-12-21).** Decided in [row 306](./metakit/decisions/306.md). Not built. [Codex reviewed](./metakit/probes/design-review-adapter-packages-codex-2026-12-21.md) the first version and said *adopt with changes*; its findings are answered below. They change the interface in four places, which the coordinator accepted.

## The problem

MetaKit declares `drizzle-orm: 1.0.0-rc.5` as an *optional* peer: a library it can work with and does not install. npm holds that range against any copy of the library in the tree, used or not. So an application that has another `drizzle-orm` for its own reasons cannot install MetaKit. Since MetaKit is now a required peer of our packages, it cannot install those either. CI's `pack` job fails this way for `foldkit-agent-native` beside `@agent-native/core`, which depends on `drizzle-orm` 0.45.

**The rule.** An optional peer names only a package of ours. A library somebody else publishes is a required peer, or a dependency, of a small package of ours that adapts it. An application without the adapter never meets the range.

*Measured, by resolution only* (npm 11.17, tarballs holding our manifests and no code): today's manifests give CI's error; without the one peer the same install resolves; with `@doeixd/metakit-drizzle` added, the first install and all ten adapter lines that `foldkit-plus setup` prints resolve in turn. Drizzle 0.45.4 then sits under `@agent-native/core` and rc.5 at the top.

## What the Drizzle package needs from MetaKit

MetaKit turns a rule into *pieces*: text, a value, a column, a call of a custom operation, a question about related rows. A *renderer* turns the pieces into a statement. There are two, `renderer` in `sqlText.ts` (a string) and `renderer` in `drizzle.ts` (Drizzle's `SQL`), and they are one algorithm written twice. They share helpers for the parts (`sqlRender.ts`: a bound value, a cast, the text of a subquery), and each decides for itself when to use them: the parameter limit, two paths that name one column, whose row is read, how a relation's keys are matched, and each refusal. That is why the binding imports a dozen internal modules. Exporting them would publish the copy.

They differ in two things only: **what a table's columns are, and how SQL is put together.** So MetaKit keeps one renderer and takes those two as a value, a *writer*.

```ts
// @doeixd/metakit/sql/writer
export interface SqlColumn<Ref> {
  /** What the library calls the column. MetaKit only hands it back. */
  readonly ref: Ref
  /** Its name in the database, unquoted. Two paths that reach one name are refused. */
  readonly name: string
  /** Its declared type, where the library knows it. MetaKit reads `sql` and never writes it. */
  readonly type?: { readonly sql: string; readonly kind: 'scalar' | 'enum' | 'array' }
}

export interface SqlTable<Key, Ref> {
  readonly schema?: string
  /** Absent where the statement names no table: related rows are then refused. */
  readonly name?: string
  /** The column a path of the row is stored in, or why there is none. */
  readonly at: (path: ReadonlyArray<string>) => Result.Result<SqlColumn<Ref>, string>
  /** The column a relation's `foreignKey` or `key` names, or why it is not one of this table. */
  readonly named: (key: Key) => Result.Result<SqlColumn<Ref>, string>
  /** The column a relation points at when it names no `key`. */
  readonly id: () => Result.Result<SqlColumn<Ref>, string>
}

/** Whose column is read: the statement's row, that row from inside a subquery, or a related row. */
export type SqlRow = Data.TaggedEnum<{ Own: {}; Outer: {}; Related: { readonly alias: string } }>

export interface SqlWriter<Table, Key, Ref, Out, Update> {
  readonly table: (table: Table) => SqlTable<Key, Ref>
  /** SQL text, written as it is. */
  readonly text: (sql: string) => Out
  /** A value the driver binds. */
  readonly param: (value: SqlParam) => Out
  readonly join: (parts: ReadonlyArray<Out>) => Out
  readonly column: (ref: Ref, row: SqlRow) => Out
  /** `"posts" AS "__rel_0"`, or why the table cannot stand there. */
  readonly from: (table: Table, alias: string) => Result.Result<Out, string>
  /** The columns a step writes, in order, and the rows it writes them to, as the library takes an update. */
  readonly update: (sets: ReadonlyArray<readonly [Ref, Out]>, where: Out) => Update
}

/** `toCheck`, `toCheckPartial`, `toWhere`, `toValue` and `toUpdate`, over the library's tables. */
export const make: <Table, Key, Ref, Out, Update>(
  writer: SqlWriter<Table, Key, Ref, Out, Update>,
) => SqlStatements<Table, Key, Out, Update>
```

The Drizzle package is then one writer, about 60 lines, and its exports:

```ts
export const { toCheck, toCheckPartial, toWhere, toValue, toUpdate } = SqlWriter.make({
  table: describe, // (table: Table) => SqlTable<AnyColumn, { key: string; column: AnyColumn }>
  text: sql.raw,
  param: value => sql`${sql.param(value)}`,
  join: parts => sql.join([...parts]),
  column: ({ column }, row) =>
    sql`${row._tag === 'Related' ? aliasedTableColumn(column, row.alias) : column}`,
  from: (table, alias) =>
    isTableAlias(table)
      ? Result.fail('it is a Drizzle alias; pass the base table')
      : Result.succeed(sql`${table} AS ${sql.identifier(alias)}`),
  update: (sets, where) => ({ set: setOf(sets), where }), // keyed by each column's key
})
```

**`Sql.toWhere` is the same thing.** The text form becomes a writer inside MetaKit whose output is a list of text and values. A value is bound as it is rendered, and each part is rendered where the text names it, so SQLite's `?` binds in the order of the text, a value written twice bound twice. An aggregate is the one that joins text already rendered: it writes its refusal before its value and names each more than once. It keeps each part's values beside its text and repeats them with it on SQLite; on Postgres each keeps the number it got. That is today's way and stays, held on both databases by a test of four folds against evaluation. The aliases (`__rel_0`) are numbered in the same order. Both forms run the one pipeline, so Drizzle gains `toValue` and stops repeating the pipeline's depth check, specialization and front by hand.

**It also moves knowledge to where it belongs.** That `char(3)` pads, that a `uuid` or an enum is read as its text, and that a join of text keys names a collation are facts about Postgres, not about Drizzle. The adapter reports the declared type and MetaKit decides. This removes a fault: Drizzle gives `text({ enum: [...] })` the kind `string enum`, so today's binding does not see such a join key as text, and Postgres raises on the join of two columns of different collations ("could not determine which collation to use").

**What it promises.** A writer never sees a piece, a node or a pass. `text` receives only SQL that MetaKit or the application's own code wrote: an operation's lowering and, in the text form, a `column` function, which returns SQL. Both are trusted, as they are today. A value arrives through `param`, already in the form the driver takes. The one exception is a `CHECK`, which takes no parameters: MetaKit writes its literals into the text, with quotes doubled, as Postgres reads them under `standard_conforming_strings` (on unless a server turns it off).

**What it does not cover.** It adapts a *library* (Drizzle, Kysely), not a database: the dialects stay `postgres` and `sqlite`, because the lowering itself depends on them. `foldkit-remote-drizzle` stays on the exported pieces (`lowerNode`, `pieces`): it reads a column through hops of other tables under visibility rules, and rewrites pieces before it writes them. It holds copies of the casts too, which is a finding for later and not part of this work.

**Stays internal:** the pieces' constructors, the lowering, the front, `sqlRender`, `sqlStatements`, `sqlExact`, `sqlDepth`, `sqlParameters`.

### The four questions row 298 asks

- **Forgery and hostile JavaScript.** A writer is trusted code, as a driver is: one that puts a value into text is wrong, and nothing here can tell. What it returns about a column is read once per statement and kept, and a `name` is checked as an identifier (no NUL, no lone surrogate) before use. The library's own objects are trusted too: Drizzle reads a column's name again when it builds the query, so a table changed after `toWhere` gives a statement MetaKit did not check. Relations and options are read once where a call enters. `Sql.toWhere` reads some options twice today, and this ends it. A path is looked up by own key, so `constructor` is no column.
- **Composition.** The writer is read after every rewrite. It carries no fact about a term, so no transform has anything to drop. The pieces keep their obligations until the one renderer has read them.
- **Seams.** Below: two readers become one, and no cell becomes an own copy.
- **The wire.** None. A writer holds functions and is never stored. A stored statement (`/sql/stored`) keeps the text form, and its text does not change, so its key does not either.

### What the review changed

| Finding | Answer |
| --- | --- |
| A relation with no `key` points at Drizzle's property `id`, whatever its column is named, and at the text form's column `"id"` | `SqlTable.id` |
| `a.users` and `b.users` are one table to today's binding, which then asks the outer table whether a related path has a column, and so refuses one that is there (it reads the right table where both have the column) | `SqlTable.schema`, and a lookup in each table's own columns |
| `{ sql, isEnum }` cannot tell an array, whose dimensions Drizzle keeps apart from its type | `type.kind` |
| A record of new values by key is Drizzle's shape of an update, not SQL's | `SqlWriter.update` finishes one. The text form's writes an `UPDATE`, and `SqlColumn` loses its `key` |
| Numbering by the final text would change the text of an aggregate | a value keeps its number, above; a test holds the text of a wide sample |
| The type is for reading: a written column takes no `::text`, and a join compares keys as they are stored | the renderer says why it looks a column up, as both do now |
| Each refusal of both renderers has a place in the one | the review's list is the build's checklist. A refusal's order may change for Drizzle, and a transition too deep is named in the text form too |
| The text form runs a custom front once more than Drizzle does on an update | Drizzle takes the text form's schedule. A front keeps the meaning, so its answers are the same |
| Two long names Postgres cuts to the same 63 bytes pass as two columns | true today of both forms, and not part of this work |

### Rejected

- **Export the internals the binding imports.** About thirty names, each a promise, and the second renderer stays.
- **Write the adapter over the pieces already exported from `/sql`.** Every adapter would write the renderer again. `foldkit-remote-drizzle` shows the result: a third set of casts.
- **Turn `Sql.toWhere`'s text and parameters into Drizzle's `sql`.** The smallest, and it needs nothing new. But the columns become text: Drizzle can no longer report the related tables a statement reads (its cache is cleared by them), a table in a schema is named wrongly, and a type can no longer refuse a column.
- **A wider range, or `--legacy-peer-deps`.** A range nobody ran, or a check that no user's install passes.

## The other optional peers

| Package | Peers that break the rule | Where they go |
| --- | --- | --- |
| `@doeixd/metakit` | `vite` | `@doeixd/metakit-vite`: `vite.ts` and the loadable writer. It needs the artifact encoder, the evidence store and the compiled printer, so its interface is a design of its own. |
| | `vitest` | `@doeixd/metakit-vitest`: `vitest.ts` and its matchers. The smallest: Vitest is imported for types only. |
| | `z3-solver` | `@doeixd/metakit-z3`: the backend `prove/solve.ts` loads. `/prove` decides many goals without it, so it takes the solver as a value or a Layer instead of importing it by name. Five modules import it, four of them for types only. |
| `foldkit-guard` | `drizzle-orm` | `foldkit-guard-drizzle`: `GuardDrizzle`, which already needs `foldkit-remote-drizzle`. |
| `foldkit-mixins` | `vite` | a package for its `./vite` entry |
| `foldkit-media` | `sharp`, `unpic` | a package each |
| `foldkit-form-recipes` | `@foldkit/ui` | a package for the file and image recipes |
| `foldkit-composition` | `foldkit` | its `./foldkit` entry, or `foldkit` made required |
| `foldkit-plus` | `@foldkit/vite-plugin`, `esbuild`, `playwright`, `wrangler` | a package for `foldkit-plus/testing/*` |

`foldkit-plus/metakit/drizzle` goes. The generator names an entry after its package's folder and makes a package with a library of its own an optional peer, so it writes `foldkit-plus/metakit-drizzle` with no change to its code. `foldkit-plus/metakit/vite`, `/vitest` and `/prove` stay until their packages exist.

## The check

`scripts/peers-check.mjs`, a step of `pnpm rules`, reads every `packages/*/package.json` that is published. An optional peer whose name is not a workspace package fails, unless a table in the script names that package and that peer with a reason. The thirteen pairs left after this work are that table. An entry that no longer matches a manifest fails, and so does an entry that the table at `HEAD` does not hold: the list can only shrink. Its test runs it over made manifests.

## What it touches

- **Moves:** `src/drizzle.ts` becomes `packages/metakit-drizzle/src/index.ts`; `src/drizzleColumns.ts` becomes MetaKit's own `sqlColumns.ts`, reading a declared type instead of a Drizzle column.
- **Tests:** 43 files import the binding. Four are about it and move (`drizzle-aggregate`, `drizzle-soundness`, `sql-column-forms`, `references-step9`), with the Drizzle part of `integrations`. The other 38 compare the text form, Drizzle and evaluation in one test. They stay, with one import changed.
- **Mutation specs:** 16 edit one of the two sources. Most of those edits are to code that will exist once, so they move to the one renderer.
- **Generated or listed:** `foldkit-plus`'s manifest, entries and `setup.ts` adapter list; `paths` in 53 `tsconfig.json`; the inventory and its script; page ceilings (`./drizzle` leaves, `./sql/writer` enters, `./sql` is measured again); `entry-closures`, `read-once-boundary` and `valuesAndReaders`; `examples/metakit`; the skill, the README, `docs/entries.md` and the changelog.
- **`published-setup.mjs`:** two patterns match only names beginning `foldkit-` or exactly `@doeixd/metakit`, so they would skip the new adapter in silence. Both are widened.

## Seams

No concept gets a new reader. Two readers become one: SQL text and Drizzle each decide for themselves when two paths are one column, when a value is bound or cast, and how a relation's keys are matched. Both will consume `sqlWriter.ts`, over the helpers they share now. Equality of text gains one answer to "how does this column compare" (`sqlColumns.ts`), which only Drizzle has today; the text form knows no declared type and goes by the Schema, as now. The Drizzle column of the [seam map](../../packages/metakit/docs/seams.md) then says that it consumes the writer. What holds the agreement is the 38 tests that run both forms against a database.
