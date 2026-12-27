/**
 * How a field holds no value is answered in one place, `absenceOf` (`src/absence.ts`),
 * and every reader asks it. The census lists each narrower question and why it
 * belongs where it is asked.
 *
 * - `isEffectOption(value)` (`effectValue.ts`) asks of a held value, not of a Schema, whether it is
 *   an `Option` (a step reads a state, a hash reads a value).
 * - `SchemaAST.isNull(node)` and `SchemaAST.isUndefined(node)` ask what kind of Schema
 *   node a reader has reached (a leaf kind it dispatches on, or a union member it
 *   sets aside), not whether a field holds no value; a reader that wants the second
 *   asks `absenceOf`, as `prove/shape.ts` and `bundleSlots.ts` do.
 * - `SchemaAST.isOptional(ast)` and the kernel's `keyOmitted` ask whether a struct key may be left out
 *   (the `omitted` form of `absenceOf`), where the reader builds or matches a
 *   record by its keys and does not ask how the value holds no value.
 *
 * A file asking an unlisted question fails. Each entry must match the exact
 * number of uses. The kernel helper and direct Schema checks count separately.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript-6'
import { expect, test } from 'vitest'
import { mutatedText } from '../../../scripts/mutation-plugin.mjs'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)
/** The file's text, with a mutation run's edits: no module loads it, so nothing else would apply them. */
const read = (path: string, dir = packageDir) => {
  const file = new URL(path, dir)
  return mutatedText(fileURLToPath(file), readFileSync(file, 'utf8'))
}

/** The modules that answer the question: `absenceOf`, and the Schema walk that it and `mayHold` are built on. */
const kernel: ReadonlySet<string> = new Set(['absence.ts', 'absenceShape.ts', 'mayHold.ts'])

/**
 * `"_tag === 'Some'"` stands for any comparison with the text `'Some'` or `'None'` (`===`,
 * `!==`, a `case`, a `Literal('Some')` or a `Match.when('None', …)`): a value recognised as an `Option` by
 * its tag by hand (#903). The one recogniser of a plain `Option` is `plainOption.ts`'s, and of an Effect one
 * `effectOptions.ts`'s; every other reader asks them.
 */
const tagAsk = "_tag === 'Some'"
const asks = [
  'isEffectOption',
  'keyOmitted',
  'SchemaAST.isOptional',
  'SchemaAST.isNull',
  'SchemaAST.isUndefined',
  tagAsk,
] as const
type Ask = (typeof asks)[number]

/** The modules that recognise an `Option` by its tag: the census does not count their tag tests. */
const tagKernel: ReadonlySet<string> = new Set([
  'loweredOption.ts',
  'plainOption.ts',
  'effectOptions.ts',
])

interface Exception {
  readonly kind: 'held value' | 'key omitted' | 'null node' | 'undefined node' | 'tag literal'
  readonly count: number
  readonly because: string
}

const heldValue = (count: number, because: string): Exception => ({
  kind: 'held value',
  count,
  because,
})
const keyOmitted = (count: number, because: string): Exception => ({
  kind: 'key omitted',
  count,
  because,
})

const nullNode = (count: number, because: string): Exception => ({
  kind: 'null node',
  count,
  because,
})
const undefinedNode = (count: number, because: string): Exception => ({
  kind: 'undefined node',
  count,
  because,
})

