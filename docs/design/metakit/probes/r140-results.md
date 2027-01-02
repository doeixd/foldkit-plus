# Row 140 probe results

Commands (each from `packages/metakit`; the package source imported by relative path `../src/...`, because `.r140` is outside the test setup; `canonical` is the package's own, `src/hash.ts:138`, also public as `Artifact.Hash.canonical`):

    npx tsx .r140/p1.ts > .r140/out-p1.txt   # exit 0
    npx tsx .r140/p2.ts > .r140/out-p2.txt   # exit 0
    npx tsx .r140/p4.ts > .r140/out-p4.txt   # exit 0
    npx tsx .r140/p5.ts > .r140/out-p5.txt   # exit 0

Full outputs: `out-p1.txt`, `out-p2.txt`, `out-p4.txt`, `out-p5.txt`. Sources: `common.ts`, `p1.ts`, `p2.ts`, `p4.ts`, `p5.ts`. Timings are one machine, warm, noisy to about 10 to 20 percent.

## Probe 1 (tree counts; today's encode and fingerprint)

`f` = `Fn.params({x: Bounded}).returns(Bounded).body(x+1)` ("returns"), or with `.where(x<999000)` and `.ensures(result>x)` ("full"). Term = `f({x: f({x: ... a})})`, `a` a single path.

| form | depth | tree nodes | distinct objects | encode / fingerprint today |
|---|---|---|---|---|
| returns | 1 | 63 | 51 | ok (4 ms / 9 ms) |
| returns | 2 | 497 | 96 | ok (12 / 9 ms) |
| returns | 3 | 3,535 | 141 | REFUSED `ArtifactLimitError {kind:'nodes', limit:2048, actual:2049}` (24 / 23 ms) |
| returns | 4 | 24,801 | 186 | same refusal (16 / 73 ms) |
| returns | 5 | 173,663 | 231 | same refusal (14 / 400 ms) |
| full | 1 | 83 | 66 | ok (1 / 2 ms) |
| full | 2 | 903 | 125 | ok (8 / 17 ms) |
| full | 3 | 9,103 | 184 | refused, same (15 / 33 ms) |
| full | 4 | 91,103 | 243 | refused (14 / 206 ms) |
| full | 5 | 911,103 | 302 | refused (13 / 2,006 ms) |

The codec also counts each `Lit` twice (`copyLiteral` calls `budget.node`, `artifactWire.ts:66`); the output prints that extra count. Depth 2 passes only because 497 + 208 and 903 + 374 are under 2,048.

## Probe 2 (per-node hash, prototype over live nodes)

Choice: over live `Node`s, not the encoded artifact. The encoder builds fresh objects per visit, so the encoded tree has no sharing left to exploit; the nodes do. hash(node) = SHA-256 of `canonical` of the node's portable encoding (`artifactEncode.ts` shape, `_tag` = kind) with each child replaced by its hash string `sha256:<64 hex>`; a Path also carries `read` (its Schema interface, as a bundle's Path entry does, `bundle.ts:527`). This is `[kind, own, child hashes]` in a flatter framing; no domain tag. Memo key: node object plus the distances of its free binders (empty for a closed node). My tree encoder was checked equal to the package's `encodeExpr` canonical node at depths 1 and 2 (both forms), and its DP byte count equals the real byte count wherever both ran. SHA via `node:crypto` (sync), not the package's async Web Crypto. Tree form includes `read` per Path occurrence too, so the two are comparable. Tree form is one digest. Time is median of 5 (node) or one run (tree).

| form | d | tree nodes | tree bytes hashed | tree ms | node digests (distinct hashes) | node bytes hashed | node ms |
|---|---|---|---|---|---|---|---|
| returns | 1 | 63 | 3,709 | 0.4 | 51 (35) | 6,417 | 0.7 |
| returns | 2 | 497 | 28,363 | 3.9 | 96 (62) | 12,515 | 0.8 |
| returns | 3 | 3,535 | 200,941 | 17.3 | 141 (89) | 18,613 | 1.3 |
| returns | 4 | 24,801 | 1,408,987 | 102 | 186 (116) | 24,711 | 1.4 |
| returns | 5 | 173,663 | 9,865,309 (DP, not written) | not run | 231 (143) | 30,809 | 1.7 |
| full | 1 | 83 | 4,987 | 0.3 | 66 (46) | 8,362 | 0.5 |
| full | 2 | 903 | 52,987 | 2.9 | 125 (81) | 16,376 | 1.0 |
| full | 3 | 9,103 | 532,987 | 34.8 | 184 (116) | 24,390 | 1.3 |
| full | 4 | 91,103 | 5,332,987 | 395 | 243 (151) | 32,404 | 1.8 |
| full | 5 | 911,103 | 53,332,987 (DP, not written) | not run | 302 (186) | 40,418 | 2.3 |

