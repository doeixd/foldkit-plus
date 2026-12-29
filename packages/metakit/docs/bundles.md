# Bundles: a rule as data another program can run

You have a rule written in MetaKit, such as "how many more can this counter take" or "freeze the account if it is open", and you want a program that is not JavaScript (a Rust server, a database, a native client) to run exactly that rule and give exactly the answers MetaKit gives. That program cannot import MetaKit, read an Effect Schema or call a TypeScript closure. It needs the rule written down as plain JSON, with everything it reads named and typed, and a way to tell that the JSON it holds is the rule it was meant to get.

A **bundle** is that JSON. It holds one expression or one single-step transition, the list of values the rule reads (each with its kind and whether it can be null), the rule's terms as a table, and the rule's content hash. This page is the format, written for whoever implements a reader of it. The evaluation rules a reader must reproduce are in [`semantics.md`](./semantics.md).

Four words are used throughout:

- A **transition** is one guarded step on a state: a guard that must be true, **writes** that each give a state field its next value, and **emits**, records the step reports. An **expression** is a rule with no step: it reads values and gives one answer.
- A **slot** is one path the rule reads, such as `state.count`. The **host**, the program that runs a bundle, supplies one value for each slot every time it runs the rule.
- A **node** is one term of a rule: a literal, a path, a call of an operator, a choice (`If`, `Match`). The bundle holds all its nodes in one table and refers to a node by its index in it.
- A **root** is a node a bundle names as one of its expressions: an expression's `node`, a transition's guard, a write's value, and so on. Every other node is a child of some node.

A bundle is ordinary JSON: object keys have no order, and `1`, `1.0` and `1e0` are one number. A key this page calls "absent" is left out of the object; writing it as `null` is refused.

## Make one and read one back

```ts
import { Effect, Schema } from 'effect'
import { Expr, Num } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'

const Account = Schema.Struct({ count: Schema.Int, limit: Schema.Int })
const remaining = Expr.in({ state: Account }, ({ state }) => Num.sub(state.limit, state.count))
const options = { env: { state: Account }, profile: Language.safeIntK3 }

const bundle = await Effect.runPromise(Artifact.encodeExprBundle(remaining, options))
const same = await Effect.runPromise(
  Artifact.decodeBundle(JSON.parse(JSON.stringify(bundle)), options),
)
```

`bundle` is this (each `read` shortened to `…`; it is shown in full below):

```json
{
  "_tag": "Expr",
  "codecVersion": 7,
  "profile": "metakit/safe-int-k3@1",
  "fingerprint": "sha256:d6b6ddad0f51e9baf464ca53d86c023da8b9da0fd72e00a3eee0d0b22f6b23bc",
  "slots": [
    { "path": ["state", "count"], "kind": "int", "nullable": false },
    { "path": ["state", "limit"], "kind": "int", "nullable": false }
  ],
  "nodes": [
    { "_tag": "Path", "segments": ["state", "limit"], "read": … },
    { "_tag": "Path", "segments": ["state", "count"], "read": … },
    { "_tag": "Call", "op": { "_tag": "Core", "id": "num.sub" }, "args": [0, 1] }
  ],
  "node": 2
}
```

A host that runs it supplies one value per slot, in slot order, and evaluates node 2: `num.sub` of node 0 and node 1. `decodeBundle` gives back an equal bundle, after checking everything `encodeExprBundle` checked.

## The profile: what a bundle may say

A bundle is written in one **profile**, a named fragment of MetaKit with exact semantics. There is one today, `metakit/safe-int-k3@1` (`Language.safeIntK3`):

- **Values:** integers within ±(2^53−1), which refuse rather than wrap; booleans; text with no NUL and no lone surrogate; and null, which every kind may hold where its slot says so.
- **Nodes:** `Lit`, `Path`, `Call`, `If` and `Match`. No fold (`Rows`), no call of a custom operation, no JavaScript (`Opaque`).
- **Operators (27):** `bool.and`, `bool.not`, `bool.or`, `eq.equals`, `eq.is`, `null.coalesce`, `null.isNull`, `num.add`, `num.mul`, `num.neg`, `num.sub`, `ord.gt`, `ord.gte`, `ord.lt`, `ord.lte`, `str.concat`, `str.contains`, `str.endsWith`, `str.gt`, `str.gte`, `str.len`, `str.lowerAscii`, `str.lt`, `str.lte`, `str.startsWith`, `str.trim`, `str.upperAscii`. `Eq.isNot` is `bool.not` over `eq.is`. Each takes two arguments except `bool.not`, `null.isNull`, `num.neg`, `str.len`, `str.lowerAscii`, `str.trim` and `str.upperAscii`, which take one. `bool.and`, `bool.or`, `eq.is`, `null.coalesce` and `null.isNull` handle null themselves; every other operator gives null for a null argument. A refused argument decides before null does. What each operator computes, and what refuses, is in [`semantics.md`](./semantics.md), sections 1 and 4. The `k3` in the profile's name is the three-valued (true, false, null) logic of `bool.and` and `bool.or` there.
- **Writes:** `set`, and `add` (whose value is already `num.add(target, amount)`).
- **Size:** each expression at most 64 deep and 2,048 nodes, counted as below.

