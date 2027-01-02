# MetaKit public API inventory

Before changing an export, check what it contributes, which files use it and what state it carries. The [generated export list](./inventory.generated.md) records names and declaration kinds. See the [overlap evidence](#overlap-evidence) for the APIs under review and the [string-reference audit](#string-references-in-public-inputs) for inputs that name a definition. The [primitive review](#primitive-review-b5) says which operators, folds and ways of writing every reader must implement, and [answering readers](#answering-readers) which test holds each reader to the reference.

The **Kernel** defines expressions, transitions and their reference evaluators. The **Standard library** builds on that API. **Adapters and tooling** connect MetaKit to targets such as SQL or provide optional authoring and analysis tools. These are the layers in [the MetaKit plan, §5](../../../docs/design/metakit/architecture.md#5-architecture-three-layers).

Each count covers distinct non-test files under `packages/` or `examples/` that name the export through `@doeixd/metakit` or the corresponding `foldkit-plus/metakit` entry. The scan used `rg` to find candidates and TypeScript syntax to identify import bindings, namespace member accesses, type imports and explicit re-exports. A wrapper that explicitly re-exports a name counts as one file. Whole-entry forwarding by [Foldkit Plus](../../plus/src/metakit) and consumers reached only through a relative import are outside these counts.

The run-time state column identifies state such as caches, registries and context bindings. Read-only definitions, indexes constructed once from inputs and work local to one call count as data. The derivation column names building blocks that can reproduce an export's behavior, including internal building blocks.

## The base

The kernel defines typed paths into Effect Schemas, inspectable expressions, guarded transitions, and verdicts for readers that reason about those expressions and transitions. The table lists the source modules that implement them today. [MetaKit plan §5.0](../../../docs/design/metakit/architecture.md#50-the-base-one-primitive-and-two-shapes)

| Module under `src` | Membership |
| --- | --- |
| `absence.ts` | kernel |
| `absenceShape.ts` | kernel |
| `build.ts` | kernel |
| `checkOf.ts` | kernel |
| `enterPlace.ts` | kernel |
| `expr.ts` | kernel |
| `exprMatch.ts` | kernel |
| `exprRead.ts` | kernel |
| `exprRefine.ts` | kernel |
| `exprRules.ts` | kernel |
| `exprShow.ts` | kernel |
| `exprTerms.ts` | kernel |
| `facts.ts` | kernel |
| `foldScope.ts` | kernel |
| `foreignNames.ts` | kernel |
| `heldForms.ts` | kernel |
| `index.ts` | kernel |
| `mayHold.ts` | kernel |
| `node.ts` | kernel |
| `nodeEntry.ts` | kernel |
| `nodeKey.ts` | kernel |
| `nodeOps.ts` | kernel |
| `nodeParts.ts` | kernel |
| `nodePaths.ts` | kernel |
| `nodeReads.ts` | kernel |
| `nodeText.ts` | kernel |
| `nodeTree.ts` | kernel |
| `nodeWalks.ts` | kernel |
| `openedFor.ts` | kernel |
| `ops/admitted.ts` | kernel |
| `ops/arity.ts` | kernel |
| `ops/arith.ts` | kernel |
| `ops/arr.ts` | kernel |
| `ops/arrAt.ts` | kernel |
| `ops/arrIndex.ts` | kernel |
| `ops/arrKeyed.ts` | kernel |
| `ops/arrMake.ts` | kernel |
| `ops/arrOps.ts` | kernel |
| `ops/bool.ts` | kernel |
| `ops/core.ts` | kernel |
| `ops/coreOp.ts` | kernel |
| `ops/divRem.ts` | kernel |
| `ops/enteredAs.ts` | kernel |
| `ops/eq.ts` | kernel |
| `ops/eval.ts` | kernel |
| `ops/factQuery.ts` | kernel |
| `ops/factSource.ts` | kernel |
| `ops/folds.ts` | kernel |
| `ops/for.ts` | kernel |
| `ops/forSource.ts` | kernel |
| `ops/format.ts` | kernel |
| `ops/integerTerm.ts` | kernel |
| `ops/judge.ts` | kernel |
| `ops/kind.ts` | kernel |
| `ops/lawEquations.ts` | kernel |
| `ops/laws.ts` | kernel |
| `ops/lawsForeign.ts` | kernel |
| `ops/lawsSchema.ts` | kernel |
| `ops/leftover.ts` | kernel |
| `ops/mulScaled.ts` | kernel |
| `ops/nodeView.ts` | kernel |
| `ops/nonFinite.ts` | kernel |
| `ops/num.ts` | kernel |
| `ops/operands.ts` | kernel |
| `ops/opt.ts` | kernel |
| `ops/optOps.ts` | kernel |
| `ops/ord.ts` | kernel |
| `ops/partial.ts` | kernel |
| `ops/partialRows.ts` | kernel |
| `ops/reads.ts` | kernel |
| `ops/rec.ts` | kernel |
| `ops/partRead.ts` | kernel |
| `ops/recGet.ts` | kernel |
| `ops/recMake.ts` | kernel |
| `ops/recSchema.ts` | kernel |
| `ops/residualize.ts` | kernel |
| `ops/rewritePolicy.ts` | kernel |
| `ops/rows.ts` | kernel |
| `ops/sameAnswer.ts` | kernel |
| `ops/set.ts` | kernel |
| `ops/str.ts` | kernel |
| `ops/table.ts` | kernel |
| `ops/textChecks.ts` | kernel |
| `ops/time.ts` | kernel |
| `ops/traits.ts` | kernel |
| `ops/valueAs.ts` | kernel |
| `ops/ways.ts` | kernel |
| `optionAmbiguity.ts` | kernel |
| `path.ts` | kernel |
| `pathJoin.ts` | kernel |
| `pathRemove.ts` | kernel |
| `pathReadOf.ts` | kernel |
| `pathSchema.ts` | kernel |
| `keyDeclaration.ts` | kernel |
| `pathSchemaLists.ts` | kernel |
| `pathSegments.ts` | kernel |
| `pathRead.ts` | kernel |
| `pathStore.ts` | kernel |
| `placeEntails.ts` | kernel |
| `placeGuide.ts` | kernel |
| `placeIntersection.ts` | kernel |
| `placeMake.ts` | kernel |
| `placeReaders.ts` | kernel |
| `placeReading.ts` | kernel |
| `readBySchema.ts` | kernel |
| `placeSeen.ts` | kernel |
| `properties.ts` | kernel |
| `termValue.ts` | kernel |
| `readDeclared.ts` | kernel |
| `readLiteral.ts` | kernel |
| `replaceReads.ts` | kernel |
| `readFormsJoin.ts` | kernel |
| `readsNone.ts` | kernel |
| `schemaAdmits.ts` | kernel |
| `schemaChecks.ts` | kernel |
| `term.ts` | kernel |
| `termPrototype.ts` | kernel |
| `transition.ts` | kernel |
| `transitionAssemble.ts` | kernel |
| `transitionElement.ts` | kernel |
| `transitionLift.ts` | kernel |
| `transitionLists.ts` | kernel |
| `transitionMake.ts` | kernel |
| `transitionOpaque.ts` | kernel |
| `transitionReassemble.ts` | kernel |
| `transitionRun.ts` | kernel |
| `transitionShape.ts` | kernel |
| `transitionStep.ts` | kernel |
| `transitionWay.ts` | kernel |
| `unionDiscriminant.ts` | kernel |
| `valueCheck.ts` | kernel |
| `verdict.ts` | kernel |
| `writtenStage.ts` | kernel |

Row 32 keeps the `Opaque` node kind in `node.ts` and its transition constructor in `transitionOpaque.ts` in the kernel. Row 33 places the twenty-two interval and zone checker modules under `abstract/` outside the kernel as a reader built on the base; they have their own entry, `@doeixd/metakit/abstract`, and `.` no longer exports them. Row 64 gives that reader, and `prove/`, two doors: the published face, and an unpublished `readers.ts` for this package's own readers, which no entry may re-export (see [the entry](#doeixdmetakitabstract)). [Decision register](../../../docs/design/metakit-PLAN.md#93-register)

`fnGuard.ts` builds and recognizes a function's contract guard. `fnGuardPlan.ts` translates Schema checks into those guards. Both are standard library modules.

`transitionCommutes.ts` implements the static readers in `@doeixd/metakit/pairs` using the kernel and the abstract checker; `transitionWrites.ts` holds what they read of a write and the checks of two writes to one path.

### Casts in `src` (B4)

Counted by lines holding `as never` or `as unknown as` under `packages/metakit/src`: 66 before, 19 after. Seven went when a Schema typed `Schema.Codec<T>` (which also promises that the encoded form is `T` and that no services are needed) became `Schema.Codec<T, unknown, unknown, unknown>`, the promise a `Schema.Top` does keep; the same typing now applies to the `stateSchema`, `inputSchema` and `suppliedSchema` fields of `Transition` and `Machine`, which took eight more casts down to a plain `as`. Twenty-nine lines asserted through `unknown` where a plain `as` compiles; they use the plain `as`, which the checker still tests for overlap, so they are no longer counted. A field of `Each` is read with `Reflect.get` typed by the helper's return, not a cast. All 19 left are necessary and each carries a `// cast:` comment naming the TypeScript limit it meets: a phantom brand property (`ops/core.ts`, `path.ts` 2), a mapped record of narrowed handlers (`exprMatch.ts` 2), a rest tuple typed by a conditional (`interpreterBackend.ts`), a tuple typed by a spec (`operationDerived.ts`), a structural subset of `Transition` (`can.ts`), an erased heterogeneous table (`syntax.ts` 2, `toolingDefinitions.ts`, `transitionCommutes.ts` 2: a `Transition` is invariant in its State, Input and Supplied), a machine driven with generated unknown values and a tuple of looked-up arms (`pairs.ts` 2), an empty path that is the whole environment (`path.ts`), `Path.EnvOf<Sup>` as a conditional over an unresolved `Sup` (`transition.ts`, `transitionOpaque.ts`), and the arms `Machine.attach` merges under a prefix (`machine.ts`). None hides an unsoundness that a test could show.

### Names exported by `.`

- Namespaces `Arr`, `Bool`, `Eq`, `Expr`, `For`, `Node`, `Num`, `Opt`, `Ord`, `Path`, `Rec`, `Sets`, `Str`, `Time`, `Transition`, `Verdict`.
- Types `CommuteCondition`, `Direction`, `Domain`, `EnvOf`, `Expression`, `FoldProperties`, `IdempotentCondition`, `NoSupplied`, `OpProperties`, `PathAccessor`, `SchemaOf`, `Side`, `TransitionDef`, `WayOfWriting`, `WriteProperties`.
- Values `addWrites`, `combineWrites`, `foldProperties`, `foldPropertiesOf`, `opProperties`, `reduceProperties`, `setWrites`, `writeProperties`.
- The twelve folds a Rows node holds (the Node.Fold descriptor, row 30 and row 254): `anyFold`, `everyFold`, `countFold`, `countDistinctFold`, `sumFold`, `minFold`, `maxFold`, `reduceFold`, `findFold`, `theFold`, `keepFold`, `patchFold`, and `folds`, the twelve by id, for a reader that rebuilds a node from its id (the artifact decoder, conformance). Each holds its id and its own reading, so a page carries the folds it builds; they are exported here and not from the build entry, because the root entry already carries every fold's code through the Arr namespace.

The generated list shows the export kinds for both entries. A namespace export makes the names exported by its module available under that namespace. [Root exports](./inventory.generated.md#doeixdmetakit) · [Build exports](./inventory.generated.md#doeixdmetakitbuild)

### Names exported by `/build`

| Export | Status | Reason |
| --- | --- | --- |
| `ARRAY_INDEX` | base | The path segment that names a list's element: an index counted from 0, with no leading zero. A decoder names list elements by it, as a path does. |
| `AbsenceForms` | base | Records which absence representations a Schema AST admits (`null`, `undefined`, `omitted`, `none`). |
| `AbsenceInfo` | base | The absence a Schema AST declares, from `absenceOf`, with the unwrapped `inner` AST and the `present` members of it. |
| `CheckKind` | base | Kind classification (`int`, `finite`, `noNul`) for Schema checks that narrow a field's type rather than adding a term. |
| `CheckMeaning` | base | Tagged union (`Kind`, `Term`, `Refused`) returned by `readCheck` for every Effect Schema check representation ID. |
| `ClaimResult` | base | Gives the outcome of checking a declared claim. |
| `ClaimSamples` | base | Supplies the argument tuples on which to check each declared claim. |
| `DiscriminantKey` | base | Type-level counterpart to `discriminantOf`: infers the unique string-literal discriminant key (preferring `_tag`) of a union of 2+ structs. |
| `DiscriminatedUnion` | base | Describes the discriminant field and tagged variants of a discriminated union Schema AST. |
| `EnvOfEach` | base | The environment a term built from several inputs needs: the intersection of each input's own, `unknown` for none or only literals, and exactly `E` for inputs generic in `E`. |
| `EnvOfInput` | base | The environment an argument needs: the expression's own, or none for a literal. |
| `ExprInput` | base | Types arguments that can become expressions. |
| `Facts` | base | Shared static facts about terms, Schemas and values. |
| `ForeignImplementation` | base | Types a supplied implementation for one foreign operation. |
| `ForeignImplementations` | base | Types the table a reader receives for foreign calls. |
| `ForeignRewritePolicy` | base | Types permission to use a foreign operation's claimed laws. |
| `HeldForm` | base | Tagged union of Effect host value forms (`Option`, `Timestamp`, `Duration`, `BigDecimal`, `Set`, `Refused`) recognized by the kernel. |
| `KNOWN_CHECK_IDS` | base | Immutable set of all Effect and MetaKit Schema check representation IDs registered in `schemaChecks`. |
| `NullIn` | base | The null a result may gain from an argument's inferred value, `V & null`: an intersection, so a type parameter is read at its constraint. |
| `NullOf` | base | Adds `null` to a result type when the argument may be null. |
| `MayHold` | base | How a place of a state may hold no value, declared or taken by the value's own Schema, what its Schema surely takes, and what a `null` write leaves there. |
| `NullWritePolicy` | base | Whether writing `null` to a Schema field stores its absence (`fits`), is refused where the field holds none (`refused`), or is not known from the Schema (`unknown`). |
| `RewritePolicy` | base | Shares the claim gate and policy values exposed by `Expr.RewritePolicy`. |
| `Settled` | base | Represents the result of partial evaluation, including an unknown result. |
| `UnionToIntersection` | base | The intersection of a union's members, which `EnvOfEach` builds on. |
| `UnionVariant` | base | Describes one tagged variant (`tag`, `ast`) inside a `DiscriminatedUnion`. |
| `ValueOfInput` | base | The value type of an argument: the expression's result, or the literal's own. |
| `absenceOf` | base | Single kernel classifier answering which absence a Schema AST declares. |
| `admission` | base | Read-once boundary check and copy of a caller-supplied input or supplied value against a transition's contract, refusing accessors, unreadable kinds and schema failures. |
| `applyCallOp` | base | Applies a core operator to evaluated values as evaluation does, handing the argument nodes to Schema-aware list builders. A second reader shares it. |
| `AskedOptions` | base | The options `checkReaderOptions` answers with where it refuses none. Published so that a library which infers it can write its declarations. |
| `Authentic` | base | The type of a value MetaKit made, which only the question of who made it gives. Published for the same reason; nothing published makes one. |
| `applyForeign` | base | Runs a foreign call by the reference rules: refusals first, Schema checks, then the supplied implementation. A second reader shares it. |
| `attestClaims` | base | Checks a custom operation's equations and issues bound evidence for each claim that held. |
| `call` | base | Builds a call node and checks the arity of core operations. |
| `foldList` | base | Rebuilds the index after a list fold or returns rows where explicit keys cannot be recovered. |
| `isRowObject` | base | Tests whether a row is a non-null object outside an array, as a patch requires. |
| `partialListAt` | base | Finds the partially held list a fold reads through a free path. |
| `pinnedAt` | base | Resolves a fold's key constraint against the held list's field and key domain. |
| `canonicalDistinctKey` | base | Gives the canonical tagged key for a `countDistinct` value (`null` when skipped, `Refusal` when invalid, or a tagged string), shared between `ops/folds.ts`, `ops/partialRows.ts`, and kept `countDistinct`. |
| `caseProblem` | base | Says what is wrong with a `Match`'s case labels, as `Expr.match` checks them; a decoder applies the builder's check through it. |
| `checkKindOfId` | base | Returns the `CheckKind` (`int`, `finite`, `noNul`) refined by a registered Schema check representation identity, or `Option.none()` for any other identity. |
| `compareCanonical` | base | Total canonical ordering over expression values shared by every set canonicalizer and checker so `Sets.of`, `Sets.*`, `arr.include`/`exclude`, and `heldForms` agree. |
| `coreArity` | base | Gives the argument count of each core operator by id. |
| `coreOps` | base | Gives the descriptor of each core operator by id, the table every reader's table is typed against. |
| `declaresNoNul` | base | Says whether a Schema check refuses text holding a NUL; a bundle's text slot may carry it. |
| `describedPath` | base | A path made of its parts with the Schema a reader found for its place, as a decoder does. |
| `discriminantOf` | base | Finds the unique string-literal discriminant key (preferring `_tag`) and variants of a union Schema AST. |
| `discriminantOfSchema` | base | Convenience wrapper calling `discriminantOf(schema.ast)`. |
| `emitFieldsProblem` | base | Says why an emitted record cannot hold the field names given (`_tag`, a name twice), as `Transition.emit` checks them; a decoder applies the builder's check through it. |
| `checkReaderOptions` | base | Reads and asks the `foreign` (or `implementations`) and `rewritePolicy` a caller gave: the options, or the refusal of the first that is none. A library whose own functions take them asks as MetaKit's readers do. |
| `CheckedReaderOptions` | base | What `checkReaderOptions` answers. |
| `EMPTY_FOREIGN` | base | The table that implements nothing, for a reader whose caller gives none: the raw readers take a table, and `{}` is none. `foldkit-entity` gives it where its operators implement nothing a term calls. |
| `evalNode` | base | Runs the reference expression evaluator. |
| `evaluateWith` | base | The evaluation a step runs by: `evalNode`, and at a write's value, what a node that gives a stored state leaves there. |
| `foreignArgsWithin` | base | Says whether each argument of a custom operation's call is known to be within its argument Schema; SQL reads a `total` claim only where it is. |
| `formatValue` | base | Writes a value into a refusal's detail even when it has no JSON form. |
| `heldFormOf` | base | Looks up the kernel `HeldForm` for a Schema AST (`Option.none()` for ordinary scalars, structs, arrays, and unions). |
| `isCoreOpId` | base | Says whether a string names a core operator. |
| `isEffectCause` | base | Says whether Effect made a value as a `Cause`, where data can spell its key. |
| `isEffectOption` | base | Says whether Effect made a value as an `Option`; a reader of decoded input asks it, since `Option.isOption` is also true of data that spells the key `~effect/Option`. |
| `isEffectRedacted` | base | Says whether Effect made a value as a `Redacted`, where data can spell that key too. |
| `isExpr` | base | Recognizes a typed expression this copy made when a constructor accepts expressions and literals. |
| `isPlainObject` | base | Says whether a value is a plain record (made by `{}` or `Object.create(null)`), not an array or class instance; a reader walks only such a value as fields. |
| `joinedReadForms` | base | The read forms of a path read on along more segments to a new end, joined as `Path.compose` joins them; a rewriter that lengthens a path takes its forms here. |
| `judgeNode` | base | Answers a predicate with a verdict from a partial environment. |
| `knownVerdict` | base | Gives the verdict a fully known value has: held, false, or refused as evaluation refuses it. |
| `labelled` | base | A node under the label another had, which a rewrite that builds the node again gives it back. |
| `mapNodes` | base | A node with each node it holds given by a function, its label and all else kept: how a rewrite goes through a term, since a copy of a node is none. |
| `mayHold` | base | Answers how a place of a Schema AST may hold no value in a state (`MayHold`), built on `absenceOf`. |
| `matchArm` | base | Chooses the branch a `Match` takes for a value, or the null or refusal it gives instead. A second reader shares it. |
| `matchSubject` | base | Reads a subject once and preserves its declared symbol fields for the NUL check in `matchArm`. |
| `nodeOf` | base | The node of a term this copy made; throws for any other value, a copy of a term included. |
| `normalizeRead` | base | Reads `-0` as `0`, as the reference reader does for every path read. |
| `nullWriteOf` | base | Answers what a write of `null` at a place of a Schema AST does: it `fits`, is `refused`, or is `unknown` where a check gives no answer. |
| `ownNode` | base | The node it is given, once it is found to be one this copy made; throws for any other. A reader that takes a node asks it first. |
| `pathReadOf` | base | What a path's reads and writes need of a Schema, as `Path.make` records it; a decoder rebuilds a path through it. |
| `readCheck` | base | Classifies an Effect Schema check against `SCHEMA_CHECKS` into a kind, a MetaKit term, or a named refusal. |
| `readForms` | base | The read forms a path node built over segments with an end Schema carries, as `Path.make` writes them; with no Schema, storage at each position and a read that converts at its end. A module that builds a `Node.Path` by hand takes its forms here. |
| `readHeld` | base | A held value as a read gives it: an `Option` unwrapped, `undefined` as null, `-0` as `0`, a `Set` through the canonical reader. A second reader shares it. |
| `readWhole` | base | What a place holds, by its Schema and to every depth, as a term reads it, or the refusal of what no term holds. A comparison with what a term gave (a start state, a logged record, an operation's answer) reads through it. |
| `readBy` | base | What a place holds as a term holds it: a record, a list or a set stays a reading of the stored value, so a write can still store it as it was. A migration carries a value through it. |
| `givenTo` | base | What a write at a place takes of a value a term holds: as it stood where it goes back, as it is held where the two places read alike, else what was read. Every writer asks it. |
| `openedFor` | base | Open a term completely or reuse a complete value at a matching place. At any other declared place the receiver takes the original term, defaulting to the ordinary write input. |
| `selectionOf` | base | Match a stable subsequence to its source positions and read each selected row under the list declaration. Identical rows match in order. |
| `madeOf` | base | The record made of fields a term holds, each kept as it was read until a write or another reader takes it. `rec.make` and the rows of a fold make theirs through it. |
| `movesAsHeld` | base | Whether a value moved between two places stays as it is held, part by part, because the two hold alike. Evaluation and a compiled page ask it. |
| `heldAs` | base | The declaration behind the list a path reads in place of a set or a keyed list; any other Schema is its own answer. |
| `unheld` | base | A value with each table of a keyed list in it as its rows. A literal is written from it. |
| `carriedRecords` | base | The record Schemas a term knows its nodes by. A constructor that is given a record reads what its fields declare there. |
| `passesRefusal` | base | Whether evaluation may answer a call though one of its values is refused, since the operator only passes that value on. A reader that prepares its evaluation ahead asks evaluation then. |
| `dataCheckOf` | base | The check of a Schema as data alone: a test only a function answers is told by what data says of it. A page reads it. |
| `keyCheckOf` | base | The check of an index signature's keys as data: null for every key, none where only a function tells them apart. |
| `readBigDecimal` | base | Reads a `BigDecimal` as exact safe integer units at a declared scale. The fixed-scale codecs and `readHeldValue` use the same reader. |
| `readHeldValue` | base | Converts an Effect host value of a `HeldForm` to its exact scalar or list representation without rounding. |
| `readLiteral` | base | Reads a value that is known when a term is built, and gives the literal to put in the read's place, or the refusal the read answers with. |
| `readPath` | base | Reads a path node from the environment or its bound row, applying the same read forms and refusals as evaluation. |
| `readSegment` | base | One step of a path read as the reference reader takes it: a held list's row by index, else an own property, null where absent. A second reader shares it. |
| `readSegments` | base | Reads the value at a path's segments as the reference reader does: null where a step is absent, an `Option` as its value or null. A bundle's vectors read slots and writes through it. |
| `readsOfNode` | base | Identifies the paths a node reads. |
| `readsRows` | base | The path a core call takes its list from by its positions, as `Arr.count` and `Arr.at` do, leaving the rows it does not ask about unread. A prepared reader passes `rows` to `readPath` for it. |
| `readsOfTerm` | base | The reads of a term with the binder each bound read names, so a reader can tell an element's fields from the state's. |
| `reduceProperties` | base | A `reduce` fold's properties from its operation's claims, under the rewrite policy (decision 46); in `ops/` so a page maintaining a reduce reaches the claim gate without the property table. |
| `refuseClaim` | base | Throws for a value that carries the mark of a term this copy did not make (decoded data, a copy of a term); a constructor that lifts plain values asks it first. |
| `residualizeNode` | base | Simplifies a node using known inputs and preserves what remains to evaluate. |
| `same` | base | The language's equality of two values (`semantics.md`, "Equality"): text after its lone surrogates become U+FFFD, `-0` as `0`, an `Option` in either form by what it holds. A module outside the kernel that compares two values asks it. |
| `sameRead` | base | Compares two values read at the same Schema. Returns a refusal when a read fails or a value falls outside equality. A NUL or NaN alone does not block comparison of the state. |
| `sameAnswer` | base | The referee of agreement: two answers of one term are one where the values are equal by the kernel's equality and held in one runtime form, or the refusals share reason and place. |
| `sameLawAnswer` | base | The referee of a law: as `sameAnswer`, but two refusals need only share a reason, since a law's two sides are different terms. |
| `scalar` | base | The literal of a number, text, boolean or null: a term that holds no list or record carries no walk to copy one. |
| `scalarCall` | base | `call` of an operator whose operands are expressions or scalars, with no walk for a list or a record. |
| `scalarNode` | base | The node of one such operand. |
| `settleNode` | base | Reports whether partial evaluation settled a node's value. |
| `takenForms` | base | Answers which forms of absence a place of a Schema AST surely takes: what a claim that an absence fits rests on. |
| `takesReading` | base | Identifies operands an operator can pass on or select from without reading the whole value. A prepared reader uses it to decide when to delegate a compound read to evaluation. |
| `toNode` | base | Extracts an expression's node or constructs a literal node. |
| `valueOf` | base | What a literal or an opaque term's result reads as: `undefined` is null, `-0` is `0`. A second reader shares it. |
| `replaceReads` | base | Puts a term where a read was, read as that read reads: the one function that does. |
| `ReadReplacement` | base | Why a term may take a read's place: what it holds and how far the read reaches it, or that it is what the read gives. |
| `withValues` | base | Puts a value where a read was, read by that path's forms, or says why it cannot be read so. |
| `wrap` | base | Exposes a node as a typed expression. |
| `writeTargetsProblem` | base | Says why one step cannot write the targets given (one written twice, or one under another), as `Transition.make` checks them; a decoder applies the builder's check through it. |

### Names the base gained inside a namespace

These rows describe members of namespaces exported by `.` and `/build`.

| Name | Status | Reason |
| --- | --- | --- |
| `Facts.cannotRefuse` | namespace member | Checks that a term cannot refuse or produce a value an operation refuses for itself. |
| `Facts.isAlwaysInteger` | namespace member | Checks that a term gives a safe integer, null or refusal. |
| `Facts.isFiniteNumber` | namespace member | Checks that a numeric Schema excludes NaN and infinity. |
| `Facts.isFraction` | namespace member | Checks that a value is a finite number with a fractional part. |
| `Facts.isInteger` | namespace member | Checks that a numeric Schema admits only safe integers. |
| `Facts.isIntegerLiteral` | namespace member | Checks that a term is a safe integer literal. |
| `Facts.isIntegerTerm` | namespace member | Identifies Schema-typed integer terms for SQL lowering. |
| `Facts.isPortableRead` | namespace member | Checks that a literal or path excludes values refused by text or equality operations. |
| `Facts.isPortableValue` | namespace member | Applies the portable-read check to a literal value. |
| `Facts.isSafeNumber` | namespace member | Checks whether a number is within the safe integer range. |
| `Facts.isSafeRead` | namespace member | Checks the safe numeric range of a literal or path. |
| `Facts.isText` | namespace member | Recognizes a text Schema that refuses NUL. |
| `Facts.kindOf` | namespace member | Identifies a term's non-null value kind when known. |
| `Facts.maxAbsOfAst` | namespace member | Gives an upper bound on the absolute value of a numeric Schema when shown. |
| `Facts.membersDroppingChecks` | namespace member | Lists those members alone, for a question the checks around them do not change. |
| `Facts.membersOf` | namespace member | Lists the members of a Schema that hold a value, past every Option, union and suspend, and the checks around them. |
| `Facts.optionAmbiguity` | namespace member | Gives the reason a reader cannot tell an Option from another value at a place. |
| `Facts.Place` | namespace member | A stored declaration, an undeclared place or an unsupported layout. |
| `Facts.resolvePlace` | namespace member | Gives the stored declaration, read form and possibility of a missing or unconstrained value along a path. |
| `Facts.oneOfAsts` | namespace member | Gives the Schema of a field that several variants of a union declare, as a path to it carries it. A reader that resolves such a field asks here. |
| `Facts.textChecksOf` | namespace member | Reads length and NUL checks and reports whether every check was understood. |
| `Facts.TextChecks` | namespace member | Describes the checks found by `Facts.textChecksOf`. |
| `Facts.wayMayMiss` | namespace member | Whether a read of a path in a value of a Schema may find nothing on the way to its end, and so give null whatever the end holds. |
| `Num.isOnZero` | namespace member | Recognizes the `onZero` choice of `Num.div` and `Num.rem` that SQL lowering and the solver's lowering read. |
| `Num.isRoundingMode` | namespace member | Recognizes a rounding mode of `Num.div`, `Num.toInt` and `Num.round` for the same readers. |
| `Num.isShift` | namespace member | Recognizes a scale shift `Num.mulScaled` accepts, for the readers that lower it. |
| `Num.mulScaledOp` | namespace member | The descriptor of `num.mulScaled`, for a domain that builds the call itself. |
| `Num.roundHalfEvenBig` | namespace member | The half-even division of two bigints that `Num.mulScaled` rounds by, shared with the interval checker and `Decimal`. |
| `Transition.assertLiftablePath` | namespace member | Refuses a lift along a path through an `Option`; `Transition.lift` and the machine's `lift` share it. |
| `Transition.wayOf` | namespace member | Recognizes the shape of a write's value and extracts its operands. |

What other modules of this package take from the interval and zone checker is not the base's either: they take it from `abstract/check.ts`, published as `Abstract`, or from `abstract/readers.ts`, which no entry exports (row 64, [the entry](#doeixdmetakitabstract)).

## `@doeixd/metakit`

Entry source [src/index.ts](../src/index.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `Arr` | Kernel | array predicates and operations as expression nodes | 9 · [examples/foldkit/domains-plus/src/client/binder.ts](../../../examples/foldkit/domains-plus/src/client/binder.ts), [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts), [examples/metakit/src/techtree/catalog.ts](../../../examples/metakit/src/techtree/catalog.ts), [examples/metakit/src/techtree/index.ts](../../../examples/metakit/src/techtree/index.ts), [examples/metakit/src/techtree/rules.ts](../../../examples/metakit/src/techtree/rules.ts), [examples/todo-app/src/machine.ts](../../../examples/todo-app/src/machine.ts), [packages/mixins-ui/src/sheet.ts](../../../packages/mixins-ui/src/sheet.ts) | No | Yes, from core operators, Rows nodes and typed element paths |
| `Bool` | Kernel | boolean expression combinators with evaluator null rules | 15 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/cart/checkout.ts](../../../examples/metakit/src/cart/checkout.ts), [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/techtree/index.ts](../../../examples/metakit/src/techtree/index.ts), [examples/metakit/src/techtree/rules.ts](../../../examples/metakit/src/techtree/rules.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [examples/todo-app/src/machine.ts](../../../examples/todo-app/src/machine.ts), [packages/entity/src/expr/logic.ts](../../../packages/entity/src/expr/logic.ts), [packages/entity/src/pins.ts](../../../packages/entity/src/pins.ts), [packages/entity/src/writeTransition.ts](../../../packages/entity/src/writeTransition.ts), [packages/guard/src/condition.ts](../../../packages/guard/src/condition.ts), [packages/mixins-ui/src/sheet.ts](../../../packages/mixins-ui/src/sheet.ts), [packages/remote/src/maintained/coverage.ts](../../../packages/remote/src/maintained/coverage.ts), [packages/sync/src/metakit.ts](../../../packages/sync/src/metakit.ts) | No | Yes, from core operator descriptors and build.call |
| `CommuteCondition` | Kernel | names conditions for two writes to commute | 0 | No | Yes, from the declared write-law table |
| `Direction` | Kernel | names the two monotonic directions | 0 | No | No, property vocabulary |
| `Domain` | Kernel | distinguishes laws valid over all values from integer-only laws | 0 | No | No, property vocabulary |
| `EnvOf` | Kernel | extracts an environment record from its Schemas | 0 | No | Yes, mapped Schema Type members |
| `Eq` | Kernel | equality constructors with MetaKit value semantics | 14 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/cart/checkout.ts](../../../examples/metakit/src/cart/checkout.ts), [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/techtree/index.ts](../../../examples/metakit/src/techtree/index.ts), [examples/metakit/src/techtree/rules.ts](../../../examples/metakit/src/techtree/rules.ts), [examples/metakit/src/treasury/index.ts](../../../examples/metakit/src/treasury/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [examples/todo-app/src/machine.ts](../../../examples/todo-app/src/machine.ts), [packages/entity/src/expr/logic.ts](../../../packages/entity/src/expr/logic.ts), [packages/entity/src/pins.ts](../../../packages/entity/src/pins.ts), [packages/entity/src/writeTransition.ts](../../../packages/entity/src/writeTransition.ts), [packages/mixins-ui/src/sheet.ts](../../../packages/mixins-ui/src/sheet.ts) | No | Yes, from core operator descriptors and build.call |
| `Expr` | Kernel | constructs, evaluates and analyzes typed expressions | 24 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/cart/checkout.ts](../../../examples/metakit/src/cart/checkout.ts), [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/techtree/catalog.ts](../../../examples/metakit/src/techtree/catalog.ts), [examples/metakit/src/techtree/index.ts](../../../examples/metakit/src/techtree/index.ts), [examples/metakit/src/techtree/rules.ts](../../../examples/metakit/src/techtree/rules.ts), [examples/metakit/src/treasury/index.ts](../../../examples/metakit/src/treasury/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [packages/agent/src/metakit.ts](../../../packages/agent/src/metakit.ts), [packages/entity/src/expr/operand.ts](../../../packages/entity/src/expr/operand.ts), [packages/entity/src/pairCheck.ts](../../../packages/entity/src/pairCheck.ts), [packages/entity/src/writeTransition.ts](../../../packages/entity/src/writeTransition.ts), [packages/form/src/metakit.ts](../../../packages/form/src/metakit.ts), [packages/guard/src/check.ts](../../../packages/guard/src/check.ts), [packages/remote/src/dependent.ts](../../../packages/remote/src/dependent.ts), [packages/remote/src/maintained/coverage.ts](../../../packages/remote/src/maintained/coverage.ts), [packages/ssr/src/binder.ts](../../../packages/ssr/src/binder.ts), [packages/ssr/src/binding.ts](../../../packages/ssr/src/binding.ts), [packages/ssr/src/static.ts](../../../packages/ssr/src/static.ts), [packages/successor/src/surface.ts](../../../packages/successor/src/surface.ts), [packages/surface/src/declared.ts](../../../packages/surface/src/declared.ts), [packages/sync/src/metakit.ts](../../../packages/sync/src/metakit.ts) | No | Yes, from Nodes, Paths and the readers in /build |
| `Expression` | Kernel | ties an inspectable node to its input and result types | 0 | No | No, typed expression contract |
| `FoldProperties` | Kernel | describes laws of a row fold | 0 | No | No, declared fold-law vocabulary |
| `IdempotentCondition` | Kernel | names conditions for an idempotent write | 0 | No | Yes, from the declared write-law table |
| `NoSupplied` | Kernel | spells the empty supplied-values type | 0 | No | Yes, empty mapped record |
| `Node` | Kernel | inspectable expression variants and node comparison | 36 · [packages/entity/src/environment.ts](../../../packages/entity/src/environment.ts), [packages/entity/src/evaluate.ts](../../../packages/entity/src/evaluate.ts), [packages/entity/src/expr/arithmetic.ts](../../../packages/entity/src/expr/arithmetic.ts), [packages/entity/src/expr/compare.ts](../../../packages/entity/src/expr/compare.ts), [packages/entity/src/expr/dependencies.ts](../../../packages/entity/src/expr/dependencies.ts), [packages/entity/src/expr/kind.ts](../../../packages/entity/src/expr/kind.ts), [packages/entity/src/expr/logic.ts](../../../packages/entity/src/expr/logic.ts), [packages/entity/src/expr/operand.ts](../../../packages/entity/src/expr/operand.ts), [packages/entity/src/expr/operator.ts](../../../packages/entity/src/expr/operator.ts), [packages/entity/src/expr/order.ts](../../../packages/entity/src/expr/order.ts), [packages/entity/src/expr/primitive.ts](../../../packages/entity/src/expr/primitive.ts), [packages/entity/src/expr/relation.ts](../../../packages/entity/src/expr/relation.ts), [packages/entity/src/expr/show.ts](../../../packages/entity/src/expr/show.ts), [packages/entity/src/expr/text.ts](../../../packages/entity/src/expr/text.ts), [packages/entity/src/expr/value.ts](../../../packages/entity/src/expr/value.ts), [packages/entity/src/judgeRun.ts](../../../packages/entity/src/judgeRun.ts), [packages/entity/src/pairCheck.ts](../../../packages/entity/src/pairCheck.ts), [packages/entity/src/pins.ts](../../../packages/entity/src/pins.ts), [packages/entity/src/queryErrors.ts](../../../packages/entity/src/queryErrors.ts), [packages/entity/src/reading.ts](../../../packages/entity/src/reading.ts), [packages/entity/src/text.ts](../../../packages/entity/src/text.ts), [packages/entity/src/write.ts](../../../packages/entity/src/write.ts), [packages/entity/src/writeTransition.ts](../../../packages/entity/src/writeTransition.ts), [packages/guard/src/check.ts](../../../packages/guard/src/check.ts), [packages/guard/src/condition.ts](../../../packages/guard/src/condition.ts), [packages/remote-drizzle/src/compile.ts](../../../packages/remote-drizzle/src/compile.ts), [packages/remote-drizzle/src/index.ts](../../../packages/remote-drizzle/src/index.ts), [packages/remote-drizzle/src/lowering.ts](../../../packages/remote-drizzle/src/lowering.ts), [packages/remote-drizzle/src/nodes.ts](../../../packages/remote-drizzle/src/nodes.ts), [packages/remote-drizzle/src/render.ts](../../../packages/remote-drizzle/src/render.ts), [packages/remote-drizzle/src/rewrites.ts](../../../packages/remote-drizzle/src/rewrites.ts), [packages/remote/src/maintained/aggregate.ts](../../../packages/remote/src/maintained/aggregate.ts), [packages/remote/src/maintained/coverage.ts](../../../packages/remote/src/maintained/coverage.ts), [packages/remote/src/maintained/reduce.ts](../../../packages/remote/src/maintained/reduce.ts), [packages/remote/src/optimistic.ts](../../../packages/remote/src/optimistic.ts), [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | Yes, identity counter and maps used by node comparison | No, kernel representation |
| `Num` | Kernel | numeric expression constructors with refusal rules | 13 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/cart/checkout.ts](../../../examples/metakit/src/cart/checkout.ts), [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/techtree/catalog.ts](../../../examples/metakit/src/techtree/catalog.ts), [examples/metakit/src/techtree/index.ts](../../../examples/metakit/src/techtree/index.ts), [examples/metakit/src/techtree/rules.ts](../../../examples/metakit/src/techtree/rules.ts), [examples/metakit/src/treasury/index.ts](../../../examples/metakit/src/treasury/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [packages/entity/src/expr/arithmetic.ts](../../../packages/entity/src/expr/arithmetic.ts), [packages/entity/src/write.ts](../../../packages/entity/src/write.ts), [packages/entity/src/writeTransition.ts](../../../packages/entity/src/writeTransition.ts) | No | Yes, from core operator descriptors and build.call |
| `OpProperties` | Kernel | describes operator laws and rewrite claims | 0 | No | No, declared operator-law vocabulary |
| `Opt` | Kernel | null-aware expression constructors | 5 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/techtree/rules.ts](../../../examples/metakit/src/techtree/rules.ts), [examples/todo-app/src/machine.ts](../../../examples/todo-app/src/machine.ts), [packages/entity/src/expr/logic.ts](../../../packages/entity/src/expr/logic.ts), [packages/entity/src/writeTransition.ts](../../../packages/entity/src/writeTransition.ts) | No | Yes, from core operator descriptors and build.call |
| `Ord` | Kernel | ordered comparisons as expressions | 3 · [packages/entity/src/expr/compare.ts](../../../packages/entity/src/expr/compare.ts), [packages/mixins-ui/src/sheet.ts](../../../packages/mixins-ui/src/sheet.ts), [packages/remote-drizzle/src/rewrites.ts](../../../packages/remote-drizzle/src/rewrites.ts) | No | Yes, from core operator descriptors and build.call |
| `Path` | Kernel | typed Schema path accessors and segment operations | 11 · [examples/foldkit/domains-plus/src/client/binder.ts](../../../examples/foldkit/domains-plus/src/client/binder.ts), [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [packages/entity/src/writeTransition.ts](../../../packages/entity/src/writeTransition.ts), [packages/remote/src/storePath.ts](../../../packages/remote/src/storePath.ts), [packages/ssr/src/binding.ts](../../../packages/ssr/src/binding.ts), [packages/ssr/src/static.ts](../../../packages/ssr/src/static.ts), [packages/successor/src/block.ts](../../../packages/successor/src/block.ts), [packages/sync/src/machine.ts](../../../packages/sync/src/machine.ts) | Yes, child accessor cache per path and process-wide brand symbols | Yes, from Schema ASTs and Node path constructors |
| `PathAccessor` | Kernel | projects a nested typed accessor over a value type | 0 | No | Yes, from Path, StatePath and a mapped type |
| `SchemaOf` | Kernel | combines structural Schema and synchronous decoder constraints | 1 · [examples/metakit/src/techtree/catalog.ts](../../../examples/metakit/src/techtree/catalog.ts) | No | Yes, intersection of Effect Schema constraints |
| `Sets` | Kernel | set-like operations over array expressions | 0 | No | Yes, from array and boolean operators with core set descriptors |
| `Side` | Kernel | identifies the operand position a law applies to | 0 | No | No, property vocabulary |
| `Str` | Kernel | text expression constructors | 10 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/techtree/catalog.ts](../../../examples/metakit/src/techtree/catalog.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [examples/todo-app/src/machine.ts](../../../examples/todo-app/src/machine.ts), [packages/entity/src/expr/compare.ts](../../../packages/entity/src/expr/compare.ts), [packages/entity/src/expr/operand.ts](../../../packages/entity/src/expr/operand.ts), [packages/entity/src/expr/text.ts](../../../packages/entity/src/expr/text.ts), [packages/entity/src/text.ts](../../../packages/entity/src/text.ts), [packages/entity/src/write.ts](../../../packages/entity/src/write.ts), [packages/remote-drizzle/src/compile.ts](../../../packages/remote-drizzle/src/compile.ts) | No | Yes, from core operator descriptors and build.call |
| `Time` | Kernel | epoch and calendar-time expression constructors | 1 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts) | No | Yes, from core operator descriptors and build.call |
| `Transition` | Kernel | constructs and runs guarded single steps with writes and emits | 23 · [examples/foldkit/domains-plus/src/client/binder.ts](../../../examples/foldkit/domains-plus/src/client/binder.ts), [examples/foldkit/domains-plus/src/client/chunks/addDomain.ts](../../../examples/foldkit/domains-plus/src/client/chunks/addDomain.ts), [examples/foldkit/domains-plus/src/client/machine.ts](../../../examples/foldkit/domains-plus/src/client/machine.ts), [examples/metakit/src/cart/checkout.ts](../../../examples/metakit/src/cart/checkout.ts), [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts), [examples/metakit/src/techtree/index.ts](../../../examples/metakit/src/techtree/index.ts), [examples/metakit/src/treasury/index.ts](../../../examples/metakit/src/treasury/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [examples/todo-app/src/machine.ts](../../../examples/todo-app/src/machine.ts), [packages/entity/src/writeTransition.ts](../../../packages/entity/src/writeTransition.ts), [packages/form/src/metakit.ts](../../../packages/form/src/metakit.ts), [packages/metakit/bench/observed-writes.bench.ts](../../../packages/metakit/bench/observed-writes.bench.ts), [packages/mixins-ui/src/sheet.ts](../../../packages/mixins-ui/src/sheet.ts), [packages/mixins-ui/src/windowList.ts](../../../packages/mixins-ui/src/windowList.ts), [packages/remote/src/maintained/coverage.ts](../../../packages/remote/src/maintained/coverage.ts), [packages/ssr/src/binder.ts](../../../packages/ssr/src/binder.ts), [packages/successor/src/block.ts](../../../packages/successor/src/block.ts), [packages/surface/src/declared.ts](../../../packages/surface/src/declared.ts), [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts), [packages/sync/src/machine.ts](../../../packages/sync/src/machine.ts), [packages/sync/src/metakit.ts](../../../packages/sync/src/metakit.ts) | Yes, module-level WeakMap of Schema value acceptors | No, reference step semantics |
| `TransitionDef` | Kernel | types the state, input, supplied values and emits of a transition | 0 | No | No, transition definition contract |
| `Verdict` | Kernel | says whether a predicate holds: true, false (false, null or refused somewhere) or unknown, with the evidence behind it | 23 · [examples/entity/src/language.ts](../../../examples/entity/src/language.ts), [examples/entity/src/languageApp.ts](../../../examples/entity/src/languageApp.ts), [examples/entity/src/questions.ts](../../../examples/entity/src/questions.ts), [packages/agent/src/metakit.ts](../../../packages/agent/src/metakit.ts), [packages/entity/src/enumerate.ts](../../../packages/entity/src/enumerate.ts), [packages/entity/src/evaluate.ts](../../../packages/entity/src/evaluate.ts), [packages/entity/src/judgeRun.ts](../../../packages/entity/src/judgeRun.ts), [packages/entity/src/laws.ts](../../../packages/entity/src/laws.ts), [packages/entity/src/pairCheck.ts](../../../packages/entity/src/pairCheck.ts), [packages/entity/src/refine.ts](../../../packages/entity/src/refine.ts), [packages/form/src/metakit.ts](../../../packages/form/src/metakit.ts), [packages/guard/src/agent.ts](../../../packages/guard/src/agent.ts), [packages/guard/src/check.ts](../../../packages/guard/src/check.ts), [packages/guard/src/condition.ts](../../../packages/guard/src/condition.ts), [packages/guard/src/may.ts](../../../packages/guard/src/may.ts), [packages/remote/src/can.ts](../../../packages/remote/src/can.ts), [packages/remote/src/canOf.ts](../../../packages/remote/src/canOf.ts), [packages/remote/src/maintained/coverage.ts](../../../packages/remote/src/maintained/coverage.ts), [packages/remote/src/matching.ts](../../../packages/remote/src/matching.ts), [packages/remote/src/mutation.ts](../../../packages/remote/src/mutation.ts), [packages/remote/src/whyReasons.ts](../../../packages/remote/src/whyReasons.ts), [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts), [packages/sync/src/metakit.ts](../../../packages/sync/src/metakit.ts) | No | No, kernel verdict vocabulary |
| `WayOfWriting` | Kernel | names the supported write shapes | 1 · [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | No | Yes, from the supported Transition write variants |
| `WriteProperties` | Kernel | describes commute and idempotence claims for a write shape | 1 · [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | No | No, declared write-law vocabulary |
| `addWrites` | Kernel | publishes the guarded commutation law for add | 1 · [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | No | Yes, from numeric addition laws and the integer range condition |
| `anyFold`, `everyFold`, `countFold`, `sumFold`, `minFold`, `maxFold`, `reduceFold`, `findFold`, `keepFold`, `patchFold` | Kernel | the folds a `Rows` node holds, each its id with its reference evaluation and partial judgement | 1 · [packages/entity/src/expr/relation.ts](../../../packages/entity/src/expr/relation.ts) | No | No, the reference reading of each fold |
| `combineWrites` | Kernel | publishes laws conditional on the combining operation | 1 · [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | No | No, write-law declaration |
| `foldProperties` | Kernel | collects the declared laws of built-in folds | 0 | No | Yes, partly from the underlying operation laws plus fold-specific facts |
| `foldPropertiesOf` | Kernel | looks up built-in laws or reads custom reduce claims | 0 | No | Yes, from foldProperties and reduceProperties |
| `opProperties` | Kernel | joins rewrite laws and algebraic claims by core operator | 0 | No | Yes, from the kernel law and algebra tables |
| `reduceProperties` | Kernel | projects reduce-fold laws out of a foreign operation's claims the rewrite policy applies | 2 · [packages/remote/src/maintained/reduce.ts](../../../packages/remote/src/maintained/reduce.ts), [packages/remote/src/maintained/classify.ts](../../../packages/remote/src/maintained/classify.ts) | No | Yes, from the operation claims and RewritePolicy.applies |
| `setWrites` | Kernel | exposes the same-literal commutation row on its own | 1 · [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | No | Yes, from the set row of writeProperties |
| `writeProperties` | Kernel | collects conditional laws by write shape | 0 | No | No, authored write laws |

## `@doeixd/metakit/abstract`

Entry source [src/abstract.ts](../src/abstract.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `Abstract` | Adapters and tooling | interval and zone analysis of expressions and transitions | 3 · [packages/entity/src/pairCheck.ts](../../../packages/entity/src/pairCheck.ts), [packages/remote/src/maintained/coverage.ts](../../../packages/remote/src/maintained/coverage.ts), [packages/sync/src/metakit.ts](../../../packages/sync/src/metakit.ts) | No | Yes, from Nodes, Paths and Verdict with the abstract domains |
| `Interval` | Adapters and tooling | numeric bounds and their abstract arithmetic | 0 | No | No, abstract-domain rules |
| `ZERO` | Adapters and tooling | names the distinguished zero variable of a Zone | 0 | No | No, zone representation convention |
| `Zone` | Adapters and tooling | tracks difference constraints and detects empty zones | 0 | Yes, matrix, closure flag and emptiness flag per zone | No, mutable difference-bound domain implementation |
| `covers` | Adapters and tooling | says whether a value is one a reader's answer covers: admitted by `Schema.is` and plain data in its declared form, with no key its Schema does not declare | 0 | No | Yes, from the whole check and Effect's parse with `onExcessProperty: 'error'` |

The checker has two doors (row 64). `Abstract` is what a caller asks: the three checks, `fieldsOf`, which returns a read-only map of what each Schema says of the paths under its prefix, and the types they mention. `test/base-boundary.test.ts` holds `abstract/check.ts` to this list.

### Names exported by `Abstract`

`checkInvariant`, `checkGoal`, `checkTransition`, `facts`, `fieldsOf`, `FactsOptions`, `FieldInfo`, `FieldKind`, `GoalEnv`, `Slice`, `SlicedFactsOptions`, `Witness`

MetaKit's own readers (`policy.ts`, `prove/`, `conformance.ts`, `conformanceSamples.ts`) take the rest from `src/abstract/readers.ts`, which no `package.json` entry exports and no entry may re-export: `AbstractState`, `abstractOps` with `AbstractOp`, `PredicateOp` and `TermOp`, `ordered`, `noCandidate`, `afterWrites`, `project`, `Write`, `Unfollowable`, `checkTransitionGaps`, `ResultFit` with `resultFit`, and `Absent` with `absentForms` and `takesAbsence` (which absent forms a field takes). `transitionWrites.ts` needs only the published face. `prove/` is guarded the same way: `prove.ts` is its published door, and `src/prove/readers.ts` gives conformance `refute` and `holdsOf`.

## `@doeixd/metakit/aggregates`

Entry source [src/aggregates.ts](../src/aggregates.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `Aggregate` | Standard library | unites the supported aggregate shapes | 0 | No | Yes, union of the six aggregate interfaces |
| `Any` | Standard library | types a predicate aggregate with a join operation | 1 · [packages/remote/src/maintained/aggregate.ts](../../../packages/remote/src/maintained/aggregate.ts) | No | Yes, from the semilattice interface and any tag |
| `Count` | Standard library | types count with an optional filter and inverse deltas | 1 · [packages/remote/src/maintained/aggregate.ts](../../../packages/remote/src/maintained/aggregate.ts) | No | Yes, from the group interface and count predicate |
| `Every` | Standard library | types a universal predicate aggregate with a meet operation | 1 · [packages/remote/src/maintained/aggregate.ts](../../../packages/remote/src/maintained/aggregate.ts) | No | Yes, from the semilattice interface and every tag |
| `Max` | Standard library | types a nullable maximum with a semilattice join | 1 · [packages/remote/src/maintained/aggregate.ts](../../../packages/remote/src/maintained/aggregate.ts) | No | Yes, from the semilattice interface and max tag |
| `Min` | Standard library | types a nullable minimum with a semilattice meet | 1 · [packages/remote/src/maintained/aggregate.ts](../../../packages/remote/src/maintained/aggregate.ts) | No | Yes, from the semilattice interface and min tag |
| `Sum` | Standard library | types integer sum with inverse deltas | 1 · [packages/remote/src/maintained/aggregate.ts](../../../packages/remote/src/maintained/aggregate.ts) | No | Yes, from the group interface and sum tag |
| `any` | Standard library | pairs existential evaluation with a merge law | 0 | No | Yes, from a row predicate and boolean disjunction |
| `count` | Standard library | pairs row counting with additive deltas | 1 · [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts) | No | Yes, from a predicate or unit contribution and integer addition |
| `every` | Standard library | pairs universal evaluation with a merge law | 0 | No | Yes, from a row predicate and boolean conjunction |
| `max` | Standard library | pairs maximum evaluation with a merge law | 0 | No | Yes, from a numeric term and nullable maximum |
| `min` | Standard library | pairs minimum evaluation with a merge law | 0 | No | Yes, from a numeric term and nullable minimum |
| `sum` | Standard library | checks integer contributions and builds additive deltas | 2 · [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts) | No | Yes, from integer expressions and addition/subtraction |

## `@doeixd/metakit/aggregates/sql`

Entry source [src/aggregatesSql.ts](../src/aggregatesSql.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `AggregateSqlOptions` | Adapters and tooling | configures dialect, column names and SQLite integer bounds for an aggregate | 0 | No | Yes, from the aggregate lowerer's subset of SQL options |
| `AggregateSql` | Adapters and tooling | an aggregate's SQL value beside the SQL that says `evaluate` refuses | 0 | No | No, it is the result `toSql` returns |
| `toSql` | Adapters and tooling | lowers an aggregate contribution and fold to SQL, and the test of its refusal | 0 | No | Yes, from expression lowering plus fold-specific SQL and bounds checks |

## `@doeixd/metakit/artifact`

Entry source [src/artifact.ts](../src/artifact.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `AllowlistPolicy` | Adapters and tooling | sets admitted core and foreign wire operators | 0 | No | Yes, from operator references and registry keys |
| `ArtifactDecodeError` | Adapters and tooling | identifies the phase and detail of a wire decode failure | 0 | No | No, typed codec diagnostic |
| `ArtifactError` | Adapters and tooling | unites codec and registry failures | 0 | No | Yes, union of the exported error classes |
| `ArtifactFingerprint` | Adapters and tooling | brands a canonical portable-artifact digest | 0 | No | Yes, from the fingerprint return type |
| `ArtifactLimitError` | Adapters and tooling | identifies the wire budget that was exceeded | 0 | No | No, typed codec diagnostic |
| `ArtifactLimits` | Adapters and tooling | bounds depth, node count and string length | 0 | No | No, wire resource policy |
| `CODEC_VERSION` | Adapters and tooling | identifies the current artifact wire version | 0 | No | No, wire format choice |
| `DEFAULT_LIMITS` | Adapters and tooling | supplies the codec's default budgets | 0 | No | No, authored resource limits |
| `DecodeBaseOptions` | Adapters and tooling | declares result Schema, registry, allowlist and limits | 0 | No | Yes, from exported codec config types and result Schema |
| `DecodeEnvOptions` | Adapters and tooling | binds a decoded expression to named Schema slices | 0 | No | Yes, codec base options plus a Schema record |
| `DecodeSchemaOptions` | Adapters and tooling | binds a decoded expression to one Schema | 0 | No | Yes, codec base options plus an environment Schema |
| `DuplicateOperationError` | Adapters and tooling | reports conflicting declarations for one operation identity | 0 | No | No, typed registry diagnostic |
| `EncodeOptions` | Adapters and tooling | configures encoder budget overrides | 0 | No | Yes, partial ArtifactLimits in an options record |
| `EvidenceKey` | Adapters and tooling | brands the digest that identifies cached reader evidence | 0 | No | Yes, from the inner evidenceKey result type |
| `EvidenceKeyInput` | Adapters and tooling | declares the artifact, reader and assumptions that affect the evidence digest | 0 | No | No, evidence identity contract |
| `Hash` | Adapters and tooling | the one hashing module: canonical JSON, domain tags, SHA-256 and the typed no-hash reason | 0 | No | No, the hashing format |
| `OperationRegistry` | Adapters and tooling | exposes read-only operation lookup by id and version | 0 | No | Yes, from operation definitions indexed by identity |
| `PortableArtifact` | Adapters and tooling | validates and types the version-two envelope: the node table | 0 | No | Yes, from ArtifactEntry and the version choice |
| `ArtifactEntry` | Adapters and tooling | validates and types one node of the table: its own fields, children by index, a path's read and a call's meaning | 0 | No | Yes, from tagged Effect Schemas over indices |
| `PortableLiteral` | Adapters and tooling | validates and types recursive wire literal values | 0 | No | Yes, from Effect Schema's literal, list and record combinators |
| `PortableOpRef` | Adapters and tooling | validates and types core and versioned foreign references | 0 | No | Yes, from tagged Effect Schemas for the two wire references |
| `RegistrySource` | Adapters and tooling | accepts an operation or a collection exposed by a language | 0 | No | Yes, from AnyOperation and the operations field of Language |
| `UnknownOperationError` | Adapters and tooling | distinguishes unknown, unregistered and disallowed operators | 0 | No | No, typed codec diagnostic |
| `UnsupportedNodeError` | Adapters and tooling | identifies a node or literal the wire format cannot carry | 0 | No | No, typed codec diagnostic |
| `canonicalJson` | Adapters and tooling | writes an artifact's canonical JSON | 0 | No | Yes, Hash.canonical of the artifact |
| `decodeExpr` | Adapters and tooling | validates a wire expression against named Schema slices | 0 | No | Yes, from decodeForSchema with the slices assembled as a struct |
| `decodeForSchema` | Adapters and tooling | rebuilds a validated portable expression against input and output Schemas | 0 | No | Yes, from the wire Schemas, registry, node builders and boundary checks |
| `decodeValue` | Adapters and tooling | copies outside data once within limits and reads the copy with the caller's own Schema | 0 | No | No, the copy (`takeWire`) is internal: a decoder over a live value reads it more than once |
| `DecodeValueOptions` | Adapters and tooling | names the Schema and the limits of `decodeValue` | 0 | No | No, options type |
| `emptyRegistry` | Adapters and tooling | provides a lookup with zero foreign operations | 0 | No | Yes, from registry with no definitions |
| `encodeExpr` | Adapters and tooling | validates and serializes inspectable expressions as portable data | 0 | No | Yes, from a Node walk, wire constructors and budget checks |
| `evidenceKey` | Adapters and tooling | hashes reader context and stable implementation identities | 0 | No | Yes, from evidence inputs and Hash.digest |
| `fingerprint` | Adapters and tooling | hashes an expression or an artifact: its root node's hash | 0 | No | Yes, from the node table and Hash.digest |
| `registry` | Adapters and tooling | indexes operations and rejects incompatible duplicate identities | 0 | No | Yes, from Operation identities and signature comparison |

## `@doeixd/metakit/build`

Entry source [src/build.ts](../src/build.ts).

Entity and Remote Drizzle import individual core descriptors to build calls and match operators. Remote and Remote Drizzle import `RewritePolicy` to check whether they may use a foreign law. These named exports reuse the existing values and let esbuild drop the unused members of `Eq`, `Ord`, `Opt` and `Expr`. In the Cloudflare Worker, those imports saved 45,748 raw bytes in a same-machine comparison.

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `ARRAY_INDEX` | Kernel | names a list's element in a path segment | 0 | No | No, the path segment rule |
| `EnvOfInput` | Kernel | gives the environment an expression or literal argument needs | 0 | No | Yes, conditional type over Expression |
| `ExprInput` | Kernel | lets builders accept a literal or an expression | 0 | No | Yes, union of the result type and Expression |
| `ForeignImplementation` | Kernel | types the evaluator hook for a foreign operation | 0 | No | No, reader implementation contract |
| `ForeignImplementations` | Kernel | types reader lookup by foreign operation identity | 2 · [packages/entity/src/judgeRun.ts](../../../packages/entity/src/judgeRun.ts), [packages/entity/src/reading.ts](../../../packages/entity/src/reading.ts) | No | Yes, record of ForeignImplementation |
| `NullOf` | Kernel | adds null to a result type when an argument may be null | 0 | No | Yes, conditional type over ValueOfInput |
| `Settled` | Kernel | represents known outcomes or open terms with read paths | 2 · [packages/entity/src/judgeRun.ts](../../../packages/entity/src/judgeRun.ts), [packages/guard/src/condition.ts](../../../packages/guard/src/condition.ts) | No | No, partial evaluator outcome vocabulary |
| `ValueOfInput` | Kernel | gives the value type of an expression or literal argument | 0 | No | Yes, conditional type over Expression |
| `applyForeign` | Kernel | performs the reference foreign lookup and call with refusal rules | 2 · [packages/remote/src/maintained/reduce.ts](../../../packages/remote/src/maintained/reduce.ts), [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | No | No, reference foreign-call semantics |
| `call` | Kernel | builds an expression from an operator descriptor and checks core arity | 0 | No | Yes, from toNode, Node call constructors, arity and wrap |
| `canonicalDistinctKey` | Kernel | maps a `countDistinct` value to its canonical tagged key, `null`, or refusal | 0 | No | No, reference `countDistinct` key rule |
| `caseProblem` | Kernel | says what is wrong with a `Match`'s case labels, as the builders check them | 0 | No | No, the builders' label rule |
| `coreArity` | Kernel | gives the argument count of each core operator | 0 | No | Yes, from the core operator table |
| `coreOps` | Kernel | indexes descriptors for every primitive operator | 0 | No | Yes, from the built-in operator descriptors |
| `declaresNoNul` | Kernel | says whether a Schema check refuses text holding a NUL | 0 | No | Yes, from the `metakit/domain` annotation |
| `describedPath` | Kernel | makes a path of its parts with the Schema of its place | 0 | No | Yes, from Node.Path |
| `emitFieldsProblem` | Kernel | says why an emitted record cannot hold the field names given | 0 | No | No, the builder's emit rule |
| `evalNode` | Kernel | runs any raw node against a concrete environment | 2 · [packages/entity/src/evaluate.ts](../../../packages/entity/src/evaluate.ts), [packages/entity/src/write.ts](../../../packages/entity/src/write.ts) | No | No, reference expression evaluator |
| `evaluateWith` | Kernel | evaluates a raw node for a step, a write's value as it is stored | 1 · [packages/entity/src/pairCheck.ts](../../../packages/entity/src/pairCheck.ts) | No | No, reference expression evaluator |
| `foreignArgsWithin` | Kernel | says whether each argument of a custom call is known to be within its argument Schema | 0 | No | Yes, from the operation's argument Schemas and each argument's value or Schema |
| `formatValue` | Kernel | writes any value into a refusal's detail | 0 | No | No, reference formatting rule |
| `Facts` | Kernel | exposes static facts about terms, Schemas and values | 1 · [packages/guard/src/condition.ts](../../../packages/guard/src/condition.ts) | No | Yes, from node and Schema traversal |
| `isCoreOpId` | Kernel | says whether a string names a core operator | 0 | No | Yes, from the core operator table |
| `isEffectCause` | Kernel | says whether Effect made a value as a `Cause` | 0 | No | Yes, from the prototype Effect gives its values |
| `isEffectOption` | Kernel | says whether Effect made a value as an `Option` | 0 | No | Yes, from the prototype Effect gives its values |
| `isEffectRedacted` | Kernel | says whether Effect made a value as a `Redacted` | 0 | No | Yes, from the prototype Effect gives its values |
| `isExpr` | Kernel | recognizes an expression this copy made | 5 · [packages/entity/src/expr/dependencies.ts](../../../packages/entity/src/expr/dependencies.ts), [packages/entity/src/expr/operand.ts](../../../packages/entity/src/expr/operand.ts), [packages/entity/src/expr/relation.ts](../../../packages/entity/src/expr/relation.ts), [packages/entity/src/expr/show.ts](../../../packages/entity/src/expr/show.ts), [packages/entity/src/sets.ts](../../../packages/entity/src/sets.ts) | No | Yes, from Path.ExprTypeId |
| `isPlainObject` | Kernel | says whether a value is a plain record | 0 | No | Yes, from the value's prototype |
| `joinedReadForms` | Kernel | gives the read forms of a path read on to a new end | 0 | No | Yes, from formsJoined and readForms |
| `judgeNode` | Kernel | converts partial boolean evaluation to a Verdict | 1 · [packages/guard/src/condition.ts](../../../packages/guard/src/condition.ts) | No | Yes, from settleNode and Verdict |
| `matchArm` | Kernel | chooses the branch a `Match` takes, or the null or refusal it gives | 0 | No | No, reference arm rule |
| `matchSubject` | Kernel | preserves the subject's declared fields for `matchArm` | 0 | No | No, reference read rule |
| `normalizeRead` | Kernel | reads `-0` as `0` as the reference reader does | 0 | No | No, reference read rule |
| `nodeOf` | Kernel | gives the node of a term this copy made, and throws for any other value | 0 | No | No, the record of what this copy made |
| `pathReadOf` | Kernel | gives what a path's reads and writes need of a Schema | 0 | No | No, the path's record of its Schema |
| `readForms` | Kernel | gives the read forms of a path node built by hand from its end Schema | 0 | No | Yes, from formOf |
| `readHeld` | Kernel | gives a held value as a read gives it | 0 | No | No, reference read rule |
| `readWhole` | Kernel | gives what a place holds as a term reads it | 0 | No | No, reference read rule |
| `sameRead` | Kernel | compares the two logical reads at a declared place | 0 | No | No, reference equality domain |
| `readBy` | Kernel | gives what a place holds, still knowing what it was read from | 0 | No | No, reference read rule |
| `givenTo` | Kernel | says what a write takes of a value read elsewhere | 0 | No | No, reference read rule |
| `openedFor` | Kernel | says what a reader outside of terms takes of a value a term holds | 0 | No | No, reference read rule |
| `selectionOf` | Kernel | gives a reader source positions and deferred term reads for a stable selection | 0 | No | No, reference read rule |
| `madeOf` | Kernel | makes a record that keeps how its fields were read | 0 | No | No, reference read rule |
| `movesAsHeld` | Kernel | says whether a value moved between two places stays as held | 0 | No | No, reference read rule |
| `heldAs` | Kernel | gives the declaration behind a list a path reads | 0 | No | No, reference read rule |
| `unheld` | Kernel | gives a value with each table in it as its rows | 0 | No | No, reference read rule |
| `carriedRecords` | Kernel | gives the record Schemas a term carries | 0 | No | No, reference read rule |
| `passesRefusal` | Kernel | says whether a call may answer past a refused value | 0 | No | No, reference read rule |
| `dataCheckOf` | Kernel | gives the check of a Schema as data | 0 | No | No, reference read rule |
| `keyCheckOf` | Kernel | gives the check of a record's keys as data | 0 | No | No, reference read rule |
| `readLiteral` | Kernel | gives the literal to put in place of a read of a value that is known | 0 | No | No, reference read rule |
| `readPath` | Kernel | reads a path from the environment or its binder | 0 | No | No, reference read rule |
| `replaceReads` | Kernel | puts terms in place of reads, each read by its path's forms | 0 | No | No, reference read rule |
| `withValues` | Kernel | puts values in place of reads, each read by its path's forms | 0 | No | No, reference read rule |
| `readSegments` | Kernel | reads the value at a path's segments as the reference reader does | 0 | No | No, reference read rule |
| `readsOfNode` | Kernel | gathers static read paths or reports unbounded reads | 1 · [packages/guard/src/check.ts](../../../packages/guard/src/check.ts) | No | Yes, from traversal of Nodes and opaque read declarations |
| `readsRows` | Kernel | names the list a core call takes by its positions | 0 | No | No, reference read rule |
| `refuseClaim` | Kernel | refuses a value that carries a term's mark and was not made here | 1 · [packages/entity/src/expr/operand.ts](../../../packages/entity/src/expr/operand.ts) | No | No, the record of what this copy made |
| `residualizeNode` | Kernel | substitutes known inputs and applies permitted rewrites | 1 · [packages/remote-drizzle/src/lowering.ts](../../../packages/remote-drizzle/src/lowering.ts) | No | Yes, from the node evaluator, operator laws and substitutions |
| `settleNode` | Kernel | evaluates known parts and reports what leaves the rest open | 2 · [packages/entity/src/judgeRun.ts](../../../packages/entity/src/judgeRun.ts), [packages/guard/src/condition.ts](../../../packages/guard/src/condition.ts) | No | Yes, from partial evaluation and remaining node reads |
| `takesReading` | Kernel | identifies operands an operator can use without a whole read | 0 | No | No, reference operand rule |
| `toNode` | Kernel | converts a literal or expression to a raw node | 0 | No | Yes, from isExpr and the literal node constructor |
| `valueOf` | Kernel | gives what a literal or opaque result reads as | 0 | No | No, reference read rule |
| `wrap` | Kernel | gives a raw node the typed expression wrapper | 7 · [packages/entity/src/context.ts](../../../packages/entity/src/context.ts), [packages/entity/src/expr/operand.ts](../../../packages/entity/src/expr/operand.ts), [packages/entity/src/expr/value.ts](../../../packages/entity/src/expr/value.ts), [packages/guard/src/check.ts](../../../packages/guard/src/check.ts), [packages/remote-drizzle/src/compile.ts](../../../packages/remote-drizzle/src/compile.ts), [packages/remote-drizzle/src/index.ts](../../../packages/remote-drizzle/src/index.ts), [packages/remote/src/maintained/coverage.ts](../../../packages/remote/src/maintained/coverage.ts) | No | Yes, from Path.ExprTypeId and the expression shape |
| `writeTargetsProblem` | Kernel | says why one step cannot write the targets given | 0 | No | No, the builder's write rule |

## `@doeixd/metakit/conformance`

Entry source [src/conformance.ts](../src/conformance.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `OpFailure` | Adapters and tooling | records an operator counterexample and its operands | 0 | No | No, conformance report contract |
| `OpReport` | Adapters and tooling | summarizes sampled operator parity | 0 | No | Yes, from OpFailure plus id, count and status |
| `OperationReport` | Adapters and tooling | collects sampled claim failures and discharges | 0 | No | Yes, from the operation check and Temporal discharges |
| `Outcome` | Adapters and tooling | puts value, null and refusal into one comparison input | 0 | No | Yes, Effect Result over nullable values and Node.Refusal |
| `ParityRunner` | Adapters and tooling | specifies batched evaluation for a SQL dialect | 0 | No | No, target runner contract |
| `PropertyFailure` | Adapters and tooling | records operands that violate a named law | 0 | No | Yes, from OpProperties keys and sample labels |
| `PropertyReport` | Adapters and tooling | summarizes a law check and its failures | 0 | No | Yes, from PropertyFailure plus subject, count and status |
| `WriteReport` | Adapters and tooling | summarizes sampled write-law checks | 0 | No | Yes, from write shapes, law conditions and counterexamples |
| `checkAllFoldProperties` | Adapters and tooling | checks every built-in fold-law row | 0 | No | Yes, maps checkFoldProperties over foldProperties |
| `checkAllOps` | Adapters and tooling | checks every primitive operator | 0 | No | Yes, maps checkOpSoundness over coreOps |
| `checkAllProperties` | Adapters and tooling | checks all primitive algebraic claims | 0 | No | Yes, maps checkProperties over core descriptors and laws |
| `checkAllWriteProperties` | Adapters and tooling | checks every built-in write-law row | 0 | No | Yes, maps checkWriteProperties over writeProperties |
| `checkFoldProperties` | Adapters and tooling | checks declared fold laws over evaluator samples | 0 | No | Yes, from sample folds, the evaluator and fold claims |
| `checkMachineMigration` | Adapters and tooling | tries each arm a machine migration marks as commuting, by both orders of step and migration | 0 | No | Yes, from Transition.step, Migration.run, the history upcast and drawn values |
| `checkOpSoundness` | Adapters and tooling | runs operator parity checks on an edge-case corpus | 0 | No | Yes, from the evaluator, readers and the operand corpus |
| `checkOperation` | Adapters and tooling | checks custom claims and optional SQL parity and attests sampled laws | 1 · [packages/entity/src/conformance/index.ts](../../../packages/entity/src/conformance/index.ts) | No | Yes, from operation calls, samples, claim equations and temporal evidence |
| `checkProperties` | Adapters and tooling | checks an operator's declared laws against samples | 0 | No | Yes, from the core evaluator and sampled property equations |
| `checkResidualizeSoundness` | Adapters and tooling | checks residual evaluation and definite judgments against evaluation | 0 | No | Yes, from generated environments, a mask, and the evaluator and partial readers |
| `checkWriteProperties` | Adapters and tooling | checks write-law claims against actual steps | 0 | No | Yes, from sampled states and Transition.step |
| `lawObligations` | Adapters and tooling | collects required law evidence for reachable custom operations | 1 · [packages/entity/src/conformance/index.ts](../../../packages/entity/src/conformance/index.ts) | No | Yes, from operation reachability, claims and table or dialect identity |
| `residualSettled` | Adapters and tooling | reports what remains open after residualizing | 0 | No | Yes, from residualizeNode and inspection of the residual |
| `residualVerdict` | Adapters and tooling | classifies the residual of a boolean expression | 0 | No | Yes, from residualSettled and Verdict |
| `sameOutcome` | Adapters and tooling | compares evaluator answers with refusal semantics | 0 | No | Yes, from value equality and refusal comparison |
| `bundleVectors` | Adapters and tooling | records the reference's answer for each call of a bundle, as a reader outside JavaScript is held to it | 0 | No | Yes, from readSegments, slotProblem, evalNode and evaluateStep |
| `slotProblem` | Adapters and tooling | says why a host refuses a value in a bundle slot | 0 | No | Yes, from the slot's kind, nullability and literals and inadmissibleText |
| `BundleVector` | Adapters and tooling | one call of a bundle and its answer | 0 | No | No, the corpus's vector contract |
| `BundleOutcome` | Adapters and tooling | a value, a refusal, a step's guard, refusal or writes and records, or a call outside the profile | 0 | No | No, the corpus's answer contract |
| `EmittedRecord` | Adapters and tooling | an emitted record's tag and field values | 0 | No | Yes, from Transition.emit records |
| `Scalar` | Adapters and tooling | the values a profile slot holds | 0 | No | Yes, number, boolean or string |

## `@doeixd/metakit/domain`

Entry source [src/domain.ts](../src/domain.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `CalendarDay` | Standard library | adds UTC calendar-day codecs, conversions and typed date arithmetic | 3 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [packages/form/src/metakit.ts](../../../packages/form/src/metakit.ts) | No, the brand symbol is local to its module | Yes, from integer Schema, time operators and ISO conversion |
| `CalendarDayValue` | Standard library | brands an integer epoch day | 0 | No | Yes, from the CalendarDay Schema type |
| `Decimal` | Standard library | adds scaled integer Schemas, formatting and fixed-point arithmetic | 2 · [examples/metakit/src/treasury/index.ts](../../../examples/metakit/src/treasury/index.ts), [packages/form/src/metakit.ts](../../../packages/form/src/metakit.ts) | No, the brand symbol is local to its module | Yes, from integer Schema, fixed-point math and numeric expressions |
| `DecimalValue` | Standard library | brands an integer with a decimal scale | 0 | No | Yes, from Decimal.make's Schema type |
| `Domain` | Standard library | reads shared domain metadata from Schemas | 1 · [packages/form/src/metakit.ts](../../../packages/form/src/metakit.ts) | No | Yes, from Schema AST annotations |
| `Id` | Standard library | builds and validates entity-branded string identifiers | 0 | No | Yes, from string Schema constraints and a brand |
| `IdOptions` | Standard library | selects prefix and length constraints for an identifier | 0 | No | No, identifier constructor options |
| `IdValue` | Standard library | brands a string with an entity name | 0 | No | Yes, from Id.make's Schema type |
| `Money` | Standard library | adds currency- and scale-aware integer Schemas and arithmetic | 4 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [examples/metakit/src/treasury/index.ts](../../../examples/metakit/src/treasury/index.ts) | No, the brand symbol is local to its module | Yes, from fixed-point units, Schema annotations and numeric expressions |
| `MoneyValue` | Standard library | brands an integer with currency and scale | 0 | No | Yes, from Money.make's Schema type |
| `OrderedEnum` | Standard library | uses declaration order for comparisons over literal strings | 2 · [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts) | No | Yes, from Schema.Literals and a rank map with numeric comparisons |
| `OrderedEnumDef` | Standard library | types a literal enum with ordered expression comparisons | 0 | No | Yes, from OrderedEnum.make's return type |
| `Ordinal` | Standard library | creates fractional ordering keys and compares them in expressions | 0 | No | Yes, from branded string Schema, base-62 key math and text comparison |
| `OrdinalValue` | Standard library | brands a nonempty base-62 ordering key | 0 | No | Yes, from Ordinal.schema's type |
| `Text` | Standard library | supplies a string Schema excluding NUL | 3 · [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [packages/entity/src/expr/operand.ts](../../../packages/entity/src/expr/operand.ts) | No | Yes, from Schema.String with a check and annotation |

## `@doeixd/metakit/fn`

Entry source [src/fn.ts](../src/fn.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `ArgInputs` | Standard library | types literal and symbolic named arguments including optional keys | 0 | No | Yes, from parameter Schemas and ExprInput |
| `DEFAULT_MAX_EXPANSION_NODES` | Standard library | sets the default bound on iterate unrolling | 0 | No | No, chosen expansion budget |
| `DeferredArgs` | Standard library | requires an expression for every named parameter | 0 | No | Yes, a record keyed by parameter names |
| `EnsuresEnv` | Standard library | structures postcondition inputs as parameters and result | 0 | No | Yes, record of ParamValues and result |
| `EnsuresPaths` | Standard library | exposes typed accessors to postcondition inputs | 0 | No | Yes, PathAccessor over EnsuresEnv fields |
| `Fn` | Standard library | combines callable expression substitution with contract-aware execution | 0 | No | No, callable contract and composition protocol |
| `FnContractError` | Standard library | reports which function contract phase failed | 0 | No | No, typed contract diagnostic |
| `FnObligation` | Standard library | describes guarded intermediate checks kept by composition | 0 | No | No, obligation contract between function builders and readers |
| `FnSpec` | Standard library | supports building the signature and contracts before the body | 0 | No | Yes, from function parts and a staged builder |
| `Fn.deferred` | Standard library | builds a guarded call over expressions and reports checks it cannot state as a Result failure | 0 | No | Yes, from function substitution and guards |
| `Guard` | Standard library | describes a recognized contract guard's condition, label and body | 0 | No | Yes, from the nodes in the guard shape |
| `GuardSubject` | Standard library | names the value a guarded call checks: a parameter, an obligation or the result | 0 | No | Yes, Data.taggedEnum |
| `MergedArgEnv` | Standard library | intersects environments from symbolic arguments | 0 | No | Yes, from the argument expressions' environment parameters |
| `ParamPaths` | Standard library | maps parameter names to typed accessors | 0 | No | Yes, from ParamValues and PathAccessor |
| `ParamSchemas` | Standard library | constrains named parameter Schemas | 0 | No | Yes, record of SchemaOf |
| `ParamValues` | Standard library | extracts parameter values and optional keys from their Schemas | 0 | No | Yes, mapped types over Schema Type and optionality |
| `ProjectedFrom` | Standard library | names the node kind a projection cannot reach into | 0 | No | Yes, Data.taggedEnum |
| `ReturnCarrier` | Standard library | admits an underlying primitive at a branded Schema boundary | 0 | No | Yes, from TypeScript conditional types over the declared result |
| `Unstated` | Standard library | names why a guarded call cannot state a check: a Schema check, a projection, a decode, an explicit null, an Opaque node or whole params | 0 | No | Yes, Data.taggedEnum over GuardSubject and ProjectedFrom |
| `UnstatedGuard` | Standard library | reports a call a function cannot build, with an `Unstated` reason to match on | 0 | No | No, typed contract diagnostic |
| `and` | Standard library | combines two predicates and retains contract obligations | 0 | No | Yes, from Bool.and, merged parameters and obligation transport |
| `complete` | Standard library | checks a table binds every operation of a language, at compile time and at definition | 1 · [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts) | No | Yes, from the language's operations and the table's keys |
| `compose` | Standard library | substitutes one function into another and carries intermediate checks | 0 | No | Yes, from expression substitution and Fn contract parts |
| `describe` | Standard library | serializable operation descriptions for a client/server compatibility check | 0 | No | Yes, mapped from Operation.describe |
| `constant` | Standard library | builds a function returning one literal | 0 | No | Yes, from make and a literal body |
| `contramap` | Standard library | adapts named argument expressions to a new parameter Schema | 0 | No | Yes, from substitution, make and transported contracts |
| `guard` | Standard library | builds a node that refuses when a contract condition is false or null | 0 | No | Yes, from Match, If and Opt.getOrElse |
| `guardOf` | Standard library | recognizes a contract guard by its node shape | 0 | No | Yes, from inspecting Match, If and the condition call |
| `identity` | Standard library | builds a one-argument function returning its input | 0 | No | Yes, from make, its parameter path and returns |
| `ifElse` | Standard library | selects a function branch and guards its contract checks | 0 | No | Yes, from expression branching with conditional contract transport |
| `implies` | Standard library | combines predicates as logical implication | 0 | No | Yes, from not and or |
| `iterate` | Standard library | unrolls repeated endomorphism composition under a size budget | 0 | No | Yes, from compose, identity and node counting |
| `make` | Standard library | builds an inspectable function directly from named Schemas and a body | 0 | No | Yes, from params followed by body |
| `map` | Standard library | transforms a function result and preserves intermediate obligations | 0 | No | Yes, from expression substitution and Fn contract parts |
| `not` | Standard library | negates a predicate while retaining intermediate checks | 0 | No | Yes, from Bool.not and Fn contract parts |
| `or` | Standard library | combines predicates and retains contract obligations | 0 | No | Yes, from Bool.or, merged parameters and obligation transport |
| `params` | Standard library | starts a signature-first function from named parameter Schemas | 0 | No | Yes, from Schema.Struct, path accessors and the Fn contract builder |
| `partial` | Standard library | specializes a function and its contracts with validated fixed literals | 0 | No | Yes, from Schema validation and substitution in Fn parts |

## `@doeixd/metakit/graph`

Entry source [src/graph.ts](../src/graph.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `DependencyGraph` | Standard library | exposes indexed queries over readers, writers and links | 2 · [packages/successor/src/surface.ts](../../../packages/successor/src/surface.ts), [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, from graph nodes and bridge links |
| `EdgeKnowledge` | Standard library | distinguishes derived, declared and unknown edges | 0 | No | No, graph evidence vocabulary |
| `GraphAnalysis` | Standard library | returns a graph with machine-to-binding projections | 0 | No | Yes, from DependencyGraph and the typed transition and binding records |
| `OverlapReason` | Standard library | records the direct, bridged or unknown reason for overlap | 0 | No | No, graph explanation vocabulary |
| `PathAddress` | Standard library | distinguishes model paths from entity row paths | 1 · [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, from a segment path and its address namespace |
| `PathEdge` | Standard library | adds provenance and an unbounded case to a path | 2 · [packages/remote/src/reaches.ts](../../../packages/remote/src/reaches.ts), [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, from Option of PathAddress and EdgeKnowledge |
| `PrunedBindings` | Standard library | types the static and live bindings and required resume paths | 0 | No | Yes, same interface from /graph/prune |
| `ReaderKind` | Standard library | labels why a graph node reads data | 0 | No | No, graph vocabulary |
| `ReaderNode` | Standard library | records a reader id, kind and footprint | 1 · [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, from ReaderKind and PathEdge |
| `RowToModelLink` | Standard library | connects a row-field write to readers of a model path | 1 · [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, from two PathAddresses and optional edge provenance |
| `WriterKind` | Standard library | labels the source of a graph write | 0 | No | No, graph vocabulary |
| `WriterNode` | Standard library | records a writer id, kind, writes and optional reads | 1 · [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, from WriterKind and PathEdge |
| `addressesOverlap` | Standard library | checks segment overlap inside one address namespace | 0 | No | Yes, from namespace/entity equality and pathsOverlap |
| `affectedTags` | Standard library | finds transitions that may affect a reader | 0 | No | Yes, re-export of /graph/match |
| `analyze` | Standard library | derives a graph and affected bindings from a machine and expressions | 1 · [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts) | No | Yes, from build and Transition/Expr footprints |
| `build` | Standard library | indexes graph edges and answers direct and bridged dependency queries | 3 · [packages/remote/src/reaches.ts](../../../packages/remote/src/reaches.ts), [packages/successor/src/surface.ts](../../../packages/successor/src/surface.ts), [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, from declared edges, prefix matching and indexes |
| `formatAddress` | Standard library | renders a path with its model or row namespace | 0 | No | Yes, from Path.format and address fields |
| `knownEdge` | Standard library | constructs a bounded edge with provenance | 3 · [packages/remote/src/reaches.ts](../../../packages/remote/src/reaches.ts), [packages/successor/src/surface.ts](../../../packages/successor/src/surface.ts), [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, PathAddress wrapped in Option.some and EdgeKnowledge |
| `minimizePaths` | Standard library | reduces paths to a minimal covering list | 0 | No | Yes, re-export of /graph/match |
| `modelPath` | Standard library | constructs a model-namespaced path address from a `Path` | 2 · [packages/successor/src/surface.ts](../../../packages/successor/src/surface.ts), [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, `modelAddress` (unexported) over the path's segments |
| `pathsOverlap` | Standard library | checks symmetric path-prefix overlap | 0 | No | Yes, re-export of /graph/match |
| `pruneStatic` | Standard library | separates static and live bindings and collects resume paths | 1 · [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts) | No | Yes, re-export of /graph/prune |
| `rowPath` | Standard library | constructs a row-namespaced path address from an entity name and a `Path` | 2 · [packages/remote/src/reaches.ts](../../../packages/remote/src/reaches.ts), [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, PathAddress record over the entity and the path's segments |
| `unknownEdge` | Standard library | constructs an unbounded edge | 2 · [packages/successor/src/surface.ts](../../../packages/successor/src/surface.ts), [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts) | No | Yes, Option.none and unknown EdgeKnowledge |
| `writesOverlapReads` | Standard library | tests whether a write footprint can affect a read footprint | 0 | No | Yes, re-export of /graph/match |

## `@doeixd/metakit/graph/match`

Entry source [src/graph/match.ts](../src/graph/match.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `affectedTags` | Standard library | lists transitions with overlapping writes in declaration order | 1 · [packages/surface/src/writes.ts](../../../packages/surface/src/writes.ts) | No | Yes, filters footprints using writesOverlapReads |
| `covers` | Standard library | checks whether one prefix or wildcard path subsumes another | 7 · [packages/ssr/src/binder.ts](../../../packages/ssr/src/binder.ts), [packages/ssr/src/index.ts](../../../packages/ssr/src/index.ts), [packages/ssr/src/liveSet.ts](../../../packages/ssr/src/liveSet.ts), [packages/successor/src/surface.ts](../../../packages/successor/src/surface.ts), [packages/surface/src/graph.ts](../../../packages/surface/src/graph.ts), [packages/surface/src/writes.ts](../../../packages/surface/src/writes.ts), [packages/surface/src/writesCheck.ts](../../../packages/surface/src/writesCheck.ts) | No | Yes, compares the segments under wildcard rules |
| `minimizePaths` | Standard library | deduplicates paths and removes subsumed paths | 3 · [packages/ssr/src/binding.ts](../../../packages/ssr/src/binding.ts), [packages/ssr/src/index.ts](../../../packages/ssr/src/index.ts), [packages/ssr/src/liveSet.ts](../../../packages/ssr/src/liveSet.ts) | No | Yes, from covers and path ordering |
| `pathsOverlap` | Standard library | checks symmetric path-prefix overlap | 5 · [packages/remote/src/impact.ts](../../../packages/remote/src/impact.ts), [packages/ssr/src/liveSet.ts](../../../packages/ssr/src/liveSet.ts), [packages/ssr/src/static.ts](../../../packages/ssr/src/static.ts), [packages/surface/src/writes.ts](../../../packages/surface/src/writes.ts), [packages/surface/src/writesCheck.ts](../../../packages/surface/src/writesCheck.ts) | No | Yes, Path.isPrefix in either direction |
| `writesOverlapReads` | Standard library | tests read/write overlap and accounts for unbounded reads | 0 | No | Yes, from pathsOverlap and Option of read footprints |

## `@doeixd/metakit/graph/prune`

Entry source [src/graph/prune.ts](../src/graph/prune.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `PrunedBindings` | Standard library | types the static values, live bindings and required resume paths | 0 | No | Yes, from binding result types, residual expressions and paths |
| `pruneStatic` | Standard library | folds static bindings and computes paths needed by live residuals | 1 · [packages/ssr/src/static.ts](../../../packages/ssr/src/static.ts) | No | Yes, from residual evaluation, static reads and minimizePaths |

## `@doeixd/metakit/graph/readiness`

Entry source [src/graph/readiness.ts](../src/graph/readiness.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `QueryReadiness` | Standard library | records a residual query with success, missing reads or a preparation reason | 1 · [packages/remote/src/dependent.ts](../../../packages/remote/src/dependent.ts) | No | Yes, from the query residual and preparation result |
| `queryReadiness` | Standard library | binds parameters and checks residual query lowering | 2 · [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [packages/remote/src/dependent.ts](../../../packages/remote/src/dependent.ts) | No | Yes, from Expr.residualize, static reads and a lowering/preparation check |

## `@doeixd/metakit/inspect`

Entry source [src/inspect.ts](../src/inspect.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `FieldSpec` | Standard library | summarizes a Schema field for form or documentation readers | 1 · [packages/form/src/metakit.ts](../../../packages/form/src/metakit.ts) | No | Yes, from Schema field AST, annotations and constraints |
| `FnSpecInfo` | Standard library | summarizes a function signature and its contracts | 0 | No | Yes, from Fn/FnSpec data and Schema field inspection |
| `fieldSpecs` | Standard library | extracts field types, optionality, bounds and domain annotations | 2 · [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [packages/form/src/metakit.ts](../../../packages/form/src/metakit.ts) | No | Yes, by inspecting Schema AST and expression refinements |
| `fn` | Standard library | extracts function signature metadata and contract counts | 0 | No | Yes, from Fn/FnSpec data, fieldSpecs and toJsonSchema |
| `toJsonSchema` | Standard library | renders Schema as JSON Schema enriched with domain and expression bounds | 2 · [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [packages/agent/src/metakit.ts](../../../packages/agent/src/metakit.ts) | No | Yes, from Schema AST, annotations and inspectable rules |

## `@doeixd/metakit/interpreter`

Entry source [src/interpreter.ts](../src/interpreter.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `Interpreter` | Adapters and tooling | defines an ambient Effect reference with a default evaluator | 0 | Yes, Effect context binding for the active backend | Yes, from Context.Reference and memoryBackend |
| `InterpreterBackend` | Adapters and tooling | specifies services for expression, step and function readers | 0 | No | No, backend substitution contract |
| `InterpreterEvent` | Adapters and tooling | structures observable reader calls and timings | 0 | No | No, middleware event contract |
| `InterpreterObserver` | Adapters and tooling | types an Effect callback for interpreter events | 0 | No | Yes, a function from InterpreterEvent to Effect |
| `MemoryBackendOptions` | Adapters and tooling | sets backend identity, foreign bindings and allowlist | 0 | No | Yes, from the in-memory backend's configurable inputs |
| `PrepareOptions` | Adapters and tooling | supplies stable implementation identities for plan evidence | 0 | No | Yes, from the relevant Artifact evidence inputs |
| `PreparedPlan` | Adapters and tooling | returns a callable prepared expression with optional content and evidence keys | 0 | No | Yes, from expression compilation and Artifact identities |
| `StepOutput` | Adapters and tooling | carries the new state and emitted records | 0 | No | Yes, from Transition.step's success payload |
| `allow` | Adapters and tooling | evaluates a policy rule through the active backend | 0 | No | Yes, from policy rule selection and backend evaluation |
| `evalExpr` | Adapters and tooling | evaluates through the active backend's expression reader | 0 | No | Yes, from Effect.service and InterpreterBackend.eval |
| `foreign` | Adapters and tooling | reads the active backend's foreign bindings | 0 | No | Yes, from Effect.service and InterpreterBackend.foreign |
| `judge` | Adapters and tooling | runs partial judgment through the active backend | 0 | No | Yes, from Effect.service and InterpreterBackend.judge |
| `layer` | Adapters and tooling | provides a configured memory backend in Effect context | 0 | No | Yes, Layer.succeed with Interpreter and makeMemoryBackend |
| `makeMemoryBackend` | Adapters and tooling | packages the in-memory readers with scoped foreign bindings | 0 | No | Yes, from Expr, Transition and Fn readers plus allowlist filtering |
| `memoryBackend` | Adapters and tooling | provides the default in-memory reader set | 0 | No | Yes, makeMemoryBackend with defaults |
| `prepare` | Adapters and tooling | preplans a CSP-safe expression closure with optional evidence keys | 0 | No | Yes, from node compilation, readiness, artifact keys and the active backend |
| `residualize` | Adapters and tooling | simplifies an expression through the active backend | 0 | No | Yes, from Effect.service and InterpreterBackend.residualize |
| `run` | Adapters and tooling | runs a transition and returns the next state | 0 | No | Yes, from step and its state projection |
| `runFn` | Adapters and tooling | runs a function with checked contracts through the active backend | 0 | No | Yes, from Effect.service and InterpreterBackend.runFn |
| `step` | Adapters and tooling | runs a transition and returns state and emits through the active backend | 0 | No | Yes, from Effect.service and InterpreterBackend.step |
| `withAllowlist` | Adapters and tooling | layers intersecting allowlists over interpreter foreign calls | 0 | No | Yes, from backend rebinding and set intersection |
| `withForeign` | Adapters and tooling | layers more foreign implementations over the active backend | 0 | No | Yes, from backend rebinding and implementation table merge |
| `withObserver` | Adapters and tooling | wraps reader operations with timed observation | 0 | No | Yes, from backend wrapping, Effect Clock and callback |
| `withTracing` | Adapters and tooling | wraps reader operations with named spans | 0 | No | Yes, from backend wrapping and Effect.withSpan |

## `@doeixd/metakit/language`

Entry source [src/language.ts](../src/language.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `ComposedFamilies` | Standard library | merges family and operation keys at the type level | 0 | No | Yes, mapped types over both family maps |
| `FamilySelection` | Standard library | types retaining a family or selecting its operation names | 0 | No | Yes, from family and operation key types |
| `Language` | Standard library | groups operation constructors as data; tables, SQL lowering and obligations are functions over it | 0 | No | Yes, from operation families and default lowering entries |
| `LanguageConflictError` | Standard library | thrown on a collision when composing languages | 0 | No | No, typed composition diagnostic |
| `LanguageOptions` | Standard library | provides default SQL lowerings to a language definition | 0 | No | Yes, wraps ForeignLowerings as an optional setting |
| `ReadinessReport` | Standard library | summarizes portability, requirements and unsupported paths | 0 | No | Yes, from a node visit and target capability checks |
| `ReadinessTarget` | Standard library | types the supported capability-check targets and their inputs | 0 | No | No, declared target vocabulary |
| `RestrictedFamilies` | Standard library | projects selected operations into smaller family types | 0 | No | Yes, mapped by FamilySelection |
| `UnsupportedReason` | Standard library | gives the path and kind of a target gap | 0 | No | No, readiness diagnostic vocabulary |
| `compose` | Standard library | joins languages synchronously and throws on conflicting operations or lowerings | 0 | No | Yes, from merging family and lowering tables and rebuilding via make |
| `make` | Standard library | builds a typed vocabulary with checked binding and SQL conveniences | 1 · [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts) | No | Yes, from Operation definitions and implementation/lowering tables |
| `readiness` | Standard library | reports required operations, portability and target gaps synchronously | 0 | No | Yes, from a pure node walk and target capability checks |
| `restrict` | Standard library | selects operations and keeps their default SQL lowerings | 0 | No | Yes, from filtering family and lowering tables and rebuilding via make |

## `@doeixd/metakit/language/sql`

Entry source [src/language/sql.ts](../src/language/sql.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `sql` | Adapters and tooling | checks a language's default or supplied lowerings cover every operation for a dialect and returns the SQL table | 0 | No | Yes, from the language's operations and `lowerings` in /operation/sql |

## `@doeixd/metakit/machine`

Entry source [src/machine.ts](../src/machine.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `ArmOf` | Standard library | types any one arm of a machine, for a taker that takes an arm | 1 · [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts) | No | Yes, a mapped type over the transition record |
| `Arms` | Standard library | types a machine's transitions as copies carrying their keys as `name` | 0 | No | Yes, a mapped type over the transition record |
| `Composed` | Standard library | prefixes child transition tags in a type-level map | 0 | No | Yes, mapped types over own and child transition records |
| `EachLifted` | Standard library | types child transitions scoped to one keyed list element | 0 | No | Yes, from child transitions, outer state and key input |
| `EmitOf` | Standard library | extracts emitted values across all transitions | 2 · [examples/todo-app/src/app.ts](../../../examples/todo-app/src/app.ts), [packages/surface/src/declared.ts](../../../packages/surface/src/declared.ts) | No | Yes, from the transition map's emit types |
| `InputOf` | Standard library | extracts the input type of a transition | 1 · [packages/sync/src/machine.ts](../../../packages/sync/src/machine.ts) | No | Yes, from its guard environment type |
| `Intent` | Standard library | types the guard check and message builder for a registered arm | 0 | No | Yes, from its registered transition and MessageOf |
| `LazyChild` | Standard library | specifies lookup and asynchronous resolution of one child | 0 | No | No, lazy child contract |
| `LazyMachineLike` | Standard library | admits any child with a suitably typed transition map | 0 | No | Yes, projection of Machine.transitions |
| `Lifted` | Standard library | types child transitions lifted into outer state | 1 · [packages/bundle/src/placed.ts](../../../packages/bundle/src/placed.ts) | No | Yes, mapped child transitions with new state type |
| `Machine` | Standard library | collects Schema, transitions, messages and guarded dispatch | 8 · [packages/agent/src/metakit.ts](../../../packages/agent/src/metakit.ts), [packages/bundle/src/bundle.ts](../../../packages/bundle/src/bundle.ts), [packages/bundle/src/placed.ts](../../../packages/bundle/src/placed.ts), [packages/successor/src/block.ts](../../../packages/successor/src/block.ts), [packages/surface/src/declared.ts](../../../packages/surface/src/declared.ts), [packages/surface/src/writes.ts](../../../packages/surface/src/writes.ts), [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts), [packages/sync/src/machine.ts](../../../packages/sync/src/machine.ts) | No | Yes, from the state Schema, typed map and Transition readers |
| `MessageOf` | Standard library | derives tagged messages with their input and supplied values | 3 · [packages/agent/src/metakit.ts](../../../packages/agent/src/metakit.ts), [packages/mixins-ui/src/windowList.ts](../../../packages/mixins-ui/src/windowList.ts), [packages/surface/src/declared.ts](../../../packages/surface/src/declared.ts) | No | Yes, mapped from transition tags and payload types |
| `SharedTags` | Standard library | finds transition tag collisions between parts | 0 | No | Yes, intersections of own and composed child keys |
| `SuppliedOf` | Standard library | extracts the host-supplied input type | 0 | No | Yes, from a transition's _supplied type |
| `affordances` | Standard library | classifies all arm guards as available, disabled or pending | 1 · [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts) | No | Yes, maps each transition through admission judgment |
| `attach` | Standard library | builds a machine that includes a resolved child under a prefix | 0 | No | Yes, from machine composition with the supplied child |
| `compose` | Standard library | combines own, lifted and lazy child transitions | 2 · [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts) | Yes, retains reference to any supplied lazy children and their load state | Yes, from machine construction and prefixing of child transition records |
| `each` | Standard library | lifts child transitions to selected keyed rows and rewrites inputs | 0 | No | Yes, from row selection, child Transition evaluation and lifted reads/writes |
| `intent` | Standard library | takes an arm and exposes admission and a message tagged with its name | 0 | No | Yes, from the arm's name, Transition.can and a typed message constructor |
| `lazyChild` | Standard library | defers child loading and shares concurrent loads | 0 | Yes, loaded child and in-flight promise per lazy child | Yes, from the loader with cached promise and result |
| `lift` | Standard library | lifts every child transition along a state path | 2 · [examples/metakit/src/cart/index.ts](../../../examples/metakit/src/cart/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts) | No | Yes, maps child transitions through Transition.lift |
| `make` | Standard library | derives a machine's message Schema and dispatch from a transition map | 10 · [examples/foldkit/domains-plus/src/client/machine.ts](../../../examples/foldkit/domains-plus/src/client/machine.ts), [examples/metakit/src/cart/checkout.ts](../../../examples/metakit/src/cart/checkout.ts), [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts), [examples/metakit/src/techtree/index.ts](../../../examples/metakit/src/techtree/index.ts), [examples/metakit/src/treasury/index.ts](../../../examples/metakit/src/treasury/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts), [examples/todo-app/src/machine.ts](../../../examples/todo-app/src/machine.ts), [packages/mixins-ui/src/sheet.ts](../../../packages/mixins-ui/src/sheet.ts), [packages/mixins-ui/src/windowList.ts](../../../packages/mixins-ui/src/windowList.ts) | Yes, shared lift symbol for Bundle. Each prototype owns its method | Yes, from state/transition Schemas and Transition.step |

## `@doeixd/metakit/operation`

Entry source [src/operation.ts](../src/operation.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `AnyDerivedOperation` | Standard library | erases concrete signatures while retaining body and implementation | 0 | No | Yes, from the shared descriptor and derived operation members |
| `AnyOperation` | Standard library | exposes the descriptor across all concrete operation signatures | 2 · [packages/remote/src/maintained/classify.ts](../../../packages/remote/src/maintained/classify.ts), [packages/remote/src/maintained/reduce.ts](../../../packages/remote/src/maintained/reduce.ts) | No | Yes, structural projection of Operation |
| `Claims` | Standard library | restricts algebraic claims to compatible argument and result Schemas | 0 | No | Yes, conditional types over operation Schemas and the law vocabulary |
| `DerivedOperation` | Standard library | ties a named/versioned callable to a Fn body and JS binding | 0 | No | Yes, from Operation, Fn and Implementation contracts |
| `EnvOfAll` | Standard library | intersects symbolic argument environments in a tuple | 0 | No | Yes, from expression environments and tuple recursion |
| `Implementation` | Standard library | ties an operation reference to one JS evaluator entry | 0 | No | Yes, from Operation and ForeignImplementation |
| `ImplementationsMeta` | Standard library | exposes the table's display name and entries | 0 | No | Yes, from the constructed table's indexed bindings and label |
| `NotCore` | Standard library | reserves core prefixes when declaring a custom id | 0 | No | Yes, TypeScript template matching against core prefixes |
| `NullOfAll` | Standard library | extracts nullability from the argument tuple | 0 | No | Yes, from per-argument nullability and tuple recursion |
| `Operation` | Standard library | types an inspectable foreign call and its Schema descriptor | 0 | No | Yes, from a callable expression builder and a typed foreign descriptor |
| `OperationDescription` | Standard library | gives a serializable operation signature for comparison | 1 · [packages/agent/src/metakit.ts](../../../packages/agent/src/metakit.ts) | No | Yes, from the projection of a descriptor used by describe |
| `OperationImplementations` | Standard library | adds named table metadata to reader lookup | 3 · [packages/remote/src/maintained/classify.ts](../../../packages/remote/src/maintained/classify.ts), [packages/remote/src/maintained/reduce.ts](../../../packages/remote/src/maintained/reduce.ts), [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | No | Yes, intersection of ForeignImplementations and symbol-keyed metadata |
| `OrderedParamSchemas` | Standard library | turns a named parameter Schema record into an ordered tuple | 0 | No | Yes, maps the order tuple into the Schema record |
| `RunArgs` | Standard library | adds nullable implementation arguments only for own-null operations | 0 | No | Yes, mapped argument Schema types and the null rule |
| `compare` | Standard library | finds the first difference between operation descriptions | 0 | No | Yes, from comparison of normalized signature fields |
| `define` | Standard library | defines a callable custom operation from declared Schemas and laws | 6 · [examples/foldkit/domains-plus/src/client/binderShared.ts](../../../examples/foldkit/domains-plus/src/client/binderShared.ts), [examples/foldkit/domains-plus/src/client/machine.ts](../../../examples/foldkit/domains-plus/src/client/machine.ts), [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts), [packages/entity/src/expr/operator.ts](../../../packages/entity/src/expr/operator.ts), [packages/remote-drizzle/src/rewrites.ts](../../../packages/remote-drizzle/src/rewrites.ts) | No | Yes, from a foreign descriptor and the expression node builder |
| `derived` | Standard library | gives a checked function a versioned name and exact positional arity | 0 | No | Yes, from define, parameter references, and the function's checked evaluation |
| `describe` | Standard library | projects a descriptor into portable comparison data | 0 | No | Yes, from operation metadata and normalized Schema kinds and claims |
| `expandDerived` | Standard library | substitutes guarded canonical bodies where readers can preserve refusals | 0 | No | Yes, from typed argument substitution, Schema checks and guarded node construction |
| `implement` | Standard library | binds a JS callback to a specific operation with typed args | 3 · [examples/foldkit/domains-plus/src/client/binderShared.ts](../../../examples/foldkit/domains-plus/src/client/binderShared.ts), [examples/foldkit/domains-plus/src/client/machine.ts](../../../examples/foldkit/domains-plus/src/client/machine.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts) | No | Yes, from an Operation descriptor and a ForeignImplementation record |
| `implementations` | Standard library | indexes explicit bindings and derived dependencies with duplicate checks | 3 · [examples/foldkit/domains-plus/src/client/binderShared.ts](../../../examples/foldkit/domains-plus/src/client/binderShared.ts), [examples/foldkit/domains-plus/src/client/machine.ts](../../../examples/foldkit/domains-plus/src/client/machine.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts) | No | Yes, from Implementation entries keyed by foreign identity |
| `implementationsMeta` | Standard library | reads the implementation table label and indexed bindings | 1 · [packages/remote/src/replay.ts](../../../packages/remote/src/replay.ts) | No | Yes, the record kept of each table made |
| `override` | Standard library | makes a table from another in which the given changes win | 0 | No | Yes, from the entries of both tables |
| `restrict` | Standard library | makes a table holding only the named operations of another | 0 | No | Yes, from the table's entries |

## `@doeixd/metakit/operation/sql`

Entry source [src/operationSql.ts](../src/operationSql.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `ForeignLowerings` | Adapters and tooling | specifies indexed per-operation target lowering lookup | 0 | No | Yes, from SqlLowering entries, identity lookup and dialect |
| `PieceArgs` | Adapters and tooling | mirrors operation arity as a tuple of SQL pieces | 0 | No | Yes, mapped tuple of SqlPiece over the argument Schemas |
| `SqlDialect` | Adapters and tooling | names the two supported SQL dialects | 0 | No | No, target vocabulary |
| `SqlLowering` | Adapters and tooling | binds per-dialect SQL functions to an operation reference | 0 | No | Yes, from an operation and callbacks over PieceArgs |
| `SqlPiece` | Adapters and tooling | types a checked SQL template tree and its holes | 0 | No | No, SQL fragment representation and brand |
| `lowering` | Adapters and tooling | type-checks lowering callbacks against operation arity | 2 · [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts) | No | Yes, from Operation and the positional SqlPiece tuple |
| `lowerings` | Adapters and tooling | builds dialect lookup and rejects duplicate operation identities | 2 · [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts) | No | Yes, from SqlLowering bindings indexed by operation identity |
| `piece` | Adapters and tooling | builds a branded template fragment with checked piece holes | 2 · [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts) | No | Yes, from template strings, fragment branding and runtime checks |
| `renderPiece` | Adapters and tooling | renders a piece tree through a caller's SQL combiner | 0 | No | Yes, recursively walks pieces and applies the target combiner |

## `@doeixd/metakit/pairs`

Entry source [src/pairs.ts](../src/pairs.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `DeclareOptions` | Standard library | configures an evidence scope and the claim policy pairs are read under | 0 | No | Yes, from Temporal scope and Expr.ReaderOptions |
| `Pair` | Standard library | records the verdict for two overlapping transitions | 0 | No | Yes, from transition tags and a commute Verdict |
| `SettleOptions` | Standard library | configures an evidence scope, the claim policy and sampling | 0 | No | Yes, from DeclareOptions and walk options |
| `commutes` | Standard library | checks whether two transitions can run in either order | 0 | No | Yes, from footprints, write shapes, write laws and checked bounds |
| `declare` | Standard library | gives overlapping pairs as evidence of decisions and open obligations | 0 | No | Yes, from pairs, owed and Temporal.evidence |
| `idempotent` | Standard library | checks whether immediately repeating a transition has the same effect | 1 · [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts) | No | Yes, from footprints, write shapes and write laws |
| `owed` | Standard library | turns undecided overlapping pairs into walk obligations | 0 | No | Yes, filters pairs and constructs obligations |
| `pairs` | Standard library | finds overlapping transition pairs and their commutation verdicts | 1 · [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts) | No | Yes, from footprints and commutes |
| `settle` | Standard library | walks every overlapping pair and gives the walks as evidence | 0 | No | Yes, from pairs, walkPair and Temporal.evidence |
| `walkPair` | Standard library | compares both transition orders on deterministic sampled states | 0 | No | Yes, from generation, Transition.step and outcome comparison |

## `@doeixd/metakit/policy`

Entry source [src/policy.ts](../src/policy.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `Definition` | Standard library | gives readers row/principal Schemas and named rules | 1 · [packages/guard/src/check.ts](../../../packages/guard/src/check.ts) | No | Yes, structural subset of Policy |
| `Policy` | Standard library | adds row/principal evaluation and partial judgment to named rules | 0 | No | Yes, from policy definitions and Expr readers |
| `PolicyEnv` | Standard library | types the row and principal available to a rule | 1 · [packages/guard/src/check.ts](../../../packages/guard/src/check.ts) | No | Yes, record of row and principal types |
| `RuleOf` | Standard library | types any one rule of a policy, for a taker that takes a rule | 0 | No | Yes, a mapped type over the rule record |
| `Rules` | Standard library | types a policy's rules as expressions carrying their keys as `name` | 1 · [packages/guard/src/check.ts](../../../packages/guard/src/check.ts) | No | Yes, a mapped type over the rule record |
| `checkConsistent` | Standard library | checks a rule for contradictions under Schema constraints | 1 · [packages/guard/src/check.ts](../../../packages/guard/src/check.ts) | No | Yes, from the rule's identity check and the kernel abstract checker |
| `checkImplication` | Standard library | checks whether one rule entails another under Schema constraints | 1 · [packages/guard/src/check.ts](../../../packages/guard/src/check.ts) | No | Yes, from the rules' identity checks and the kernel abstract checker |
| `make` | Standard library | constructs typed policy rules and fail-closed readers | 2 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/workflow/index.ts](../../../examples/metakit/src/workflow/index.ts) | No | Yes, from Schema path accessors, named expressions and evaluation |

## `@doeixd/metakit/prove`

Entry source [src/prove.ts](../src/prove.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `MachineProofEntry` | Adapters and tooling | reports proof status and pin handling for a transition | 0 | No | Yes, from a transition id, proof verdict and pin policy |
| `MachineProofReport` | Adapters and tooling | summarizes machine transition proofs and failure reasons | 0 | No | Yes, aggregates MachineProofEntry records |
| `PolicyConsistencyReport` | Adapters and tooling | reports verdicts and unreachable rules across a policy | 0 | No | Yes, from per-rule consistency verdicts |
| `ProveOptions` | Adapters and tooling | sets a per-goal solver budget | 0 | No | No, proof execution option |
| `Solver` | Adapters and tooling | provides an overridable Effect solver reference | 0 | Yes, Effect context binding; default backend shares Z3 loader and semaphore | Yes, from Context.Reference and the backend contract |
| `SolverAnswer` | Adapters and tooling | constructs solver answers with a model or undecided reason | 0 | No | No, backend outcome contract |
| `SolverBackend` | Adapters and tooling | specifies a scoped solver service for proof problems | 0 | No | No, backend substitution contract |
| `SolverProblem` | Adapters and tooling | packages Schema slices, assumptions, goals and budget | 0 | No | Yes, from Schema slices, raw nodes and ProveOptions |
| `SolverUnavailableError` | Adapters and tooling | reports that the optional solver failed to load or run | 0 | No | No, solver diagnostic |
| `WitnessReport` | Adapters and tooling | renders a transition counterexample with broken rules and before/after values | 0 | No | Yes, from solver assignment replay and failed rules |
| `fn` | Adapters and tooling | proves definedness and declared function contracts | 0 | Yes, may use the default backend's shared Z3 loader and semaphore | Yes, from Fn body/obligations, abstract checks and solver goals |
| `invariant` | Adapters and tooling | proves a goal for every Schema-admitted value | 0 | Yes, may use the default backend's shared Z3 loader and semaphore | Yes, from abstract checking with solver escalation |
| `machine` | Adapters and tooling | checks every transition with strict and pinned proof policy | 1 · [examples/metakit/src/demo.ts](../../../examples/metakit/src/demo.ts) | Yes, may use the default backend's shared Z3 loader and semaphore | Yes, aggregates transition proofs and applies CI policy |
| `policy` | Adapters and tooling | proves a goal under Schema constraints and supplied hypotheses | 0 | Yes, may use the default backend's shared Z3 loader and semaphore | Yes, from abstract checking and solver escalation |
| `policyAllConsistent` | Adapters and tooling | checks reachability of every named policy rule | 0 | Yes, may use the default backend's shared Z3 loader and semaphore | Yes, maps policyConsistent across declared rules |
| `policyConsistent` | Adapters and tooling | checks whether a named rule is reachable with solver escalation | 0 | Yes, may use the default backend's shared Z3 loader and semaphore | Yes, from Policy.checkConsistent, rule lookup and solver goals |
| `policyImplies` | Adapters and tooling | checks entailment between named rules with solver escalation | 0 | Yes, may use the default backend's shared Z3 loader and semaphore | Yes, from Policy.checkImplication, rule lookup and solver goals |
| `transition` | Adapters and tooling | proves preservation of state rules and transition postconditions | 0 | Yes, may use the default backend's shared Z3 loader and semaphore | Yes, from transition invariants, abstract checks and solver goals |
| `z3SolverLayer` | Adapters and tooling | installs the built-in lazy Z3 backend in Effect | 0 | Yes, shared Z3 initialization promise and solver semaphore | Yes, Layer.succeed with the Z3 backend |

## `@doeixd/metakit/relation`

Entry source [src/relation.ts](../src/relation.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `Cardinality` | Standard library | names allowed parent-to-child relationship cardinalities | 0 | No | No, relation metadata vocabulary |
| `KeySpec` | Standard library | types single or composite field keys against a row type | 0 | No | Yes, string keys of the row and their nonempty tuple |
| `OnDelete` | Standard library | names permitted referential actions | 0 | No | No, relation metadata vocabulary |
| `Relation` | Standard library | describes the named link from one kind of row to another | 0 | No | Yes, kind name, row Schema and link metadata |
| `RelationOptions` | Standard library | stores metadata for cardinality, joins and parent deletion | 0 | No | No, caller-supplied link configuration |
| `any` | Standard library | builds a related-row existential test | 1 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts) | No | Yes, from a related Rows source and the any fold |
| `count` | Standard library | builds a count over a related row set and optional filter | 1 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts) | No | Yes, from a related Rows source and the count fold |
| `define` | Standard library | checks single or composite link keys against declared Schemas | 0 | No | Yes, from Relation.make plus typed keys and Schema key checks |
| `every` | Standard library | builds a related-row universal test | 0 | No | Yes, from a related Rows source and the every fold |
| `make` | Standard library | builds a relation from a name, row Schema and metadata | 3 · [examples/metakit/src/booking/index.ts](../../../examples/metakit/src/booking/index.ts), [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts) | No | Yes, from the Relation data shape |
| `max` | Standard library | builds a nullable maximum over matching related rows | 0 | No | Yes, from a related Rows source and the max fold |
| `min` | Standard library | builds a nullable minimum over matching related rows | 0 | No | Yes, from a related Rows source and the min fold |
| `reduce` | Standard library | builds a related-row fold backed by a commutative monoid operation | 2 · [examples/metakit/src/flags/index.ts](../../../examples/metakit/src/flags/index.ts), [examples/metakit/src/permissions.ts](../../../examples/metakit/src/permissions.ts) | No | Yes, from a related Rows source, operation claims and the reduce fold |
| `sum` | Standard library | builds a zero-default sum over matching related rows | 0 | No | Yes, from a related Rows source and the sum fold |
| `withRows` | Standard library | attaches known related rows to the evaluator's input | 0 | No | Yes, from the node relation readers' row-environment representation |

## `@doeixd/metakit/sql`

Entry source [src/sql.ts](../src/sql.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `ColumnName` | Adapters and tooling | customizes path-to-column rendering | 0 | No | Yes, callback from path segments to SQL text |
| `RelatedAnswer` | Adapters and tooling | names what a `Rows` piece answers: a related fold, or the highest status of the rows | 0 | No | Yes, RelatedFold and `status` |
| `RelatedFold` | Adapters and tooling | names row folds that the SQL reader supports for relations | 0 | No | Yes, subset of Node.RowsFold |
| `RelationTable` | Adapters and tooling | maps a relation to an SQL table and join columns | 0 | No | No, caller-supplied database mapping |
| `RelationTables` | Adapters and tooling | pairs each Relation with its SQL mapping | 0 | No | Yes, list of [Relation, RelationTable] pairs |
| `Sql` | Adapters and tooling | represents lowered SQL as an ordered sequence of pieces | 1 · [packages/remote-drizzle/src/render.ts](../../../packages/remote-drizzle/src/render.ts) | No | Yes, readonly array of SqlPiece |
| `SqlContext` | Adapters and tooling | passes dialect, observation context and recursion to SQL lowerers | 0 | No | No, lowerer context contract |
| `SqlDialect` | Adapters and tooling | names the available dialects | 0 | No | No, dialect vocabulary |
| `SqlFragment` | Adapters and tooling | packages parameterized SQL text and ordered bindings | 0 | No | Yes, structural rendering output |
| `SqlLowerer` | Adapters and tooling | types a SQL reader for one operator | 0 | No | Yes, function over node arguments and SqlContext |
| `SqlOptions` | Adapters and tooling | sets SQL dialect, row scope, mapping and foreign rendering | 0 | No | No, SQL reader configuration contract |
| `SqlPiece` | Adapters and tooling | constructs tagged intermediate SQL for text, values and unresolved references | 1 · [packages/remote-drizzle/src/render.ts](../../../packages/remote-drizzle/src/render.ts) | No | No, SQL lowering representation |
| `LowerUnsupportedError` (`/pass`) | Adapters and tooling | the one refusal every target (`Compile.jsTarget`, `Sql.sqlTarget`, `Prove.z3Target`) gives for a part it cannot lower: target, pass, and each part with its places, term and detail | 1 · [packages/remote-drizzle/src/render.ts](../../../packages/remote-drizzle/src/render.ts) | No | No, lowering diagnostic |
| `lowerNode` | Adapters and tooling | converts a raw node to SQL pieces with named refusals | 1 · [packages/remote-drizzle/src/render.ts](../../../packages/remote-drizzle/src/render.ts) | No | No, per-node target semantics and refusal checks |
| `amongParameter` | Adapters and tooling | writes a list as the one parameter that carries it, in a query library's SQL | 1 · [packages/remote-drizzle/src/render.ts](../../../packages/remote-drizzle/src/render.ts) | No | No, how each dialect takes a list |
| `relatedSubquery` | Adapters and tooling | builds correlated subqueries with fold-specific null/empty semantics | 1 · [packages/remote-drizzle/src/render.ts](../../../packages/remote-drizzle/src/render.ts) | No | Yes, from SQL fold rules and target rendering combinators |
| `sqlOps` | Adapters and tooling | indexes target lowering functions for all core operators | 0 | No | Yes, from the per-operator SQL lowerers |
| `toCheck` | Adapters and tooling | renders Schema rules as a DDL CHECK that requires true | 0 | No | Yes, from Schema rules, lowerNode and inline rendering |
| `toUpdate` | Adapters and tooling | builds a guarded and parameterized table update | 0 | No | Yes, from Transition writes, input validation and SQL rendering |
| `toWhere` | Adapters and tooling | renders an expression as a predicate that retains rows when true | 0 | No | Yes, from lowerNode and parameterized rendering |

## `@doeixd/metakit/sql/writer`

Entry source [src/sqlWriter.ts](../src/sqlWriter.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `SqlWriter` | Adapters and tooling | describes a query library: its tables, columns, parameters and updates | 0 | No | No, caller-supplied library mapping |
| `make` | Adapters and tooling | gives the five statement functions for a described library | 1 · [packages/metakit-drizzle/src/index.ts](../../metakit-drizzle/src/index.ts) | No | Yes, from the shared SQL lowerer and renderer |
| `SqlStatements` | Adapters and tooling | types what `make` returns | 0 | No | Yes, return type of `make` |
| `SqlTable`, `SqlColumn`, `SqlColumnType`, `SqlElementType` | Adapters and tooling | say what a table and a column are: names, types and how a path finds a column | 1 · [packages/metakit-drizzle/src/index.ts](../../metakit-drizzle/src/index.ts) | No | No, writer contract |
| `ColumnFit`, `columnFit`, `ColumnUse` | Adapters and tooling | say whether one use of a column of a declared type (read, compare, order, compute, write) is right for every value of a Schema | 0 | No | No, a table of what each database type does |
| `readsAs`, `ColumnReading` | Adapters and tooling | the SQL a term writes around a column, so it compares and computes with the values the driver reads | 0 | No | No, the same table |
| `SqlRow` | Adapters and tooling | says whose row a column is read from: the statement's own, an outer one or a related one | 1 · [packages/metakit-drizzle/src/index.ts](../../metakit-drizzle/src/index.ts) | No | No, writer contract |
| `RelatedTable`, `RelatedTables` | Adapters and tooling | map each relation to the library's table and join columns | 1 · [packages/metakit-drizzle/src/index.ts](../../metakit-drizzle/src/index.ts) | No | No, caller-supplied database mapping |
| `StatementOptions`, `UpdateOptions` | Adapters and tooling | set the dialect, relations, foreign rendering and front of a statement | 1 · [packages/metakit-drizzle/src/index.ts](../../metakit-drizzle/src/index.ts) | No | No, SQL reader configuration contract |
| `SqlParam`, `SqlDialect`, `ClaimOptions`, `PartialCheck`, `SuppliedOptionsArgs` | Adapters and tooling | name types the signatures above use | 0 | No | Yes, types of the shared SQL lowerer |

## `@doeixd/metakit/store`

Entry source [src/store.ts](../src/store.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `Capability` | Standard library | names the store guarantees a rule can require | 0 | No | No, capability vocabulary |
| `Isolates` | Standard library | names whether isolation spans a statement or transaction | 0 | No | No, isolation-scope vocabulary |
| `Isolation` | Standard library | names supported concurrent-write guarantees | 0 | No | No, isolation-level vocabulary |
| `Judged` | Standard library | describes where the writer checks a rule | 1 · [packages/remote-server/src/index.ts](../../../packages/remote-server/src/index.ts) | No | No, rule evaluation vocabulary |
| `Requirement` | Standard library | pairs a rule with the capability it requires | 3 · [packages/remote-server/src/index.ts](../../../packages/remote-server/src/index.ts), [packages/successor/src/eventSourced.ts](../../../packages/successor/src/eventSourced.ts), [packages/sync/src/journal.ts](../../../packages/sync/src/journal.ts) | No | Yes, from rule identity, capability, reason and judgment location |
| `StoreCapabilities` | Standard library | describes the guarantees a backend declares | 5 · [packages/remote-server/src/index.ts](../../../packages/remote-server/src/index.ts), [packages/successor/src/eventSourced.ts](../../../packages/successor/src/eventSourced.ts), [packages/successor/src/journal.ts](../../../packages/successor/src/journal.ts), [packages/sync/src/indexedDb.ts](../../../packages/sync/src/indexedDb.ts), [packages/sync/src/journal.ts](../../../packages/sync/src/journal.ts) | No | No, store capability contract |
| `StoreRefused` | Standard library | reports a store and the rules whose requirements it cannot meet | 1 · [packages/successor/src/eventSourced.ts](../../../packages/successor/src/eventSourced.ts) | No | No, typed mount diagnostic |
| `check` | Standard library | returns a result for unmet store requirements | 0 | No | Yes, from refused and StoreRefused |
| `gives` | Standard library | tests one capability under the rule's judgment strategy | 1 · [packages/remote-server/src/index.ts](../../../packages/remote-server/src/index.ts) | No | Yes, from declared store guarantees and capability rules |
| `mount` | Standard library | throws when store requirements are unmet | 2 · [packages/remote-server/src/index.ts](../../../packages/remote-server/src/index.ts), [packages/sync/src/journal.ts](../../../packages/sync/src/journal.ts) | No | Yes, unwraps check or throws |
| `mountEffect` | Standard library | returns the store capability check as an Effect | 0 | No | Yes, Effect.fromResult over check |
| `refused` | Standard library | filters requirements the store cannot support | 1 · [packages/successor/src/eventSourced.ts](../../../packages/successor/src/eventSourced.ts) | No | Yes, filters requirements using gives |

## `@doeixd/metakit/store/check`

Entry source [src/storeCheck.ts](../src/storeCheck.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `EffectStoreAdapter` | Adapters and tooling | specifies scoped connections and seeding for Effect probes | 0 | No | No, probe backend contract |
| `EffectStoreConnection` | Adapters and tooling | specifies Effect transactions and direct reads | 0 | No | No, probe connection contract |
| `EffectStoreTx` | Adapters and tooling | specifies Effect read, write and parent locking in a transaction | 0 | No | No, probe transaction contract |
| `StoreAdapter` | Adapters and tooling | specifies promise-based connections and seeding | 0 | No | Yes, Promise version of EffectStoreAdapter with explicit close on connections |
| `StoreConnection` | Adapters and tooling | specifies promise transactions, direct reads and close | 0 | No | Yes, Promise version of EffectStoreConnection plus close |
| `StoreProbeFailure` | Adapters and tooling | identifies an isolation or parent lock failure | 0 | No | No, probe diagnostic |
| `StoreReport` | Adapters and tooling | summarizes a backend's probe runs and failures | 0 | No | Yes, collects StoreProbeFailure with run count and status |
| `StoreRow` | Adapters and tooling | defines the minimum row shape used by capability probes | 0 | No | No, probe data contract |
| `StoreTx` | Adapters and tooling | specifies promise read, write and parent locking in a transaction | 0 | No | Yes, Promise version of EffectStoreTx |
| `checkStore` | Adapters and tooling | runs capability probes through a Promise adapter | 0 | No, delegates to the probe using the supplied store | Yes, adapts the backend to checkStoreEffect |
| `checkStoreEffect` | Adapters and tooling | runs concurrent writer probes against declared store guarantees | 0 | No, opens scoped connections and changes rows in the supplied store | Yes, from adapter transactions, Effect scopes and the probe scenarios |

## `@doeixd/metakit/syntax`

Entry source [src/syntax.ts](../src/syntax.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `AnyLanguageTestCase` | Adapters and tooling | erases specific Schemas for heterogeneous conformance cases | 0 | No | Yes, structural widening of LanguageTestCase |
| `DualBinary0` | Adapters and tooling | types data-first and data-last binary calls with receiver at zero | 0 | No | Yes, from Operation's signature and two call forms |
| `DualBinary1` | Adapters and tooling | types data-first and data-last binary calls with receiver at one | 0 | No | Yes, from Operation's signature and two call forms |
| `DualFamilies` | Adapters and tooling | lifts the dual callable type over each operation in a language | 0 | No | Yes, mapped types over the language's families |
| `DualTernary0` | Adapters and tooling | types data-first and data-last ternary calls with receiver at zero | 0 | No | Yes, from Operation's signature and two call forms |
| `LanguageCaseReport` | Adapters and tooling | reports sampled evaluation and portability checks for one case | 0 | No | Yes, from samples, codec round-trip and readiness results |
| `LanguageTestCase` | Adapters and tooling | types the expression, Schemas and samples of a conformance case | 0 | No | Yes, from Expr, environment and result Schemas and typed samples |
| `LanguageTestReport` | Adapters and tooling | summarizes bounded language conformance cases | 0 | No | Yes, aggregates LanguageCaseReport with failures and status |
| `dual` | Adapters and tooling | wraps an operation for data-first and data-last calls | 0 | No | Yes, from Operation and explicit receiver positioning |
| `dualLanguage` | Adapters and tooling | dualizes every operation and guards reserved property names | 0 | No | Yes, maps dual over language families with key validation |
| `testCase` | Adapters and tooling | preserves case inference at construction before erasing it | 0 | No | Yes, identity of the checked case with a widened return type |
| `testLanguage` | Adapters and tooling | combines portable codec, sample parity and target readiness checks | 0 | No | Yes, from Artifact, evaluation and Language.readiness |

## `@doeixd/metakit/temporal`

Entry source [src/temporal.ts](../src/temporal.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `AsyncScenario` | Standard library | declares an isolated world and awaited steps for each walk | 0 | No | Yes, from AsyncStep and Promise-based lifecycle and checks |
| `AsyncStep` | Standard library | declares a named awaited step and prerequisites | 0 | No | Yes, from step name, dependencies and a Promise callback |
| `DecidedPair` | Standard library | records a static decision and any corroborating walk | 0 | No | Yes, from a pair's reason and optional WalkResult |
| `Discharge` | Standard library | records evidence from walking one obligation | 0 | No | Yes, from obligation name, walk result and pair coverage |
| `DischargedObligation` | Standard library | joins a scoped obligation to its discharge | 0 | No | Yes, record of Scope, WalkObligation and Discharge |
| `EffectScenario` | Standard library | declares an Effect-scoped world and steps for each walk | 0 | No | Yes, from EffectStep and scoped Effect lifecycle and checks |
| `EffectStep` | Standard library | declares a named Effect step and prerequisites | 0 | No | Yes, from step name, dependencies and an Effect callback |
| `Evidence` | Standard library | holds one owner's obligations, walks and decisions as plain data | 1 · [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts) | No | Yes, record of Scope, WalkObligation, Discharge and decisions |
| `ObligationReport` | Standard library | summarizes scoped open, discharged and decided items | 0 | No | Yes, from the obligations, discharges and decisions of Evidence |
| `OpenObligation` | Standard library | records why an obligation remains open | 0 | No | Yes, record of Scope, WalkObligation and reason |
| `OrderCoverage` | Standard library | labels whether an ordering was observed, forbidden or missed | 0 | No | No, evidence vocabulary |
| `PairCoverage` | Standard library | records matched step occurrences and evidence for both orders | 0 | No | Yes, from matched steps and OrderCoverage |
| `Protocol` | Standard library | types a `discharge` that accepts only the obligations `protocol(...)` was given | 0 | No | Yes, from `discharge` plus a membership check by identity |
| `Scenario` | Standard library | declares initial state, steps and the invariant checked after each | 0 | No | Yes, from Step definitions and state init/check callbacks |
| `Scope` | Standard library | identifies the owner and source location of a registration | 1 · [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts) | No | No, authored or inferred evidence provenance |
| `Step` | Standard library | declares a named state transformation and its ordering constraints | 0 | No | Yes, from step name, dependencies and a state function |
| `WalkObligation` | Standard library | describes an evidence requirement over event or transition order | 0 | No | Yes, from a Verdict obligation plus named order conditions |
| `WalkOptions` | Standard library | configures the seed and number of walk runs | 0 | No | No, sampling options |
| `WalkResult` | Standard library | constructs a successful walk report or a replayable failure | 1 · [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts) | No | No, temporal evidence outcome contract |
| `discharge` | Standard library | walks an obligation and explicitly exercises feasible pair directions | 0 | No | Yes, from Scenario, pair matching, seeded walk and coverage |
| `evidence` | Standard library | makes one owner's Evidence and refuses a name listed twice or a discharge of a name not owed | 1 · [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts) | No | Yes, from Scope, the call stack and the account's lists |
| `generator` | Standard library | turns a seed into a repeatable sequence of random values | 0 | Yes, updates the PRNG state in the returned closure | Yes, from mulberry32 and a closure over its internal seed |
| `obligation` | Standard library | constructs a named walk obligation with order conditions | 1 · [packages/sync/src/convergence.ts](../../../packages/sync/src/convergence.ts) | No | Yes, from the WalkObligation data shape |
| `obligations` | Standard library | derives walk obligations for overlapping transition footprints | 0 | No | Yes, from machine transitions, names and static read/write overlap |
| `protocol` | Standard library | binds obligation and discharge helpers to an allowed name set | 0 | No | Yes, from obligation/discharge plus membership validation |
| `report` | Standard library | reads any number of Evidence values into one report and refuses an owner and name given twice | 0 | No | Yes, from undischarged's walk rules over the given Evidence |
| `requirements` | Standard library | collects the store capability each declared rule needs | 0 | No | Yes, from declared invariants, transitions and aggregate rules |
| `undischarged` | Standard library | finds obligations without sufficient evidence | 0 | No | Yes, filters obligations by the discharge results and coverage |
| `walk` | Standard library | samples valid step orders and shrinks the first failing order | 0 | No | Yes, from seeded ordering, the invariant and repeated execution |
| `walkAsync` | Standard library | adapts promise scenarios to the Effect walker | 0 | No | Yes, wraps a Promise scenario for walkEffect |
| `walkEffect` | Standard library | walks effectful scenarios and scopes each world and shrink attempt | 0 | No | Yes, Effect-scoped execution of seeded ordering and replay |

## `@doeixd/metakit/tooling`

Entry source [src/tooling.ts](../src/tooling.ts).

| Export | Layer | What it adds beyond existing primitives | Who uses it | Holds run-time state | Could be derived |
| --- | --- | --- | --- | --- | --- |
| `DeclarationId` | Adapters and tooling | gives semantic index declarations a logical name type | 0 | No | Yes, a string alias |
| `Definition` | Adapters and tooling | constructs named expression, transition, function, operation and machine inputs | 0 | No | Yes, from the definition values and index metadata |
| `DefinitionEntry` | Adapters and tooling | types the named inputs to the semantic index and the manifest | 0 | No | Yes, tagged union of the five definition forms |
| `DefinitionInfo` | Adapters and tooling | reports one analyzed declaration's metadata and footprint | 0 | No | Yes, from DefinitionEntry, fingerprint and static reads/writes |
| `DefinitionOptions` | Adapters and tooling | provides dependency ids, provenance and description | 0 | No | No, declaration metadata input |
| `DependencyReport` | Adapters and tooling | reports direct and transitive dependencies, cycles and footprints | 0 | No | Yes, from the index's declared dependency graph |
| `DuplicateDeclarationError` | Adapters and tooling | reports a duplicate logical id during indexing | 0 | No | No, typed index diagnostic |
| `ExplainReport` | Adapters and tooling | summarizes one definition for a person or tool | 0 | No | Yes, from computed definition facts, dependencies and readiness |
| `ImpactReport` | Adapters and tooling | reports downstream declarations affected by changes | 0 | No | Yes, from a transitive dependency query on changed declarations |
| `Reference` | Adapters and tooling | links a declaration to a dependency or a shared field | 0 | No | Yes, from declared dependencies and matching footprints |
| `Manifest` | Adapters and tooling | describes named definitions by hash, kind, references and canonical text, with a name table | 0 | No | Yes, from the definitions' executable and contract hashes |
| `ManifestDiff` | Adapters and tooling | lists renamed, changed, affected, added, removed, unchanged and unhashable names | 0 | No | Yes, from two manifests |
| `SemanticIndex` | Adapters and tooling | declares the Effect service for semantic queries | 0 | Yes, Effect context binding for the active index | Yes, from Context.Service and SemanticIndexService |
| `SemanticIndexService` | Adapters and tooling | specifies the semantic index query interface | 0 | No | No, tooling service contract |
| `SourceOrigin` | Adapters and tooling | captures a declaration's source URI and range | 0 | No | No, supplied source provenance |
| `ToolingDiagnostic` | Adapters and tooling | identifies index diagnostics by code, severity and declaration | 0 | No | No, diagnostic vocabulary |
| `UnknownDeclarationError` | Adapters and tooling | reports an index lookup for a missing id | 0 | No | No, typed index diagnostic |
| `layer` | Adapters and tooling | provides a semantic index built from declarations | 0 | No | Yes, Layer.effect over makeIndex |
| `makeIndex` | Adapters and tooling | indexes definitions and exposes dependency, explanation and impact queries | 0 | No | Yes, from definitions, read/write analysis, fingerprints and graph traversal |
| `manifest` | Adapters and tooling | lists named definitions and what they refer to as one deterministic value | 0 | No | Yes, from the definitions and their hashes |
| `semanticDiff` | Adapters and tooling | compares two manifests, by hash first, and names what a change affects | 0 | No | Yes, from the two manifests' hashes, references and canonical texts |

## Answering readers

Three of these readers are targets, languages MetaKit lowers to: plain JavaScript (`Compile`), SQL (`Sql`, `Drizzle`) and the solver (`Prove`). What a target supplies, the one refusal they share and how each is held to the reference are in [targets](./targets.md).

A reader answers when it returns `True`, a `False` with a witness, SQL, or a value it did not get by running the reference evaluator. Each one needs a test that generates inputs, compares its answer with the reference (`Expr.evalResult` for a term, `Transition.run` for a step), and can fail ([MetaKit plan, rule 24](../../../docs/design/metakit-PLAN.md#45-process)). The table lists every such export beside the test that holds it. **Held** means a generated or seeded test compares the answer with the reference over awkward inputs, and a mutation of the reader turns it red. **Partly** means a test of that kind exists but covers only part of what the reader answers: single operators rather than compound terms, or inputs a person chose. **By hand** means only hand-written cases hold it; such a cell is a defect until it is filled.

**Shapes drawn** names, by its key in `shapes` (`src/conformanceSamples.ts`), each shape of input the reader's generated test draws and counts on its seed, failing where one is drawn zero times ([plan §9.3 row 78](../../../docs/design/metakit-PLAN.md#93-register)), and each shape it leaves out with the reason it does not apply to the reader. `optionField`, a field held as an Effect `Option` (added from the review of Policy on 2026-11-30), is covered by the guard readers, abstract goals and the invariant, transition, function, machine and policy provers and accounted for on every other row. **Last finished outside review** is the date and commit of the last review of that reader alone that ran to its end (row 79). Each generated test of a reader that can answer `Unknown` also holds, on its seed, the goals the reference shows false that the reader left `Unknown` to a ceiling written in the test beside the reason for each kind (row 80).

The reference itself is not in the table: `Expr.evaluate`, `Expr.evalResult`, `Expr.holds`, `Transition.run` and `Transition.step` (`evaluateStep`), `Fn.run` and `Fn.runChecked`, and what only runs them (`Interpreter.evalExpr`, `Interpreter.run`, `Interpreter.step`, `Interpreter.runFn`, `Temporal.walk`, `Pairs.walkPair`, `Pairs.settle`).

| Entry | Reader | Answers | Held by | Status | Shapes drawn | Last finished outside review |
| --- | --- | --- | --- | --- | --- | --- |
| `.` | `Expr.residualize`, `Interpreter.residualize` | a residual term | `reader-agreement.test.ts` (seed 20261128, 2,000 generated terms over partial environments + 600 generated computed-index cases + 600 generated Schema-reading cases over `Option`-wrapped structs, `optionalKey`, `Keyed` `keep`/`patch`, `Sets.of`, struct reflexivity, `Related` edges, and `ForeignRewritePolicy`); `residualize-review.test.ts`; `conformance.test.ts` (`checkAllOps`, every operator over awkward operands; `checkResidualizeSoundness`) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `nullContainer`, `untakenBranch`, `partialList`, `partialRelated` (a related-rows record known in part folded to an ill-typed refusal, fixed in `b5a6bff76`), `relatedBeyondAssumed` (#755), `optionField`, `schemaRule` (`reader-agreement.test.ts`, which also draws `optionalKey`, `Keyed` `keep`/`patch`, `Sets.of`, struct reflexivity, `Related` edges, and `ForeignRewritePolicy`, since `residualize` reads Schema ASTs across `ops/kind.ts`, `ops/laws.ts`, `ops/partial.ts`, and `ops/lawsSchema.ts`); `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `nullContainer` (`conformance.test.ts`, over every operator). Left out: `targetColumn`, no SQL; `refusedReadBack`, it writes nothing | 2026-12-06, at `fa1efc6ad`, by Gemini 4 Neon; 13 High findings fixed, report: docs/design/metakit/probes/review-residualize-2026-12-06.md · [2027-01-01, Gemini 4 Neon XHigh at `142dffe1f`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#residualization) · [2027-01-01, Gemini 4 Neon XHigh at `cf1a0921e`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#follow-up-at-cf1a0921e) |
| `.` | `Expr.judge`, `Interpreter.judge` | `True`, `False` with a refusal | `reader-agreement.test.ts` (seed 20261128, the generated predicates of its 2,000 terms + 600 computed-index cases + 600 Schema-reading cases over `Option`-wrapped structs, `optionalKey`, `Keyed`, `Sets.of`, struct reflexivity, `Related` edges, and `ForeignRewritePolicy`, asked over whole and partial environments: each `True` holds, each `False` with no witness is false or null, each refusal is evaluation's); `judge-review.test.ts`; `conformance.test.ts` (`checkAllOps`, `checkResidualizeSoundness`); `lean-judge.differential.test.ts` (random terms against the residual) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `nullContainer`, `untakenBranch`, `partialList`, `partialRelated` (a wrong `False` with an ill-typed refusal over a related-rows record known in part, fixed in `b5a6bff76`), `relatedBeyondAssumed` (#755), `optionField`, `schemaRule` (`reader-agreement.test.ts`, over the predicates and Schema-reading sweep, since `judge` reads Schema ASTs across `ops/kind.ts`, `ops/laws.ts`, `ops/partial.ts`, and `ops/lawsSchema.ts`); the same but `delimiterKey` and `untakenBranch` (`conformance.test.ts`, over every operator). Left out: `targetColumn`, no SQL; `refusedReadBack`, it writes nothing | 2026-12-06, at `fa1efc6ad`, by Gemini 4 Neon; 8 of 9 High findings fixed (H9 `knownVerdict` `'transition guard'` refusal deferred to `can.ts`), report: docs/design/metakit/probes/review-judge-2026-12-06.md · [2027-01-01, Gemini 4 Neon XHigh at `142dffe1f`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#judgment) · [2027-01-01, Gemini 4 Neon XHigh at `cf1a0921e`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#follow-up-at-cf1a0921e) |
| `/interpreter` | `Interpreter.prepare` | a value from the prepared program | `reader-agreement.test.ts`; `a4-corpus.test.ts` (every root of the 399 bundles of the safe-int-k3 corpus, rebuilt from its table, over its 7,339 calls: each answer the recorded one) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `nullContainer`, `untakenBranch`, `matchRecordNul` (`reader-agreement.test.ts`); `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `targetColumn`, `schemaRule`, `caseOnlyLiterals`, `loneSurrogate`, `mixedArms` (`a4-corpus.test.ts`, counted as the corpus is built). `prepare-option-field.test.ts` compares fresh, prepared and residual reads of both forms of each `optionField` Schema. Left out: `refusedReadBack`, it writes nothing | 2026-12-04, `0fcbcb955` with the local fix for #742. The coordinator replayed 25 agreeing evaluations. · [2027-01-01, Gemini 4 Neon XHigh at `142dffe1f`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#preparation) · [2027-01-01, Gemini 4 Neon XHigh at `cf1a0921e`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#follow-up-at-cf1a0921e) |
| `.` | `Transition.can`, `Machine.affordances`, `Machine.intent` | `True`, `False` of a guard, over states the Schema admits (from a start it refuses `step` refuses `State` first and `can` still answers by the guard; stated and held by `state-start.test.ts`) | `guard-conformance.test.ts` (seed 20261205, 1,000 generated transitions: `can` asked over the whole environment, the state alone and the state with a field unknown, on sampled admitted states; a `True` is a step not refused at its guard for every sampled input, a `False` with no witness a step refused with `Guard`, a `False` with a refusal one refused with `GuardRefused`; each tag `affordances` lists available or disabled is run with every sampled input); the judge's tests above; `can-options.test.ts` (custom operations and the rewrite policy, by hand). `intent`'s `can` is `can`; seed 20261303, 400 transitions over a day, a count of months, a list of lists and a list that may be null (`generateDayTransitions`), asked the same way | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, in the guards; `listOfLists`, `calendarEnds`, `nullContainer`, in the day guards (`guard-conformance.test.ts`), `optionField` (`guard-option-field.test.ts`, both states of each Schema against step and dispatch). Left out: `schemaRule` and `refusedReadBack`, a write's, which `can` does not read; `targetColumn`, no SQL | 2026-12-15, at `b3008a483`; 3 High & 1 Medium fixed. 2026-12-27, `2acc5f3cc`, frozen descriptors confirmed at `ae7b19f6d`. cloning confirmed at `65b98f249`. [2027-01-02 review](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#guard-previews-at-5b35df49d) at `5b35df49d` found agreement across shared admission roots |
| `/abstract` | `Abstract.checkInvariant`, `Abstract.checkGoal` | `True`, `False` | `goal-conformance.test.ts` (seed 20261206, 4,000 generated goals each: `and`, `or`, `not` and `implies` nested up to three deep over comparisons, over the state Schemas and transitions `generateTransitions` draws, `checkGoal`'s over the state, the input and `next`, some under an `assume`; each `True` evaluates to true, and each `False` to false, on every sampled admitted state, and for `checkGoal` on every step from one that the `assume` admits); `conformance.test.ts` (`checkAllOps`, Tier 3 on one operator call at a time) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule`, `nullCondition` (`goal-conformance.test.ts`); `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `nullContainer` (`conformance.test.ts`, over every operator), `optionField` (`abstract-option-goals.test.ts`, invariant polarities and nonvacuous guarded writes). Left out: `targetColumn`, no SQL; `refusedReadBack`, a goal writes nothing | 2026-12-15, at `6a809c698`; 4 High & 1 Medium fixed. [2027-01-02 witness probe](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#counterexample-names) found dropped names, covered by `witness-keys.test.ts`. [Fresh review at `94d4077a6`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#invariants-and-step-goals-at-94d4077a6) confirmed all nine settled verdicts. |
| `/abstract` | `Abstract.checkTransition` | `True` that every step fits the state Schema | `transition-conformance.test.ts` (seed 20261130, 2,000 transitions over generated state Schemas, each `True` run on every admitted value of each field; seed 20261214, 400 more whose writes are constants, or an `If` or a `Match` of them, some the field refuses; seed 20261302, 600 over a day, a count of months, a list of lists and a list that may be null, stepped by `Time`, counted, appended to and given a NUL; seed 20261201, 300 over a tagged union (`generateVariantTransitions`) writing a field some variants lack, the tag, a flag or a plain field, run on states of every variant) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule`, `nullOntoHeldKey`, `structCopy`; `listOfLists`, `calendarEnds`, `nullContainer`, `refusedReadBack`, `schemaRule` over the days; `variantField`, `variantTag` over the union (`transition-conformance.test.ts`). `optionField` (`abstract-option-transition.test.ts`, guarded writes for both forms, numeric and record witness replay, and priority for a Schema gap). Left out: `targetColumn`, no SQL | 2026-12-15, at `bec60487b`; 5 High & 2 Medium fixed across `Abstract.checkTransition` & `Prove` core (`docs/design/metakit/probes/reader-review-prove-core-2026-12-15.md`). [2027-01-02 copy checks](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#abstract-checks-at-5b35df49d) led to five corrections in prover 38, [verified at `987954ac0`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#record-proof-follow-up-at-987954ac0) and covered by `record-copy-obligations.test.ts` and `kept-copy-obligations.test.ts` |
| `/prove` | `Prove.transition` | `True`, `False` with a witness | `transition-conformance.test.ts` (seed 20261130, the first 200 of those transitions; seed 20261214, the first 150 of the constant writes; seed 20261302, the first 150 of the day transitions; seed 20261201, the first 150 of the union transitions; each `True` run, each witness replayed) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule`, `nullOntoHeldKey` (a wrong `True`, null copied onto an optional key the state holds, fixed in `f4a65ea68`), `structCopy` (a wrong `True`, a whole record copied into one whose fields check what its fields do not, fixed in `1072b688c`); `listOfLists`, `calendarEnds`, `nullContainer`, `refusedReadBack`, `schemaRule` over the days (`transition-conformance.test.ts`; the days found a wrong `True`, a write into a list whose elements' checks went unasked, fixed in `23258cf48`); `variantField` over the union (`transition-conformance.test.ts`; a wrong `True` before `697c7dff3`, a write to a field the held variant lacks, proved), `variantTag` (an `Unknown` before #715's fix, which `Transition.run` took and left a variant without its fields). `optionField` in `prove-witness-option.test.ts` (both guard polarities for all three Schemas, with each witness replayed by the step). Left out: `targetColumn`, no SQL | 2026-12-15, at `bec60487b`; 5 High & 2 Medium fixed (`docs/design/metakit/probes/reader-review-prove-core-2026-12-15.md`). [2027-01-02 copy checks](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#abstract-checks-at-5b35df49d) led to five corrections in prover 38, [verified at `987954ac0`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#record-proof-follow-up-at-987954ac0) and covered by `record-copy-obligations.test.ts` and `kept-copy-obligations.test.ts` |
| `/prove` | `Prove.fn` | `True`, `False` with a witness | `transition-conformance.test.ts` (seed 20261130, 120 generated functions; seed 20261214, 120 more whose body is a constant or an `If` of constants; seed 20261301, 120 over a number, a nullable number, a text, a list of lists, a nullable list of texts, the key `"p.q"` and a record, each body built round one shape (`generateShapeFns`); each `True` run over admitted parameters, each witness replayed; each sweep holds what it declines to a ceiling) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `nullContainer`, `untakenBranch`, `schemaRule`, `structCopy` (a wrong `True`, a record returned whole as one whose fields check more, fixed in `1072b688c`; `transition-conformance.test.ts`, seed 20261301), `optionField` (`prove-fn-option-witness.test.ts`, both forms encoded and replayed through `Fn.runChecked`). Left out: `targetColumn`, no SQL; `refusedReadBack`, `variantField` and `variantTag`, a function writes nothing | 2026-12-15, at `bec60487b`; 5 High & 2 Medium fixed (`docs/design/metakit/probes/reader-review-prove-core-2026-12-15.md`) |
| `/prove` | `Prove.machine` | a verdict per arm | `machine-conformance.test.ts` (seed 20261207, 150 generated machines of two to four arms over one state Schema, half with a start: runs of proved arms in sampled orders, from sampled admitted states and from the start, never leave a state the Schema refuses; each refuted arm's witness is admitted, runs, writes the `after` it names, and is refused; `ok` and `startChecked` agree with the entries and the machine; seed 20261214, 60 more whose arms write constants, or an `If` or a `Match` of them; seed 20261304, 60 whose arms are day transitions); the `Prove.transition` sweep | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule`, `structCopy`; `listOfLists`, `calendarEnds`, `nullContainer`, `refusedReadBack`, `schemaRule` over the days (`machine-conformance.test.ts`), `optionField` (`prove-machine-option-witness.test.ts`, both arms replayed through `Machine.dispatch`). Left out: `targetColumn`, no SQL; `variantField` and `variantTag`, drawn by the `Prove.transition` sweep, which proves each arm | 2026-12-15, at `bec60487b`; 5 High & 2 Medium fixed (`docs/design/metakit/probes/reader-review-prove-core-2026-12-15.md`) |
| `/prove` | `Prove.invariant` | `True`, `False` with a witness | `prove-invariant-conformance.test.ts` (seed 20261231, 360 generated goals over 60 state Schemas with an `Option` key, an optional key, lists of numbers and of literals and a list of records: `and`, `or`, `not`, `implies`, a conditional or a `match` with a constant branch, nested up to three deep over comparisons, null tests, `has`, `isEmpty`, `count`, `every` and `any`; each `True` evaluates to true on every sampled admitted state and on every admitted state two to four arms, `Machine.each` among them, leave from them; each witness is an admitted state where the goal is false, null or refused; a `True` and a witnessed `False` of every shape are counted); `conformance.test.ts` (`checkAllLowerings` with the solver, per operator) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `nullContainer`, `untakenBranch`, `optionField` (a record held as an `Option`, under null tests), `schemaRule` (`prove-invariant-conformance.test.ts`); `relatedBeyondAssumed` (a wrong `True` from a relation's `cardinality` label, fixed in `dd8f1a864`; `prove-related-cardinality.test.ts`, every cardinality over 0 to 3 related rows). Left out: `targetColumn`, no SQL; `refusedReadBack`, a goal writes nothing | 2026-12-15, at `bec60487b`; 5 High & 2 Medium fixed (`docs/design/metakit/probes/reader-review-prove-core-2026-12-15.md`). [2027-01-02 witness probe](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#counterexample-names) found dropped names, covered by `witness-keys.test.ts` |
| `/prove` | `Prove.policy`, `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent` | `True`, `False` with a witness | `policy-conformance.test.ts` (seed 20261201, the first 120 of the generated policies below: each `True` of `policyImplies` checked on every sampled environment, each witness replayed through `allow`; each dead rule of `policyAllConsistent` allows no sampled environment, and each reachable one is allowed by a sampled environment or by a `Prove.policy` witness, replayed) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `nullContainer`, `untakenBranch`, `optionField` (numbers held by `Schema.Option` and `OptionFromNullOr`, under null tests, equality and order), `schemaRule`, `nullCondition` (`policy-conformance.test.ts`). Left out: `listOfLists` and `calendarEnds`, the rows hold neither (no dates in a policy); `targetColumn`, no SQL; `refusedReadBack`, a rule writes nothing | 2026-12-15, at `3a627b414`; 4 High & 1 Medium fixed (`docs/design/metakit/probes/reader-review-policy-and-prove-policy-2026-12-15.md`) |
| `/policy` | `Policy.checkImplication`, `Policy.checkConsistent` | `True`, `False` | `policy-conformance.test.ts` (seed 20261201, 2,000 policies over generated row and principal Schemas, refined or not; each `True` of an implication checked on every sampled environment `From` allows, each dead rule on every sampled environment) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `nullContainer`, `untakenBranch`, `optionField` (numbers held by `Schema.Option` and `OptionFromNullOr`, under null tests, equality and order), `schemaRule`, `nullCondition` (`policy-conformance.test.ts`). Left out: `listOfLists` and `calendarEnds`, the rows hold neither (no dates in a policy); `targetColumn`, no SQL; `refusedReadBack`, a rule writes nothing | 2026-12-15, at `3a627b414`; 4 High & 1 Medium fixed (`docs/design/metakit/probes/reader-review-policy-and-prove-policy-2026-12-15.md`) |
| `/pairs` | `Pairs.commutes`, and `Pairs.pairs`, `Pairs.owed`, `Pairs.declare` built on it | `True` that two steps commute | `pairs-conformance.test.ts` (seed 20261204, 400 generated machines of two to four arms over one state Schema, with sets, literal sets and adds near the ends of the safe range: each pair `commutes` calls commuting, and each pair `pairs` leaves out, run in both orders from sampled states, which must leave one state and refuse the same steps; then, with the same seed, 400 machines over a list of records keyed by text, by an `Option` field and by a number, sets of text, of numbers and of both kinds, and a total combined through declared operations whose claims apply only where `checkOperation` showed them: every list write, `combine`, constants, conditionals with a constant branch and arms lifted by `Machine.each`, each shape called commuting somewhere and not elsewhere, their orders run in four parts, `pairs-conformance-lists-1.test.ts` to `-4`); `transition-lists.test.ts` (list writes, by hand); seed 20261305, 200 machines of day transitions, each pair it calls commuting run in both orders. It never answers `False` | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule` (the first sweep's machines); `listOfLists`, `calendarEnds`, `nullContainer`, `refusedReadBack`, `schemaRule` (the day machines); `refusedReadBack` (the list machines; all `pairs-conformance.test.ts`). `pairs-option-field.test.ts` runs both orders and repeats guarded steps for every `optionField` Schema. Left out: `targetColumn`, no SQL | 2026-12-15, at `6a8fa6998`; 5 High & 1 Low fixed |
| `/pairs` | `Pairs.idempotent` | `True` that a step run twice is run once | `pairs-conformance.test.ts` (seed 20261204, every arm of those machines it calls idempotent run twice from sampled states: the second run is not refused and leaves what the first left, over both sweeps' machines, so every list write, `combine`, constants, conditionals with a constant branch and `Machine.each` arms, each shape but `append` called idempotent somewhere, and `append`, `patch`, `patchWhere`, `combine` and `Machine.each` arms called not idempotent somewhere); `transition-idempotent.test.ts` (list writes, by hand); seed 20261305, every arm of the day machines it calls idempotent run twice. It never answers `False` | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule` (the first sweep's machines); `listOfLists`, `calendarEnds`, `nullContainer`, `refusedReadBack`, `schemaRule` (the day machines); `refusedReadBack` (the list machines; reverting `cc0bd1e92` is killed by its second runs; all `pairs-conformance.test.ts`). `pairs-option-field.test.ts` runs both orders and repeats guarded steps for every `optionField` Schema. Left out: `targetColumn`, no SQL | 2026-12-15, at `6a8fa6998`; 5 High & 1 Low fixed |
| `/sql` | `Sql.toWhere`, `Sql.toValue`, `Sql.lowerNode` | SQL | `conformance.test.ts` (`checkAllLowerings` on SQLite and PGlite, all 47 operators); `sql-parity.test.ts`, `sql-parity-rows.test.ts` (seeded rows); `sql-shapes.test.ts` (seed 20261306, 60 generated terms selected and 30 predicates filtering 24 rows on SQLite and PGlite, a database error standing for a refusal only where evaluation refuses a row); `a5-sql-replay.test.ts` (`Sql.toValue` of the 393 expression bundles of the safe-int-k3 corpus, each rebuilt from its table, over their 6,774 calls inside the profile on SQLite and PGlite: each value the recorded one, each recorded refusal `NULL`, no database error; one term declined, a conditional whose arms differ in kind) | Held | `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `nullContainer` (`conformance.test.ts`, over every operator), the lowerings taking 24 choices of those per operator; `targetColumn`, `listOfLists`, `calendarEnds` (`sql-parity-rows.test.ts`); `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `nullContainer`, `untakenBranch`, and `caseOnlyLiterals`, `loneSurrogate`, `nonFiniteNeedle`, `computedBooleanNeedle` in its fixed membership terms, and `tinyFloat`, `narrowColumn`, `negatedFactor` in its fixed product and narrow-column terms (`sql-shapes.test.ts`, counted over the terms it lowers; `mixedArms` and `structRead` (a struct read whole) counted among the terms it refuses; SQL writes no literal holding a NUL or past the safe range, so those come from the rows); `delimiterKey`, `controlText`, `targetColumn`, `caseOnlyLiterals` (`a5-sql-replay.test.ts`, counted over what it sends the database). `sql-option-field.test.ts` checks `optionField` presence in SQLite, scalar values and the refusal of a whole flattened record. Left out: `schemaRule`, the expression reads column values; `refusedReadBack`, no list write lowers | 2026-12-15, at `fd45009f7`; 4 High fixed (`docs/design/metakit/probes/reader-review-sql-where-value-check-2026-12-15.md`) |
| `/sql` | `Sql.toCheck` | a SQL `CHECK` | `check-conformance.test.ts` (seed 20261202, 400 Schemas with generated `Expr.refine` rules and numeric bounds, 40 rows each of the columns' types on SQLite: the table stores a row exactly where every rule is true of it; two in five Schemas add a rule over a day stepped by months, a list of lists or a branch of control text under a null condition) | Held | `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `untakenBranch` (its branches hold control characters: SQL writes no text holding a NUL), `schemaRule` (`check-conformance.test.ts`). `sql-option-field.test.ts` checks SQLite inserts under an `optionField` presence refinement. Left out: `nullContainer`, SQL lowers no term of one (it refuses a NUL, an element that may refuse, and one past the safe range), so no `CHECK` holds one; `refusedReadBack`, a `CHECK` writes nothing | 2026-12-15, at `fd45009f7`; 4 High fixed (`docs/design/metakit/probes/reader-review-sql-where-value-check-2026-12-15.md`) |
| `/sql` | `Sql.toUpdate` | SQL writes | `sql-sum-parity.test.ts`, `decimal-mul-parity.test.ts` (boundary rows and a seeded spread); `sql-parity-rows.test.ts` (seed 72, 12 generated integer terms at ±(2^53−1), each written with an emit over 24 rows on SQLite and PGlite: the table after is what `Transition.run` leaves, a refused step its row unchanged; seed 20261240, 40 generated steps over text, boolean, literal-union, nullable, `Option` and money columns, writing two to four columns each read from the row before the step, with null written onto nullable columns, `coalesce`, conditionals and matches with a constant branch, text operations and orders, `and`/`or`/`not` and comparisons in the guard and an emit's `when`, money times a decimal rate: the same comparison over 24 rows; every step lowers, counted) | Held | `targetColumn`, `listOfLists`, `calendarEnds` (`sql-parity-rows.test.ts`). `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `nullContainer`, `untakenBranch`, and `nullParent` in a step writing under a nullable struct (`sql-shapes.test.ts`, seed 20261306: 20 generated steps writing a term under a predicate, each through `Sql.toUpdate` and `Drizzle.toUpdate`, and each term folded by group through `RowsSql.toSql`, on SQLite and PGlite). `sql-write-option-field.test.ts` compares guarded fills, clears and scalar copies with SQLite for `optionField` and checks why a whole record copy is refused. Left out: `schemaRule`, these steps use guards on the field; `refusedReadBack`, no list write lowers; `variantField` and `variantTag`, no generated SQL step writes under a union (`union-variant-write.test.ts` and `union-tag-write-715.test.ts` hold hand-written cases on SQLite and PGlite) | 2026-12-15, at `f16a8109c`; 5 High, 2 Medium & 2 Low fixed |
| `/sql` | `Sql.toWhere` over a custom aggregate (`renderAggregate`, `relatedSubquery`) | SQL | `drizzle-aggregate.test.ts` (seed 20261130, 60 cases on SQLite) | Held | `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `untakenBranch` (`drizzle-aggregate.test.ts`: the parts hold the key `"p.q"`, a column `value`, control text and counts past the safe range; the argument reads `"p.q"` or `value`, the filter control text, under a condition that is null where `value` is). Left out: `listOfLists`, `calendarEnds`, `nullContainer`: the reader composes the aggregate round an argument and a filter that the term lowerings write, and those hold them (`sql-shapes.test.ts`, `sql-parity-rows.test.ts`); `schemaRule` and `optionField`, it reads no Schema (SQL columns hold `NULL`, `Option` is decoded at the boundary); `refusedReadBack`, it writes nothing | 2026-12-15, at `5a07b9b1a`; 1 High, 1 Medium & 1 Low fixed |
| [`@doeixd/metakit-drizzle`](../../metakit-drizzle/README.md) | `Drizzle.toWhere` | Drizzle SQL | `sql-parity.test.ts`, `sql-parity-rows.test.ts` (seeded rows, SQLite and PGlite; the json_each sweep's 30 generated predicates filter its rows through Drizzle); `sql-shapes.test.ts` (seed 20261306, 30 predicates through Drizzle on SQLite and PGlite) | Held | `targetColumn`, `listOfLists`, `calendarEnds` (`sql-parity-rows.test.ts`); `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `nullContainer`, `untakenBranch`, `caseOnlyLiterals`, `loneSurrogate`, `nonFiniteNeedle`, `computedBooleanNeedle`, `tinyFloat`, `narrowColumn`, `negatedFactor` (`sql-shapes.test.ts`), each counted over the predicates it lowers; `structRead` is refused by name there. Left out: `schemaRule` and `optionField`, it reads no Schema (SQL columns hold `NULL`, `Option` is decoded at the boundary); `refusedReadBack`, it writes nothing | 2026-12-15, at `6f5732dbc`; 1 High, 3 Medium & 1 Low fixed |
| [`@doeixd/metakit-drizzle`](../../metakit-drizzle/README.md) | `Drizzle.toWhere` over a custom aggregate (`renderAggregate`) | Drizzle SQL | `drizzle-aggregate.test.ts` (seed 20261130, 60 cases on SQLite, argument written twice, a parameter in the argument and the filter) | Held | `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `untakenBranch` (`drizzle-aggregate.test.ts`: the parts hold the key `"p.q"`, a column `value`, control text and counts past the safe range; the argument reads `"p.q"` or `value`, the filter control text, under a condition that is null where `value` is). Left out: `listOfLists`, `calendarEnds`, `nullContainer`: the reader composes the aggregate round an argument and a filter that the term lowerings write, and those hold them (`sql-shapes.test.ts`, `sql-parity-rows.test.ts`); `schemaRule` and `optionField`, it reads no Schema (SQL columns hold `NULL`, `Option` is decoded at the boundary); `refusedReadBack`, it writes nothing | 2026-12-15, at `6f5732dbc`; 1 High, 3 Medium & 1 Low fixed |
| [`@doeixd/metakit-drizzle`](../../metakit-drizzle/README.md) | `Drizzle.toUpdate` | Drizzle SQL writes | `sql-sum-parity.test.ts`, `decimal-mul-parity.test.ts`; `sql-parity-rows.test.ts` (the seed 20261240 steps above, run through Drizzle on SQLite and PGlite) | Held | `targetColumn`, `listOfLists`, `calendarEnds` (`sql-parity-rows.test.ts`). `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `nullContainer`, `untakenBranch` (`sql-shapes.test.ts`, seed 20261306: 20 generated steps writing a term under a predicate, each through `Sql.toUpdate` and `Drizzle.toUpdate`, and each term folded by group through `RowsSql.toSql`, on SQLite and PGlite). Left out: `schemaRule` and `optionField`, it reads no Schema (SQL columns hold `NULL`, `Option` is decoded at the boundary; `sql-parity-rows.test.ts` still reads an `Option` column); `refusedReadBack`, no list write lowers; `variantField` and `variantTag`, no generated step writes under a union | 2026-12-15, at `6f5732dbc`; 1 High, 3 Medium & 1 Low fixed |
| [`@doeixd/metakit-drizzle`](../../metakit-drizzle/README.md) | `Drizzle.toCheck` | a Drizzle `CHECK` | `check-conformance.test.ts` (the `Sql.toCheck` sweep, through a Drizzle SQLite table) | Held | As `Sql.toCheck`'s: `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `listOfLists`, `calendarEnds`, `untakenBranch`, `schemaRule` (`check-conformance.test.ts`). Left out: `nullContainer`, SQL lowers no term of one; `optionField`, SQL columns hold `NULL` (`Option` is decoded at the boundary) and a `CHECK` builds no witness; `refusedReadBack`, a `CHECK` writes nothing | 2026-12-15, at `6f5732dbc`; 1 High, 3 Medium & 1 Low fixed |
| `/aggregates/sql` | `toSql` | SQL for a fold, and whether `evaluate` refuses | `aggregates-kernel-conformance.test.ts` (seed 706, 600 row sets of up to five rows: each of 13 aggregates' `evaluate` gives the kernel fold's value or refusal reason over refused rows, null, NaN, infinities, a fraction and an integer past ±(2^53−1) in a `Schema.Int` field and no row; seed 20261130, 80 row sets of what the Schema admits on SQLite and PGlite: `value` and `refused` are the kernel fold's over the rows each database gives back); `aggregates-review.test.ts` (hand-chosen row sets on SQLite and PGlite, compared with `evaluate`); `sql-parity-rows.test.ts` (seed 72, every fold of the 12 generated terms over eight groups of three rows at ±(2^53−1) on SQLite and PGlite: `value` and `refused` are `evaluate`'s answer or its refusal) | Held | `targetColumn`, `listOfLists`, `calendarEnds` (`sql-parity-rows.test.ts`) (each term folded by group). `pastSafeRange`, `delimiterKey`, `untakenBranch` (`aggregates-kernel-conformance.test.ts`, counted per row set). `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `nullContainer`, `untakenBranch` (`sql-shapes.test.ts`, seed 20261306: 20 generated steps writing a term under a predicate, each through `Sql.toUpdate` and `Drizzle.toUpdate`, and each term folded by group through `RowsSql.toSql`, on SQLite and PGlite). Left out: `schemaRule` and `optionField`, it reads no Schema (SQL columns hold `NULL`, `Option` is decoded at the boundary); `refusedReadBack`, no list write lowers | 2026-12-15, at `854a2ea81`; 1 High & 1 Medium fixed (`docs/design/metakit/probes/reader-review-aggregates-and-readiness-2026-12-15.md`) |
| `/operation/sql` | `renderPiece`, a lowering's call | SQL for a custom operation | `foreign.test.ts`; `sql-parity-rows.test.ts` (seed 20261240: five custom operations, three handling null themselves, called over generated arguments in the generated steps' guards and in 30 selected values on SQLite and PGlite, compared with `Transition.run` and `Expr.evalResult`, some arguments refused past the safe range); `Conformance.checkOperation` is the tool, run by an application on its own operations. SQL refuses a custom call wherever it must test the call for refusal (a write, an emit, `coalesce`, an operation that handles null), since an implementation may throw; `sql-shapes.test.ts` (seed 20261306: two custom operations called in the generated terms over the shaped columns, selected on SQLite and PGlite) | Held | `delimiterKey`, `targetColumn`, `controlText`, `pastSafeRange`, `nullContainer`, `untakenBranch` (`sql-shapes.test.ts`, counted over the terms holding a call that lower). Left out: `listOfLists`, `calendarEnds`: a call's arguments are written by the term lowerings, which hold them (`sql-parity-rows.test.ts`), and the call adds only the application's text round them; `schemaRule` and `optionField`, it reads no Schema (SQL columns hold `NULL`, `Option` is decoded at the boundary); `refusedReadBack`, it writes nothing | 2026-12-15, at `5a07b9b1a`; 1 High, 1 Medium & 1 Low fixed (`docs/design/metakit/probes/reader-review-operation-sql-and-key-2026-12-15.md`) |
| `/language/sql` | `sql` | the lowerings of a language | `t11-language-lowerings.test.ts`, `language.test.ts` (refuses a dialect an operation has no lowering for) | Not an answering reader: it gathers the lowerings an application writes and answers nothing about a term; each lowering is held by `Conformance.checkOperation`, operation by operation | Not an answering reader | Not an answering reader |
| `/graph/readiness` | `queryReadiness` | whether a residual query lowers | `readiness-conformance.test.ts` (seed 20261203, 2,000 generated queries over a row and parameters, some given: a ready residual reads only the row, lowers through `Sql.toWhere` and evaluates as the query on 30 rows; an unsupported one is refused by `Sql.toWhere`; each missing parameter is read and was not given, and every parameter read is named) | Held | `controlText`, `pastSafeRange` (as parameters), `delimiterKey`, `targetColumn`, `listOfLists`, `calendarEnds`, `nullContainer` (in the row), `untakenBranch` (`readiness-conformance.test.ts`). Left out: `schemaRule` and `optionField`, it reads no Schema (a ready residual is held to evaluation, not to the row's Schema, and builds no witness); `refusedReadBack`, it writes nothing | 2026-12-15, at `854a2ea81`; 3 High & 2 Medium fixed (`docs/design/metakit/probes/reader-review-aggregates-and-readiness-2026-12-15.md`) |
| `/change` | `Change.plan`, `Change.plans`, `Change.shift`, with `Prove.changeDecider` as `decide` | a plan: `Unaffected`, `Preserved`, `Conditional`, `Delta`, `Shift` or `NeverAdmitted` | `item3-soundness.test.ts` (seed 20261207: 140 transitions, each of 22 write groups under each of five guards and 30 pairs of groups, each planned with 86 terms (16 named, 70 generated to depth 2) through `Change.plans`, on 32 states drawn from the Schema with a drawn input: every claim compared with the step's outcome, 126,716 steps checked); `item21.test.ts` and `item3.test.ts` (the decider over Z3) | Partly: the decider's answers are held by hand-written cases only | `pastSafeRange` (`big`, `bigger` at ±(2^53−4)), `untakenBranch` (conditionals in generated terms). Left out: `nullContainer`, no nullable field is drawn (`item21.test.ts` holds a nullable operand by hand); `targetColumn`, no SQL; `refusedReadBack`, a refused step is skipped, as a plan claims nothing of it; `schemaRule` and `optionField`, the Schema is read through `Abstract.facts` | 2026-12-15, at `91e300cb3`; 1 High fixed |
| `/compile` | `Compile.transition`, `Compile.machine` | a step's next state and records, or its refusal | `step-readers-conformance.test.ts` (seed 20261320: 400 generated transitions and 200 whose writes are constants, each printed by `Compile.source` and imported as a page imports it, run from 20 admitted states each against `Transition.step`, 8,250 generated answers and 514 transitions declined by name (a check with no plain form); 300 transitions a bundle holds (`generateLoadable`), every absence form of a place written a null and starts the Schema refuses, 23,634 answers; 80 generated machines that emit, through `Compile.machine` against `Machine.dispatch`, 7,268 answers and 73 declined; the boundary shapes' five steps from every state a case holds, 110 draws, 910 answers and 958 declined by name where a page's plain data holds no Effect `Option`, `Set` or `Keyed`); `lower.test.ts` (fixed transitions over seeded random states, the in-process step against `evaluateStep`). Known (`#850`, Option recognition answered several ways): a start holding an Effect `Some` whose `value` is a getter, refused `Invalid` by the reference and `Unreadable` by the printed step (50 cases) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule`, `nullOntoHeldKey`, `structCopy` (the generated transitions); `delimiterKey`, `controlText`, `untakenBranch`, `schemaRule`, `nullOntoHeldKey` (the bundle's transitions); `undeclaredShape`, `extraKeys`, `awkwardInRecord`, `twinSchemas`, `foldReadsOwnList`, `optionExtraKey`, `opaqueEquality` (the boundary steps), each counted where the step answered. `compiled-step-option-field.test.ts` compares both forms of each `optionField` Schema in host and printed steps. Left out: `absentAncestor`, `collectionForm`, `plainOption`, each family's states hold an Effect `Option`, `Set` or `Keyed`, which the page's step declines (the bundle's transitions draw a null and an absent `o` in every absence form); `transportedFact`, its state holds a `Schema.declare` the lowering declines; `partialKeyedUnderOption`, a step is run on a whole state; `refusalOrder`, the boundary steps write one counter; `changingGetter`, no family holds one; `targetColumn`, no SQL | 2026-12-27, `f8b7e572a`, page tables under Unknown covered by `page-table-admission.test.ts`, confirmed 2026-12-28 at `ae7b19f6d` |
| `/artifact`, `/interpreter` | `Artifact.encodeLoadable`, `Artifact.decodeLoadable`, each loaded by `Interpreter.load` | a loaded step's next state and records, or its refusal | `step-readers-loaded.test.ts` (seed 20261320: 300 transitions a bundle of `Language.safeIntK3` holds, `o` in each of `optionalKey`, `optional`, `UndefinedOr`, `NullOr`, `optionalKey(NullOr)` and `Int` written the input's `v`, null in half the inputs, run as a build writes the definition and as a page receives the bundle, 23,634 answers each, from admitted states and from four starts the Schema refuses; the 600 generated transitions above, 383 answers each where the profile holds the transition and 596 declined by name); `artifact-round-trip.test.ts` (seed 611212, 360 steps over one Schema); `interpreter-load.test.ts` (by hand). Known (`#880`, row 290: a loaded step answers a write's absence step and the step's start and result checks on its own): from an admitted state it commits a write the reference refuses as `Invalid` (1,252 cases each way), stores a written null where the reference keeps the place absent (311), and from a start the Schema refuses answers other than the reference's `State` refusal (956) | Held, disagreeing where `#880` says | `delimiterKey`, `controlText`, `untakenBranch`, `schemaRule`, `nullOntoHeldKey` (`step-readers-conformance.test.ts`, counted where the loaded step answered). `compiled-step-option-field.test.ts` checks the named slot and write refusals for each `optionField` Schema. Left out: `pastSafeRange` and `structCopy`, a bundle refuses a literal past the safe range and a record read whole, so such a transition is declined; every boundary shape, a slot holds no `Unknown`, `Any`, `Option`, set or keyed list, so the profile declines each family; `targetColumn`, no SQL | 2026-12-27, `df488f4a3`, page tables under Unknown covered by `page-table-admission.test.ts`, confirmed 2026-12-28 at `ae7b19f6d` |
| `/artifact` | `Artifact.decodeExpr`, `Artifact.decodeForSchema`, `Artifact.decodeBundle` | a term that means what was sent; a refusal of each carried claim the receiver's Schema does not give | `artifact-decoder-conformance.test.ts` (seed 20261321: the guards and writes of 300 generated transitions, 676 terms sent as JSON, each decoded to the original's fingerprint and evaluated as the original on 20 environments, with every path's `read` changed (null, an unchecked number, each other path's) and every position's form changed: 1,630 changed claims refused as `ArtifactClaimError` of `read`, and 6,774 forms changed where the receiver reads `exact` or at the root decoded and evaluated alike; the boundary shapes' predicates, 110 draws over every state a case holds, 103 decoded, 579 refused, 806 alike; 120 bundles a profile holds, each with another bundle's fingerprint and with a literal changed under its own, 218 refused as `fingerprint`); `artifact-round-trip.test.ts` (seed 20261211, 320 terms of seven shapes); `artifact-claims.test.ts` (by hand, `#875`) | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule`, `nullOntoHeldKey` (the transitions' terms); `undeclaredShape`, `absentAncestor`, `collectionForm`, `awkwardInRecord`, `twinSchemas`, `foldReadsOwnList`, `transportedFact`, `plainOption`, `opaqueEquality` (the boundary predicates). Left out: `extraKeys` and `optionExtraKey`, outside the domain of an answer (`covers`), drawn only among a case's states outside it; `partialKeyedUnderOption`, the decoder reads a Schema, never a list known in part; `refusalOrder`, a predicate refuses for one reason; `changingGetter`, no case holds one; `structCopy`, it is a write of a whole record, which a term does not make; `targetColumn`, no SQL | 2026-12-27, `6e04d4a79`, confirm result checking after `198f1892e` · [2027-01-01, Gemini 4 Neon XHigh at `142dffe1f`](../../../docs/design/metakit/probes/step4-neon-2027-01-01.md#artifact-decoding) |
| `/history` | `History.encode`, `History.decode`, `History.schema` | a history's wire form, and the history back | `history-codec-conformance.test.ts` (seed 20261322: histories of six sends recorded on 400 generated machines that emit, some inputs refused or not finite, and on 40 of a machine writing what a `Number` admits and JSON cannot spell; 113 encoded, decoded and verified on the decoded history with `History.runner`, agreeing with each of their 678 outcomes (305 refusals), each outcome, the start and the encoding (as JSON) the recorded one, 29 of them writing a value the wire escapes, and 327 declined by name, `Unhashable`, a check with no identity; 351 starts the state Schema refuses, authored and encoded). All 351 invalid starts refused by name by the encoder and by an issue through the Schema | Held | `delimiterKey`, `controlText`, `pastSafeRange`, `untakenBranch`, `schemaRule` (`history-codec-conformance.test.ts`). Left out: `nullOntoHeldKey` and `structCopy`, the machines' arms write at depth 0 or 1, where neither is drawn; the boundary shapes, not yet drawn: the generated machines hold declared forms only (a gap); `targetColumn`, no SQL | 2026-12-27, `2acc5f3cc`, no High or Medium reproduced. Finite v1 links pinned in `6e04d4a79` |

**Test-only formal oracles (not published, banned from `src/`):** `packages/metakit/test/support/machineToTla.ts` translates the admitted declarative `Machine` AST structurally into TLA+ for `tla-ts` TLC without importing `ops/eval.ts`, `transitionStep.ts`, or `temporalBfs.ts` (row 299 / W12 item 81 Bridge B); held against `Temporal.explore` and `Temporal.reach` by `tla-temporal-oracle.test.ts` and `tla-temporal-oracle.mutations.ts`, and barred from `packages/metakit/src/` by `import-graph.test.ts` and `entry-closures.test.ts`.

## Overlap evidence

Counts here use the public import paths defined above.

| Overlap | Observed use | What the source adds |
| --- | --- | --- |
| `Fn` and `Operation.derived` | `/fn` has **0** public-path importers across all 27 exports, and `derived` has **0**. Four MetaKit source files take `Fn` or its related types by relative import: [inspect](../src/inspect.ts), [interpreter](../src/interpreter.ts), [operation](../src/operation.ts) and [function prover](../src/prove/fn.ts). | [`Fn`](../src/fnTypes.ts#L290) builds callable expressions from named Schemas and carries preconditions, postconditions and intermediate obligations. [`derived`](../src/operationDerived.ts#L85) gives the function a versioned operation name and takes parameter references in positional order. Evaluation and expansion keep the function's contracts. |
| `Operation.implementations` | **4** files outside tests call it: [the flags example](../../../examples/metakit/src/flags/index.ts#L89), [the domains-plus binder setup](../../../examples/foldkit/domains-plus/src/client/binderShared.ts), [the domains-plus machine](../../../examples/foldkit/domains-plus/src/client/machine.ts) and [the permissions example](../../../examples/metakit/src/permissions.ts). | [`Operation.implementations`](../src/operationImplementations.ts#L80) collects explicit bindings, rejects duplicate operation identities and adds bindings needed by derived bodies. Decided (plan §9.3 row 3): `Language.implement` and `implementSome` are removed; `implementations` is the one table builder and [`Language.complete`](../src/language.ts#L78) checks a table against a language. |
| `Language.readiness` | **0** public-path importers. **3** MetaKit source files call it by relative import: [interpreter](../src/interpreter.ts), [syntax](../src/syntax.ts) and [tooling](../src/tooling.ts). | [`readiness`](../src/languageReadiness.ts) synchronously reports an expression's portability, required operators and gaps for portable, JS, SQL and Z3 targets. [`queryReadiness`](../src/graph/readiness.ts) substitutes known query parameters and checks whether the remaining filter can be translated to SQL or prepared by the supplied backend. |

## String references in public inputs

**50 string-named input slots remain, and all 50 stay** (`syntax.grammar` left on 2026-12-01 with its four, plan row 4) (restated 2026-11-30 on the tree at `ddc955e57`, after row 67). The restatement checked each row below against its source and read every exported signature that changed since `0dff2ad6f` for a new slot. It found none: `Machine.startsOf`'s `reader` names its caller in a refusal, which is diagnostic text, and the Money and Id functions of row 67 take the Schema. One row was stale: `Language.restrict` already took the language's own members (`2f3a0f698`), so its selection record is a **record** slot that stays, not one decided and unbuilt. The first count was 71. The second sweep (2026-11-30, on the tree at `0dff2ad6f`) read every exported signature again, and 20 of the 71 are no longer a slot: plan §9.3 row 55 took 15 out (a machine's transitions and a policy's rules now carry their keys as `name`, and `Machine.intent`, `Pairs.walkPair`, `Prove.machine`'s `pin` and `allowUnknown`, the policy functions, `Interpreter.allow` and its backend take the member; `Machine.canDispatch` is removed). Row 56 took 6 more (`Sql.ForeignSqlTable`, `Sql.RelationTables`, `Drizzle.ForeignDrizzle`, `Drizzle.DrizzleRelations` and the `foreignIdentities` of `EvidenceKeyInput` and `Interpreter.prepare` are lists of `[thing, value]` pairs; `foreign` takes `lowerings(...)` alone, and `allowlist` on `makeMemoryBackend`, `withAllowlist` and `rebind` takes `ReadonlyArray<Node.ForeignOp>`). Row 57 took 10 more (the `key` of `Transition.insert`, `remove`, `patch` and `move`, `Machine.each`'s key, `Relation.define`'s `foreignKey` and `parentKey`, `Relation.make`'s two, and `Sql.toUpdate`'s `whereId` take a field selector, `each => each.sku`, typed by `Path.Field`). Rows 58 and 59 took the rest: the four `rowPrefix` options take a `Path`, `Graph.modelPath` and `Graph.rowPath` take a `Path` for their segments, `Drizzle.DrizzleRelation`'s `foreignKey` and `key` take Drizzle columns, `Conformance.checkOpSoundness` takes the operator and `checkFoldProperties` the fold, the `after` of `Temporal.Step`, `EffectStep` and `AsyncStep` takes the steps, `Temporal.protocol` takes the obligations and `Protocol.obligation` is deleted with its two slots, and `Tooling.DefinitionOptions.dependsOn` takes the entries `Definition.expr` and `Definition.transition` return. `Temporal.Discharge.obligation` is a field the library fills (`Temporal.discharge` and `Temporal.discharged` take the obligation), so it is not an input slot. The rows below add three that row 59 found ahead of this sweep (`Requirement.rule`, `/graph/match`'s segment lists, the SQL `column` callback), and the sweep found no slot that none of rows 55 to 59 decides. Instantiations, `tsc --extendedDiagnostics` on the tree at `572a39e34` without and with the row 57 change: `test/smallestLanguage.ts` 147,579 before and 147,086 after; `test/eachMove.test.ts`, which takes a selector, 163,705 and 165,296, 1% more. Rule 22 asks call sites to refer to a definition by its typed value after naming it once. The audit counts parameters, option fields, and map keys or sequence items that select a definition by name. Both `string` and string-valued `keyof` types count. A field repeated in union variants or forwarded through a re-export counts once. Independently callable selectors have their own rows. [Rule 22](../../../docs/design/metakit-PLAN.md#42-shape)

**How the sweep ran.** A script parsed every file under `src/` with the TypeScript API and listed each parameter and property whose type holds `string`, a template literal or `keyof`, and each one whose type is a type parameter constrained to a string (`W extends string`, `keyof Transitions & string`). That is 625 candidates after dropping fields that carry text (`message`, `reason`, `label`, `detail`, `claim`). Each was read in its file and kept only if the file exports it, or an exported type or function takes it, and it selects something a person defined. The rest are private, are outputs (`GraphAnalysis`, `affordances`, every report), are the library's own report, or declare a name (below).

**The test that decides** (plan §9.3 row 59): a slot takes a reference where a person writes the name of a thing they hold the value of; a string stays where the library fills it from its own report, the wire, or a table's keys. The last column says which clause keeps each string: **wire** (decoded, on the wire or asked from outside the program), **report** (the library's own output handed on), **table** (a key of a kernel table or a name inside its own definition), **open set** (the caller's own names, for which MetaKit defines no value), **record** (a record literal keyed by the member, checked by type), **mint** (a constructor that makes the reference), **database** (a name in the target database), **label** (text for a report) and **callback** (a function the library hands segments to).

The count includes selectors used to decode external data and refer to database objects. Declaration names in general, diagnostic text, discriminator vocabularies, row IDs used as data, ordinary payload fields, the fields of a raw `Node` (`segments`, the `set` fields of `Rows`, the cases of `Match`, which are the term and not a reference to a declaration) and the prefix `Machine.attach` and `lazyChild` give a mounted child (it names a new mount, and prefixes the child's tags) are outside the count. [Toolkit defect T17](../../../docs/design/metakit/ledger.md#62-toolkit)

Four slots that were listed here as unclear under rule 22 are decided and built (plan §9.3 row 67): `Money.minor`, `Money.parse` and `Money.format` take the `Money.make` Schema first and read the currency and the scale from it, and `Id.value` takes the `Id.make` Schema and checks `raw` against all of it. They are no longer strings, so they are in neither the count nor the unclear list.

| API | Parameter or option | Source | What it names | Stays because |
| --- | --- | --- | --- | --- |
| `AllowlistPolicy` | `core` | [artifactDecode.ts:33](../src/artifactDecode.ts#L33) | admitted core operator ids | wire |
| `AllowlistPolicy` | `foreign` | [artifactDecode.ts:35](../src/artifactDecode.ts#L35) | admitted foreign operation names, `id@version` | wire |
| `Build.isCoreOpId` | `id` | [ops/table.ts:72](../src/ops/table.ts#L72) | core descriptor membership by id | wire |
| `OperationRegistry.resolve` | `id` | [artifactRegistry.ts:17](../src/artifactRegistry.ts#L17) | declared operation resolved by id and version | wire |
| `Conformance.checkProperties` | `context.resolve` parameter `id` | [propertyChecks.ts:114](../src/propertyChecks.ts#L114) | core inverse operation the resolver looks up | callback |
| `Node.RowsOver.Related` | `relation` | [nodeTree.ts:114](../src/nodeTree.ts#L114) | relation named by a raw related-rows node | wire |
| `Node.relatedSegment` | `relation` | [nodeTree.ts:122](../src/nodeTree.ts#L122) | relation name encoded into a read address | wire |
| `Node.ForeignImplementations` | record keys | [nodeTree.ts:76](../src/nodeTree.ts#L76) | foreign names in the raw reader binding map | wire |
| `Node.isForeignAllowed` | `name` | [nodeOps.ts:296](../src/nodeOps.ts#L296) | foreign name tested for membership | wire |
| `Node.isForeignAllowed` | `allowlist` | [nodeOps.ts:297](../src/nodeOps.ts#L297) | set of allowed foreign names | wire |
| `EvidenceKeyInput` | `requiredForeignOps` | [artifactCanonical.ts:175](../src/artifactCanonical.ts#L175) | foreign operations the expression needs, from `Language.readiness`'s report | report |
| `Tooling.DefinitionEntry` | `dependsOn` | [toolingDefinitions.ts:39](../src/toolingDefinitions.ts#L39), [toolingDefinitions.ts:47](../src/toolingDefinitions.ts#L47) | ids a raw index entry depends on; a decoded index can still hold a cycle | wire |
| `SemanticIndexService.definition` | `id` | [toolingDefinitions.ts:170](../src/toolingDefinitions.ts#L170) | indexed declaration | wire |
| `SemanticIndexService.references` | `id` | [toolingDefinitions.ts:172](../src/toolingDefinitions.ts#L172) | indexed declaration whose references are requested | wire |
| `SemanticIndexService.dependencies` | `id` | [toolingDefinitions.ts:175](../src/toolingDefinitions.ts#L175) | indexed declaration whose dependencies are requested | wire |
| `SemanticIndexService.impact` | `changedIds` | [toolingDefinitions.ts:177](../src/toolingDefinitions.ts#L177) | ids of changed declarations | wire |
| `SemanticIndexService.explain` | `id` | [toolingDefinitions.ts:182](../src/toolingDefinitions.ts#L182) | indexed declaration to explain | wire |
| `OpProperties` | `invertible.inverse` | [properties.ts:88](../src/properties.ts#L88) | core inverse operation named by a law; a value would put `num.sub` on a page that adds | table |
| `FoldProperties` | `from` | [properties.ts:121](../src/properties.ts#L121) | combining core operation id, or a foreign operation | table |
| `Conformance.checkWriteProperties` | `way` | [writeChecks.ts:193](../src/writeChecks.ts#L193) | way of writing, keyed by its tag in `writeProperties` | table |
| `WriteProperties` | `commutes` keys | [ops/ways.ts:80](../src/ops/ways.ts#L80) | ways named in the commutation table | table |
| `DependencyGraph.affectedBy` | `writerId` | [graph/structure.ts:199](../src/graph/structure.ts#L199) | indexed writer, an id the caller gave | open set |
| `DependencyGraph.explain` | `writerId` | [graph/structure.ts:205](../src/graph/structure.ts#L205) | indexed writer | open set |
| `DependencyGraph.explain` | `readerId` | [graph/structure.ts:205](../src/graph/structure.ts#L205) | indexed reader | open set |
| `DependencyGraph.overlaps` | `writerA` | [graph/structure.ts:214](../src/graph/structure.ts#L214) | first indexed writer | open set |
| `DependencyGraph.overlaps` | `writerB` | [graph/structure.ts:214](../src/graph/structure.ts#L214) | second indexed writer | open set |
| `Graph.rowPath` | `entity` | [graph/structure.ts:44](../src/graph/structure.ts#L44) | the caller's row set; MetaKit has no value for a stored row set | open set |
| `Temporal.Step` | `of` | [temporalWalk.ts:8](../src/temporalWalk.ts#L8) | the Message or transition a step is an instance of; often a Foldkit Message | open set |
| `Temporal.obligation` and `WalkObligation` | `over` | [temporalObligations.ts:75](../src/temporalObligations.ts#L75), [temporalObligations.ts:84](../src/temporalObligations.ts#L84) | event or transition names whose order is in question; `Scenario` is typed by it | open set |
| `Expr.match` | `cases` keys | [exprMatch.ts:74](../src/exprMatch.ts#L74) | members of the expression's literal union | record |
| `Expr.matchOrElse` | `cases` keys | [exprMatch.ts:106](../src/exprMatch.ts#L106) | selected members of the expression's literal union | record |
| `Expr.matchTags` | `cases` keys | [exprMatch.ts:283](../src/exprMatch.ts#L283) | selected tagged Schema variants | record |
| `Expr.matchTagsExhaustive` | `cases` keys | [exprMatch.ts:260](../src/exprMatch.ts#L260) | tagged Schema variants | record |
| `Fn.partial` (export) | `fixed` keys | [fnBuild.ts:284](../src/fnBuild.ts#L284) | parameters whose values are fixed | record |
| `Fn.partial` (method) | `fixed` keys | [fnTypes.ts:340](../src/fnTypes.ts#L340) | parameters whose values are fixed | record |
| `Transition.patch` | fields of the patch value | [transitionLists.ts:285](../src/transitionLists.ts#L285) | element Schema fields to change | record |
| `Transition.patchWhere` | fields of the patch value | [transitionLists.ts:323](../src/transitionLists.ts#L323) | element Schema fields to change | record |
| `Language.restrict` | the selection record (family, then member) | [language.ts:208](../src/language.ts#L208), [language.ts:230](../src/language.ts#L230) | the families and members the record names, typed by `keyof`; each value is the language's own member, checked by identity (row 59) | record |
| `Path.make` | `segments` | [path.ts:83](../src/path.ts#L83) | schema field path given as raw segments | mint |
| `Path.field` | `key` | [path.ts:105](../src/path.ts#L105) | direct field of the environment type | mint |
| `Path.accessor` | `segments` | [path.ts:375](../src/path.ts#L375) | initial field path for the accessor | mint |
| `Sql.RelationTable` | `table` | [sqlRenderer.ts:78](../src/sqlRenderer.ts#L78) | database table for the relation | database |
| `Sql.RelationTable` | `foreignKey` | [sqlRenderer.ts:79](../src/sqlRenderer.ts#L79) | related table join column or columns | database |
| `Sql.RelationTable` | `key` | [sqlRenderer.ts:80](../src/sqlRenderer.ts#L80) | parent table join column or columns | database |
| `Sql.toUpdate` | `table` | [sql.ts:148](../src/sql.ts#L148) | target database table by name | database |
| `SqlOptions` | `table` | [sql.ts:64](../src/sql.ts#L64) | table owning the predicate row in a related subquery | database |
| `Temporal.Scope` | `owner` | [temporalReport.ts:10](../src/temporalReport.ts#L10) | machine, protocol or package namespace printed in a report | label |
| `Requirement` | `rule` | [store.ts:102](../src/store.ts#L102) | label for `StoreRefused`'s message, written where the requirement is defined | label |
| `SqlOptions`, `Sql.toUpdate`, `AggregateSqlOptions` | `column` | [sql.ts:55](../src/sql.ts#L55), [sql.ts:153](../src/sql.ts#L153), [aggregatesSql.ts:36](../src/aggregatesSql.ts#L36) | a callback the library hands segments to, which returns a name in the target database | callback |
| `/graph/match` (`pathsOverlap`, `minimizePaths`, `covers`, `writesOverlapReads`, `affectedTags`) | segment lists | [graph/match.ts:12](../src/graph/match.ts#L12), [:22](../src/graph/match.ts#L22), [:44](../src/graph/match.ts#L44), [:62](../src/graph/match.ts#L62), [:76](../src/graph/match.ts#L76) | the segments a footprint reports, `*` among them; every caller passes segments it computed | report |

## Primitive review (B5)

Every reader of an expression (the evaluator, partial evaluation, SQL, the interval and zone checker, the solver) keeps one table row per operator, fold and way of writing. This review asks, for each of them, whether it could be written from the others, so that every reader would lose that row. It is phase 1 of W3 step B5 in the MetaKit plan, which runs [plan §4.3's admission test](../../../docs/design/metakit-PLAN.md#43-admission-what-a-new-thing-must-show) in reverse: the verdicts.

A row is **primitive** when no expression over the other primitives gives the same answer on every input, or when the one that does costs a reader something measured: an operand written twice, a fact the checker or the solver loses, a law that leaves `opProperties`, an index SQL can no longer use. "The same answer" means the same value, the same null, or a refusal with the same `reason`, as `sameLawAnswer` compares them. A refusal's `at` field is not compared, since the helpers MetaKit already has name their inner operator (`Num.min` refuses at `ord.lte`). Otherwise the row is **derived**, and the evidence column gives its definition and its class from plan §4.3. A *helper* is a TypeScript function that builds existing terms, as `Num.min` and `Opt.isSome` are; a *derived operation* is one declared with `Operation.derived`, whose body readers see. A **contested** row has two readings with evidence for each, for a decision.

**Result: 79 rows. 75 primitive, 4 derived (all helpers).**

**Phase 2, the removals** (2026-11-29). The three derived operators left `CoreOpId`, `coreOps`, `coreArity` and every reader's table; `Eq.isNot`, `Sets.subset` and `Sets.disjoint` keep their names and signatures as helpers, so the closed set holds 47 operators. `test/derived-operators.test.ts` keeps each removed operator's evaluation as the oracle and finds the same value, null or refusal reason in the reference, the prepared interpreter and the residual over every part of the environment, with `judge` never contradicting it; the reflexive law still folds `Eq.isNot(x, x)` to false where `x` cannot be refused. Instantiations on `test/smallestLanguage.ts` (`tsc --extendedDiagnostics`, the tree at `caf8e36a8` with and without the removals): 118,062 before, 117,466 after; types 47,305 and 47,003. The `remove` way left `WayOfWriting`, `Transition.Way` and `writeProperties` after them: `Transition.remove` builds `removeWhere`'s term, and `test/remove-helper.test.ts` holds the commute, idempotence and observed-write verdicts read from the tree before, for a `Text` key and a `Schema.String` one.

**How each candidate was probed** (2026-11-29, at `cc08f3b84`). Temporary tests compared the operator with its candidate definition in every reader:

- The reference evaluator, over 200 seeded rows and 400 more holding values no Schema admits: NaN, ±Infinity, 2^53, fractions, text holding a NUL, values of the wrong type, with two such fields per row.
- `Expr.residualize` and `Expr.judge`, over 60 partly known environments, plus the residual of the bare term and of the operator's laws (`neg(neg(x))`, `isNot(x, x)`).
- `Sql.toWhere` in both dialects, run on Postgres (PGlite) and SQLite (`node:sqlite`) over the same rows, with `EXPLAIN` against an index on the compared column.
- `Abstract.checkInvariant` and the solver alone (`refute`, `prove/solve.ts`), on goals chosen per candidate.
- For folds, the same over related rows (whole and held in part), and for ways, `Pairs.commutes`, `Pairs.idempotent`, `Machine.stepObserved` and `Transition.wayOf`.

### Node kinds

| Row | Verdict | Evidence |
| --- | --- | --- |
| `Lit` | primitive | A formation rule (plan §5.0): it introduces a value. |
| `Path` | primitive | A formation rule: it refers to a field of the environment or to what a fold bound. |
| `Call` | primitive | A formation rule: strict application of an operator. |
| `If` | primitive | Decided in row 31: a `Match` cannot test a boolean, and a `Match` with a fallback takes the fallback for a null subject where `If` gives null. |
| `Match` | primitive | As nested `If` over `eq.is` the subject is written once per case, and nothing can give its `unmatched` refusal (row 31). |
| `Rows` | primitive | The one binder (§3.2, row 30): a `Call` evaluates its arguments once, in the caller's environment, so it cannot test each element. |
| `Opaque` | primitive | Where the calculus stops (row 32): no term reproduces arbitrary code. |

### Operators

| Row | Verdict | Evidence |
| --- | --- | --- |
| `bool.and` | primitive | Kleene: `and(false, x)` is false for a null `x` and refused for a refused one. `If(a, b, false)` gives null for a null `a` and never evaluates a refused `b`. |
| `bool.or` | primitive | `not(and(not a, not b))` answers the same on typed input, but refuses `or(true, 'x')` (`ill-typed` at `bool.not`) where `or` gives true. Its SQL is `(NOT ((NOT "b") AND (NOT "c")))` for `("b" OR "c")`. |
| `bool.not` | primitive | `If(b, false, true)` gives the same answers, but the checker loses `implies(not(n > 0), n <= 0)` (True to Unknown), `residualize` keeps `not(not(b))` as two `If`s where it folds to `b`, and SQL becomes a `CASE` reading `b` twice. |
| `eq.is` | primitive | The null-safe equality the others build on. Built from `eq.equals` it writes both operands twice. |
| `eq.isNot` | **derived**, helper | `Bool.not(Eq.is(a, b))`. Same answers in the reference, `residualize` (the reflexive law still folds `isNot(x, x)` to false), `judge`, both SQL dialects (Postgres plans both as `IS DISTINCT FROM`, sequential either way), the checker and the solver. Two refused operands report the left one's refusal in both. |
| `eq.in` | primitive | `or(is(x, c1), is(x, c2), …)` gives the same answers, but writes the operand once per candidate: 3 nodes become 7 for two candidates, and SQLite's plan becomes a `MULTI-INDEX OR`. |
| `eq.equals` | primitive | `If(or(isNull(a), isNull(b)), null, is(a, b))` gives the same answers, but reads each operand three times: 11 characters of SQL become 136. |
| `eq.among` | primitive | An `or` of `eq.equals` gives the same answers, but SQL reads the operand once per candidate (1 read becomes 3). |
| `null.isNull` | primitive | `eq.is(x, null)` refuses NaN (`non-finite`) and text holding a NUL (`unportable`) where `isNull` answers false. Postgres also writes `IS NOT DISTINCT FROM NULL` for `IS NULL`. |
| `null.coalesce` | primitive | `If(isNull(a), b, a)` gives the same answers but reads `a` twice (SQL reads 1 column, then 3). The `If` form is the more precise one under `residualize` and `judge`: `null.coalesce(2, m)` stays a call where the `If` folds to 2. |
| `str.lowerAscii` | primitive | No other operator maps text to text by character. |
| `str.upperAscii` | primitive | Not built from `lowerAscii`: no operator inverts a case fold. |
| `str.trim` | primitive | No operator removes characters from text. |
| `str.concat` | primitive | The only operator that builds text from text. |
| `str.lt` | primitive | The base text order. |
| `str.lte` | primitive | `not(str.lt(t, s))` gives the same answers, but writes the `NOT (…)` form that loses SQLite's index for `ord.lte` (below). As `or(lt, equals)` it writes each operand twice. |
| `str.gt` | primitive | Decided 2026-11-29: see [swapped operands](#the-contested-question-swapped-operands). |
| `str.gte` | primitive | Decided 2026-11-29: see [swapped operands](#the-contested-question-swapped-operands). |
| `ord.lt` | primitive | The base number order. |
| `ord.lte` | primitive | `not(lt(b, a))` gives the same answers in every reader, but SQLite plans `("n" <= ?)` as `SEARCH rows USING INDEX` and `(NOT (? < "n"))` as `SCAN rows`. `or(lt, equals)` writes each operand twice. |
| `ord.gt` | primitive | Decided 2026-11-29: see [swapped operands](#the-contested-question-swapped-operands). |
| `ord.gte` | primitive | Decided 2026-11-29: see [swapped operands](#the-contested-question-swapped-operands). |
| `num.add` | primitive | The base sum. |
| `num.sub` | primitive | `add(a, neg(b))` loses partial evaluation: with `a` known null, `sub` folds to null and the derived form stays `(null + -row.m)`, and `judge` answers Unknown where `sub` answers True or False. `num.add`'s `invertible` law names `num.sub`, and the zone checker reads it (`abstract/entail.ts:60-75`). |
| `num.mul` | primitive | No repeated addition: the calculus has no recursion. |
| `num.neg` | primitive | `sub(0, x)` gives the same answers, checker and solver verdicts, but loses the involution law: `residualize` folds `neg(neg(n))` to `n` and keeps `(0 - (0 - n))`. `Pairs.commutes` loses two decrements, `add(count, neg(by))` twice (True to Unknown), since `transitionWrites.ts:130` reads `num.neg`. |
| `num.mulScaled` | primitive | `div(mul(a, b), 100, half-even)` answers fractional operands that `mulScaled` refuses as `ill-typed`: `n = 2, m = 1.5` gives 0. |
| `num.div` | primitive | The only rounding division; the other operators have no quotient. |
| `num.rem` | primitive | `sub(n, mul(div(n, m, toward-zero), m))` gives the same answers, but writes the operands again and again: the SQL that reads `n` once reads it 5 to 22 times, and 57 characters become 852. |
| `time.addDays` | primitive | `num.add` answers a fractional day (`-1 + 1.5` is 0.5) that `addDays` refuses as `ill-typed`; past 2^53 the two refuse for different reasons (`ill-typed`, `unsafe-integer`); with a null day and an infinite count `addDays` gives null where `num.add` refuses. |
| `time.addMonths` | primitive | Its calendar formulas use only floor division, products and choices, so an expression could compute it, but that expression writes the day about a dozen times (`daysToCivil`, `ops/time.ts`). |
| `time.daysBetween` | primitive | As `time.addDays`, against `num.sub`. |
| `time.startOfMonth` | primitive | As `time.addMonths`. |
| `time.overlaps` | primitive | `and(lt(s1, e2), lt(s2, e1))` gives false where `overlaps` is null (a null `s1` beside a false second comparison), and `judge` answers False where `overlaps` answers Unknown. It also takes fractions, which `overlaps` refuses. |
| `str.len` | primitive | The only operator from text to a number. |
| `str.startsWith` | primitive | No operator takes part of a text. |
| `str.endsWith` | primitive | As `str.startsWith`. |
| `str.contains` | primitive | As `str.startsWith`. |
| `arr.count` | primitive | The fold `count(list, true)` gives the same answers, but SQL refuses a fold over a list column, the checker loses `count >= 0` (True to Unknown), and the solver does not read the fold (`z3 lowering unsupported: the fold rows.count`). |
| `arr.isEmpty` | primitive | `eq.equals(arr.count(x), 0)` agrees in the reference, partial evaluation, SQL and the solver, but the checker loses `implies(not(isEmpty(tags)), count(tags) > 0)` (True to Unknown). |
| `arr.has` | primitive | `any(list, each = x)` gives false where `has` is null for a null value, and true where `has` refuses a list holding NaN beside a match. SQL refuses the fold. |
| `arr.append` | primitive | The only operator that adds an element to a list. |
| `arr.include` | primitive | `union(xs, append([], x))` refuses a null element (`ill-typed`) where `include` returns the list unchanged, and `judge` loses (False to Unknown). |
| `arr.exclude` | primitive | As `arr.include`, against `set.difference`. |
| `arr.move` | primitive | The only operator that reorders a list. |
| `set.union` | primitive | No fold or operator builds a list from two lists. |
| `set.intersect` | primitive | `difference(a, difference(a, b))` writes `a` twice. `keep(a, has(b, each))` keeps `a`'s order and duplicates, where set operations sort and remove duplicates, and refuses no element of the other kind. |
| `set.difference` | primitive | As `set.intersect`, with `keep(a, not(has(b, each)))`. |
| `set.subset` | **derived**, helper | `Arr.isEmpty(Sets.difference(a, b))`. Same answers in the reference (two refused operands report the left one's refusal in both), `residualize` and `judge`. Both SQL dialects refuse both forms. The checker answers Unknown for both. The solver proves reflexivity, transitivity and `a ⊆ a ∪ b` for both over `Schema.Array(Schema.Int)`. The derived form builds the whole difference where `subset` stops at the first element missing. |
| `set.disjoint` | **derived**, helper | `Arr.isEmpty(Sets.intersect(a, b))`, with the same evidence as `set.subset`. The solver proves symmetry and that a difference is disjoint from what it removed, for both. |

### The contested question: swapped operands

`ord.gt`, `ord.gte`, `str.gt` and `str.gte` turn on one question: is which of two refusals a call reports part of its answer? A strict `Call` reports the first refused argument in order (`applying`, `node.ts`), and `docs/semantics.md:16` says only that the call "returns that Refusal".

- **Derived** (helpers: `gt(a, b)` is `lt(b, a)`, `gte(a, b)` is `lte(b, a)`). They agree in every reader on value, null and the refusal of one operand: same SQL length and plan (SQLite uses the index for `(? < "n")` as for `("n" > ?)`), same `residualize`, `judge`, checker and solver verdicts. When both operands are refused they report the other operand's refusal: `gt(add(n, 1), add(m, 1))` with `n = 2^53` and `m = Infinity` is `unsafe-integer`, and `lt(add(m, 1), add(n, 1))` is `non-finite`. Text is the same: `unportable` against `ill-typed`.
- **Primitive.** §4.3 counts the refusal with its reason. The only form that keeps the order, `not(lte(a, b))`, keeps every answer but loses SQLite's index, as `ord.lte` shows.

**Decided 2026-11-29: primitive.** A call's answer includes which refusal it reports: a strict `Call` reports the first refused argument in order (rule 3), and a reader that tells `unsafe-integer` from `non-finite` (a message, a retry rule, a test) would see the swap. Of the two forms that would derive them, one changes that answer and the other loses the index, so all four stay.

### Folds

| Row | Verdict | Evidence |
| --- | --- | --- |
| `any` | primitive | The solver reads `any` as at least one in the count of its test (`prove/lowerRows.ts:47`). Its dual, `not(every(list, isNot(p, true)))`, counts another test, so it loses the tie to that count in the way `every` below does. `any` is SQL's `EXISTS`. |
| `every` | primitive | `not(any(list, isNot(p, true)))` agrees in the reference (refusing tests included), in `judge` over related rows held in part and in both SQL dialects. The solver proves `every(open) → count(open) = count` for `every` and answers Unknown for the derived form: each test gets its own count variable, and `isNot(open, true)` is not tied to `open`. For a test that may refuse, the Postgres text grows from 263 to 393 characters, an aggregate in place of `NOT EXISTS`. |
| `count` | primitive | `sum(rows, 1, test)` agrees in the reference, `judge` and SQLite, but the solver answers Unknown for `count >= 0` and `count(open) <= count`, which it proves for `count` (it reads `count`, `any` and `every` over related rows and refuses `sum`, `prove/lowerRows.ts:16-49`). `foldProperties` gives `count` a `monotone` row that `sum` lacks. Postgres refuses the derived text: `SUM($1)` of an untyped parameter is "function sum(unknown) is not unique". This is the group result `#598` asks to keep: counts and sums are a group, and `reduce` takes a custom operation only, so neither comes from it. |
| `sum` | primitive | No expression over the others totals any number of elements: `reduce` combines with a custom operation only, never `num.add`. |
| `min` | primitive | Not a group (`#598`). The only expression is a nested fold, the element whose value is at most every other's: it reads the list twice and costs a square of the elements. |
| `max` | primitive | As `min`. |
| `reduce` | primitive | The only fold that applies a custom operation. |
| `find` | primitive | The only fold that gives an element or a value read from one. |
| `keep` | primitive | The only fold that gives part of a list. |
| `patch` | primitive | The only fold that rewrites fields of the elements it keeps. |

### Ways of writing

Since row 51, a way is the shape `Transition.wayOf` recognises in a write's value. A way therefore costs one arm of `wayOf` and one `writeProperties` row. It stays when dropping it would change an answer: the write would be recognised as a wider way, or as `set`, whose row commutes only for one literal and whose value's reads include the target.

| Row | Verdict | Evidence |
| --- | --- | --- |
| `set` | primitive | The base: any value `wayOf` does not recognise. |
| `add` | primitive | As `set`, a pending `add` no longer replays over a newer value (`replays`, which `foldkit-remote` reads). |
| `combine` | primitive | As `set`, two `combine`s of one operation no longer commute (`same-operation`), and its `idempotent-operation` row is lost. |
| `append` | primitive | As `set`, `Machine.stepObserved` reports a change to the whole path instead of a change of membership (`transitionObserve.ts:89-101`). |
| `insert` | primitive | As `set`, its value reads the list it writes, so `Pairs.idempotent` answers Unknown where `insert` is idempotent (`transitionCommutes.ts:136-137`). It is also observed as a change of membership. |
| `remove` | **derived**, helper | `Transition.removeWhere(list, row => Eq.is(row[key], value))`. With the key field `Text` and then `Schema.String`, both forms give the same `Pairs.commutes` against `remove`, `removeWhere`, `patch`, `patch` of the key, `patchWhere`, `append` and themselves, the same `Pairs.idempotent` and the same `stepObserved` membership. The two share one `writeProperties` row (`removals`). Only the tag `wayOf` returns, which `/tooling` and the text of `Pairs.pairs` print, changes. Removed in phase 2. |
| `removeWhere` | primitive | The general removal. As `set` it loses its `steady` commutes and its idempotence. |
| `patch` | primitive | As `patchWhere`, `Machine.stepObserved` reports the whole path instead of each keyed field changed (`observePatch`, `transitionObserve.ts:33-79`). |
| `patchWhere` | primitive | The general patch. As `set` it loses its `disjoint-fields` commutes and `sets-unread` idempotence. |
| `include` | primitive | As `set`, two `include`s no longer commute (`one-kind`), nor an `include` and an `exclude` of different literals. |
| `exclude` | primitive | As `include`. |
| `move` | primitive | As `set`, its value reads the list, so it is no longer idempotent, and `stepObserved` reports the whole path. |

## Jev record (W3)

Each public file was fed to `npx jev-pref review --hunks --max-hunks 40 --diff -` as a new file, its whole content one added hunk, on 2026-11-30 at `167f54473`. A public file is a `foldkit-plus:source` entry of `package.json` `exports`, or a module an entry re-exports from, whole or by name (`export * from`, `export * as X from`, `export { … } from`), followed to the end; and `packages/metakit/README.md` and `skills/foldkit-plus/references/metakit.md`. That is 141 files; the record before this one (at `3c3ff72eb`) followed only whole re-exports and held 58. Files went in batches whose diff stays under Jev's 20,000 characters, so Jev's whole-diff question (`[change]`) ran once per batch; `artifactDecode.ts` and the skill reference were split by lines into two and three parts. No call exited 2.

**Verdicts.** Every file was approved, on its own hunk and on its batch's `[change]`, except two advisories, both declined:

- **`node.ts` (P 0.71) and `facts.ts` (P 0.81), `forwarding_abstraction`.** The condition is a module that only forwards to one operation. Each of these publishes one namespace over several modules: `node.ts` is `Node`, over the four modules step 5 split it into (`nodeOps`, `nodeTree`, `nodeKey`, `nodePaths`), and `facts.ts` is the `Facts` namespace `/build` exports (row 34), over `ops/integerTerm`, `ops/kind` and `ops/textChecks`.

The earlier record's `foldkit_skill_sync` false positives (on `graph/match.ts` and three files of `ops/`) did not recur.

**The files**, under `packages/metakit/src/`:

- Top level: `abstract.ts`, `aggregates.ts`, `aggregatesSql.ts`, `artifact.ts`, `artifactCanonical.ts`, `artifactDecode.ts`, `artifactEncode.ts`, `artifactRegistry.ts`, `artifactSchema.ts`, `build.ts`, `can.ts`, `conformance.ts`, `conformanceLowerings.ts`, `conformanceSamples.ts`, `domain.ts`, `expr.ts`, `exprMatch.ts`, `exprRules.ts`, `exprShow.ts`, `facts.ts`, `fn.ts`, `fnBuild.ts`, `fnCombinators.ts`, `fnGuard.ts`, `fnSpec.ts`, `fnSubstitute.ts`, `fnTypes.ts`, `foldChecks.ts`, `graph.ts`, `index.ts`, `inspect.ts`, `interpreter.ts`, `interpreterBackend.ts`, `interpreterLayers.ts`, `interpreterPrepare.ts`, `interpreterRun.ts`, `language.ts`, `languageReadiness.ts`, `machine.ts`, `machineEach.ts`, `machineTypes.ts`, `node.ts`, `nodeKey.ts`, `nodeOps.ts`, `nodePaths.ts`, `nodeTree.ts`, `operation.ts`, `operationChecks.ts`, `operationChecksObligations.ts`, `operationDefine.ts`, `operationDerived.ts`, `operationImplementations.ts`, `operationSql.ts`, `pairs.ts`, `path.ts`, `policy.ts`, `properties.ts`, `propertyChecks.ts`, `prove.ts`, `relation.ts`, `residualJudge.ts`, `sql.ts`, `sqlLowering.ts`, `sqlPieces.ts`, `sqlRender.ts`, `sqlText.ts`, `store.ts`, `storeCheck.ts`, `syntax.ts`, `temporal.ts`, `temporalDischarge.ts`, `temporalObligations.ts`, `temporalReport.ts`, `temporalWalk.ts`, `tooling.ts`, `toolingDefinitions.ts`, `transition.ts`, `transitionCommutes.ts`, `transitionLift.ts`, `transitionLists.ts`, `transitionObserve.ts`, `transitionOpaque.ts`, `transitionRun.ts`, `transitionShape.ts`, `transitionWay.ts`, `verdict.ts`, `writeChecks.ts`
- `abstract/`: `check.ts`, `fields.ts`, `interval.ts`, `unordered.ts`, `zone.ts`
- `domain/`: `annotation.ts`, `calendarDay.ts`, `decimal.ts`, `fixed.ts`, `id.ts`, `money.ts`, `orderedEnum.ts`, `ordinal.ts`, `text.ts`
- `graph/`: `match.ts`, `prune.ts`, `readiness.ts`, `structure.ts`
- `language/`: `sql.ts`
- `ops/`: `arity.ts`, `arr.ts`, `bool.ts`, `core.ts`, `divRem.ts`, `eq.ts`, `eval.ts`, `folds.ts`, `format.ts`, `integerTerm.ts`, `judge.ts`, `kind.ts`, `lawEquations.ts`, `mulScaled.ts`, `null.ts`, `num.ts`, `ord.ts`, `reads.ts`, `reduceProperties.ts`, `residualize.ts`, `sameAnswer.ts`, `set.ts`, `str.ts`, `table.ts`, `textChecks.ts`, `time.ts`, `ways.ts`
- `prove/`: `fn.ts`, `machine.ts`, `policy.ts`, `solve.ts`, `witness.ts`

## What each W5 exercise exposed

Four small programs were built on published imports only (no cast, no private import) to test the API ([plan, W5](../../../docs/design/metakit-PLAN.md)). Each defect found is an issue, none was worked around, and the open ones are marked.

| Exercise | Where | What it exposed |
|---|---|---|
| The integer language (step 1) | `examples/metakit/src/integers` | `#713` (decided, row 111: `version` is optional; the signature is a spread object): the signature, `version`, family name and reader repeated per operation. Overflow is the result Schema refusing a value, and `checkOperation` shows `associative` false for a checked `add`. |
| The route language (step 2) | `examples/metakit/src/routes` | `#723` (open): `syntax.grammar` served one rule, and was removed (row 4). `#724` (open): `Operation.define` refuses a structured argument, so a printer over a route value is not an operation. `#725` (open): no claim says one operation undoes another, so `parse` and `print` state their law by hand. What was shared with expressions and what was not is row 40. |
| The stock slice (step 3) | `examples/metakit/src/stock` | `#717` (a custom operation's result cannot be written to a column), `#718` (`explain` and `readiness` call a refused write supported), `#720` (the checker's `Unknown` for a custom call says "intervals overlap"): all closed. |
| The vendor fixture (step 4) | `examples/metakit/src/vendor` | `#716` (the SQL refusal named the operator and the dialect, not the transition), `#719` (`SqlFragment.params` is `unknown[]`): both closed. |
| Probes of phases (step 5.1) | `docs/design/metakit-PLAN.md` rows 101, 102 | `#711` (`Transition.set` refuses a literal of a later union variant), `#712` (a write to a non-current variant's field is accepted): both closed. |
| One derived operation in two languages (step 6) | `examples/metakit/src/shared`, `pricing`, `tea` | Nothing needed a cast or a private import. `Language.compose` merged the shared families by identity, `Language.complete` refused a table missing the primitive in the type and by name, and `Artifact.operationFingerprint` gave one value that both languages hold. The table is where a primitive's meaning lives: a rounding table parts from the floor at 99 cents and 50 percent. |
| A commutative claim bound to a non-commutative implementation (step 6) | `examples/metakit/src/vendor`, `test/vendorLaws.test.ts` | `#726` (open): `Pairs.commutes`' walk reason is the same text whether no policy, evidence for another operation or evidence for another implementation was given, and names no operation, claim or fix. Otherwise the gate held: conformance found the counterexample (`quota.merge(0, 1)` is 1, not 2), issued no evidence, and honest evidence did not apply to the weighted table. `trusted` answers `True` for the bad one, as row 21 says it will. |
| Tic-tac-toe (W5) | `examples/metakit/src/tictactoe`, `test/tictactoe.test.ts` | `#727` (open): no read of a list element at an index an expression names (`Arr.at(board, input.cell)`; `$.board[expr]` compiles and reads `false`). `#728` (open): no write of a list element at a computed index (`Transition.setAt`, `Arr.with`). `Play` waits on both, so the example holds the state's rules as folds (`Arr.count`, `Arr.every`), the phases and `Reset`. `#729` (open): the Z3 reader lowers no fold over a list, so `Prove.machine` leaves `Reset` `undecided` by name. Nine separate cell fields with a summed count made `Prove.transition` not return and ignore `timeoutMs`; not filed apart (it does not reproduce on the list form). |

