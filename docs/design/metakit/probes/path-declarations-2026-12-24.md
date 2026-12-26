# What a path declares and what its decoder finds, 2026-12-24

At `0d467c882`, all 20 paths to places described by the input Schemas gave the expected values in evaluation. **Eleven failed to decode against the very Schema used to build the path.** Eight were direct reads and three were compositions. In a separate set of five folds, three failed to decode. Allowing untyped reads rescued none of the failures.

This is an exploratory measurement for [row 305 G](../decisions/305.md) and [the path design](../../metakit-made-descriptors-DESIGN.md#5-a-path-names-a-place-or-reads-one). It tests the existing constructors and decoder. It leaves the representation and the rules for joining reads open.

## Direct reads

A row has a required field `nested` containing a required integer `id`. A read through a row goes all the way to that integer. The accessor column reports the stored Schema from `rawAstOf`. The receiver column reports `resolveRawSegments` on the same segments. “May miss” is `wayMayMiss` on the root and the segments. It asks about reaching the end, independently of what the end can hold.

| Direct read | Cases | Accessor | Receiver | May miss | Artifact result |
| --- | ---: | --- | --- | --- | --- |
| Required row, fixed tuple of one row, fixed tuple of one integer | 3 | Integer | Integer | No | All passed |
| String record of rows, struct with a string rest of rows, integer under a string record named `prices` | 3 | None | None | Yes | No such key in scope |
| Array of rows, array of integers, row in the variable part after a fixed text position | 3 | None | Integer or null | Yes | Forms disagree |
| Row field declared by one variant | 1 | None | Integer | Yes | Forms disagree |
| Optional integer wrapped in `Option`, declared by one variant | 1 | None | Option | Yes | Forms disagree |
| Field declared by both variants, integer in one and text in the other | 1 | Integer or text | Integer or text | No | Passed |
| Required child under a nullable row, an Option of a row, or a field that may be omitted | 3 | Integer | Integer | Yes | All passed |
| Field holding an Option of an integer | 1 | Option | Option | No | Passed |

For example, a present `prices.apple` read as 7 and a missing one as null. The accessor carried the forms `exact`, `value`, `storage`. The decoder reported that the path did not exist in the target environment Schema. In the array case the receiver found a type, but the direct read of the first row's required child carried `exact` followed by three `storage` positions. The decoder expected storage even at position zero for that untyped read.

The missingness check stayed true down to the required child in every missing-parent case. That result alone does not establish the stored type or prove that a reader handed only the end knows the way may miss.

## Composition changes the evidence

For the first three cases, compose the path to a row with a fresh accessor from the row Schema to its required integer. The fourth uses an inner path with zero segments.

| Outer place | Stored Schema on the composition | Receiver | Artifact result |
| --- | --- | --- | --- |
| String record entry | Integer | None | No such key in scope |
| Array position zero | Integer | Integer or null | Interfaces disagree |
| Row field declared by one variant | Integer | Integer | Passed, including the other variant |
| Option of an integer, composed with the root of a nullable integer | Integer or null | Option | Interfaces disagree |

The last failure occurs even though both the direct and composed path carry `exact`, `option`. Both read 7 from a present value and null from an empty Option. Writing 5 and null through each path with `Path.set` produced a present Option and an empty Option respectively, both admitted by the original Schema. The composition retained the outer position's form but supplied the inner root's interface. A change only to record and list lookup would leave this case open.

## Folds and unsupported layouts

Inside an `Arr.any` predicate, the record key, array position and variant-only field failed to decode as in the direct cases. The fixed tuple and nullable row passed. All five evaluated correctly before encoding.

Four additional runtime constructions were outside the 20 cases. All four built and evaluated. A tuple with zero or more integers followed by a required string read text or an integer at position zero. The receiver reported integer or null and the decoder refused the forms. The other three reads were a key under a checked string signature, a key under a template signature and a child below `Schema.Unknown`. Each failed scope resolution. These results distinguish an unsupported layout from a genuinely undeclared name for the next probe. The current scope error makes no such distinction.

## Reproduction

1. Use the MetaKit package sources at the revision above with the workspace's `tsx` and `packages/metakit/tsconfig.json`. The probe used an ignored JavaScript scratch file. JavaScript can ask the accessor proxy for names the TypeScript accessor excludes, including numeric positions on a variable array. This run makes no claim about which expressions typecheck.
2. Build each input Schema with Effect Schema. Use 7 for the required integer and a second input with the ancestor missing wherever allowed. Check every input with `Schema.is`. Use the key `apple` for ordinary records, index zero for the first position and index one after a fixed text element. For variants use tags Y and N, with the row or Option field present only on Y. For the shared field give N a string. For the checked and template signatures use the key `xx` with a minimum length of two and a prefix of x respectively.
3. Follow the segments from `Path.forSchema` and make the four compositions with `Path.compose`. Record the two Schema answers, the node's forms and the missingness check independently of `Expr.evaluate`. Compare evaluation with the fixture's known value or null. For an Option field try both Some and None.
4. Run `Artifact.encodeExpr`, serialize and parse the JSON, then use `Artifact.decodeForSchema` with the original input Schema. Request an integer for required integers, a nullable integer where absence is possible, the integer or string union for the shared field and Unknown for the four additional cases. Evaluate each decoded expression on the same inputs. Retry a failed decode with `allowUntypedReads` enabled.
5. For each fold case put each input in a singleton list under `items` and test the same direct path from the element binder for equality with 7. Repeat the round trip with a Boolean result.

## Seams

The accessor asks `schemaOf` and `propertyAsts` in `src/pathSchema.ts` for child declarations. The decoder asks `src/schemaAt.ts` for the receiver's type and `src/artifactClaims.ts` about the carried forms. The probe observed differences at both checks. [A value's read forms](../../../../packages/metakit/docs/seams.md#a-values-read-forms) also reach evaluation through `src/ops/eval.ts`. Composition joins positions in `src/readFormsJoin.ts` and selects the end Schema in `src/path.ts`. A future agreement test needs to observe both decisions and keep [absence along the way](../decisions/314.md) distinct from the end's own write rules.

The run did not exercise history or bundle codecs, compilation, SQL, proof, partial environments, or transformations beyond composition and binding a fold element. It did not measure page size or execution cost.

## Resolver rerun

On 2026-12-24 with the G changes over `ca5ba1963`, 17 of 20 direct and composed reads decoded and produced the original answer. An intermediate build accepted all 20. Three of those successes were unsound. The direct and composed variant reads and the unshared Option read can encounter an extra field of arbitrary type in an arm that omits it. The final decoder refuses the requested result for all three in both modes. The direct evaluator still agrees on the supplied rows. All five fold round trips agreed too. The old totals were nine and two. The position followed by a required suffix and the checked key failed at construction with their layout named. The literal template with a string hole now round-tripped. The child below Unknown remained undeclared and failed both decoding modes. Build 2 owns the remaining distinction between naming and reading an undeclared place.

Writing 5 kept a Schema-valid value in all six destinations. Writing null stored None in both Option paths, including the identity composition, and failed in both variant paths, the numeric array and the record of integers. The receiver no longer turns a position that may be missing into a nullable integer.

The permanent tests in `path-resolution.test.ts` add 44 cases across 11 layouts, at the root and inside a fold, in an artifact and in a history. The SQL test compares selected values and filtered row IDs on four rows, with 13 predicates over seven places in SQLite and Postgres (PGlite). The original six places agreed in 156 cases. All 26 cases at the extra place failed until SQL asked the resolver about the parent of a numeric record key below another record. With that change all 182 agreed. A refusal fails the test. Function substitution and migration composition also retain intermediate read forms and the original root in `path-projection.test.ts`.