`Language.readiness(expr, Language.safeIntK3)` reports, at each node's path, what in an expression is outside it.

## The fields

Every bundle has:

| Field          | What it holds                                                             |
| -------------- | ------------------------------------------------------------------------- |
| `_tag`         | `"Expr"` or `"Transition"`                                                |
| `codecVersion` | `7`                                                                       |
| `profile`      | The profile's id, `"metakit/safe-int-k3@1"`                               |
| `fingerprint`  | The rule's definition hash (below): `sha256:` and 64 lowercase hex digits |
| `slots`        | Each path the rule reads, once, sorted                                    |
| `nodes`        | The term table: the node table a MetaKit artifact holds                   |

An expression's bundle adds `node`, the index of its root. A transition's adds:

| Field               | What it holds                                                                                                                                                                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`             | The interface of the transition's state Schema, which its step checks the state it writes against; a JSON value that only the fingerprint uses. A transition that carries a Schema of its own at a place of its state (a lifted step) has no bundle: the encoder refuses it there                   |
| `input`, `supplied` | The interfaces of the transition's input and supplied Schemas, which its step refuses a value on; JSON values that only the fingerprint uses                                                                                                                                                        |
| `when`              | The guard's root                                                                                                                                                                                                                                                                                    |
| `writes`            | Per write, in order: `target` (the state path without `state`), its slot's `kind`, `absence` (what a null written there stores; "What a null written stores" below), `way` (`"set"` or `"add"`), `value` (a root), and `requires`, what the state before the step must hold for the write to go (absent where no state stops it; "Writes that a state can stop" below) |
| `emits`             | Per emitted record, in order: `tag`, `when` (a root; absent means always) and `fields`, a list of `[name, root]`                                                                                                                                                                                    |

A transition's postcondition (`ensures`) is not in its bundle: no step evaluates it, and a proof of it is keyed by the transition's contract hash ([`semantics.md`](./semantics.md), "Executable and contract hashes"), which the bundle does not carry.

A transition's paths start with `state` (the state before the step), `input` (what the caller passes) or `supplied` (what neither the caller nor the state holds, such as the time). A write's `target` names a field of the state, so `["count"]` is the path `state.count`.

The step a reader runs, in order and with each way it refuses, is in [`semantics.md`](./semantics.md#6-a-step); in short: evaluate the guard; where it is true, evaluate every write's `value` and every emit's `when` and fields, all over the state before the step; where none of them refused, check each write's `requires`; then write. A write sets its target to its `value`; `way` does not change that, since an `add`'s value is already `num.add(target, amount)`. `way` is in the bundle because the hash covers it. An emit whose `when` is absent is always emitted; otherwise it is emitted where `when` is true.

### Writes that a state can stop

Some writes go only where the state before the step holds something the target does not name, and MetaKit refuses the step otherwise (`Transition.Why.Unwritable`). A write lists each such thing in `requires`, each read from one slot:

| Requirement                                              | Holds where                                         | Stated for                                                                                                                                                               |
| -------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `{ "_tag": "Present", "slot": path }`                    | the slot is not null                                | a record above the target that may be null (`Schema.NullOr`, optional); the slot is a field under it that is never null while the record holds a value, or a union's tag |
| `{ "_tag": "Variant", "slot": path, "allowed": [tags] }` | the slot, a union's tag, is one of `allowed`        | a field that only some variants of a union declare; `allowed` are those variants' tags                                                                                   |
| `{ "_tag": "KeepsTag", "slot": path }`                   | the slot, the tag written, equals the write's value | a union's tag written alone, which may not change the variant                                                                                                            |

For `Transition.set(state.phase._tag, 'Editing')` over `phase: Union(TaggedStruct('Closed', {}), TaggedStruct('Editing', { draft: String }))`, the write is `{ "target": ["phase", "_tag"], …, "requires": [{ "_tag": "KeepsTag", "slot": ["state", "phase", "_tag"] }] }` and `state.phase._tag` is a slot, though no node reads it: a call with the tag `"Closed"` is unwritable. A host checks every requirement of every write after the values (a refused value is the answer first) and before writing; any that does not hold makes the step unwritable. A write whose requirement no slot can read (a record that may be null with no field that is never null in it) is refused when the bundle is written.

### What a null written stores

A write's value may give null onto any place; what that stores is its place's, and each write states it as `absence`, `{ "write": …, "forms": [ … ] }`, derived from the state Schema as MetaKit's step derives it ([`semantics.md`](./semantics.md), "No value"). `forms` lists the absences the place admits (`"null"`, `"omitted"` for a key that may be left out, `"undefined"`), and `write` is what a null stores where the place holds a value: `"null"`, `"omit"` (the key left out), `"undefined"`, or `"refused"` where the place admits none, which refuses the step as `Invalid` at the write. A place that already holds one of its absences keeps it. So a null onto `Schema.optional(Schema.Int)` is `{ "write": "omit", "forms": ["omitted", "undefined"] }`: it leaves the key out, or keeps an `undefined` already there; onto `Schema.Int` it is `{ "write": "refused", "forms": [] }`. A field that only some variants of a union declare states what those variants hold. One that two variants hold in different forms, as `Schema.optionalKey` in one and `Schema.NullOr` in the other, has no one `absence`, and the write is refused when the bundle is written. A decoder derives `absence` again from its own Schema and refuses a bundle whose own differs.

### Loading a transition on a page

`Artifact.encodeLoadable` writes a transition for a page as its bundle, the plain checks of its input and supplied values (`accepts`, a list for each, every one of which must admit the value), and the plain check of its state Schema (`keeps`, `{ at, check }` per Schema the step keeps). A definition may be kept as JSON text. JSON has no `undefined`, bigint, `-0`, `NaN` or infinity, so where a check names one it holds a record in its place: `{ "_t": "undefined" }`, `{ "_t": "bigint", "v": "1" }` or `{ "_t": "num", "v": "-0" }`. `Interpreter.load` reads them back, and refuses a check that holds such a value itself. It makes a `Transition` of the definition that reads no Schema, and `Transition.step` on it answers as on the transition it came from: it refuses a start its state Schema refuses (`State`), a null its place holds no absence for, and a next state its Schema refuses (`Invalid`). `Artifact.decodeLoadable` makes one from a received bundle, reading `accepts` and `keeps` from the receiver's Schemas. A Schema whose check has no plain form (a filter with no identity, a class) cannot be written down, and both refuse it (`BundleRefusedError`, reason `accepts`).

### Slots

A slot is `{ path, kind, nullable, literals? }`:

- `kind` is `"int"` (`Schema.Int`, alone or annotated, as `Money` is), `"bool"` (`Schema.Boolean`) or `"text"` (`Schema.String`, `Text.schema`, a set of string literals, a `_tag`).
- `nullable` is true where the path can read null: the field or any field on the way to it is `Schema.NullOr`, `Schema.optional` or `Schema.optionalKey`, or the field is in only some members of a union. A path is read against the whole input, never against the variant a `Match` case narrowed it to: in a match on `input.msg._tag`, the case for `SetCount` reads `input.msg.count`, which is null for every other message, so its slot is nullable. The path's `read` still carries the field's own Schema: an `Int`, where the message that has it declares an `Int`.
- Where two variants of a union declare the same field, give both the same Schema value (`const Note = Schema.NullOr(Schema.String)`, then `note: Note` in each). A `Schema.NullOr(…)` written out in each variant makes the field a union of two, which no slot holds, so the encoder refuses it.
- `literals` is present for text that holds only listed values, sorted by UTF-16 code units: `["frozen", "open"]`.

Slots are sorted by `JSON.stringify(path)` in UTF-16 code-unit order, each path once. The slots are exactly the distinct `segments` of the bundle's `Path` entries and the `slot` of each write's `requires`.

A path cannot be a slot, and the rule is refused, where it reads a number without the integer check, a list, a struct whole, an `Option` or anything through one, or a value whose Schema has a check the slot cannot state (a range, a pattern, a length). A slot holding such a value could not refuse what MetaKit's step refuses at its input.

A host refuses a call whose slot values do not fit: a value of the wrong kind, a null in a slot that is not nullable, an integer past the safe range, text holding a NUL or a lone surrogate, or text outside its `literals`.

### The term table

`nodes` holds each distinct subterm once. A child is the index of an entry that comes before it, so a reader builds the table in one pass. The entries:

| `_tag`  | Fields                                                                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Lit`   | `value`: a safe integer, a boolean, null or text                                                                                                                                                                          |
| `Path`  | `segments`; and `read`, the interface of the Schema the path was built with (`schemaInterface` in [`semantics.md`](./semantics.md)), a JSON value the fingerprint covers and a reader with Schemas checks (step 9 below); one without copies it uninterpreted |
| `Call`  | `op`: `{ "_tag": "Core", "id": … }`, a core operator from the profile; `args`: indices                                                                                                                                    |
| `If`    | `cond`, `then`, `otherwise`: indices                                                                                                                                                                                      |
| `Match` | `on`: an index; `cases`: `[label, index]` pairs in order; `otherwise`: an index, or absent                                                                                                                                |