"Distinct hashes" is smaller than distinct objects: equal subterms built as separate objects (two `Num.add(x,1)`) have one hash.

## Probe 3 (determinism)

Depths 1 to 4, both forms of `f`: an independent second build (new `Fn`, new nodes; the only shared object is the module-level start path) gives the same root hash; a deep-copied tree with no shared object and fresh binders (up to 91,103 objects, 91,103 digests, 151 distinct hashes) gives the same root hash. All 8 rows: `hash equal=true`. Roots e.g. `returns d=3` `sha256:2bf00cd2c3cf...`.

## Probe 4 (binders; exact encodings)

Encoded by the package's `encodeExpr` then `canonicalizeNode` then `canonical` (full text in `out-p4.txt`). Schema: `items: Array<{q: Int, tags: Array<{z: Int}>}>`, `xs: Array<{z: Int}>`.

(1) A closed fold (`Arr.every(xs, t => t.z > 0)`) at top level, and the same object inside an outer fold's body: identical encoding of the fold, `{"_tag":"Rows","fold":"every","over":{"_tag":"List","list":{"_tag":"Path","segments":["xs"]}},"set":[],"where":{"_tag":"Call","args":[{"_tag":"Path","bound":0,"segments":["z"]},{"_tag":"Lit","value":0}],"op":{"_tag":"Core","id":"ord.gt"}}}`. Its per-node hash (`sha256:4dbe46327f3c...`) is found in the outer term's table. Position-independent.

(3) Two separately built folds with equal bodies: equal hash; the read is `"bound":0,"segments":["q"]` in both.

(2) ONE object `p = x.q > 0`, built in an outer fold `any(items, x => ...)` body, used directly in that body and again inside an inner fold `every(x.tags, t => p or t.z > 0)`. The same object encodes two ways:
- directly: `{"_tag":"Call","args":[{"_tag":"Path","bound":0,"segments":["q"]},{"_tag":"Lit","value":0}],"op":{"_tag":"Core","id":"ord.gt"}}`
- inside the inner fold: `{"_tag":"Call","args":[{"_tag":"Path","bound":1,"segments":["q"]},{"_tag":"Lit","value":0}],"op":{"_tag":"Core","id":"ord.gt"}}`

Per-node: the Path entry has two hashes (`c441bbc204a7...` bound 0, `87b9f87e02fc...` bound 1) and the Call entry two (`23f61c4e1dc2...`, `af3ac25d460f...`). Two hashes for one object, two occurrences in the walk.

(5) The open inner fold `i = every(x.tags, t => t.z > 0)` (source reads the outer element): directly in the outer body its source is `{"_tag":"Path","bound":0,"segments":["tags"]}` (hash `1c045508e012...`); the same object under one extra fold: `{"_tag":"Path","bound":1,"segments":["tags"]}` (hash `d76e656ba62f...`). Different.

(4) Reusing a first fold's body object in a second fold (different binder): builds, then `encodeExpr` REFUSES with `UnsupportedNodeError {nodeTag:'Path', detail:'path "q" reads the element of a fold it is not inside'}`. Same for the inner fold built under another outer fold's binder.

Reading: a closed subterm (every bound read points at a fold inside the subterm) has one form wherever it sits. An open subterm (a read reaching a fold outside it) encodes by distance, so one node object has a hash per enclosing-fold depth. My prototype memoises on (node, free-binder distances), which makes it deterministic and keeps equal-by-position nodes shared, but "a node's hash" is then a function of position for open nodes. Any node table keyed by hash alone would hold the open form once per distance.

## Probe 5 (ten small terms; microseconds per hash, warm, median of 9 batches of 2,000)