/** Each file, each question it asks outside the kernel, how many times, and why. */
const heldAndOmitted: Readonly<Record<string, Partial<Record<Ask, Exception>>>> = {
  'absenceWrite.ts': {
    isEffectOption: heldValue(
      1,
      'asks whether what stood at a place is a none, for the null written over it',
    ),
  },
  'abstract/unordered.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'walks the struct keys of a path and notes that one may be left out',
    ),
  },
  'caseNarrowing.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'a union of what is present is made anew where a member says its key may be left out, as no key of the union may',
    ),
  },
  'decodedBy.ts': {
    isEffectOption: heldValue(
      1,
      "reads what a declaration's own getter answered, which Effect gives as an Option; no field holds it",
    ),
  },
  'logicalForm.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      'a field to leave out is read as null and its key is there; an element to leave out is left out of the list',
    ),
  },
  'logicalSchema.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'whether a read by the Schema gives a key that a read with none leaves out',
    ),
  },
  'memberName.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'marks a field to leave out in the text a refusal calls a member by',
    ),
  },
  'readText.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      'writes in the text of a place which elements and keys may be left out, where that tells two reads apart',
    ),
  },
  'checkOf.ts': {
    'SchemaAST.isOptional': keyOmitted(
      3,
      'states whether each tuple position and struct key may be left out in the Check it builds, and refuses an optional rest',
    ),
  },
  'conformanceValues.ts': {
    isEffectOption: heldValue(
      2,
      'keys a generated value and reads the value inside a generated base: both are data a draw holds, not a Schema',
    ),
    'SchemaAST.isOptional': keyOmitted(
      2,
      'leaves an optional key out of the base it builds, and draws a record with that key left out',
    ),
  },
  'exprRules.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'guards each rule under an optional key so that it holds where the key is left out',
    ),
  },
  'fnBuild.ts': {
    'SchemaAST.isOptional': keyOmitted(1, 'names the parameters a call may leave out'),
  },
  'fnGuardPlan.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      "a variant's tag literal must be a required key, and each field's plan records whether the key may be left out",
    ),
  },
  'graph/projection.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'a struct field it cuts down keeps whether its key may be left out',
    ),
  },
  'guardExplainRedact.ts': {
    isEffectOption: heldValue(
      2,
      'checks whether a held value is an Option before skipping or descending into it while redacting',
    ),
    'SchemaAST.isOptional': keyOmitted(
      1,
      "a tagged union variant's `_tag` literal must be a required key to identify which variant holds secret fields",
    ),
  },
  'heldAlike.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      'compares the key requirements of two places, so a key one may leave out is not taken as held by one that needs it',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'a place that may hold `undefined` holds it apart from what a read of it gives',
    ),
  },
  'heldForms.ts': {
    isEffectOption: heldValue(
      1,
      'checks that a host value held for an Option form is an Option before it converts the value to its stored form',
    ),
  },
  'historyAuthor.ts': {
    isEffectOption: heldValue(
      1,
      'unwraps an optional Option<Schema.Top> supplied schema when authoring contract histories',
    ),
  },
  'historyEntryEncode.ts': {
    isEffectOption: heldValue(
      1,
      'takes the content out of a secret held in an Option of an observed write',
    ),
  },
  'historyEscape.ts': {
    isEffectOption: heldValue(
      1,
      'writes an Option held in a raw command, which has no Schema, as the plain record of its form',
    ),
  },
  'historyHidden.ts': {
    [tagAsk]: {
      kind: 'tag literal',
      count: 2,
      because:
        "declares the redacted Option's wire form as a Schema (a `None`, or a `Some` of what stands for a hidden secret) for the history codec to decode to `Option.none()`; it recognises no held value, which `plainOption` does",
    },
  },
  'hostWire.ts': {
    [tagAsk]: {
      kind: 'tag literal',
      count: 2,
      because:
        "dispatches on the `_tag` of the wire's own `metakit/Option` envelope (`_id` and exact keys already checked), not on a held value; a plain Option is a different form",
    },
    // No Schema reaches the wire codec, so there is no plan to ask; the held-forms table of
    // W12 item 69 phase 3 takes these over.
    isEffectOption: heldValue(1, 'a held Option is a wire sentinel (encodeNode)'),
  },
  'inspect.ts': {
    'SchemaAST.isOptional': keyOmitted(1, 'reports each field of a Schema as optional or required'),
  },
  'journalRedactNormalize.ts': {
    isEffectOption: heldValue(2, 'gives a held Option of a secret its absent form'),
  },
  'journalRetention.ts': {
    isEffectOption: heldValue(
      1,
      'checks whether a retention floor option is present when computing retention windows',
    ),
  },
  'heldOption.ts': {
    isEffectOption: heldValue(
      1,
      'says whether a held value is an `Option`, for every reader of one',
    ),
  },
  'loweredObserved.ts': {
    isEffectOption: heldValue(2, 'keeps the form of the Option a recorded write is replayed over'),
  },
  'loweredObservedTable.ts': {
    isEffectOption: heldValue(3, 'tells the form of the Option a recorded write is replayed over'),
  },
  'loweredOption.ts': {
    isEffectOption: heldValue(1, 'reads what an Option holds, on a page that has no Effect'),
  },
  'nodeText.ts': {
    isEffectOption: heldValue(
      2,
      'Option equality, and walks held values for text, NUL and unordered numbers',
    ),
  },
  'unheld.ts': {
    isEffectOption: heldValue(
      1,
      'puts what stands in a held Option in its place, cut out of nodeText.ts',
    ),
  },
  'operationDerived.ts': {
    // A copy of nodeText's held-value screen (`refusedForSet`), which no door here reaches: it
    // leaves when that screen is reachable from here.
    isEffectOption: heldValue(
      1,
      "looks inside a held Option for a non-finite number or a NUL text, asking whether a literal can be refused by a foreign call's own screen",
    ),
    'SchemaAST.isOptional': keyOmitted(
      1,
      'decides whether a null literal given for an argument that may be left out is passed as a present key',
    ),
  },
  'operationSchema.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      "a variant's `_tag` literal must be a required key to tell the variants apart",
    ),
  },
  'ops/foreignCall.ts': {
    isEffectOption: heldValue(1, 'walks a held argument for a number that is not finite'),
  },
  'ops/rec.ts': {
    'SchemaAST.isOptional': keyOmitted(
      4,
      'builds and matches a record by its keys: which may be left out, and which literal fixes a variant',
    ),
  },
  'ops/sameAnswer.ts': {
    isEffectOption: heldValue(
      4,
      'two answers are one only when both hold an Option or neither does, compared inside it',
    ),
  },
  'optionAmbiguity.ts': {
    keyOmitted: keyOmitted(
      1,
      'checks whether a struct requires a key outside the keys of an Option',
    ),
    [tagAsk]: {
      kind: 'tag literal',
      count: 4,
      because:
        "checks whether a neighbouring struct's literal or enum tag admits Some or None, making its plain form ambiguous with an Option",
    },
  },
  'pairs.ts': {
    isEffectOption: heldValue(1, 'reads the leaves of a held value, going inside an Option'),
  },
  'passes/shapeSchema.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      "counts a list's required positions, and lists a struct key's values with its omission",
    ),
    'SchemaAST.isNull': nullNode(1, 'lists the one value a null member admits'),
    'SchemaAST.isUndefined': undefinedNode(1, 'lists the one value an undefined member admits'),
  },
  'path.ts': {
    isEffectOption: heldValue(
      1,
      'refuses to read a field inside a held Option, which the path accessor was built to avoid',
    ),
  },
  'pathSchema.ts': {
    keyOmitted: keyOmitted(
      2,
      'retains optional key context across union members and marks the way to an optional key as possibly missing',
    ),
  },
  'placeEntails.ts': {
    keyOmitted: keyOmitted(
      2,
      'compares key requirements on both declarations so a field that may be left out does not entail a required one',
    ),
    'SchemaAST.isNull': nullNode(
      2,
      'compares two declared leaves by their kind, and lists the leaves of JSON',
    ),
    'SchemaAST.isUndefined': undefinedNode(1, 'compares two declared leaves by their kind'),
  },
  'placeIntersection.ts': {
    keyOmitted: keyOmitted(
      2,
      'compares key requirements on both declarations so an optional field cannot witness a required one',
    ),
  },
  'recordFields.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'reads an `undefined` its author wrote for a field as nothing given, where the key may be left out',
    ),
  },
  'schemaSame.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      'compares whether a field or an element of two Schemas may be left out (`sameValues`)',
    ),
  },
  'prove/lowerRows.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'rejects optional ancestor property signatures when checking whether a related path is guaranteed non-null',
    ),
  },
  'prove/shape.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      "passes a key's omission to `readShape`, which merges it with `absenceOf`'s forms",
    ),
  },
  'storedSame.ts': {
    isEffectOption: heldValue(
      2,
      'two stored values are the same only when both hold an Option or neither does, compared inside it',
    ),
  },
  'transitionObserve.ts': {
    isEffectOption: heldValue(
      2,
      'compares the two held Option values of a field when observing a write',
    ),
  },
  'transitionObserveDomain.ts': {
    isEffectOption: heldValue(
      1,
      'walks a held value for what the wire cannot carry, going inside an Option where its plan holds one',
    ),
  },
  'transitionObservePlan.ts': {
    isEffectOption: heldValue(
      1,
      'checks held Option values when hydrating observed writes over Option-wrapped fields',
    ),
  },
  'transitionObservePrepare.ts': {
    isEffectOption: heldValue(
      1,
      'checks held Option values when preparing observed replay entries',
    ),
  },
  'transitionObserveReplay.ts': {
    isEffectOption: heldValue(1, 'checks held Option values while replaying observed writes'),
  },
  'transitionObserveSchema.ts': {
    isEffectOption: heldValue(
      11,
      'checks held Option values when scanning for undefined, wiring Sets, reviving JSON Options, and rebuilding held values',
    ),
  },
  'transitionReplace.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      "builds a variant's record from its keys: a literal tag must be required, and a key left out may be skipped",
    ),
  },
  'writeStepChecks.ts': {
    isEffectOption: heldValue(
      1,
      'refuses a write through a parent that holds an Option, which only the held value tells',
    ),
  },
  'unionDiscriminant.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'a string literal that tells union variants apart must be a required key',
    ),
  },
  'typeAdmits.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      'admits a missing tuple position or struct key where its Schema may leave it out, as Effect’s parser does, testing membership with no parser',
    ),
  },
  'valueJson.ts': {
    isEffectOption: heldValue(
      1,
      'converts held Effect Options inside dynamic JSON/witness payloads to T | null during defense-in-depth sanitization',
    ),
  },
  'variantTags.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'a variant tag a write names must be a literal at a required key',
    ),
  },
  'wholeWalk.ts': {
    isEffectOption: heldValue(
      1,
      'goes inside a held value when its Schema declares an Option and the value is one',
    ),
  },
  'writeHoldRun.ts': {
    isEffectOption: heldValue(
      3,
      'reads and unwraps held Option values in `holdWrite` and `plainHeld`',
    ),
  },
  'writeHolds.ts': {
    isEffectOption: heldValue(
      3,
      'reads the storage forms of previous and written values to rebuild them and preserve no-op identity',
    ),
  },
}

