# Identity: one way to name a row, and what it must never be confused with

**Status:** a design note, written 2026-12-05 in answer to `#747` ("lawful structured entity IDs, semantic key regions, hashing and cross-layer cache identity"). It judges that proposal against [the plan](./metakit-PLAN.md) and says what the plan takes from it. Row 155 records the decision; W12 items 55 to 58 hold the work; row 156 is decided (2026-12-05). Nothing here is built. The probe behind each "probed" is `packages/metakit/.r747/probe.ts` (untracked), run against Effect 4.2.0 at `e30d49774`.

## The problem

Today one row is named five different ways, and no two of them are held to agree.

- A keyed list (`Arr.keyed`) names a row by one scalar field, compared as the reference operator `eq.is` compares, and hashed in `keyedTable.ts` by the key's printed text.
- An Entity names a row by `EntityRef { entity, id }`, where `id` is always text. An Entity keyed by a number has refs whose ids are "the number as text", and a key Schema that is not text falls back to `Schema.String` without saying so (`packages/entity/src/index.ts`, `IdSchemaOf`).
- Remote's store names it by `entityKey(entity, id)`: the two joined by a colon, with the entity's own colons escaped (`packages/remote/src/store.ts`).
- Remote names a query's result by `queryIdentity`: the query's name, a NUL, and `stableStringify` of the input.
- SQL names it by primary key columns, and a composite key already lowers (`examples/metakit/test/identityRelationsOrdinals.test.ts`).

A key made of several parts (a tenant, a warehouse and a product) can be said in SQL and nowhere else. And one of the five is wrong today. Probed: `stableStringify` writes `NaN`, `Infinity`, `undefined` inside a list, and `null` as the same text, so two different query inputs can share one cache entry; and it throws on a bigint. That is a defect in `foldkit-remote`, to be filed as an issue.

`#747` asks for structured keys that are lawful, for a way to say "these rows" as well as "this row", and for cache keys across the layers that are built from the same parts. Most of what it asks for is right. This note reduces it to two ideas the project already has, so that nothing is added beside them.

## The two ideas

**A key is a value of a Schema, and everything a key can do is a function of that Schema.** There is no key type, no capability object and no registry. A *key Schema* is any Effect Schema whose values the reference never refuses to compare: text with no NUL and no lone surrogate, a safe integer, a boolean, a literal, a brand of any of these, and a tuple or a struct of key Schemas. The walk that decides this exists: `Eq.equivalence` (`ops/traits.ts`, W12 item 34(e), row 129) already refuses, by name, a number Schema that admits NaN and a text Schema that admits a NUL, and already walks structs and tuples. The functions that take a key Schema live beside it:

| Function of a key Schema | Answers | Exists today |
|---|---|---|
| admission | this Schema is a key Schema, or which part of it is not and why | inside `Eq.equivalence`, as throws |
| equality | two keys are the same key, as `eq.is` says | `Eq.equivalence` |
| order | which of two keys comes first | `Ord.order`, scalars only |
| hash | a number for a hash table | no; `keyedTable.ts` hashes printed text |
| encoding | the key as JSON, as one text, and as text segments | no; Effect's `Schema.toCodecJson` and `Schema.toCodecStringTree` give the first and third |

**A region is a test on a key.** `#747` asks for exact keys, prefixes, ordered intervals and unknown regions as a small algebra with membership, intersection, containment and approximation. MetaKit already has a language of tests with readers that decide them: an expression. "Every row of tenant `acme` in warehouse `boston`" is the test `and(is(each.tenant, 'acme'), is(each.warehouse, 'boston'))`, which is what the author of a sum over those rows already wrote as the fold's test. So a region is the part of a fold's test that reads only the row's key, and the three questions are questions about expressions that existing readers answer: *is this key in the region* is evaluating the test at the key; *are these two regions apart* is whether their conjunction can be true, which the interval reader, the judge and the prover decide or answer `Unknown`; *does this contain that* is an implication. An exact key is the test `is(key, v)`, which the footprints already hold as `Dynamic.Key`. A prefix is a test on the leading components. An interval is `ord.gte` and `ord.lt` on a component. Nothing is added to the kernel and no second algebra is written; `Unknown` means "may overlap", as rule 2 already says.

