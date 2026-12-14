# Can another language write a program you can run?

You want an editor to send the withdrawal rule in the [account demo](../../examples/metakit/src/demo.ts) to a Rust service. Both sides can add two integers. Now add a check that limits a balance to 9. How would the service know that writing 10 must fail? Could it reserve all the memory it needs before the first withdrawal?

**Proposal for maintainers building MetaKit, the first stage of the project.** Publish the checked definition as data. Send its input types, checks and calculation together. A host (the program running it) must either implement every operation it needs or explain before running why it cannot. A host that promises fixed memory must also show where every result will fit.

Today you can send the calculation if you agree on types separately. Here is the entire calculation for 1 + 2 in the current expression format. The last row calls addition on rows 0 and 1.

**Wire data, sketch, not compiled.** I ran this with `decodeExpr` from `@doeixd/metakit/artifact`, setting `env` to an empty record and `result` to Effect’s `Schema.Int` (an integer check).

```json
{"codecVersion":2,"nodes":[{"_tag":"Lit","value":1},{"_tag":"Lit","value":2},{"_tag":"Call","args":[0,1],"op":{"_tag":"Core","id":"num.add"}}]}
```

I ran the decoder with `Effect.runSync` and evaluated the returned expression’s `node` with `evalNode` and the empty record (`artifact.ts:40–48`, `ops/eval.ts:144–155`). It returned **3**. Re-encoding gave the same canonical bytes (the single spelling used for hashing). Computing the content identifier independently from the three rows gave the same result as the package, `sha256:5917666c4c470ad93f1aec5711ed46d1546a0fea886ea4f8d7d4f6034578d216`.

To check the first row’s hash, take SHA-256 of the UTF-8 text `["metakit/expr@4",{"_tag":"Lit","value":1}]`. Section 1 explains how to combine all three rows.

A Rust writer can reproduce this calculation today. The self-contained version 3 format below still needs a specification, operator catalog and test vectors. It would let a receiver check the inputs and calculation without the author’s TypeScript. Do that once at load time. The interpreter, a compiler and a tool that estimates space can then read the same checked value.