/** Each file that dispatches on a Schema node being null or undefined, how many times, and why. */
const nodeKinds: Readonly<Record<string, Partial<Record<Ask, Exception>>>> = {
  'aggregatesMake.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'takes the member of a union that is not null as the aggregate operand type',
    ),
  },
  'schemaAt.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'looks past the null beside a Schema to what a path reads under it',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'looks past the undefined beside a Schema to what a path reads under it',
    ),
  },
  'artifactKinds.ts': {
    'SchemaAST.isNull': nullNode(
      3,
      'names the kind of a Schema node for the artifact language, and asks whether a place takes the kind null, which null and undefined share',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      3,
      'names the kind of a Schema node for the artifact language, and asks whether a place takes the kind null, which null and undefined share',
    ),
  },
  'artifactResult.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'asks whether a Schema node is a null leaf, which a decoded null value fits, while matching a decoded value to its declared node',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'asks whether a Schema node is an undefined leaf, which a decoded null value fits, while matching a decoded value to its declared node',
    ),
  },
  'checkOf.ts': {
    'SchemaAST.isNull': nullNode(1, 'builds the Check of a null leaf as the literal it admits'),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'builds the Check of an undefined leaf as the literal it admits',
    ),
  },
  'conformanceValues.ts': {
    'SchemaAST.isNull': nullNode(
      5,
      'draws a value for a Schema node: a null node draws null, and a union is split into its present and its null members',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      5,
      'draws a value for a Schema node: an undefined node draws undefined, and a union is split into its present and its undefined members',
    ),
  },
  'domain/fixed.ts': {
    'SchemaAST.isNull': nullNode(1, 'picks the member of a domain union that is not null'),
  },
  'exprRules.ts': {
    'SchemaAST.isNull': nullNode(
      2,
      'splits the members of a union into null and present ones to guard each rule',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      2,
      'splits the members of a union into undefined and present ones to guard each rule',
    ),
  },
  'fnGuardPlan.ts': {
    'SchemaAST.isNull': nullNode(
      2,
      "sets a union's null members aside from the members it guards, and dispatches a null leaf to an is-null guard",
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      "sets a union's undefined members aside from the members it guards",
    ),
  },
  'guardExplainRedact.ts': {
    'SchemaAST.isNull': nullNode(
      3,
      'skips null union members when matching a tagged variant or checking non-null members for Redacted, and checks whether a union admits null',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      3,
      'skips undefined union members when matching a tagged variant or checking non-null members for Redacted, and checks whether a union admits undefined',
    ),
  },
  'keptMakeFolds.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'skips the null member of a union when asking whether the rest are integers, for the exactness of a kept sum',
    ),
  },
  'inspect.ts': {
    'SchemaAST.isNull': nullNode(
      2,
      'reports a union member that is null and the members left, for display',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'reports the members of a union that are neither null nor undefined, for display',
    ),
  },
  'journalRedactNormalize.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'detects NullOr(Redacted) union members when compiling an evaluator-free RedactedPlan',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'detects undefined union members when compiling an evaluator-free RedactedPlan',
    ),
  },
  'operationKind.ts': {
    'SchemaAST.isNull': nullNode(1, 'takes the member of a union that is not null as a field type'),
  },
  'operationSchema.ts': {
    'SchemaAST.isNull': nullNode(
      4,
      'names a node null or recognises a scalar-or-null union where a variant field is read',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'names a node undefined where a variant field is read',
    ),
  },
  'keyDeclaration.ts': {
    'SchemaAST.isNull': nullNode(1, 'skips null alternatives when finding a key declaration'),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'skips undefined alternatives when finding a key declaration',
    ),
  },
  'keyFields.ts': {
    'SchemaAST.isNull': nullNode(1, 'skips null alternatives when collecting key fields'),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'skips undefined alternatives when collecting key fields',
    ),
  },
  'logicalSchema.ts': {
    'SchemaAST.isNull': nullNode(1, 'the conversion to the logical domain gives null as it is'),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'the conversion gives an undefined held inside a value as null, so its Schema no longer holds',
    ),
  },
  'ops/arrKeyed.ts': {
    'SchemaAST.isNull': nullNode(1, "accepts null as a key's Schema"),
    'SchemaAST.isUndefined': undefinedNode(1, "accepts undefined as a key's Schema"),
  },
  'ops/recSchema.ts': {
    'SchemaAST.isNull': nullNode(1, "keeps the members of a field's union that hold a value"),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      "keeps the members of a field's union that hold a value",
    ),
  },
  'ops/termAst.ts': {
    'SchemaAST.isNull': nullNode(1, 'finds the one record a term may give, beside a null'),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'finds the one record a term may give, beside an undefined',
    ),
  },
  'logicalForm.ts': {
    'SchemaAST.isNull': nullNode(1, 'adds a null member to what a term reads, unless one is there'),
    'SchemaAST.isUndefined': undefinedNode(1, 'a term reads an undefined as null'),
  },
  'schemaUnion.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'a node of nothing alone, whose text says all of it (`holdsNothing`)',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'a node of nothing alone, whose text says all of it (`holdsNothing`)',
    ),
  },
  'schemaSame.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'names a null leaf among the nodes their tag says whole, when two Schemas are compared',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'names an undefined leaf among the nodes their tag says whole, when two Schemas are compared',
    ),
  },
  'ops/traits.ts': {
    'SchemaAST.isNull': nullNode(1, 'a leaf kind that has an equality and an order of its own'),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'a leaf kind that has an equality and an order of its own',
    ),
  },
  'parsedReads.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'sets aside the null member of a union, which the parser and storage both read as absent',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'sets aside the undefined member of a union, which the parser and storage both read as absent',
    ),
  },
  'prove/witness.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'draws a placeholder for the members of a union that hold a value',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'draws a placeholder for the members of a union that hold a value',
    ),
  },
  'stepCheck.ts': {
    'SchemaAST.isNull': nullNode(
      1,
      'names a null leaf among the scalar nodes whose parse gives back the value it reads',
    ),
    'SchemaAST.isUndefined': undefinedNode(
      1,
      'names an undefined leaf among the scalar nodes whose parse gives back the value it reads',
    ),
  },
}