Terms: the expression goldens of `test/fixtures/golden.ts` (literal, path, arithmetic, conjunction, null and text, conditional, match, derived call, nested derived call) plus one fold pair. Tree and node columns are my two forms on the same encoder (sync SHA-256). The package column is `Artifact.fingerprint` (async, Web Crypto, with reads and calls and Effect overhead), for scale. A foreign call's own fields in my prototypes omit the callee's definition hash in both forms.

| term | nodes tree/distinct | tree us (bytes) | node us (digests, bytes) | node / tree | package fingerprint us |
|---|---|---|---|---|---|
| literal | 1/1 | 5.0 (25) | 7.6 (1, 25) | 1.51 | 132 |
| path | 1/1 | 6.9 (124) | 7.6 (1, 124) | 1.10 | 111 |
| arithmetic | 3/3 | 14.8 (310) | 21.7 (3, 456) | 1.47 | 147 |
| conjunction | 7/7 | 30.7 (650) | 51.7 (7, 1088) | 1.68 | 207 |
| null and text | 5/5 | 19.2 (362) | 37.1 (5, 654) | 1.93 | 173 |
| conditional | 6/5 | 23.0 (399) | 35.4 (5, 640) | 1.54 | 177 |
| match | 4/4 | 18.6 (389) | 29.9 (4, 608) | 1.60 | 162 |
| derived call | 2/2 | 9.9 (199) | 15.2 (2, 272) | 1.54 | 132 |
| nested derived call | 2/2 | 9.9 (201) | 15.3 (2, 274) | 1.54 | 131 |
| fold (any + every) | 9/8 | 47.3 (1235) | 63.9 (8, 1461) | 1.35 | 251 |

The per-node form is 1.1 to 1.9 times slower than the tree form on terms of 1 to 9 nodes (a digest per node, 71-character child hashes in each parent), 5 to 30 microseconds absolute, against the package's own 110 to 250 microseconds per fingerprint. A second run gave the same ratios (1.4 to 1.9).

## Probe 6 (where a path's Schema interface enters the hash; row 97)

Per `Path` node occurrence in the expanded tree, not per definition and not per distinct path or object:
- `artifactCanonical.ts:126-157` `leavesInTextOrder` pushes every Path it reaches, with no visited set; a shared subterm is pushed at each use.
- `artifactCanonical.ts:187-210` `referencesFrom` maps `interfaceOfRead` over that list (line 199-201): `reads` has one entry per occurrence. `exprPayload` (217-225) is `{artifact, ...references}`.
- A function or operation: `callPayload` (242-266) runs `exprPayload` for each `where` clause, each obligation's `when` and `expr`, and the body, so reads repeat per clause; plus one interface per parameter (244-246) and the result (247-250).
- A transition: `transitionHash.ts:114` `referencesOf` over its parts; a machine adds one state interface (`definitionHash.ts:224`).
- A bundle already keeps one `read` per table Path entry (`bundle.ts:527-530`, tableOf 488-516), i.e. per distinct entry.
- The interface itself is cached per AST (`schemaInterface.ts:246-267`).

## Things that contradict or sharpen the row's text

- Row 42's counts do not reproduce on the current tree: three deep is 3,535 (returns only) and 9,103 (full) tree nodes against 13,035 and 24,899; distinct objects are 141 and 184 against 225 and 268; depth 5 is 173,663 and 911,103 against 1,578,291 and 4,881,779. `test/node-sharing.test.ts` header ("about 300 node objects and over a million nodes") agrees with mine (302; 911,103). Conclusion for the row is unchanged (three deep is refused either way).
- A refused fingerprint still pays the full tree walk. `referencesFrom` walks the tree eagerly when called, before its Effect runs (`artifactCanonical.ts:196-197`, called while building the `Effect.all` at 222-225), so the 2,048 refusal at depth 5 "full" costs 2.0 s (13 ms for `encodeExpr` alone), 400 ms for "returns". The tree form is exponential in time before it refuses.
- Per-node bytes hashed exceed the tree's on the tiniest terms (depth 1: 6,417 against 3,709) because each child is a 71-character hash; the per-node form wins from depth 2.
- Not run: tree form timings at depth 5 (10 to 53 MB strings; byte counts are by DP, exact where checked); the foreign call's callee hash and `calls` in the per-node own fields (the prototype omits it in both forms); transitions and bundles' hashes; decode or recompute from a table.