## Two kinds of identity, never one in place of the other

The architecture (§5.1) gives a *definition* three identities: a name, a definition hash and an evidence key. An *instance* (a row, a root, a stream of journal entries) has a different one, and `#747` is right that the two must stay apart.

| | Content identity | Address |
|---|---|---|
| Names | a definition: an expression, a transition, a machine, a Schema's interface | an instance: a root, a row of a keyed list, a field of that row |
| Made of | a SHA-256 of the canonical form, by the rules of `semantics.md` §5 | the root's declared name (W12 item 52(c)), then a path whose keyed segments hold keys |
| Changes when | the definition's meaning could change | someone renames the root or changes the key Schema, which is a migration |
| Must not change when | someone renames it | a rule, a guard or another field is edited |
| Compared by | equal text of the digest | the key Schema's equality, part by part |

An address is not a new thing either. A footprint's place is already a root and a path with `Key` segments; `Machine.stepObserved` already reports a keyed write by key and field; a `Transition.patch` already names its row by a test on the key. The address is that same place with every key known, and its written forms come from the key Schema's encoding. Item 52(c)'s stable declared name of a root is the "durable logical namespace" `#747` asks for, and it stays the one string rule 22 allows.

A cache then says which kind its key is, and names what else must hold for an entry to be used. The table of `#747` §6, against the plan:

| Cache | Key | What makes an entry still valid | Where it is held |
|---|---|---|---|
| A proof, a stored SQL statement, a lowered step | evidence key (content identity, the reader, its version, each foreign identity) | nothing: it depends on the definition alone | built for proofs and SQL; W12 item 54 for lowerings |
| A row held by a client | address | the row's revision; who may see it | Remote today, by `entityKey`; item 58 |
| A query's result | the query's name and its input's canonical encoding | the revisions it read; coverage; the principal | Remote's `queryIdentity`; item 58 |
| A kept derived value | the definition's content identity and the address of what it is derived from | the change plan's verdict for each write since | W12 items 1, 21, 24 and 43 |
| A journal entry | the stream's address; the transition's content identity inside it | the code replaying it has that definition | W12 item 46 |
| A page's URL | the address's text segments | the route decodes it | W7 (routing is open there) |

A kept thing has an identity (which computation or instance it is), a value, and a validity (when that value may still be used). A changed dependency is a reason to ask, not proof the value changed: a change plan may keep the value and advance what it is valid as of. Whoever holds revisions holds that mark: MetaKit UI's commit, and Remote's query cache. (Column renamed and paragraph added 2026-12-11, row 202 F.)

A definition hash is never a row's name, and an address is never proof that the definition reading it is unchanged. A type test holds that neither is assignable to the other (identity law 12).

## What "lawful" means

Twelve laws, each a sentence a generated test can fail. "Drawn" means drawn by W12 item 29's generators from the key Schema, with row 78's shapes (`-0`, the ends of the safe range, text that prints like a number, a separator inside text, two values built apart). Each law names its gate: the test that holds it, which does not exist yet.

