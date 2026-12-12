# A hash per node: the design of W12 item 38

**Status:** design note, 2026-12-04, by the coordinating session; built 2026-12-05 (steps 1 to 6, with part (f)), with the four departures recorded in "As built" at the end. It is part (a) of [W12 item 38](./metakit/workstreams/W12/item-38.md) and follows [decision row 140](./metakit/decisions/140.md), which has the measurements. Written from `packages/metakit/docs/semantics.md` §5 (the present format, read whole), rows 41 to 43 and 97 to 100, and the probe's record. Not read for it: `artifactCanonical.ts`, `bundle.ts` and `artifactEncode.ts` themselves. Nothing was run. Where it says "today", the source is `semantics.md` unless a file is named.

## The problem

A content hash names a definition by what it says, so that stored evidence about it (a proof, compiled SQL) can be found again and is never served for a different definition.

Today an expression is hashed as one piece of text: its whole tree, written out. A subterm used twice is written twice. A function with contracts is put into its caller's tree when called, so composing such functions multiplies the tree: three deep is 9,103 nodes of which 184 are distinct, and the codec's bound is 2,048. Ordinary composed code has no hash, cannot be encoded and cannot be put in a bundle.

Three things make the present form heavier than it looks:

- The payload is three parallel pieces, `{ artifact, reads, calls }`. `reads` lists the Schema interface of every path in the order the paths appear in the text, and `calls` the definition hash of every called operation in the order the calls appear. A reader must walk the text to pair them up.
- A bundle already states each distinct subterm once, in a table (row 43). So one rule has two forms, a table on the wire and a tree for its hash, and whoever checks a bundle's hash must expand the table back into the tree.
- A call of a plain operation contributes nothing but its name to the hash, which is defect K38: two operations of one name and different argument types hash alike.

## The idea

**A node's hash is the hash of that node alone, with each child replaced by the child's hash.** Nothing else is needed, and the three problems above go with it:

- A subterm is hashed once however often it is used, so cost and size follow the distinct nodes.
- A path's node carries its own Schema interface and a call's node carries what it calls. `reads` and `calls` disappear as separate lists.
- The table a bundle carries is the list of nodes that were hashed. The wire form and the hashed form are one.

Definitions already work this way one level up: a call of a derived operation holds that operation's definition hash, so a changed body changes every caller's hash. This carries the same rule down to every node.

## The rule

The canonical JSON rules of `semantics.md` §5 are unchanged, as is the outer shape `sha256( utf8( canonical( [tag, payload] ) ) )`.

**The tag** for a node is `metakit/expr@4`. A node is an expression, so an expression's fingerprint is its root node's hash, and there is no separate wrapper.

**The payload** is the node's own encoding, as the codec writes one node today, with these differences:

| Node | Payload |
|---|---|
| Any node with children | Each child is written as that child's hash string, where today it is the child's nested object |
| `Path` | Gains `read`: the interface of the Schema the path reads (`Artifact.schemaInterface`, unchanged), or `null` where the path carries none. A bound read keeps its distance to its fold (`bound`, row 41) |
| `Call` of a derived operation | Gains `calls`: the operation's definition hash, as today's `calls` entry held |
| `Call` of a plain operation, and a fold's operation | Gains `calls`: the hash of the operation's signature, which is the interfaces of its argument Schemas in order and of its result Schema, under the tag `metakit/signature@1`. This is K38's fix: today the entry is `null` |
| `Lit`, and every other leaf | As today |

A path of an already-encoded artifact, which holds no Schemas, has `read: null`, and a call in one has `calls: null`, as today.

**What follows from the rule, stated so nobody has to derive it:**