/** Every file's exceptions: its held-value and key-omitted reads together with its node-kind reads. */
const exceptions: Readonly<Record<string, Partial<Record<Ask, Exception>>>> = Object.fromEntries(
  [...new Set([...Object.keys(heldAndOmitted), ...Object.keys(nodeKinds)])].map(file => [
    file,
    { ...heldAndOmitted[file], ...nodeKinds[file] },
  ]),
)

/** What a file that asks any of these holds in its text. Parsing the others too took most of the test's five seconds. */
const mayAsk =
  /\b(?:is(?:EffectOption|Optional|Null|Undefined)|keyOmitted)\b|['"`](?:Some|None)['"`]/

const asked = (file: string, text: string): Partial<Record<Ask, number>> => {
  if (!mayAsk.test(text)) return {}
  const counts: Partial<Record<Ask, number>> = {}
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const omittedNames = new Set(['keyOmitted'])
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const binding of bindings.elements)
      if (binding.propertyName?.text === 'keyOmitted') omittedNames.add(binding.name.text)
  }
  const asksLeaf = /from '\.{1,2}\/effectValue\.js'/.test(text)
  const optionTag = (node: ts.Node): boolean =>
    ts.isStringLiteralLike(node) && (node.text === 'Some' || node.text === 'None')
  const comparing = new Set([
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
  ])
  const visit = (node: ts.Node): void => {
    // A call or a predicate handed on, not the import that brings it or an export that passes it on.
    if (
      ts.isIdentifier(node) &&
      !ts.isImportSpecifier(node.parent) &&
      !ts.isExportSpecifier(node.parent)
    ) {
      if (asksLeaf && node.text === 'isEffectOption')
        counts.isEffectOption = (counts.isEffectOption ?? 0) + 1
      if (omittedNames.has(node.text)) counts.keyOmitted = (counts.keyOmitted ?? 0) + 1
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const name = `${node.expression.text}.${node.name.text}`
      const ask = asks.find(each => each === name)
      if (ask !== undefined) counts[ask] = (counts[ask] ?? 0) + 1
    }
    const tagTest =
      (ts.isBinaryExpression(node) &&
        comparing.has(node.operatorToken.kind) &&
        (optionTag(node.left) || optionTag(node.right))) ||
      (ts.isCaseClause(node) && optionTag(node.expression)) ||
      (ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        (node.expression.name.text === 'Literal' || node.expression.name.text === 'when') &&
        node.arguments.some(optionTag))
    if (tagTest && !tagKernel.has(file)) counts[tagAsk] = (counts[tagAsk] ?? 0) + 1
    ts.forEachChild(node, visit)
  }
  visit(source)
  return counts
}