1. **Admission is total and named.** Every Schema is a key Schema or is refused with the part and the reason. No value of a key Schema is refused by `eq.is` or by an ordering operator. *Gate:* `test/key-laws.test.ts`, over generated Schemas.
2. **Equality is the reference's.** The key's equality says two drawn keys are equal exactly where `eq.is` evaluates to true. It is reflexive, symmetric and transitive, two tuples or structs built apart with equal parts are equal, and Effect's `Equal.equals` agrees on every drawn pair (probed: it does for tuples, structs, `0` and `-0`; it differs only on NaN, which no key Schema admits). *Gate:* `test/key-laws.test.ts`.
3. **Hash follows equality.** Equal keys have equal hashes, under the key's own hash and under Effect's `Hash.hash`. Unequal keys may collide, and a table compares on collision. *Gate:* `test/key-laws.test.ts`; `test/keyed-collision.test.ts` builds keys with one hash and holds every table operation on them.
4. **The encoding is injective.** Two drawn keys have the same encoded text exactly where they are equal, in each of the three forms. `-0` is written as `0`. The bytes are the same in two processes and two builds, held against golden bytes. *Gate:* `test/key-codec.test.ts`.
5. **The encoding round-trips, and one key has one text.** Decoding an encoded key gives an equal key. Decoding accepts only the canonical text, so encoding what was decoded gives back the same bytes; a text that is not canonical is refused, never normalised into a key some other text also names. *Gate:* `test/key-codec.test.ts`, with generated near-miss texts.
6. **Parts compose, and names separate.** A tuple's encoding is the list of its parts' encodings, with no part printed into a string first, so a separator inside one part cannot move the boundary (probed: `Id` admits `:` and `/`, and joined text is ambiguous). Two roots whose raw keys coincide have different addresses. *Gate:* `test/key-codec.test.ts`.
7. **Order is total, agrees with equality, and is by part.** Two keys compare as zero exactly where they are equal. A tuple orders by its first part, then the next, in the order the Schema declares; text orders by code point and numbers by value, as the ordering operators do. *Gate:* `test/key-laws.test.ts`.
8. **SQL agrees.** On SQLite and Postgres, for drawn keys stored in the columns the key lowers to: `=` over the columns answers as law 2, `ORDER BY` the columns orders as law 7, and the primary key refuses an insert exactly where the step refuses with `duplicate-key`. A column whose collation is not by code point is refused at lowering. *Gate:* `test/key-sql.test.ts`, on both databases.
9. **Every reader of a keyed list agrees.** Each fold and each write of the conformance shapes gives the same value, refusal and reason on an array, on the `Keyed` built from it and on the lowered step, for structured keys as for scalar ones; an older table is unchanged by a later write. *Gate:* `test/keyed-agreement.test.ts`, widened; item 13's lowered-step test, widened.
10. **A skip is sound.** For a derived value Q and an admitted transition T: where `Graph.disjoint` says T's writes and Q's reads are apart, Q after the step equals Q before it, on every drawn state and input, with Q evaluated zero times. This includes a row inserted, removed or moved into Q's region, and a write that would change a key. `Unknown` is never "apart". *Gate:* `test/footprint-agreement.test.ts`, widened with regions, and item 3's zero-evaluation count.
11. **A key does not change under a row.** A write of a key's part is reported as the row leaving one key and arriving at another: `stepObserved` reports a removal and an insertion, and the footprint classes it as a write of the list's membership. No reader sees it as a field write. *Gate:* a case of law 10's test, and `test/prove-keyed-writes.test.ts`.
12. **The two kinds stay apart, and an address is stable.** Editing a guard, a write or a field that is not in the key leaves every address byte-equal while the content identity changes; changing the key Schema changes the Schema's interface hash and is named by `Tooling.semanticDiff` as a change of key. A digest is not assignable where an address is expected, nor the reverse. *Gate:* `test/address-stability.test.ts` and a type test.

## How one notion serves each place