- *Identity is of the encoding, not of the object.* Two separately built copies of a term have one hash. One TypeScript object used at two distances from its fold is two encodings (`"bound":0` and `"bound":1`) and two hashes. A subterm that reads no fold outside itself has one hash wherever it sits. The probe showed each of these.
- *An expression and a transition still never share a hash*, since their tags differ.
- *A cycle is impossible within a term*, since a child is hashed before its parent. A cycle through derived operations is refused as today (`reason: 'cycle'`).

## The other definitions

Each payload keeps its shape and loses its nested trees. Wherever a payload held an expression as `{ artifact, reads, calls }`, it holds the expression's root hash, a string.

| Tag | Payload |
|---|---|
| `metakit/transition@5` | `{ when, writes, emits }`: `when` a hash; each write `{ target, way, value }` with `value` a hash; each emit `{ tag, when, fields }` with hashes. `reads` and `calls` are gone |
| `metakit/operation@2` | `{ params, result, nulls, where, obligations, body }` with a hash for each expression |
| `metakit/fn@2` | As an operation's, with a function's two differences as today |
| The four contract tags, `metakit/machine`, `metakit/schema`, `metakit/evidence` | Unchanged in shape. A contract holds its executable hash as a string already. Their hashes move because what they refer to moved, so each takes a new version |

## The one form on the wire

An artifact is `{ codecVersion, nodes }`. `nodes` is a list in which every node comes after its children, built by a left-to-right walk that adds a node when it finishes it unless an equal entry is already there. The root is the last entry. In the list a child is written as its index, which is short; a hash is computed from an entry by replacing each index with the hash of the entry it names. This is the table a bundle carries today (row 43), now also what `encodeExpr` writes.

`requiredOps` is no longer stored: it is the operations the entries name, and a reader that wants the list reads it off the table.

Decode rebuilds the table from the root and refuses any other (an entry twice, unused, or out of order), as a bundle's decode does today, so one term has one artifact, byte for byte.

**The bound** counts entries. A literal counts once (K37). A term is refused for size as soon as the walk's count passes the bound, before any Schema interface is computed (K36).

## Cost, and the one thing to measure before building

The probe computed 243 digests over 32 kB in 1.8 ms for a term the tree form hashes as 5.3 MB in 395 ms, and found small terms (one to nine nodes) within twice the tree form's time.

**What it did not measure is the browser.** `Artifact.Hash.digest` uses `crypto.subtle.digest`, which is asynchronous: each digest is a round trip to another thread. One digest per node, awaited in turn, may cost far more per digest there than under Node. Two things keep that in hand, and the first step of the build is to measure whether they do:

1. **A node's hash is kept with the node**, as `Node.key` already is (a cache keyed by the node object). An expression is hashed once in its life, so `Interpreter.prepare`, which computes a hash on every call today, pays once.
2. **Nodes are hashed a level at a time**: all nodes whose children are done are digested together and awaited once, so the number of round trips is the term's depth, not its size.

If a browser measurement of the ten small terms and of row 42's term still shows the per-node form more than twice the tree form on small terms, the fallback is a synchronous SHA-256 in the package, weighed against its bytes under §4.4. That is decided from the number and recorded in row 140.

### The measurement (step 1, 2026-12-04): the fallback is taken