const sourceFiles = (): ReadonlyArray<string> =>
  readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts') && !kernel.has(file))

const observed = (): Readonly<Record<string, Partial<Record<Ask, number>>>> =>
  Object.fromEntries(
    sourceFiles()
      .map(file => [file, asked(file, read(file, srcDir))] as const)
      .filter(([, counts]) => Object.keys(counts).length > 0),
  )

test('no module outside the kernel asks how a field holds no value, beyond the listed exceptions', () => {
  const listed = Object.fromEntries(
    Object.entries(exceptions).map(([file, byAsk]) => [
      file,
      Object.fromEntries(Object.entries(byAsk).map(([ask, entry]) => [ask, entry.count])),
    ]),
  )
  expect(observed()).toEqual(listed)
})

test('every exception says why, and names the question it answers', () => {
  const kinds: Readonly<Record<Ask, Exception['kind']>> = {
    isEffectOption: 'held value',
    keyOmitted: 'key omitted',
    'SchemaAST.isOptional': 'key omitted',
    'SchemaAST.isNull': 'null node',
    'SchemaAST.isUndefined': 'undefined node',
    [tagAsk]: 'tag literal',
  }
  for (const byAsk of Object.values(exceptions)) {
    for (const ask of asks) {
      const entry = byAsk[ask]
      if (entry === undefined) continue
      expect(entry.because.length).toBeGreaterThan(20)
      expect(entry.kind).toBe(kinds[ask])
    }
  }
})

