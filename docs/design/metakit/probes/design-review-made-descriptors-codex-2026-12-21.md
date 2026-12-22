# Design review: MetaKit made descriptors (row 305), second round

**Subject:** the second version of `docs/design/metakit-made-descriptors-DESIGN.md`, and `docs/design/metakit/decisions/305.md`
**Reviewer:** Codex (gpt-6.3-astra, low reasoning effort)
**Not reviewed:** safety. The reviewer declined to look for ways past the checks or for functions that run unchecked. Another reviewer has that question.
**Edited:** headings and lists are marked up; the words are the reviewer's. The checks of each finding against the code are in [the note](../../metakit-made-descriptors-DESIGN.md).
**Date:** 2026-12-21

## Verdict

**revise**

The place/term split and immutable implementation tables are worth keeping. The proposed join changes an existing read, the wire contract omits an independent claim, and the prototype loses absence below a missing parent. These are ordinary application cases. Neither hostile page code nor specially constructed decoded data is required.

## Scope and evidence

I reviewed functional correctness and compatibility. I did not perform the requested search for execution or check bypasses, including the registered-symbol audit. Open question 1 remains unassessed for both attacker classes. This is not safety approval.

I read the working design and the specified childOf prototype, and inspected committed source with git show and git grep at 1f5c1d753. Paths below are relative to packages/metakit/src unless qualified. Evidence is static control flow. I ran no probes, builds, tests or typechecks. The proposed implementation does not yet exist.

## 1. A new declared path can fail to decode in its own environment

Sections 5 and 6 require record keys to be declared and portable. artifactKinds.ts:50–61 looks only in propertySignatures and immediately returns none for a record key. artifactDecode.ts:456 and 642–662 resolve scope before looking at the wire read. A key under a string record therefore fails resolution even with allowUntypedReads. The prototype at .tsbuild/ps/src/pathSchema.ts:240–250 accepts the same key. The decoder also adds null at the final descendant of a variable array or a missing variant (artifactKinds.ts:62–86), whereas the prototype marks a local optional key. These are distinct ASTs.

Use one resolver for accessors, decoder candidates and substitutions. Return the stored type, position forms and accumulated read absence separately. Keep scope validation for the declared prefix and define where a deliberately untyped suffix starts. Round-trip a record key and a field under a list element through a root and a fold. Include history predicates, which call these decoders without an untyped option (historyCodec.ts:38–48, 84–90).

## 2. Keeping the last end is wrong when the inner path is the identity

Section 8 says to keep the last part’s end. readFormsJoin.ts:16–26 instead gives the shared position to the outer declaration unless it is storage. With zero inner segments the shared position IS the end. exprRules.ts:205–225 uses exactly this case to read a refinement over the contents of a stored Option. Taking the inner exact form there loses the opening of the Option. path.ts:243–258 and nodePaths.ts:110–119 use the same join. A rule can receive the wrapper in place of its value.

Define join on positions. With an empty inner way, retain the outer declared form and narrow the result type independently. Specify what happens if an explicit untyped conversion is also requested there. A single slot cannot express two successive conversions. Test empty inner and outer paths, including an Option refinement, through compose, prefix and reroot.

## 3. The wire mapping is canonical in one direction only

Section 6 and the golden-file gate conflate the wire read interface with forms. artifactTable.ts:232–239 emits both independently. artifactSchema.ts:225–226 and artifactDecode.ts:581–596 permit omitted forms and a full vector of storage. Both represent one untyped read under the proposal. Re-emitting the second as omitted loses bytes. HEAD builders already normalize all-storage vectors (path.ts:178–179), so this alone does not show a changed golden file.

More importantly, artifactDecode.ts:466–485 checks a null read against zero declared positions even with opt-in. artifactClaims.ts:291–300 then requires storage everywhere. A declared prefix followed by storage fails this check. Conversely an exact receiver permits a storage claim at that position. A final storage token alone does not establish the old read interface. bundleDecode.ts:120–132,212 and interpreterLoad.ts:383–389 are separate consumers.

Specify a joint matrix of read interface, forms, resolved prefix and decoder mode. Distinguish byte preservation for canonical producer output from acceptance of other historical input. Keep the original wire representation for historical verification if byte preservation is promised. Test decode, re-encode and hash on frozen HEAD inputs, including explicit storage, omitted forms, mixed prefixes and narrowed paths. No universal hash guarantee follows from the table today.

## 4. Missingness stops one segment too soon

Section 5 promises optional reads through rows[0].id. Prototype pathSchema.ts:182–201 wraps the local AST when missing but computes the next child from the raw AST and forwards only child.missing. For a list of structs with required id, the position is missing-capable and id loses that fact. A required nested record below the position has the same problem for Rec.with. The artifact walk above propagates absence over the rest of the path.

Carry may-be-unreachable through every descent and composition, separately from local omission and the raw write type. Narrow only with evidence that the parent exists. Test an empty list, an absent record key and another variant, each followed by a required record and a required scalar. Compare direct and composed paths. A nullable or Option-valued slot still follows its own write plan. The statement that null is always refused needs that qualification.

## 5. The four cases need a more precise declaration rule

Prototype pathSchema.ts:246–258 accepts the first string index without inspecting checks, ignores template-literal indices and assigns rest[0] to every nonfixed tuple position. parsedReads.ts:57–58,97–104 distinguishes unchecked strings and considers all applicable plain signatures. prove/shape.ts:83–93 explicitly declines tuples with elements after the rest. In a tuple with a variable number of numbers followed by text, the first variable position can hold text. Selecting only number misdescribes a valid value. A template-keyed record also has declared keys outside the prototype’s table.