**Method.** A temporary module beside the tests (`test/hash-cost.probe.ts`, not committed) builds the ten small terms of row 140's probe 5 and row 42's term with all three contracts at depths one to five, and times, per term, in microseconds per call (median of seven batches; 400 calls a batch for a small term, 50 for depths one and two, 5 for three to five): **tree**, today's form, the canonical text of the whole expanded term and one `subtle.digest`; and three per-node forms, each building the node table (every distinct encoding once, children as indices, a path with its `read`) and then hashing every entry with its children replaced by their hashes: **sync**, a SHA-256 written in TypeScript, entry after entry; **await each**, `subtle.digest` awaited entry after entry; **by level**, every entry whose children are done digested together and awaited once (`Promise.all`), so the round trips are the term's depth. **fingerprint** is `Artifact.fingerprint` as it stands, for scale. The three per-node forms gave the same root hash on every term, so the TypeScript SHA-256 agrees with Web Crypto there. Run under Node 24 (Vitest's `unit` project) and in headless Chromium 156 (its `browser` project), on one Windows machine, warm, noisy to 10 to 20 percent; the browser's clock is coarse, so its small numbers are averages of batches.

| term | entries | depth | Node: tree | sync | await each | by level | fingerprint | Chromium: tree | sync | await each | by level | fingerprint |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| literal | 1 | 1 | 69 | 16 | 68 | 61 | 106 | 15 | 8 | 11 | 17 | 61 |
| path | 1 | 1 | 64 | 7 | 62 | 67 | 112 | 10 | 12 | 18 | 15 | 52 |
| arithmetic | 3 | 2 | 74 | 25 | 196 | 123 | 138 | 17 | 35 | 63 | 51 | 92 |
| conjunction | 7 | 3 | 79 | 49 | 414 | 196 | 166 | 33 | 89 | 139 | 150 | 142 |
| null and text | 5 | 4 | 65 | 31 | 360 | 314 | 217 | 26 | 54 | 82 | 104 | 98 |
| conditional | 4 | 3 | 92 | 44 | 313 | 246 | 230 | 22 | 41 | 65 | 65 | 99 |
| match | 4 | 2 | 94 | 54 | 631 | 250 | 388 | 23 | 51 | 73 | 74 | 115 |
| derived call | 2 | 2 | 90 | 21 | 161 | 163 | 164 | 17 | 19 | 41 | 49 | 75 |
| nested derived call | 2 | 2 | 81 | 20 | 162 | 162 | 165 | 20 | 23 | 45 | 38 | 71 |
| fold (any + every) | 8 | 4 | 125 | 99 | 635 | 353 | 291 | 49 | 100 | 155 | 161 | 168 |
| row 42, depth 1 | 46 | 13 | 254 | 478 | 5,465 | 1,811 | 1,465 | 190 | 580 | 798 | 732 | 930 |
| row 42, depth 2 | 81 | 25 | 3,448 | 993 | 8,241 | 2,955 | 15,148 | 1,010 | 848 | 1,018 | 1,290 | 36,110 |
| row 42, depth 3 | 116 | 37 | refused | 1,890 | 9,060 | 4,400 | refused | refused | 1,720 | 2,480 | 1,520 | refused |
| row 42, depth 4 | 151 | 49 | refused | 1,653 | 11,763 | 5,801 | refused | refused | 2,080 | 2,860 | 2,500 | refused |
| row 42, depth 5 | 186 | 61 | refused | 1,961 | 14,103 | 6,890 | refused | refused | 1,720 | 2,460 | 4,100 | refused |

**What it shows.** Under Node a `subtle.digest` costs about 60 microseconds of round trip whatever its size, so awaiting one per node is three to seven times the tree form on the small terms, and hashing a level at a time still 1.6 to 3.8 times. In Chromium a digest is cheap (a few microseconds), but both awaited forms are still 1.5 to 4.2 times the tree form on the small terms. The synchronous SHA-256 is the cheapest per-node form in both: under Node it is below the tree form on every small term (0.1 to 0.8 times, since it pays no round trip); in Chromium it is 0.8 to 2.7 times, and that browser's tree form of a small term is 10 to 50 microseconds against a whole `fingerprint` call of 50 to 170. Past depth two it is the only form that hashes row 42's term at all within a few milliseconds.

**Decided.** The fallback is taken, in the design's step 1 and before any per-node hash is built: MetaKit computes SHA-256 itself, synchronously (`src/hashSha256.ts`, checked against the FIPS 180-4 vectors and against Node's `crypto` at every length to 300 bytes). It costs 1,711 bytes minified, 911 Brotli, in a page that hashes, and removes the asynchronous step from every hash: a node's hash is a plain function of the node, kept beside it, and `Artifact.Hash.digest` stays an `Effect` that no longer waits. Hashing by level, the second remedy above, is not built; it was for round trips there no longer are. This changes the design in one place, this section: the per-node hash is computed with the package's SHA-256, not Web Crypto's. Row 140 should record the line (the register is the coordinator's to edit).