/**
 * Row 288: what a write of `null` stores is decided in one place, `placeBefore.absenceOver`
 * (from `absenceWrite.absentWriteOf`). `absenceWrite.ts` and `loweredHold.ts` ask it and make the
 * stored form it names, with an Effect `Option` and with a page's.
 * A module that turns an `AbsentWrite` into a stored form itself (`case 'omit'`) is a
 * second meaning, and so is the old state-dependent `whereAbsent`, and so is a summary of
 * whether a null leaves the key out worked out from the forms (`omitsNull`, removed for #892:
 * it read `forms.omitted && !forms.null` and missed an `Option` inside a union).
 */
test('no module but the reference writer and a page makes the stored form a null takes', () => {
  const deciders = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))
    .filter(file =>
      /case 'omit'|whereAbsent|\bomitsNull\b|\.omitted\s*&&\s*![\w.]*\.null\b/.test(
        read(file, srcDir),
      ),
    )
    .sort()
  expect(deciders).toEqual(['absenceWrite.ts', 'loweredHold.ts'])
})

/**
 * `absenceOf` says what a Schema declares, `mayHold` what a state may hold
 * there: a Schema may take a `null` itself and declare none (`Unknown`,
 * `Json`, a declaration). A reader that decides over data asks `mayHold`; one
 * that asks the declared answer is listed here with how many times it names it
 * and why the two cannot differ for it, or why the declared one is what it means. A new
 * reader of the declared answer fails until its row is written.
 */