This is a proposal for the coordinator under [§9.1](metakit-PLAN.md#91-how-a-decision-is-made). [Row 248](metakit/decisions/248.md) settles the target and host contract. [Row 208](metakit/decisions/208.md) settles where sizes and layouts belong. Neither requires a WebAssembly compiler.

Source locations below are at [`d7791e28c`](https://github.com/doeixd/foldkit-plus/tree/d7791e28c/packages/metakit/src), relative to `packages/metakit/src/` unless stated. Probe results are local observations at that revision. Proposed names, formats, costs and gates below are unimplemented design choices. Estimates count hand-written lines including tests, excluding generated fixtures.

## 1. What must the producer send?

### Start with what crosses the boundary today

An artifact is a saved expression. A bundle adds a profile (a named version of a language subset), the fields the host must supply, and possibly the instructions for one state change. The public entry exposes both formats at version 2 (`artifactSchema.ts:10`, `bundleSchema.ts:27–34`), and hashes for more definitions than it can transport (`../package.json:55–58`, `artifact.ts:17–83`).

I decoded the opening JSON directly as data. For the internal evaluation probe I imported `evalNode` from `packages/metakit/src/ops/eval.ts`. The codec version (2) describes the file. The domain version (`expr@4`) describes the rules for hashing a node. They can change independently (`artifactSchema.ts:10`, `hash.ts:9–17,26–35`).

### What the receiver supplies

**Version 2 expression above.** Supply an environment of named Effect Schemas (runtime descriptions of types), a result Schema and, for extensions, a registry and permission to call them. Decode checks the table, scope, reads, calls, argument counts and result compatibility (`artifactDecodeOptions.ts:8–41`, `artifactDecode.ts:93–182,290–340,392–439,514–564`).

**Version 2 expression or transition bundle.** A slot gives a path, kind (integer, boolean or text), nullability and possibly text alternatives. A transition describes the input and extra values supplied by the caller. It gives a guard (a condition for running), ordered writes with presence or variant requirements, and records to emit. The reader checks slots, types and fingerprint (a content hash) against its own context (`bundleSchema.ts:14–91`, `bundleDecode.ts:316–323,348–404`, `bundleLoadable.ts:42–71,80–104`).

**A machine’s hash.** Supply the machine itself. Each message selects a transition called an arm. The executable hash covers the message tags paired with transition hashes. The machine’s contract hash also covers each arm’s contract, the state type and the start. Neither bundle alternative carries this machine (`definitionHash.ts:192–225`, `bundleSchema.ts:89–91`).

In the first example, changing the version to 3 produced `ArtifactDecodeError` at phase `version`. Replacing the id with `num.unknown` produced `UnknownOperationError`. Adding a top-level `extra` field passed expression decode. Bundle decode explicitly rejects excess fields (`bundleDecode.ts:366–369`). A published spelling needs a stricter entrance.

### Extend the bundle once

Publish **codec version 3** in `packages/metakit/docs/portable.md`, beside [bundles](../../packages/metakit/docs/bundles.md) and [semantics](../../packages/metakit/docs/semantics.md). Keep one `/artifact` encoder, decoder and definition hash per kind. Support the old slot form only in the version 2 reader with its old meaning. Never reinterpret stored bytes by filling in a missing check.

Require a closed object. Give the `codecVersion` (3), `profile` (exact id including version), `nodes` (the existing expression table) and `operations` (dependencies below). Add `root` (one record below) and `fingerprint` (the root executable digest, or content hash). Use only the omissions listed below.

Schema positions contain the interfaces in §2 inline. Count every occurrence. Derived bodies and machine arms share the table.

### Which root describes your program?

Use `_tag` to select the root kind.

**`Expr`.** Supply `env` as ordered, uniquely named pairs of name and Schema, `result` as Schema, `node` as index. Check the interface during loading. Admit the profile’s result kinds including null where allowed. Refuse stronger result promises the checker cannot establish.

**A predicate rule.** The same `Expr` with boolean or nullable boolean result. Only true passes at a guard or refinement. Preserve false, null and evaluation refusal as distinct observations wherever the reference distinguishes them. No second predicate syntax.

**`Transition`.** Supply `state`, `input`, `supplied` as Schemas, `when` as index, `writes` as ordered records of `target` segments, `way` (`set` or `add`) and `value` index. Give `emits` in order with `tag`, optional `when`, ordered `fields` pairs of name and index. Use an empty struct for no supplied values. Rebuild each place (the field and its enclosing records) and its checks from the types.

**`Machine`.** Supply `state`, `arms` as unique pairs of message tag and transition record sorted by tag, each with identical state interface. Dispatch one tagged message to its arm on the caller’s state. Start with flat, explicit dispatch only. Refuse implicit routing, effects and initialization. A start value or proof obligation needs a contract format before it can be exported.

**An operation reference.** A `Call` inside any root. Put the concrete declaration once in `operations` per distinct foreign reference. To publish a calculation using it, write an `Expr` with arguments read from its environment. No executable source in the file.

This is the executable part. Refuse a request to export a whole contract in this format. Postconditions (`ensures`), claims and start data remain in contract identity. Ask the author to select just the part that runs.

A transition with a place, owner check or write method the reader cannot derive exactly from this record is outside v3. Never flatten such a transition to ordinary assignments.

**Rows the producer writes.** Retain the field names and alternatives of `artifactSchema.ts:112–214`. A literal is a finite JSON value excluding negative zero. A path gives `segments` and `read` (the reached type), plus `bound` for a fold variable, zero for the innermost fold that defines a variable. Recompute the narrowed type at **each use** before trusting shared rows.

A call gives `op` and ordered `args`. An `If` visits `cond`, `then`, `otherwise`. A `Match` visits `on`, each label/index pair in order, then optional `otherwise`. A collection fold (`Rows`) visits its source, optional filter, optional value and ordered assignments. Its operator, if present, also needs a call identity.

The first two v3 profiles exclude folds. A subsequent bounded-list profile can admit list folds without admitting external relations.

Emit children before parents, left to right, sharing the first structurally equal row. Visit dependency bodies in declaration order, then root expressions in the order above. Visit the guard before fields for each emit. Keep a single row even when two roots coincide. Reject a forward, unused, repeated or differently traversed entry.

The existing child walk and validation are in `artifactEntry.ts:14–75,94–133,153–191`. Sharing syntax never licenses sharing evaluation across environments.

**Names stop at the boundary.** TypeScript authors select operation values, typed fields and machine arms (rule 22). The encoder extracts ids. The decoder returns resolved references. An editor can generate handles from the same published catalog.

Specialize a generic factory in the producing language. Only a concrete application crosses, as in [row 237](metakit/decisions/237.md).

- `Core` carries `id` alone. The chosen profile pins the closed catalog, including arity, kinds, null behavior and point of refusal. Never change a core meaning in place.
- `Foreign` carries `id`, positive safe integer `version` and, on the containing call, required `calls` digest. Exclude reserved core prefixes and `@` (`operationDefine.ts:287–306`). Require a unique declaration by the triple, in ascending UTF-16 id, numeric version, digest order. Reject unused declarations and cycles. Resolve dependencies topologically even if declaration order differs.
- Each declaration carries that triple, `args` as ordered name/Schema pairs, `result`, `nulls` and `_tag` (`Primitive` or `Derived`). Use `strict` for null propagation or `own` for explicitly defined null handling. A primitive requires an allowed local implementation with this signature and version.
- A derived declaration adds its `body` index and optional `where` index. Visit `where` before `body`, in the scope of the declared parameters. Initially refuse compositions with hidden intermediate obligations. Verify the definition hash before expansion. Limit expansion separately.
- Today `calls` can be a derived hash, a primitive signature hash or null. The registry can distinguish multiple instantiations (`artifactCalls.ts:110–117,149–165,195–206`, `artifactRegistry.ts:41–51,69–106`). Forbid null here. Unknown name, version or instantiation, disallowed call, ambiguous match and recomputed digest mismatch each fail at the call with the expected reference. No “latest”, dynamic imports or fallback by name.

**Admission order.** Check byte length before parsing and bound nesting during parsing. Require UTF-8 without a byte order mark, one canonical JSON value, unique keys and valid escapes. Reject unknown versions, fields, tags, unsafe counts, duplicate labels and invalid indices. Check aggregate limits before allocating tables.

Resolve types, references, binders, guards, write targets and result kinds under local policy. Recompute all claims and run the selected target’s checks (§3). Only then accept a program.

Publish finite limits per profile for bytes, declarations, type depth, total entries, references, expanded work and strings, including names. Start with the current expression defaults of depth 64, 2,048 nodes including literal values and 65,536 UTF-16 units per string (`artifactLimits.ts:3–17`). Test one below, at and above each limit. Bound diagnostics too.

Validate keys as own data properties and perform lookups in maps. A digest authenticates nobody. An application that accepts a reference resolves it against its own authorized manifest. Never run a client’s uploaded program on a server by virtue of a matching hash.

### What changes the identity?

Keep `Hash.canonical`. Emit no whitespace, sort object keys by UTF-16 code units, retain array order and use ECMAScript JSON string escaping and shortest number spelling. Omit undefined object members on the TypeScript side. No undefined in definition bytes.

Lone surrogates are escaped by the writer, though a text profile may refuse them. Blindly using [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.html#section-3.2.2.2) would reject those strings.

Hash the UTF-8 canonical array of domain tag and payload with SHA-256. Prefix lowercase hex with `sha256:`. For each node replace exactly its child indices by their digests. The last node’s digest identifies the example, using `metakit/expr@4`. Hashing the file would give another answer (`hash.ts:20–55,94–154`, `hashSha256.ts:77–82`, `artifactCanonical.ts:11–20,43–68`).

**Two counterexamples to reusing today’s keys.** Both probes ran against the TypeScript reference.

1. Start `n` at zero with integer maximum 9 or 10, empty input, true guard, one write of 10 to `n` and no emits. Both executable hashes were `sha256:9cc0fa57eccf7faeb260fcffb5fa3b4efbc37f2f7df623cf5409d5afcd325f55`. The first step refused as `Invalid` at `n` from a write. The second returned state with `n` equal to 10.

   Their contracts differed. The executable includes input and supplied interfaces, omitting the state check the step performs (`transitionHash.ts:109–156,172–184`, `transitionStep.ts:211–218,260–278`).
2. Set both integer fields to “x” in structs declared in order `z,a` and `a,z`. The first reported invalid field moved from `z` to `a`. The Schema fingerprint stayed `sha256:07fe4e3e9821b2c1658b9017bd297319df6fbc88e964254fe1084ca117579bc5`. The projection sorts properties before hashing (`schemaInterface.ts:208–230`, `wholeCheck.ts:107–137,177–220,333–341`).

These are different observable answers with equal keys, even without a foreign host. **Fix executable identity before extending its reuse.** Reopen only the omitted inputs in [rows 97](metakit/decisions/097.md), [107](metakit/decisions/107.md) and [140](metakit/decisions/140.md). Retain their distinction between execution and proof and their one hash per definition.

### Which hash domains need to change?

**`schema@3`, `signature@2`.** Preserve effective check and field order wherever it selects a failure. Include the primitive’s null policy with argument and result interfaces. A semantic change to an opaque implementation requires a new version.

**`expr@5`, `operation@3`, `fn@3`.** Bind the core semantics revision to the node domain. Use the revised interfaces and call identities transitively. Check the environment and result constraints separately on every load. Include their full interfaces when caching a validator, even for an unread field.

**`transition@6`, `machine@3`.** Add the ordered state interface and all non-derivable executable checks, including any carried places, to the transition payload. Refuse a hash if those cannot be described. Keep sorted tag/arm hashes for flat machines. Include the shared state and any dispatch data read at run time.

**Dependent contracts and evidence.** Recompute from the new hashes. Bump tags where payloads change. Keep proof-only changes out of executable keys. Never reuse evidence from an older semantics revision.

**Can two expression bundles share a fingerprint?** Yes, when only a constraint outside the evaluated term differs. The fingerprint identifies the executable term. A path’s `read` is part of it. A bound on an unread variable is a condition for using the term.

Loading and validating it requires the complete interface too. A transition actually checks the state, so changing its bound changes the transition’s fingerprint and those of its machines.

**Computing v3 digests.** Use the `metakit/` prefix for every domain. For the proposed flat subset, hash a Schema’s projected record directly. For a primitive hash an object with `args` (types in order), `result` and `nulls`. For a derived operation use `params` (the named pairs), `result`, `nulls`, `where` (zero or one guard digest in an array), `obligations` (empty) and `body` (digest). This follows the existing derived payload structure (`artifactCalls.ts:47–83,110–117`).

For an expression take the selected node digest under the revised domain. For a transition take the record without `_tag`, replacing expression indices with digests and absent emit conditions with null. For a machine hash `state` and `arms` together as an object, replacing transitions with their digests. Verify these against the same payload builders used for local definitions. A journal or cache must never infer executable equivalence from v2 bytes.

The spec must print each domain’s exact input to the hash (its preimage), including absent versus null, beside a fixed expected digest. Keep the profile’s admission limits and transport revision separate from core meaning. Revalidate them on every load.

A name or location is an address (W12 item 55). Moving it can preserve the digest. Changing a bound can preserve the address and invalidate every dependent executable.

**Cost and risk.** About 2,000–3,000 lines for codec, spec and producer tests, another 600–1,000 for identity and migration. Regenerate the golden hashes and shared corpus together under [rows 103](metakit/decisions/103.md) and [110](metakit/decisions/110.md). Pin old readers to old fixtures or give a named version refusal. Never promote an old cache entry.

The risk is a silent split between runtimes during rollout. Reconsider inline types if measured repeated interfaces hit the byte limit. A type table could then compress the transport while hashing the same expanded meaning.

## 2. How does a reader check a type it did not define?

Make the portable subset of the existing **Schema interface** reversible. The interface is the data that describes what a decoded value must satisfy. Today it projects Effect’s `SchemaRepresentation` from the type side, retaining check identities, payloads, groups, domain data and union structure. An unidentified filter fails with its location (`schemaInterface.ts:51–93,121–157,196–245,255–289`).

For example, I projected an integer checked to lie in 0 through 255. The `Number` record’s ordered `checks` contained `effect/schema/isInt` with null payload, then `effect/schema/isBetween` with `minimum` 0 and `maximum` 255. An array of integers of length at most eight projected to `Arrays` with empty `elements`, one integer in `rest`, and `effect/schema/isMaxLength` with `maxLength` 8. Those are enough to reconstruct both checks. There is no separate byte-width declaration to contradict them.

### Publish a closed grammar for each profile

Keep the projected tags. Every record has `_tag` and ordered `checks`, empty if absent in the source. The following is the proposed ceiling for v3. Each profile must enumerate the subset it implements.

**`Null`, `Boolean`, `String`, `Number` and `Literal` (with `literal`).** Rebuild the Effect primitive or exact scalar literal. Require safe integer evidence for numeric values in the integer profile. Specify text exclusions separately. Reject a bare number where the profile needs an integer.

**`Objects`.** Ordered `properties` of unique string `name`, `type`, boolean `isOptional`. Empty `indexSignatures`. Rebuild a struct with optional keys where declared. Reject order that cannot be reproduced, including reordered integer-like keys. Omitted, explicitly undefined and null remain distinct.

**`Arrays`.** Fixed tuple with ordered required `elements` of `type` and `isOptional: false`, empty `rest`, or homogeneous array with empty `elements` and one `rest` type. Check length and every occupied position. Refuse holes.

**`Union`.** Ordered `types`, default Effect union mode only. Start with nullable, distinct scalar literals and records with a required unique literal `_tag`. Check the selected member with its own fields and checks. Refuse ambiguity, open records and projected reads that lose fields.

**A check.** A known `id` with exactly its catalogued `payload` and any required child `schemas` or `domain`, an ordered `group`, or a `rule` expression. Publish the allowed payload Schema and error behavior for each. Preserve order within and between groups.

**Allow by meaning.** Version the catalog with the profile. Start with safe integers, finite endpoints and inclusive/exclusive comparisons, length and safe text checks. Reuse the numeric and text check readers for endpoints and units (`schemaNumericChecks.ts:50–60,81–108`, `schemaChecks.ts:170–209`). Validate payloads and rebuild with the actual Effect constructor.

Only accept trusted constructors on export. A filter can carry a familiar annotation without implementing that function. Require a verifiable origin or decline export. A foreign producer requests the catalog’s meaning by id and cannot supply code.

**Predicates travel as terms.** Today `Expr.refine` passes only true. Its projected rule suppresses both path and call interfaces to avoid a cycle (`exprRefine.ts:22–43`, `schemaInterface.ts:83–91`, `artifactTable.ts:43–49`). A filter can see a different value after parsing than a stored field would expose (`exprRules.ts:66–84`).

Use a local expression table inside `rule`, versioned like the outer table. Bind its sole root variable to the value at this check, with its underlying type and earlier checks. Recompute path reads under that binding, omitting recursive self-claims. Require a boolean or nullable boolean term.

Start with core operations only. Reject a foreign call here until its complete dependencies can be represented without cycles. A refused evaluation fails the filter. Reproduce the reference’s first reason and path.

**What to decline.** Run an export check on the original Schema before projecting. I got equal interfaces for `NumberFromString` and `Number` because the projection takes the decoded side. A promise to parse strings would be lost (`schemaInterface.ts:255–289`).

Refuse transformations, defaults, context-dependent decoding, custom classes, opaque declarations, recursion, symbol keys, unknown checks and unrecognized domain annotations by feature and field. For example, report “state.lines[].price — unsupported transformation NumberFromString”, or the Schema node kind and path if unnamed. A profile can add a named declaration only with payload grammar, executable semantics and tests.

On import, parse as unknown with limits, rebuild bottom up and project again. Reject a non-identical result. A TypeScript caller providing typed Schema witnesses gets their inferred types after matching the entire interfaces. An editor loading unknown bytes gets a checked dynamic value and its validators. Never let a type parameter chosen by the caller certify arbitrary bytes.

**Two laws.** For every admitted Effect Schema, projecting and rebuilding must preserve acceptance, the value seen by a rule, and the first failure’s stage, structured reason and path on every supported call. For every admitted wire type, rebuilding and projecting must reproduce its canonical bytes. Test valid and invalid values against the original whole-value checker, including the order probe.

My struct probe accepted an extra field (`wholeCheck.ts:107–137,177–220`). Specify closed records as a transport restriction. Reject excess data before execution, never silently strip it and claim the reference checker (the oracle) rejected it. Keep type-invalid values within the call grammar available for refusal tests.

JSON Schema remains useful for editor hints. Its [data model](https://json-schema.org/draft/2020-12/json-schema-core#section-4.2.1) treats objects as unordered and imposes no binary64 precision limit. Its [length rule](https://json-schema.org/draft/2020-12/json-schema-validation#section-6.3.1) counts characters. Here a check may count UTF-16 units, and another may evaluate a typed term. Making a JSON Schema validator authoritative would require a second definition of those semantics.

**Cost and risk.** Roughly 1,500–2,500 lines to narrow the projection, implement its inverse and test both directions. Keep broader local hashing where justified. Some locally hashable definitions will fail portable export.

Effect upgrades may change representation details. Hold the published grammar fixed with fixtures and adapt the projection. Widen it when a named use supplies executable semantics and passes both laws.

## 3. How can you tell whether a host will run it?

Ask the same target that will run it. A target is a value containing passes (typed transformations) that produce its own tree, and endings that print or execute that tree. A host supplies the execution service. A profile describes a supported language. Several hosts can implement one profile.

### Declare support and check the actual program

The existing `metakit/safe-int-k3@1` profile lists 27 operators over literals, paths, calls, conditionals and matches. It limits integers to the safe range, uses three-valued logic with null and excludes foreign calls and folds. The profile check sees no Schema (`languageReadiness.ts:10–28,54–95`). Keep that contract intact.

Propose `metakit/checked-k3@1` for v3 with those 27 core operations and the checked records above. Add `metakit/checked-k3-ext@1` for explicit foreign dependencies. Test the same foreign call as a rejection in the first and a success in the second with its implementation installed.

Generate the normative operator catalog from the operator families. Include input and output kinds, arity, evaluation order, null and refusal tables, safe range and examples for every id. A host claiming the complete core implements every core row. Support for extension declarations is reported by exact reference. A partial host publishes its exact subset and can run a particular definition only after checking every requirement.

Generate a bounded, serializable support report from the target’s own rows and runtime contracts (W12 item 9). Give supported codec, batch, profile and catalog revisions, root kinds, node and operator sets, type/check kinds and payload limits, write ways, foreign triples, runtime entries and resource ceilings. Resolve typed references at construction. Host-specific limits can tighten a profile. An advertisement is useful for selection, but the receiving host must repeat the check.

1. Walk the checked definition, including unused branches, nested checks, all arms, outputs and dependencies. Run the actual front passes (the rewrites before translation). Record source locations through expansion. Verify their input assumptions.

   A derived operation may lower via its checked body. A primitive needs the exact implementation or an equivalent target row with its own tested identity.
2. Compare requirements to the report. Then run the real capability (the pipeline translating this kind of definition) because operand combinations, place checks and bounds can still rule out a translation. Record every unsupported part with path, target, pass, requirement, available support and reason in one `LowerUnsupportedError<Id>`. Retain the complete bounded report locally.

   If it exceeds the response limit, return the total count, a prefix and an explicit truncation marker. Unknown evidence gives no permission. No partial program. A value rejected by a step belongs to call execution.
3. Cache only after validation. Use `Artifact.evidenceKey` with the executable digest for compiled output. Use the contract digest for proof. Include row 248’s `Target.identity` (target, front and capability versions, facts read, runtime entry contracts, solver backend), ending version, options, profile, boundary Schemas and used implementation identities.

   Change any relevant input and miss. Missing stable implementation identity means no reuse. Keep an output hash for unchanged bytes. Check authorization and current limits independently on every load.

Today `passes/target.ts:22–46,55–64` lists four capability names and string runtime entries. `artifactEvidence.ts:17–49,57–87` takes a reader, profile, Schema fingerprint, foreign identities and scalar assumptions. Extend that key once for structured inputs in item 54. Keep any shared generic implementation identity separate from each concrete signature the call commits to.

Apply row 248’s `lowerMachine`, runtime contracts, exhaustive operator table with overlap rejection and `Target.row`. Put the lowering beside its operator family in a reader-side module. Keep the value import graph free of readers and import kernel names only through public entries (rules 23, 26 and 27). Item 59 is the language kit. Row 248 assigns this placement to its follow-up.

### Send one batch and compare every answer

Use the Effect Schema and `Host` service in `/pass/laws` from [row 248, point 6](metakit/decisions/248.md) and its [review, choice 5](metakit/probes/w6-step3-design-review.md). Start at batch version 1. Send `version`, `identity` from the selected target, `program` in the agreed format, and `calls` as distinct id/call pairs.

An expression receives its environment. A step receives independent state, input and supplied values. For a machine the input selects the arm by tag. Never thread one call’s state into another.

Check framing, total bytes, call count, unique ids, value encoding, identity and program before any call. A malformed request, incompatible runtime or unsupported program yields one `Unloadable` with reasons and no answers. Once loaded, return exactly one answer per id in any order.

| Answer | Compare with the TypeScript reference |
| --- | --- |
| `Value` | Expression result, including null. |
| `Stepped` | Complete next state, ordered emitted records and ordered observed changes. No write for a no-op. |
| `Refused` | First reason, stage, location and origin where present. No partial state or notices. |
| `Crashed` | Fail the law even if the reference refused. A timeout or broken response also fails. |

**An implementation gap in the accepted contract.** The review assumes the artifact value codec already handles exceptional numbers. Definition literals explicitly reject negative zero and non-finite numbers (`artifactWire.ts:87–116`). The observed-write encoder and decoder already escape undefined, non-finite values, negative zero and records resembling their markers (`transitionObservePrepare.ts:37–106`, `loweredObservedTable.ts:91–146,362–411`).

Factor those value rules into a small shared module exposed through the artifact entry. Keep definition literals strict. Use the shared encoding for calls and answers, preserving absent keys separately from present undefined. Escape user records even when they resemble an escape.

Require canonical round trips and reject malformed markers. Restrict containers by profile. Do not infer a set from an array or an Effect value from a user’s tag.

**Hold the host to the interpreter.** Compare with `evalNode` and `evaluateStep` plus the observation hook (`ops/eval.ts:138–169`, `transitionRun.ts:36–62`). Keep the order input, supplied, state, guard, write values, emit values, writes, written-state check. Compute right-hand sides against the pre-state. Retain the first refusal. Publish changes only on success (`writeStepOrder.ts:19–40`, `transitionStep.ts:148–157,211–278`).

Share the comparator and counterexample reporting of `Law.runs` with the effectful `Law.hosted`. Match by id, fail on missing, extra or repeated ids and reject mixed whole-batch and per-call outcomes. Replay a failing id alone and permuted. Check that rejected loads executed zero calls.

A host declining an advertised case fails. Count expected declines separately and bound them, since the current synchronous law can finish with zero checked cases (`passes/laws.ts:68–98,135–193`).

Start in process with JavaScript’s tree executor. Also compare loaded printed output with that tree using `Law.prints` (`compileJs.ts:148–166,343–360`, `compileLower.ts:356–410,469–518`). Next run the same batches through [Reffect, the Rust adapter](598-612-metakit-reffect-adapter-PLAN.md). Keep the first adapter milestone on its agreed profile. A host can decline v3 until it passes its own corpus.

**Cost and risk.** Roughly 1,200–2,000 lines for reports, shared value handling and host tests beyond the target refactor, excluding Rust. This moves observation helpers and changes persisted output keys. Report drift is the main risk. Generate the support matrix from executing real lowerings and mutate it to overclaim support. Revisit independent calls only for a genuinely stateful host, using the separately designed history format (item 63).

## 4. When can the host reserve all memory up front?

A Schema bounds admitted values. The calculation determines how much space is needed **between** them. A host can promise allocation-free execution only after checking both. This section specifies the test for such a claim under [row 208 C–E](metakit/decisions/208.md). It schedules no general cost analysis or new target.

### Derive the facts once

An author uses ordinary Effect checks. A producer writes the check ids and payloads in §2. Each id and operand kind determine the unit. The artifact already has a place for them in each interface. Recompute the bounds from that data after validation.

Treat a producer’s proposed byte counts as untrusted hints, never as proof. Do not add a size brand to the TypeScript type.

Read the versioned `shapeOfSchema` fact, a reusable answer about a type (`passes/shape.ts:412–430`). It records numeric endpoints, whether all numbers are finite and safe integers, lengths by unit and possible values. A finite enumeration may overestimate and is capped at 64. `OverCap` and `NotFinite` are different, and neither gives a capacity (`passes/shapeSchema.ts:29–73,172–190,226–292`).

Intersect supported checks, take the enclosing bounds over union members, preserve open endpoints and account separately for null and presence. An unknown filter can only retain an independently proved bound. Never deduce finiteness from an upper comparison alone.

Reject contradictory or overflowing size calculations in the fixed-layout pass. A definition constructor requiring a bound must fail there if it cannot establish one. A portable program without such a requirement can still run on an ordinary host.

### How much space does one value need?

**Finite safe integer in a closed interval.** Offset by the minimum and use enough bits for all values. Keep a separate sign flag where negative zero is observable. My `Schema.Int` probe admitted negative zero. Widen before computing, check the safe range and narrow only after checking the destination.

**Text of at most N UTF-16 units or M Unicode code points.** With valid scalar text, reserve a length and at most 3N or 4M UTF-8 bytes respectively. If both apply use the smaller limit. Reject malformed text in this profile. Keep the unit of every operation. A single supplementary character takes two UTF-16 units (`schemaChecks.ts:146,201–209`).

**Closed record, tuple, nullable or tagged alternative.** Align each field, include optional presence and null bits, reserve the largest variant plus a discriminant and round up for alignment. Distinguish missing from present null.

**List with at most N positions and bounded elements.** Store length and N aligned element slots. Check products and sums before allocating, including nesting. A length bound on a list of unbounded strings is insufficient.

**Worked layout.** Consider a record with two required fields, a boolean and a list of at most eight integers in 0–255. One byte-aligned host uses byte 0 for the boolean, byte 1 for length, byte 2 as eight sign bits for zero and bytes 3–10 for magnitudes. Total **11 bytes**.

Validate length before indexing. A set sign bit requires a zero magnitude. Require zeroes in unused slots and bits. Refuse bad tags and truncation before giving a buffer to the kernel. The format stays private to this target.

With disjoint read and candidate buffers that is 22 bytes for these two records alone. Adding one to 255 gives 256, a valid intermediate integer. A byte store would wrap it. Hold a wider candidate until the reference would check the written state.

Preserve earlier evaluation failures and later writes that might replace the value. Refuse at the correct stage if the final value is invalid. A host unable to bound this scratch space must decline this program before calling it.

### Where syntax stops

For a profile that **requires** bounded work, derive a conservative maximum over the actual lowered tree. Count every live temporary, validation copy, stack frame, emitted record, observed change, failure record and output. Count loops by maximum iterations times body cost including nested folds. Sum sequential work and take the larger exclusive branch.

Reserve both sides if the implementation evaluates both. Charge shared rows per evaluation unless reuse is proved. Bound concatenation by the sum of lengths. Include scans, equality and all custom helpers. An opaque callback without a checked bound disqualifies the claim.

Give the host a checked arena size per concurrent call and a work ceiling in specified units, such as element visits. The default measured interval starts after transport decoding, covers validation including invalid calls, packing, execution and unpacking, and ends before transport serialization. Measure decoding and serialization separately. A kernel-only result must say it excludes validation.

Validate the outer call domain including its own caps before copying into fixed slots. A syntactically valid out-of-range input still owes the reference’s refusal. Keep it on a bounded validation path before packing. A fixed-width slot cannot silently restrict test inputs. An operation count gives no wall-clock guarantee.

Most of this is arithmetic on the tree. Proving that a guard implies a smaller bound, that two lengths vary together or that every accepted write fits may need a solver. Use a proved implication only under the exact Schema, assumptions and solver identity it used. Replay a counterexample.

On unknown or timeout retain the wider bound and dynamic checks, or refuse the fixed profile if the budget needs the tighter one. Never omit an oracle check on the strength of a sample.

### How do the readers use a bound?

**TypeScript reference.** Retain the whole checks and their order. A layout cannot change the language’s ±(2⁵³−1) arithmetic, refusal, null behavior or observation order.

**Prover.** The Z3 translation declares variables and applies bounds. Its list expansion currently stops at 64 positions (`prove/lower.ts:34–38,59–67`, `prove/shape.ts:78–107,154`). A length of 65 can still have a fixed layout. A solver limit proves nothing about admissible values.

**SQL.** Operand checks, foreign argument checks, PostgreSQL array type selection and numeric finiteness already use type knowledge (`sqlLowering.ts:86–100,275–290,501–505`, `sqlStatements.ts:679–692`). Choose a column only if its range and checks preserve all values and distinctions. For 0–255 a wider integer with both bounds can work if signed zero is unobservable. Keep arithmetic wide, guard overflow and test the real dialect. Refuse incompatible text units or null behavior.

**Evidence for a layout.** Keep it a private fact of that target until a second reader needs the same representation. Use `Law.sound` for containment and unpack-after-pack on generated admitted values. Test the reverse on canonical buffers. Check offsets, overlap, alignment, endianness for multi-byte fields, invalid lengths, padding and buffer boundaries.

Use `Law.runs` and `Law.hosted` on boundary steps with an allocator that fails after warm-up and instrument peak scratch use and visits. Include refusals and helpers. Report exactly which interval was measured.

**Cost and risk.** Estimate 300–600 lines for shared bound vectors now. If triggered, estimate 1,000–2,000 more per first private layout and its laws. This moves no public types. A changed layout invalidates that target’s output.

Premature narrowing and missed temporaries are the principal risks. Reject a shared binary format until sharing saves measured work.

Keep WebAssembly beside Nix and Alchemy on W6’s back burner. Once the Reffect host exists, the first experiment is the same Rust host built for `wasm32`. Replay identical batches and record bytes, cold instantiation, warm call time and end-to-end time including encoding against lowered JavaScript. Consider direct lowering only on row 208’s triggers, including a measured end-to-end win or a named workload the existing hosts cannot serve. This experiment is outside W6’s exit.

## 5. What lands first and how do we know it works?

Everything through conformance belongs to **stage 1, MetaKit**. Keep the current [order](metakit-PLAN.md#7-order). Correct unsound identities in the existing work first. Finish the original W1, W2 and W4 gate before new public surface. The follow-up below does not block its own prerequisites.

W numbers name [workstreams](metakit-PLAN.md#the-workstreams). [W4](metakit/workstreams/W4.md) labels its transport steps A and its identity steps C. [W6](metakit/workstreams/W6.md) owns targets. [W12](metakit/workstreams/W12.md) numbers the cross-cutting tasks. C8 and A7 are proposed additions.

**W4 C4/C7 with W12 items 38 and 66.** Add both counterexamples to the generator before fixing the keys. Cover carried checks and primitive null policy. Mutations removing the state or sorting the checks must fail. Change a postcondition alone and show only proof reuse stops. Update domain fixtures and migration procedure.

**W4 C8 after the gate, with W12 item 28’s check catalog.** Publish the reversible subset. Test both laws in §2 by generated comparisons and canonical fixtures. Remove one bound, reverse field order, swap length units and forge a check identity. Each must fail. This lets a producer state types.

**W4 A7, the producer specification.** Use C8 for types, W3 B5 for operator ids and node kinds, item 38 for the canonical table and item 40 for concrete generic calls. Publish v3 with both profiles. Finish item 66 before new outcomes or host work.

Use item 63 for histories, never infer a history from a batch. Wait for items 55/56 before keyed fixtures and 62 before related folds. Admit neither in the first profile.

**W6 step 3 before step 2, W12 items 9, 59 and 54.** After the item 66 source rewrite, finish row 248’s reviews and target changes. Demonstrate reports against actual lowerings and cache misses against every identity input. Run the JavaScript host before Reffect. Keep the original B4 findings and exit. Add the new producer replay once A7 is stable.

**Compile-passes C, W10 resources and the first requesting target.** Use the bound vectors now for checker agreement. When a profile requires fixed resources, gate just that profile on the layout and allocation tests in §4. No portable layout API or unconditional cost pass.

**The spec is a test input.** Use the same fixture records to render the spec’s tables, decode every positive example, reject each marked negative at its stated phase and recompute each canonical byte string and digest. Link every normative sentence to a test under rule 19. Publish the registry, exact grammar, per-domain preimages, refusal precedence, limits, value escapes and compatibility table there. Keep semantics and bundles authoritative for the existing versions. Install a check for drift in CI.

Have an **independent Rust producer in the adapter repository** construct the addition example, a checked guard, both bounded writes, a two-arm machine and a concrete custom reference from native data. No TypeScript-generated node table, writer or precomputed digest as input. Compare its bytes and hashes with the TypeScript writer, decode both ways and run identical calls. Mutate child order, version, scope, signature, dependency body, limit and bound.

Pin fixtures and both revisions following [item 38(c)](metakit/workstreams/W12/item-38.md) and row 103’s regeneration procedure. Require a completed run on each side. Budget 500–900 lines for the independent producer and harness. Keep publication and cross-repository changes with their owners.

For every reader, draw all applicable [row 78](metakit/decisions/078.md) shapes with nonzero counts, including pairs, unread values, reserved names, NUL, null, negative zero, non-finite numbers, range ends and invalid nested values. Exercise excluded cases at admission. Compare successes, refusals, witnesses and whole next states to the reference. Set decline ceilings, kill mutations and record inventory links. A skipped case or all-declined run gives no evidence of agreement.

Follow §4.3 and §9.1 for each piece. Record the composition table, alternatives, page bytes with and without the feature, type instantiation deltas against the 10% rule, and inference and negative type tests. Require Jev for published changes, changelog and skill updates, design and boundary reviews, and a cold read of the spec.

Under rule 20 use another model family for one answering reader per run. Save probes before execution and log results as they arrive. An interrupted review or CI run leaves that gate open.

**Later stages.** Stage 2’s successor can consume these identities for W7 resume and incremental maintenance after the stage 1 gates. Stage 3’s rebuilt Foldkit Plus can reuse them for Entity column choices and authorized Remote or Sync replay after the successor’s gates. Keep those applications’ policies, cache scope, migration and public APIs in their own stages. An unchanged program alone gives no evidence that data, permissions or dependencies are still current.

## Proposed decision rows

These are unnumbered proposals. The coordinator records each open question, checks the evidence and decides before implementation.

### Program

**Question.** What must a foreign producer write for an executable definition to load without TypeScript fixtures?

**Arises in.** W4 A3/A7 and W6 step 2. Blocks publishing the producer contract.

**Decision.** Extend the canonical bundle to v3 with typed roots, concrete dependencies and one verified table. Publish the tested spec and independent Rust writer in §1 and §5.

**Rejected.** Shipping closures cannot cross hosts. Printing an internal syntax tree leaves types and reference resolution implicit. A universal definition protocol would prescribe unrelated languages’ syntax.

**Breaks.** A v2 reader must decline v3. Migrate fixtures jointly. Estimate 2,500–3,900 lines including the producer.

**What would change it.** Repetition exceeding the byte budget justifies type references. A real need to load contracts warrants a separately versioned contract projection.

**Owed.** Format and boundary reviews, spec tests, producer replay and a paired migration record.

### Identity

**Question.** Which checks must affect executable content identity?

**Arises in.** W4 C4/C7, W12 items 38, 54 and 66. The two probes in §1 block safe reuse.

**Decision.** Commit to every observable execution check and its order. Version the domains in §1. Retain the contract extension and row 248’s separate target identity.

**Rejected.** Keying on the whole contract invalidates outputs on proof edits. A host-only salt leaves equal executable hashes for different results.

**Breaks.** Rebuild affected manifests, corpus hashes and kept output keys. About 600–1,000 lines.

**What would change it.** A reference with provably order-independent diagnostics could sort those fields again.

**Owed.** Independent review of the revised preimages and carried checks, mutation results and a cold-cache migration test.

### Types

**Question.** When can a Schema interface stand in for the original Effect Schema?

**Arises in.** W4 C2/C8 and W12 item 28. Blocks checking v3 types.

**Decision.** Admit the closed reversible projection in §2 with versioned checks, locally bound predicate terms and two round-trip laws.

**Rejected.** Trusting an annotation can substitute an unrelated filter. JSON Schema alone lacks the required observations.

**Breaks.** Hashable local types outside the subset fail export by name. About 1,500–2,500 lines.

**What would change it.** Widen for a required type with a reproducible validator, portable value representation and both laws.

**Owed.** Types and decoder reviews, origin checks, generated differential tests and Effect upgrade fixtures.

### Host admission

**Question.** How does a host establish support before any call and preserve the values used to test it?

**Arises in.** W6 steps 3 and 2, W12 items 9, 54 and 59. Implements row 248 points 4–6.

**Decision.** Derive a support report from actual target rows and verify by lowering. Share the observed-value encoding through the artifact entry. Apply the accepted batch law in §3.

**Rejected.** An operator list alone misses type and resource limits. Ordinary JSON turns exceptional values into different inputs.

**Breaks.** Move the escape helpers and extend the evidence key. About 1,200–2,000 lines beyond row 248’s refactor.

**What would change it.** A host requiring ordered dependent calls would need item 63’s history contract.

**Owed.** Row 248’s row-context and batch reviews, security review, matrix, adversarial framing tests and independent host comparisons.

### Fixed resources

**Question.** What evidence permits a host to promise fixed memory and bounded work?

**Arises in.** Compile-passes C, W10 and a requesting target under row 208. Blocks only that claim.

**Decision.** Derive value bounds from Schema checks. Require the target to account for intermediates, implementation and call limits, then pass §4’s laws and instrumented runs.

**Rejected.** A type brand cannot bound temporary values. A mandatory layout would impose one host’s representation everywhere.

**Breaks.** No public change. About 300–600 lines of vectors and conditionally 1,000–2,000 for a private layout.

**What would change it.** Share a fact once two targets need that layout. Apply row 208’s existing triggers for further work.

**Owed.** Boundary and arithmetic probes, allocator and work measurements for any claimant. No WebAssembly work is scheduled.

## Proposed plan edits

Apply only after the corresponding decisions. Paths below are relative to `docs/design/`.

1. **`metakit-PLAN.md` §7**, after the item 66 bullet, insert the following bullet.

   > - **[Portable programs](./metakit-portable-DESIGN.md).** Correct W4 C4/C7 executable identity with items 38 and 66 before wider reuse. After the existing W1, W2 and W4 gate, do W4 C8 then A7. Keep item 66 before new recorded outcomes and W6’s host. W6 step 3 precedes step 2. No later-stage surface or new WebAssembly gate.

2. **`metakit/workstreams/W4.md`**, immediately before “Later consumers”, insert the following.

   > **Executable identity correction (C4/C7).** Require distinct fingerprints for both pairs in the portable design (§1). Cover primitive null behavior and carried checks. Version affected domains and exchange fixtures under rows 103 and 110 before reusing output.
   >
   > **Follow-up after the original gate.** C8 after C2 and item 28 makes the admitted Schema interface reversible. Finish when both projection laws and named refusals pass.
   >
   > After C8, W3 B5, items 38 and 66, and item 40’s concrete references, start A7. Publish version 3 in `packages/metakit/docs/portable.md`. Finish when the spec, golden preimages, negative cases and independent adapter producer agree in both repositories. Keep the original Phase A exit unchanged.

3. **`metakit/workstreams/W6.md`**, replace the dated 2026-12-13 sentence under step 3.

   > Row 248 settles the target contract (`packages/metakit/docs/targets.md`). Complete its outstanding reviews and corrections after item 66’s source work. In step 2 run the JavaScript host first, then Reffect against identical independent calls. Share the artifact value encoding with observed writes.
   >
   > Require the support matrix and hosted comparison in the portable design (§3) for each advertised profile. Replay A7 when ready. Keep B4 and the back-burner conditions unchanged.

4. **`metakit/workstreams/W12/item-09.md`**, before “Reviewed”, insert the following.

   > Generate support reports from the target’s actual rows, runtime contracts and limits. Test each advertised profile against the real capability before execution. Count refusals, fail an overclaim and check definition-wide diagnostics and provenance.

5. **`metakit/workstreams/W12/item-54.md`**, after part (a), insert the following.

   > Use row 248’s `Target.identity` in `Artifact.evidenceKey`. Include the ending, options, boundary interfaces, profile, relevant resource assumptions and foreign implementation identities. Vary each in a miss test. Hold proof-only changes apart from executable changes. An unidentified dependency prevents reuse.

6. **`metakit/workstreams/W12/item-59.md`**, before “Background”, insert the following.

   > **Follow-up to row 248 point 4.** After the row-context review, colocate reader rows with operator families. Assemble built-in and extension rows by typed reference. Test completeness, overlap refusal, support-report agreement and the value-side import boundary.

7. **`metakit/workstreams/W10.md`**, after its opening plan reference, insert the following.

   > **Resources (row 208).** Use the portable design’s bound vectors (§4) to compare checks, prover and SQL. When a profile requires fixed resources, require that target’s own layout round trip, hosted agreement, peak storage and work limits, and allocation measurements over its stated execution interval. No general planner or new target is ordered.