Evaluating a node: a `Lit` gives its value; a `Path` gives the host's value for the slot with those `segments`; a `Call` evaluates every argument left to right, then applies the operator; an `If` evaluates `cond` (a boolean or null), then only `then` or `otherwise`; a `Match` evaluates `on` (text), then only the case whose label equals it, or `otherwise`. What a null, a refusal or an unmatched value does is in [`semantics.md`](./semantics.md), section 4. A rule is pure, so a node several parents refer to gives the same result for each and may be evaluated once.

A contract can declare a Schema for each emitted record. The current profile refuses these transitions because it cannot describe where to place each field. This also applies after lifting and to loadable bundles.

The table is canonical, so one rule has one bundle, byte for byte. Walk the roots in order (an expression's `node`; a transition's `when`, each write's `value`, then each emit's `when` then its fields), and within each node its children left to right (`args` in order; `cond`, `then`, `otherwise`; `on`, each case, `otherwise`). An entry goes into the table when the walk has finished all its children (so a child's index is always lower than its parent's), unless an equal entry is already there, in which case that entry's index is used; two entries are equal when their canonical JSON is ([`semantics.md`](./semantics.md), "Canonical JSON"), their children being indices into the table so far. Every entry is reached from a root, and a root may be the child of another root. A decoder refuses a table that is not exactly this: an entry repeated, unused, out of order, or naming a child that does not come before it.