- **A keyed list.** `Arr.keyed(Row, selector)`, where the selector reads one field or a tuple or struct of fields, and the key Schema is derived from what it reads. A natural key of three columns and a nested `id` field holding a tuple are the same case. The table keeps its scalar path; a structured key enters it as its one-text encoding, so the table still hashes text and compares with `===`, the interpreter and a lowered page run the same code, and law 4 is what makes that correct. A measurement decides whether that stays or a structural hash replaces it (item 56).
- **An Entity and Remote.** `EntityRef`'s `id` is the key's type, not text. Remote's store key is the address's one-text form, which replaces `entityKey`'s escaping, and `queryIdentity`'s input is written by the same canonical encoder, which refuses what `stableStringify` conflates. This is stage 3's work with a stage 1 inventory (item 58, row 156).
- **The journal.** A stream is a root, named by the root's declared name. An entry's keyed write holds the key as the key Schema's JSON encoding, so an entry with a structured key round-trips (item 46).
- **The build cache.** Unchanged: the evidence key. A key Schema is part of a state Schema's interface, so changing it misses exactly the entries that read it (item 54).
- **SQL.** A key's parts are the primary key's columns in declared order, a reference to another root's key is a foreign key, and a pin on the key is the `WHERE` clause a database answers from its index. The order of the parts is therefore the author's choice of which prefixes are cheap to seek.
- **A URL.** The address's text segments, one per part, each percent-encoded, decoded through the key Schema. What a route is stays W7's.
- **Effect.** A key is a plain immutable value, so `Equal.equals`, `Hash.hash` and a `HashMap` work on it with no wrapper (probed). `Id.make` brands with Effect's `Schema.brand` (item 34(f)). An address as a value implements Effect's `PrimaryKey` with its one-text form, so Effect's persistence and request caches key by it with no adapter. Where MetaKit parts from Effect: the reference's equality refuses NaN where Effect's answers, so equality is derived from the reference and Effect's is tested to agree (row 129's direction, kept).

## What was declined, and what would reopen it

- **A capability algebra as a value** (`#747` §2). The capabilities are functions of the key Schema. A value that carried them would be a second description of the Schema. *Reopened by:* a key whose equality the Schema cannot say, such as an unordered pair; that case is a transformation Schema that sorts on decode, which is still a Schema.
- **A region algebra** (§4). A region is a test. *Reopened by:* a measured decision the expression readers answer `Unknown` and a purpose-built comparison would decide.
- **An index ordered by key inside the keyed table** (§3). The table orders by placement, which is data. A total per warehouse is a kept grouped value (W12 item 24), which moves by one row per write and needs no seek. *Reopened by:* a consumer that reads a range of keys in key order and a measurement that the kept value does not serve it.
- **Fingerprints of state** (§7). `Keyed`'s `Equal` and `Hash` already read logical contents, and a revision per root is the cheap answer to "did it change". *Reopened by:* a sync protocol that must find which rows differ between two replicas without sending them, measured against revisions; the table's tree is where the hashes would sit.
- **Entity and Remote changed now** (§1). Rejected by row 156 (decided 2026-12-05).
- **A hash of an address** to hide an identifier in a URL or a log. A hash of a guessable key hides nothing. A key Schema that holds `Schema.Redacted` is refused instead, because a key appears in every address, journal entry and URL by construction.
- **Null as a key.** `Arr.keyed` admits an optional key field today, and SQL's unique constraint treats two NULLs as distinct, so law 8 cannot hold for it. Item 55(a) probes it; the expected outcome is that an absent key is refused at definition.

## What it breaks

`Arr.keyed`'s representation payload changes from a field name to the selector's shape, so the interface hash of every state Schema with a keyed list changes once (row 103's procedure for the goldens; no node hash moves). `Id.make`'s brand becomes Effect's. A write of a key's part is observed as a removal and an insertion. In stage 3, `EntityRef['id']` stops being text, `entityKey` and `stableStringify` are replaced and every stored client key changes once. Size: items 55 and 56 are one module and a widening of four (`ops/traits.ts`, `ops/arrKeyed.ts`, `keyedList.ts`, `footprint.ts`) with SQL's key lowering; item 57 is a widening of `Graph.disjoint` and of item 21's decider; item 58's slice reaches every Remote and Entity module that holds an id.
