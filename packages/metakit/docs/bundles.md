# Bundles: a rule as data another program can run

You have a rule written in MetaKit, such as "how many more can this counter take" or "freeze the account if it is open", and you want a program that is not JavaScript (a Rust server, a database, a native client) to run exactly that rule and give exactly the answers MetaKit gives. That program cannot import MetaKit, read an Effect Schema or call a TypeScript closure. It needs the rule written down as plain JSON, with everything it reads named and typed, and a way to tell that the JSON it holds is the rule it was meant to get.

A **bundle** is that JSON. It holds one expression or one single-step transition, the list of values the rule reads (each with its kind and whether it can be null), the rule's terms as a table, and the rule's content hash. This page is the format, written for whoever implements a reader of it. The evaluation rules a reader must reproduce are in [`semantics.md`](./semantics.md).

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
  "codecVersion": 1,
  "profile": "metakit/safe-int-k3@1",
  "fingerprint": "sha256:64b4698cd7629b9253a012d676488a9c869de22af7f44e93168657eeea19beda",
  "slots": [
    { "path": ["state", "count"], "kind": "int", "nullable": false },
    { "path": ["state", "limit"], "kind": "int", "nullable": false }
  ],
  "nodes": [
    { "_tag": "Path", "segments": ["state", "limit"], "read": … },
    { "_tag": "Path", "segments": ["state", "count"], "read": … },
    { "_tag": "Call", "op": "num.sub", "args": [0, 1] }
  ],
  "node": 2
}
```

A host that runs it supplies one value per slot, in slot order, and evaluates node 2: `num.sub` of node 0 and node 1. `decodeBundle` gives back an equal bundle, after checking everything `encodeExprBundle` checked.

## The profile: what a bundle may say

A bundle is written in one **profile**, a named fragment of MetaKit with exact semantics. There is one today, `metakit/safe-int-k3@1` (`Language.safeIntK3`):

- **Values:** integers within ±(2^53−1), which refuse rather than wrap; booleans; text with no NUL and no lone surrogate; and null, which every kind may hold where its slot says so.
- **Nodes:** `Lit`, `Path`, `Call`, `If` and `Match`. No fold (`Rows`), no call of a custom operation, no JavaScript (`Opaque`).
- **Operators (27):** `bool.and`, `bool.not`, `bool.or`, `eq.equals`, `eq.is`, `null.coalesce`, `null.isNull`, `num.add`, `num.mul`, `num.neg`, `num.sub`, `ord.gt`, `ord.gte`, `ord.lt`, `ord.lte`, `str.concat`, `str.contains`, `str.endsWith`, `str.gt`, `str.gte`, `str.len`, `str.lowerAscii`, `str.lt`, `str.lte`, `str.startsWith`, `str.trim`, `str.upperAscii`. `Eq.isNot` is `bool.not` over `eq.is`.
- **Writes:** `set`, and `add` (whose value is already `num.add(target, amount)`).
- **Size:** each expression at most 64 deep and 2,048 nodes, counted as below.

`Language.readiness(expr, Language.safeIntK3)` reports, at each node's path, what in an expression is outside it.

## The fields

Every bundle has:

| Field | What it holds |
| --- | --- |
| `_tag` | `"Expr"` or `"Transition"` |
| `codecVersion` | `1` |
| `profile` | The profile's id, `"metakit/safe-int-k3@1"` |
| `fingerprint` | The rule's definition hash (below) |
| `slots` | Each path the rule reads, once, sorted |
| `nodes` | The term table |

An expression's bundle adds `node`, the index of its root. A transition's adds:

| Field | What it holds |
| --- | --- |
| `when` | The guard's root |
| `writes` | Per write, in order: `target` (the state path without `state`), its slot's `kind` and `nullable`, `way` (`"set"` or `"add"`) and `value` (a root) |
| `emits` | Per emitted record, in order: `tag`, `when` (a root; absent means always) and `fields`, a list of `[name, root]` |
| `ensures` | A root, present where the transition has a postcondition. No step evaluates it; it is carried for provers |

The step a reader runs is in [`semantics.md`](./semantics.md): the guard, then every write value, then each emit's condition and fields, all over the state before the step.

### Slots

A slot is `{ path, kind, nullable, literals? }`:

- `kind` is `"int"` (`Schema.Int`, alone or annotated, as `Money` is), `"bool"` (`Schema.Boolean`) or `"text"` (`Schema.String`, `Text.schema`, a set of string literals, a `_tag`).
- `nullable` is true where the path can read null: the field or any field on the way to it is `Schema.NullOr`, `Schema.optional` or `Schema.optionalKey`, or the field is in only some members of a union. A path is read against the whole input, never against the variant a `Match` case narrowed it to: in a match on `input.msg._tag`, the case for `SetCount` reads `input.msg.count`, which is null for every other message, so its slot is nullable.
- `literals` is present for text that holds only listed values, sorted by UTF-16 code units: `["frozen", "open"]`.

Slots are sorted by `JSON.stringify(path)` in UTF-16 code-unit order, each path once. A transition's paths are read against `{ state, input, supplied }`; `ensures` may also read `next`, the state after the step, and its `next` paths are slots like any other.

A path cannot be a slot, and the rule is refused, where it reads a number without the integer check, a list, a struct whole, an `Option` or anything through one, or a value whose Schema has a check the slot cannot state (a range, a pattern, a length). A slot holding such a value could not refuse what MetaKit's step refuses at its input.

A host refuses a call whose slot values do not fit: a value of the wrong kind, a null in a slot that is not nullable, an integer past the safe range, text holding a NUL or a lone surrogate, or text outside its `literals`.

### The term table

`nodes` holds each distinct subterm once. A child is the index of an entry that comes before it, so a reader builds the table in one pass. The entries:

| `_tag` | Fields |
| --- | --- |
| `Lit` | `value`: a safe integer, a boolean, null or text |
| `Path` | `segments`; and `read`, the interface of the Schema the path was built with (`schemaInterface` in [`semantics.md`](./semantics.md)), which only the fingerprint uses |
| `Call` | `op`: a core operator id from the profile; `args`: indices |
| `If` | `cond`, `then`, `otherwise`: indices |
| `Match` | `on`: an index; `cases`: `[label, index]` pairs in order; `otherwise`: an index, or absent |

The table is canonical, so one rule has one bundle, byte for byte. Walk the roots in order (an expression's `node`; a transition's `when`, each write's `value`, each emit's `when` then its fields, then `ensures`), and within each node its children left to right (`args` in order; `cond`, `then`, `otherwise`; `on`, each case, `otherwise`). An entry goes into the table when the walk finishes it, unless an equal entry is already there; two entries are equal when their canonical JSON is ([`semantics.md`](./semantics.md), "Canonical JSON"). Every entry is reached from a root. A decoder refuses a table that is not exactly this.

So a subterm a rule uses four times, such as the next count a transition computes in its guard, its write and its emit, is one entry, however many times the TypeScript built it.

### Size

The bound is the one MetaKit's artifact codec applies, counted the same way on both sides. For each root, count the tree it stands for, so an entry used twice counts twice: one for each node, and one more for a literal's value (a `Lit` counts two). Its depth is the longest chain of children below the root. A root may have at most 2,048 and be at most 64 deep, and a path at most 64 segments. Every string in the bundle, including each object key, is at most 65,536 UTF-16 code units, and the JSON nests at most 64 levels.

## The fingerprint

`fingerprint` is the rule's definition hash, the one `Artifact.fingerprint` gives an expression and `SemanticIndex` gives a transition, so a bundle and the rule it came from are named by one hash. To recompute it from a bundle:

1. Write each root back as the tree MetaKit's artifact codec writes: a `Lit` as `{ "_tag": "Lit", "value" }`, a `Path` as `{ "_tag": "Path", "segments" }` (without `read`), a `Call` as `{ "_tag": "Call", "op": { "_tag": "Core", "id" }, "args" }`, an `If` and a `Match` with their children in place.
2. For each root, the artifact is `{ "codecVersion": 1, "node": <tree>, "requiredOps": [...] }`, `requiredOps` being `{ "_tag": "Core", "id" }` for each operator the tree calls, once each, sorted by id.
3. The payload is an expression's `{ artifact }`, or a transition's `{ when, writes, emits, ensures }` with each write `{ target, way, value }`, each emit `{ tag, when, fields }` and an absent emit guard or `ensures` written `null`.
4. Add `reads`: the `read` of each `Path` object in the payload, in the order the objects appear in the payload's canonical JSON text, once per occurrence. Add `calls: []`: a profile admits no call of a custom operation.
5. Hash `["metakit/expr@3", payload]` or `["metakit/transition@3", payload]` as [`semantics.md`](./semantics.md), "Content hashes", says.

A transition's hash covers `ensures`. A hash says which rule this is; it is not a signature, and anyone can recompute one for a changed bundle.

## What decoding checks

`decodeBundle(raw, { env, profile })` refuses a bundle that `encodeExprBundle` or `encodeTransitionBundle` would not have written, in this order:

1. `codecVersion` is 1 (`ArtifactDecodeError`, phase `version`).
2. Strings, keys and nesting are within the bounds, before anything else reads the value (`ArtifactLimitError`).
3. The shape is a bundle with no extra keys, of the profile given (`ArtifactDecodeError`).
4. The table is the canonical one (`ArtifactDecodeError`).
5. Each root is within the size bound (`ArtifactLimitError`).
6. Each operator is a core operator with its number of arguments (`UnknownOperationError`, `ArtifactDecodeError`), and each `Match`'s labels pass the check `Expr.match` makes: no NUL, none twice, each a value of what it matches where that is a set of literals (`ArtifactDecodeError`).
7. Read against `env` (`{ row: Account }` for an expression, `{ state, input, supplied }` for a transition), the profile admits every node, every path is a slot, and every write states the kind, nullability and way its target and value give. These are the encoder's own checks, and refuse with the same `BundleRefusedError` listing every refusal and where it is: `$.args[1]`, `when:$.cond`, `state.limit`, `write:count`.
8. The slots are the ones step 7 derives (`BundleRefusedError`, `$.slots`).
9. The fingerprint is the one the content gives (`BundleRefusedError`, `$.fingerprint`).

Encoding refuses the same rules: a node or path the profile does not admit with `BundleRefusedError`, an `Opaque` node with `Hash.Unhashable` (`reason: 'opaque'`), and a rule past the size bound with `ArtifactLimitError`.

## A full `read`

The `read` of `state.limit` above is the interface of `Schema.Int`:

```json
{ "_tag": "Number", "checks": [{ "id": "effect/schema/isInt", "payload": null }] }
```

A reader that does not recompute fingerprints may ignore every `read`.