Model all applicable position types or refuse unsupported layouts by name. Distinguish a constrained key domain from an unrestricted record. Do not infer that every name belongs to a checked string index. Cover mixed fixed/rest/suffix tuples and template keys. HEAD pathSchema.ts:229–238 also limits differing shared fields to required literals. The prototype at 263–270 broadens shared nonliteral fields too. Include those in the change list and test writes against the active variant.

## 6. The transform inventory needs more than a required read field

Section 8 prevents forgetting the property, but a freshly inferred read can disagree with the source.

- fnSubstitute.ts:48–60,76–86 accepts only one object with named properties, rebuilds from the leaf and drops root and set metadata. It also reads a literal through bare Path.make. Record, array and union substitution need the shared resolver and a deliberate literal projection. Losing root matters to SQL.
- transitionLift.ts:69–77 inserts storage and omits root. Its opaque projection at 97–105 actually calls Path.get on bare Path.make. Section 5’s claim that lift only needs a name is incomplete. Provide a projection from the outer stored environment and then apply the child plan. Test opaque and declarative children at the same mount. Preserve or rebase the SQL root when known.
- exprMatch.ts:246–265 appends a discriminant form manually. path.ts:492–511 preserves the prior storage form during reroot. Use one append operation and one narrowing operation. sqlCheckExact.ts:82–87 also recreates a path from its final AST. Keep that operation explicitly confined to adding evidence where allowed.
- historyBudget.ts:90–93,184–205,248–252 copies the forms array and accepts only string gives. Snapshot the way and retain the made end and gives by identity. Otherwise valid new opaque snapshots fail in non-core mode. policyMake.ts:190–200 already rebases the root when renaming a path. Preserve that behavior.

## 7. Optional does not imply known absent or directly lowerable

The section 5 agreement claim needs limits. ops/partial.ts:411–444 returns unknown for a missing partial property or an incomplete list and known null for an out-of-range whole held list. Keep that distinction. compileNode.ts:684–710 separately derives Option flags and gives them precedence over carried forms. Have the compiler consume the reconciled plan or refuse a disagreement.

sqlLowering.ts:267–291 walks only named object fields and single parents. Lines 493–517 support a final position under a known list, refuse a field below a position, and otherwise use a flattened column. sqlElementAt.ts:33–53 excludes Option elements. A declared record key alone does not create a column. Test the physical mapping as well as null behavior, including a numeric record key, a list under a record key, a bound row and a lifted list. Keep named refusals for unsupported layouts.

footprint.ts:103–125,129–154 treats a varying position and index signature as uncertain, but a missing named property in one of several object branches alone does not set uncertain when another matches. Reconcile that with variant handling before claiming coverage. historyFlow.ts:169–176 separately allows record-key deletion. Preserve the distinction between explicit deletion and writing null. These are separate consumer decisions that need the same underlying declaration facts.

## 8. The table operations suffice as primitives, but the migration and conflict rules are incomplete

Section 7’s empty table is also needed in abstract/state.ts:113, interpreterBackend.ts:170, ops/folds.ts:98,112 and ops/partialRows.ts:218, beyond abstract/replay.ts:430. Otherwise ordinary calls with no implementations still produce plain records. interpreterBackend.ts:121–144,192,209–210 and interpreterLayers.ts:20–27,38–50 need restriction by intersected operation names after overrides. Preserve the existing descriptor-based public input.

operationImplementations.ts:247–286 distinguishes duplicate explicit keys from identical shared dependencies and gives explicit bindings priority. Specify whether a nested table contributes explicit entries or its entire closure. Two tables that share a derived dependency should compose like their flattened explicit lists. Keep selection and override on resolved entries without silently expanding removed dependencies. Test identical shared dependencies, conflicting dependencies and an explicit winner.

In packages/entity/src/expr/defineOperator.ts:92–109 the factory retains only the descriptor. Retaining the operation is appropriate. packages/entity/src/reading.ts:113–137 additionally binds the operator registry, NUL handling, absent collation, nullable truth and checked encoded output. operationImplementations.ts:209–211 spreads arguments. Preserve that adapter and cache by both reading and registry when stable. evaluate.ts:131 and write.ts:1358 in entity create readings inline, so measuring reuse by reading identity is essential. No extra public table operation is indicated by these callers.

## Open decisions and limits

1. Execution provenance and registered symbols remain unassessed.
2. Keep Place as a public name type. Internally use a distinct name representation for goals and keys, or parameterize the node union so evaluators cannot accept Place. The proposed unqualified PathNode still admits a non-readable expression.
3. Optional is correct for the observable read of an unreachable declared place in a complete value. It does not determine partial knowledge, write permission, variant membership or SQL layout.
4. Keep Interpreter.load strict for the small page. Reject unsupported bundles at preparation with the path and required capability. Document the break and provide a tested artifact route for callers who need untyped reads. The current artifact scope and prefix checks mean that route is not yet general.

I did not establish an existing changed golden hash, run the SQL corpus, measure entity cache behavior, or demonstrate a wrong proof, omitted runtime dependency or history replay result. The footprint and history observations above identify differing decisions, not demonstrated end-to-end failures. I did not verify every reader or every transform. The code under review is a proposal.

## What checked out

The separation of a place from an executable read fits SQL row prefixes (sqlLowering.ts:480–490). The existing join is correct for a nonempty inner path with a declared shared position. Reroot already separates a narrowed type from stored form. Residualization retains the original unresolved path and specialization uses the same machinery (ops/residualize.ts:210–225,512–521). History snapshots already retain operator and fold identity (historyBudget.ts:207–218,256–271). SQL’s supported scalar list read accounts for the Postgres lower bound and uses a zero-based SQLite index (sqlElementAt.ts:45–53). Those behaviors are worth preserving as regression cases.