## What changes for a caller

- Every stored hash is invalid: every golden hash, the corpus of `metakit/safe-int-k3@1`, every evidence key. The changelog says so. They are rebuilt once, by rows 103's and 110's procedure, and the only differences read should be hashes: no answer changes.
- `Artifact.fingerprint` returns the same kind of value. A term that was refused for size and is now within the bound gains a hash.
- An artifact written before this change does not decode. `codecVersion` goes up, and the artifact versioning policy (`semantics.md` §3) says what a reader does with an older one.
- Row 139's generic operations (item 40) use the same `calls` entry: an instantiation's signature hash is what tells `larger(Qty)` from `larger(Name)`.

## Left to its own decision

**Evidence kept by subterm** (item 38, part (e)). With a hash per node, a proof could be kept against the subterm it is about, so the proof of a guard shared by ten transitions is found ten times. This note makes it possible and does not build it: it needs a consumer and a measurement of how often a subterm's proof is reused (§4.3).

## Order of the build

1. Measure the browser cost, as above. Stop and report if the fallback is needed.
2. The rule as sentences of `semantics.md` §5, replacing the present ones, each with its test (rule 19).
3. The node hash with its cache, and `encodeExpr` and decode on the table. The tree encoder stays only if the printer needs it.
4. The definition payloads, the new versions of every tag, K36 and K37.
5. The `calls` entry of a plain operation (K38), with item 40's part (c).
6. The golden hashes and the corpus, rebuilt and read.

Steps 3 to 5 are ordinary work for a builder under §8.0 of the plan, one step per brief, with the root `pnpm typecheck` in each commit since exported types change.

## As built (2026-12-05)

Built in one change of format, so every hash moved once. Where the build parts from the note above:

1. **SHA-256 is the package's own and synchronous** (step 1's measurement, above), so a node's hash is a plain function of the node and nothing is hashed a level at a time.
2. **The artifact carries `read` and `calls`.** The note had an encoded artifact hold no Schemas (`read: null`). That makes two tables: an artifact's entries, told apart without their reads, and the hash's, told apart with them, so two paths of one name over two Schemas would be one artifact entry and two hash entries. One table needs the reads in it. So an artifact's path entry holds its interface and a foreign call what it means, an artifact has its expression's fingerprint, and `encodeExpr` fails with `Unhashable` for a path reading a Schema with no interface. A decoder checks the carried facts against its `env` and registry and refuses one that is not its own with `ArtifactClaimError` (item 38 (g), added the same day; a read a `Match` case narrows is checked against the variant the case selects).
3. **A refine rule's artifact holds no interfaces.** A rule reads the value it refines, whose interface is the one that holds the rule; its artifact is written with `read: null` and `calls: null` (`noReads` in `artifactTable.ts`), which also keeps the module graph acyclic.
4. **A core operator's call holds no `calls`**: its meaning is fixed by its id (§3). A foreign primitive with no declared Schemas holds `calls: null`.

The manifest gains `canonical.nodes` (`metakit/manifest@2`), and `semanticDiff` tells "affected" from "changed" by comparing every node's text with each hash masked, since a root's text now holds its children's hashes. A transition bundle carries `input` and `supplied`, the interfaces its executable hash covers (part (f)). `bundle.ts` is split into the format (`bundleSchema.ts`), the slots and writes (`bundleSlots.ts`), encoding (`bundle.ts`) and decoding (`bundleDecode.ts`); the table, its hashes and its checks are `artifactEntry.ts`, `artifactTable.ts` and `artifactCalls.ts`, shared by artifacts, bundles and every definition hash.