So a subterm a rule uses four times, such as the next count a transition computes in its guard, its write and its emit, is one entry, however many times the TypeScript built it.

### Size

The bound is the one MetaKit's artifact codec applies, counted the same way on both sides. Count the entries of the table, all roots together: each entry is 1, except a `Lit`, which is 1 plus one for each value inside a list or record literal. A node's depth is 0 for a `Lit` or a `Path`, and otherwise 1 plus the greatest depth of its children. A bundle is refused above 2,048 entries, a node above depth 64, and a `Path` entry above 64 segments. A shared entry counts once, wherever it is used.

Two bounds are on the JSON as a whole and are checked first, before the bundle is read as one. Every string and every object key is at most 65,536 UTF-16 code units. Objects and lists nest at most 64 deep below the bundle's own top-level object, which is level 0.

## The fingerprint

`fingerprint` is the rule's definition hash, the one `Artifact.fingerprint` gives an expression and the `executable` hash `Artifact.transitionHashes` gives a transition, so a bundle and the rule it came from are named by one hash. Every entry has a hash of its own ([`semantics.md`](./semantics.md), "A node's hash"); to recompute them, go through the table in order and, for each entry:

1. Write the entry with each child index replaced by that child's hash, a string, which an earlier entry already has.
2. Hash it: `sha256:` and the lowercase hex SHA-256 of the UTF-8 bytes of the canonical JSON of `["metakit/expr@4", entry]`.

An expression's fingerprint is its root's hash. A transition's is the SHA-256, written the same way, of `["metakit/transition@8", { when, writes, emits, input, supplied, state, carried }]`: `when` is the guard root's hash; each write is `{ target, way, value }` with `value` its root's hash; each emit is `{ tag, when, fields }` with `when` its root's hash or `null` where absent and `fields` a list of `[name, hash]`; `state`, `input` and `supplied` are the bundle's; `carried` is the empty list, since a bundle carries no Schema besides its state's.

For the bundle at the top, node 0 is hashed as this text, whose hash is `sha256:624566dd…ca816d81`:

```text
["metakit/expr@4",{"_tag":"Path","read":{"_tag":"Number","checks":[{"id":"effect/schema/isInt","payload":null}]},"segments":["state","limit"]}]
```

node 1 the same with `"count"`, `sha256:25ce67a7…51ed421c`, and node 2, the root, as this one line:

```text
["metakit/expr@4",{"_tag":"Call","args":["sha256:624566dd17d80d5cc2279799a3aad804894f3a214d499a0d7c28a50fca816d81","sha256:25ce67a77fea5000af7fda095b305f27ad31d1aa7784993e6c21beb151ed421c"],"op":{"_tag":"Core","id":"num.sub"}}]
```

Its SHA-256 is the `fingerprint` shown, `sha256:d6b6ddad…22f6b23bc`.

A transition's fingerprint is its executable hash, which leaves `ensures` out, so adding a postcondition changes neither its bundle nor its fingerprint. A hash says which rule this is; it is not a signature, and anyone can recompute one for a changed bundle.

## What decoding checks

`decodeBundle(raw, { env, profile })` takes the parsed JSON, the Schemas its paths are read against (`env`, such as `{ state: Account }` for the expression above, or `{ state, input, supplied }` for a transition) and the profile. It refuses a bundle that `encodeExprBundle` or `encodeTransitionBundle` would not have written, and stops at the first of these that fails:

1. `codecVersion` is 7 (`ArtifactDecodeError`, phase `version`).
2. Strings, keys and nesting are within the bounds of "Size", before anything else reads the value (`ArtifactLimitError`, kind `string` or `depth`).
3. The shape is the one in "The fields": every key present with the right type, no key not listed, and `profile` the one given (`ArtifactDecodeError`, phase `schema`). An index must be a non-negative integer.
4. The table is the canonical one, and every index is in range (`ArtifactDecodeError`).
5. Each root is within the size bound (`ArtifactLimitError`, kind `nodes` or `depth`).
6. Each `Call`'s `op` is a core operator id (`UnknownOperationError`) (the full MetaKit set, wider than the profile's 27) with its number of arguments (`ArtifactDecodeError`, phase `arity`; the counts of the profile's operators are above), and each `Match`'s labels pass the check `Expr.match` makes: no NUL, none twice, each a value of what `on` matches where that is a set of literals (`ArtifactDecodeError`).
7. A transition's writes name no target twice and none under another, and no emit names a field `_tag` (the record's tag) or one field twice: what `Transition.make` refuses (`ArtifactDecodeError`, phase `schema`, at `$.writes` or `$.emits[i].fields`).
8. Read against `env`, the profile admits every node (an operator outside its 27, a node kind outside its five, or a `Lit` holding anything but a safe integer, a boolean, null or text without NUL or lone surrogate, is refused), every path is a slot, every write states the kind, `absence`, way and `requires` its target and value give, each write's value gives its slot's kind or null (a null its place holds no absence for is refused where it is written, as MetaKit's step refuses it), and the guard and each emit's `when` give a boolean or null (reason `type`). These are the encoder's own checks, and refuse with the same `BundleRefusedError` listing every refusal and where it is: `$.args[1]`, `when:$.cond`, `state.limit`, `write:count`, `when`.
9. A transition's `state`, `input` and `supplied` are the interfaces of `env`'s `state`, `input` and `supplied` Schemas, which the encoder always writes, so `null` there is refused; and each `Path` entry's `read` is the interface of the Schema `env` gives its path, or, inside a `Match` case on a union's tag, of the field of the variant that case selects (what `Expr.matchTags` reads there); a `read` of `null` is refused whenever `env` resolves a Schema at that path (`ArtifactClaimError`, `fact: 'read'`, naming the path or `$.input`). The sender wrote these; the bundle is not the receiver's rule until they are its own.
10. The slots are the ones step 8 derives (`BundleRefusedError`, `$.slots`).
11. The fingerprint is the one the content gives (`BundleRefusedError`, `$.fingerprint`).

A reader that has no Schemas to read paths against cannot do the part of steps 8 to 10 that reads a Schema; it takes each slot and write, its `requires` included, and each interface as the bundle states them. It can still do everything else: steps 1 to 7, the profile's node, operator and literal checks of step 8, the kinds of step 8 with each path's kind read from its slot, that the slots are sorted, distinct and exactly the distinct `segments` of the `Path` entries and the slots `requires` names, each `literals` list sorted and distinct, that `state`, `input` and `supplied` are not `null`, and step 11, which needs only the bundle.

Encoding refuses the same rules: a node or path the profile does not admit, or a term of another kind than its use, with `BundleRefusedError`, an `Opaque` node with `Hash.Unhashable` (`reason: 'opaque'`), and a rule past the size bound with `ArtifactLimitError`.

## A full `read`

The `read` of `state.limit` above is the interface of `Schema.Int`:

```json
{ "_tag": "Number", "checks": [{ "id": "effect/schema/isInt", "payload": null }] }
```

A reader that neither recomputes fingerprints nor reads Schemas may ignore every `read`.