const asksDeclared: Readonly<Record<string, readonly [count: number, because: string]>> = {
  'abstract/support.ts': [
    1,
    'names the scalar kind of a list element, which is numbers or text alone: neither takes a null itself',
  ],
  'changeRows.ts': [1, 'asks it of a field whose every value is a whole number'],
  'exprMatch.ts': [1, 'asks it of a discriminated union, whose members are all structs'],
  'fnGuardPlan.ts': [
    3,
    'asks what a union spells, to print a guard for that member; a Schema that takes a null itself is found beside it (`admitsAnyValue`) or is declined',
  ],
  'footprint.ts': [
    2,
    'goes on only where every member is a struct or a list, and reads the place whole otherwise',
  ],
  'historyRedact.ts': [
    4,
    'asks which unions spell both a null and an `undefined`, whose one JSON form it parts; a Schema that takes a null itself has no history codec',
  ],
  'keyAdmission.ts': [
    1,
    'names the reason a key is refused; a Schema that takes a null itself is refused after it, as no key either',
  ],
  'machineMake.ts': [
    3,
    'asks it of a place that holds a child machine, or of members that are all literals or all lists',
  ],
  'machinePhases.ts': [1, 'asks it of a phase, whose members must all be literals'],
  'machineRecords.ts': [
    1,
    'puts a `NullOr` around a field that declares an absence; one that takes a null itself keeps its own Schema',
  ],
  'migrationMake.ts': [
    1,
    'refuses to carry into a field that declares both a null and a key left out',
  ],
  'mutantEquivalence.ts': [
    1,
    'asks beside the shape, whose forms are `mayHold`’s, whether a target may hold an undefined',
  ],
  'operationSchema.ts': [1, 'unwraps what a Schema declares around the field it describes'],
  'ops/foreignArgument.ts': [
    4,
    'asks whether a null may stand for two held values; a Schema that takes a null itself says nothing of the value, which is asked beside it',
  ],
  'ops/lostApart.ts': [
    4,
    'compares what two Schemas say of one absence; a Schema that takes a null itself declares neither a key left out nor an undefined, which is what is lost',
  ],
  'ops/passedOn.ts': [
    1,
    'asks whether the Schema a field was made by says it may hold a null; one that takes a null itself has no other absence to lose',
  ],
  'ops/traits.ts': [
    1,
    'names the reason an order is refused; an Unknown or a declaration is refused after it',
  ],

  'prove/migration.ts': [
    4,
    'counts the forms a default is built from; a declaration is declined, and an Unknown is never proved',
  ],
  'prove/schemaDirection.ts': [8, 'compares two Schemas by what each declares, and rebuilds that'],
  'receiverPolicy.ts': [
    4,
    'prepares a term before validation. Only declared forms and structural alternatives can guide conversion without invoking user checks',
  ],
  'redactedFlow.ts': [2, 'asks whether a union is a null and one secret, by its two members'],
  'sqlKeyed.ts': [1, 'names a scalar column; a Schema of no scalar kind is refused after it'],
  'sqlStoredForm.ts': [1, 'asks it of a place that is one struct'],
  'sqlTemplateSlots.ts': [6, 'goes on only where every member is a scalar, or a struct on the way'],
  'temporalInputDraw.ts': [2, 'asks whether a union is a null and one secret, by its two members'],
}

/** What `absenceOf` says of a form a Schema can also take undeclared: its name says it is the declared answer. */
const declaredAnswer = /\bdeclares(?:Absence|Null|Undefined)\b/g

test('a reader of the absence a Schema declares, and not of what a state may hold, says why', () => {
  const found = sourceFiles()
    .filter(file => file !== 'absence.ts')
    .map(file => [file, read(file, srcDir).match(declaredAnswer)?.length ?? 0] as const)
    .filter(([, count]) => count > 0)
  expect(Object.fromEntries(found)).toEqual(
    Object.fromEntries(Object.entries(asksDeclared).map(([file, [count]]) => [file, count])),
  )
  for (const [, because] of Object.values(asksDeclared)) expect(because.length).toBeGreaterThan(10)
})
