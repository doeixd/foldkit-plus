/**
 * What the files a version key lists import, and the key does not hash: each module
 * with why no change of it needs that key to move. `version-keys.test.ts` asks
 * every key that lists its files by hand (`version-keys.table.ts`): a module one of them
 * loads is in the key, under a version the key rests on, or here.
 *
 * A reason says what else holds the answer to the module, so that it can be seen to be wrong.
 * "It is not the codec" is none. Where that is another key (`under`), the test looks the module up there.
 */

/** Why a key need not move with a module: in words, or the key whose version what is taken from it says. */
type Reason = string | { readonly under: string }
type Outside = Readonly<Record<string, Reason>>

const each = (reason: Reason, files: ReadonlyArray<string>): Outside =>
  Object.fromEntries(files.map(file => [file, reason]))

/**
 * A digest is of a text that begins with its kind and that kind's version, so what holds a digest
 * of the key `id` changes when that version does. A module that gives a *value* to hash (the
 * interface of a Schema, the claims of an operation) is under no version there: it is in the key.
 */
const under = (id: string, files: ReadonlyArray<string>): Outside => each({ under: id }, files)

/** What every hash is made with. Wrong if one of these texts or digests were pinned anew and no version moved. */
const hashing: Outside = each(
  'the canonical text and SHA-256 are pinned: test/hash.test.ts, test/hash-sha256.test.ts and the golden hashes (test/c7-golden.test.ts)',
  ['hash.ts'],
)
const sha256 = { 'hashSha256.ts': hashing['hash.ts']! }

/** Wrong if one gave another value than it was given. */
const bounds = (...files: ReadonlyArray<string>): Outside =>
  each('it copies what a caller gives, or refuses it for its size or its shape', files)

/** Wrong if a term or a record of one were written whole, and not field by field. */
const terms = (...files: ReadonlyArray<string>): Outside =>
  each(
    'it makes, names or takes apart a term in memory; the key`s own files write each field',
    files,
  )

/** Wrong if one answered with anything but yes, no or the value it was asked about. */
const authentic = (...files: ReadonlyArray<string>): Outside =>
  each('it says whether this copy of the package made a value', files)

const native: Outside = {
  'platform.ts': 'it is JavaScript’s own functions, held against a page that changes them',
}

/** What `schemaInterface.ts` and the modules a key holds with it load. */
const inInterface: Outside = {
  ...hashing,
  ...native,
  'artifactSchema.ts':
    'its errors, and the version of the codec, which the interface of a rule writes beside the rule',
  'exprRules.ts': 'the name of the annotation a rule stands under, which is not written',
  'keySelection.ts': 'whether `Arr.keyed` made a Schema: a no is a refusal',
  'schemaNumericChecks.ts':
    '`domain/annotation.ts` hands on a constant of it; an interface writes the identity its check carries',
}
const ofInterface: Outside = { ...inInterface, ...under('hash-expr', ['artifactTable.ts']) }

/** What the spelling of a value in a history's text is made with, shared by the two codecs that write one. */
const spelling: Outside = {
  ...each(
    'it says what a Schema or a live value is, for many readers; the text that comes of it is pinned in test/history-pinned-encoding.test.ts and read back in test/history-codec-conformance.test.ts',
    [
      'absence.ts',
      'absenceShape.ts',
      'classFields.ts',
      'collectionOrigin.ts',
      'effectValue.ts',
      'foldMade.ts',
      'heldOption.ts',
      'indexSignatures.ts',
      'keyedList.ts',
      'loweredObservedTable.ts',
      'pathSchema.ts',
      'pathStore.ts',
      'plainOption.ts',
      'schemaUnion.ts',
      'setHeld.ts',
      'textOrder.ts',
      'transitionObservePlan.ts',
      'transitionObservePrepare.ts',
      'wholeCheckForms.ts',
    ],
  ),
  ...each('it only decides whether a value is refused, never how one is written', [
    'historyBudget.ts',
    'givenBound.ts',
    'wholeCheck.ts',
    'wireTake.ts',
  ]),
  ...each(
    'it names the places a secret stands at, in a machine or an expression: a wrong one is refused',
    ['redactedFlow.ts', 'nodeReads.ts', 'recordFields.ts'],
  ),
  ...each('it reads the terms of a machine; no term is in the text but as an artifact', [
    'node.ts',
    'nodeOps.ts',
    'nodeText.ts',
    'ops/rec.ts',
  ]),
  ...each('it finds the arms of a machine, and writes nothing', [
    'machineRecords.ts',
    'machineTypes.ts',
    'loweredTable.ts',
  ]),
  'listItems.ts': 'it walks the items of a list by their number, and gives each as it is',
  ...each(
    'whether an emitted record is spelled as a term reads it, and what tells two members apart: a wrong answer is a refusal or a name in the text, pinned as the texts above are',
    ['readBySchema.ts', 'variantTags.ts'],
  ),
  'hash.ts': 'the canonical form is held by the golden vectors (`c7-golden.test.ts`)',
  'placeBefore.ts':
    'the words it gives a refused null are looked for in a refusal, to say more of it; nothing it answers is written',
  'storedPath.ts': 'it prints a place in a message',
  'transitionStep.ts': 'it makes the refusal; `historyWire.ts` writes it',
  'platform.ts': 'it is JavaScript’s own functions, held against a page that changes them',
}

/** What `historyOrder.ts` loads, for a hash that writes a set by it: pinned in test/set-digest.test.ts. */
const ofOrder: Outside = {
  'historyEscape.ts':
    'the order is by the escaped text; a value that is no JSON text is refused, not hashed',
  'schemaInside.ts': 'it walks a Schema for a set or a map, each part once',
  'textOrder.ts': 'the order of two texts, which every set in MetaKit is in',
}

/** What `definitionHash.ts` loads, for a key that takes the claims of an operation from it. */
const ofDefinitions: Outside = {
  ...under('hash-definitions', ['machineTypes.ts', 'redactedJson.ts']),
  ...under('hash-transition', ['transitionHash.ts']),
}

/** By the id of the key. */
export const outside: Readonly<Record<string, Outside>> = {
  'codec-history': {
    ...spelling,
    'schemaInside.ts': 'a digest alone asks it which parts may hold a set (`orderedJson`)',
    ...each(
      'an expression in a history says the version of its own codec, and no other is read (`codec-artifact`)',
      ['artifactDecode.ts', 'artifactEncode.ts', 'artifactRegistry.ts'],
    ),
    'historyWitness.ts': 'it checks the claim of a witness once it is read, and writes none',
    'journalSame.ts': 'it compares two values; what the text holds is what came to it',
    'loweredStep.ts': 'it says which arm a raw command goes to, as the step does that runs it',
    ...terms('term.ts'),
  },
  'codec-journal': {
    ...spelling,
    'loweredStep.ts':
      'only raw command routing calls it. The journal codec looks up an already named arm',
    'schemaInside.ts': 'a digest alone asks it which parts may hold a set (`orderedJson`)',
    'artifactEncode.ts':
      'a journal holds no expression: only an authored history or a witness does',
    ...each('it works out a state, or compares two; what the log holds is what came to it', [
      'journalFold.ts',
      'journalSame.ts',
      'schemaRebuild.ts',
      'stateCopyMarks.ts',
    ]),
    ...each('it copies what a caller gives, or refuses it', [
      'historyRelated.ts',
      'journalTake.ts',
    ]),
    'pathSchemaLists.ts':
      'it finds the lists of a Schema whose secrets `journalRedactNormalize.ts` takes out',
    'journalTypes.ts': 'it holds the errors, and the shapes of a log in memory',
    'schemaInterface.ts': 'the hash of a Schema says its own version (`hash-schema`)',
    ...terms('term.ts'),
  },
  loadable: {
    ...hashing,
    ...under('hash-expr', ['artifactTable.ts']),
    'artifactSchema.ts': ofInterface['artifactSchema.ts']!,
    'exprRules.ts': ofInterface['exprRules.ts']!,
    ...under('hash-expr', ['artifactCalls.ts', 'artifactEntry.ts', 'artifactWire.ts']),
    ...under('hash-transition', ['transitionHash.ts']),
    ...bounds('artifactLimits.ts', 'bundleCheck.ts'),
    ...each('it refuses what a bundle cannot say; what is written is what was not refused', [
      'bundleSchema.ts',
      'languageReadiness.ts',
      'malformed.ts',
      'passes/shapeKind.ts',
      'transitionOwed.ts',
    ]),
    'build.ts': 'it hands on a function of the kernel, which the evaluation version holds',
    'bundleDecode.ts': 'it reads a bundle that came from outside; the build writes and reads none',
    'packageVersion.ts': 'the release is in the key itself',
  },
  'reference-run': {
    ...hashing,
    ...under('hash-transition', ['transitionHash.ts']),
    ...bounds('journalTake.ts', 'wireLimits.ts', 'wireTake.ts'),
    ...each('it fails a run that an implementation spoilt, and changes no answer', [
      'historyFault.ts',
      'historyForeign.ts',
      'historyRecord.ts',
      'stepForeign.ts',
    ]),
    ...each('it writes a host`s answer, whose wire is the caller`s own; the reference sends none', [
      'historyRedact.ts',
    ]),
    ...each('it calibrates a check by its mutants, and keeps nothing', [
      'comparedCases.ts',
      'mutantKinds.ts',
      'passes/laws.ts',
      'passes/pass.ts',
      'passes/pipeline.ts',
    ]),
    ...each('it finds the secrets of a host`s answer; the reference hides none', [
      'historyFlow.ts',
    ]),
    ...authentic('transitionPreserve.ts', 'transitionRecorded.ts'),
    ...each(
      'it serves the writes of a lowered step; the reference takes the choice of an arm alone',
      ['loweredRows.ts'],
    ),
    'machineRecords.ts': 'the Schema of the records a host sends; the reference asks for none',
    ...each('it holds errors, shapes or names, and works nothing out', [
      'historyTypes.ts',
      'passes/error.ts',
      'refusalReasons.ts',
    ]),
  },
  'codec-artifact': {
    ...native,
    ...under('hash-expr', ['artifactCalls.ts']),
    ...bounds('artifactLimits.ts', 'artifactRequest.ts', 'literalValue.ts', 'nodeParts.ts'),
    'portable.ts':
      'it writes a lone surrogate of a literal as U+FFFD (`wellFormed`), which a term built here holds already',
    ...authentic('made.ts', 'keptSchemas.ts'),
    ...terms('nodeOps.ts', 'readPlan.ts', 'readPlanTaken.ts'),
    'loweredOption.ts': 'how a read is run once it is decoded: the evaluation version holds it',
  },
  'codec-batch': {
    'listItems.ts': 'it walks the items of a list by their number, and gives each as it is',
    ...bounds('artifactLimits.ts', 'optionReads.ts', 'portable.ts', 'wireTake.ts'),
    ...each('it runs the program or the step a batch asks for; `hostBatch.ts` writes the answer', [
      'loweredStep.ts',
      'machineTypes.ts',
      'messageRefusal.ts',
      'node.ts',
      'ops/eval.ts',
      'storedPath.ts',
      'transitionObserve.ts',
      'transitionStep.ts',
    ]),
    'effectValue.ts': 'whether a value is one of Effect`s own; `hostWire.ts` writes each',
    'ops/sameAnswer.ts': 'it compares two answers for a test, and writes none',
    'transitionObserveSchema.ts':
      'checks field descriptors and Option shape on live input. hostWire owns the tags and encoding',
    'platform.ts': 'intrinsic operations for reading data descriptors and dates on live input',
    'storedSame.ts':
      'compares round-tripped states and writes for the host law and writes no batch',
    ...terms('term.ts'),
  },
  'codec-manifest': {
    ...hashing,
    ...sha256,
    ...under('hash-expr', ['artifactCalls.ts', 'artifactEntry.ts', 'schemaInterface.ts']),
    ...under('hash-definitions', ['definitionHash.ts']),
    ...under('hash-kept', ['keptHash.ts']),
    ...under('hash-language', ['languageHash.ts']),
    ...under('hash-migration', ['migrationHash.ts']),
    ...under('hash-policy', ['policyHash.ts']),
    ...under('hash-relation', ['relationHash.ts']),
    ...under('hash-transition', ['transitionHash.ts']),
    ...under('hash-transition-spec', ['transitionSpecHash.ts']),
    ...bounds('portable.ts', 'wireLimits.ts', 'wireTake.ts'),
    ...terms('node.ts', 'ops/core.ts', 'path.ts', 'term.ts'),
    ...authentic('transitionMade.ts'),
    ...each('it serves the report of an index, which no manifest holds', [
      'artifact.ts',
      'languageReadiness.ts',
      'toolingRelations.ts',
    ]),
    'toolingDefinitions.ts': 'the shapes of an entry, and its errors',
  },
  'target-table': { ...hashing, ...sha256 },
  'language-profile': {
    ...bounds('givenBound.ts', 'optionReads.ts'),
    ...terms('node.ts', 'term.ts'),
    ...each('it judges a term for a target; the profile is the list `safeIntK3` spells out', [
      'implementationTable.ts',
      'operationImplementations.ts',
      'passes/front.ts',
      'portable.ts',
    ]),
  },
  'hash-expr': {
    ...inInterface,
    ...under('hash-relation', ['relationHash.ts']),
    ...bounds('artifactLimits.ts', 'artifactRequest.ts', 'termLimits.ts', 'wireTake.ts'),
    ...terms('node.ts', 'nodeTree.ts', 'readPlan.ts'),
    ...each('it refuses what an artifact cannot say', [
      'artifactGuide.ts',
      'build.ts',
      'foldMade.ts',
      'recordFields.ts',
    ]),
    'operationDefine.ts':
      'it names an operation for the evidence about it (`instantiationName`), which is in no hash',
    'path.ts': 'it prints a place in a message; a path is written as its segments',
  },
  'hash-transition': {
    ...ofInterface,
    'stateCopyMarks.ts':
      'writeHolds uses isObject only to execute plans. Plan descriptions use no object identity or copy marks.',
    ...each('it answers whether a state takes a value; a check is written by `writtenCheck.ts`', [
      'loweredOption.ts',
      'valueAdmits.ts',
    ]),
    'listItems.ts': 'it walks the items of a list by their number, and gives each as it is',
    ...under('hash-expr', [
      'artifactCalls.ts',
      'artifactCanonical.ts',
      'artifactEntry.ts',
      'artifactTable.ts',
      'artifactWire.ts',
    ]),
    ...bounds('artifactLimits.ts', 'artifactRequest.ts', 'optionReads.ts'),
    ...authentic('transitionMade.ts', 'effectValue.ts'),
    ...terms('node.ts', 'nodeOps.ts', 'readPlan.ts', 'term.ts'),
    ...each(
      'a bundle`s hash is the hash of its transition (test/a3-bundle.test.ts), so what it states of a write is no second source',
      ['bundleSlots.ts'],
    ),
    ...each('it refuses what a bundle cannot say', [
      'bundleCheck.ts',
      'bundleReads.ts',
      'bundleSchema.ts',
      'transitionOwed.ts',
    ]),
    ...each(
      'an operator is known by the value itself, and the way it makes is spelt in `transitionWay.ts`',
      [
        'ops/arr.ts',
        'ops/arrIndex.ts',
        'ops/arrKeyed.ts',
        'ops/bool.ts',
        'ops/eq.ts',
        'ops/num.ts',
      ],
    ),
    ...each('it runs a check or a hold plan on a value; the hash holds how each is described', [
      'loweredTable.ts',
      'pathStore.ts',
      'absent.ts',
      'placeBefore.ts',
      'storedOrder.ts',
      'portable.ts',
      'schemaUnion.ts',
      'typeAdmits.ts',
      'writeHoldRun.ts',
    ]),
    'path.ts': 'it prints a place in a message; a target is written as its segments',
  },
  'hash-transition-spec': {
    ...ofInterface,
    ...under('hash-expr', ['artifactCalls.ts', 'artifactTable.ts']),
    ...bounds('artifactRequest.ts'),
    'transitionHash.ts': 'it takes a digest and keeps the text beside it (`hashed`)',
    ...terms('term.ts'),
  },
  'hash-definitions': {
    ...ofOrder,
    ...ofInterface,
    'stateCopy.ts':
      '`wholeCheckForms.ts` takes `priorAt` of it, which reads one own field; how a state is copied is in no hash',
    ...under('hash-kept', ['keptHash.ts']),
    ...under('hash-language', ['languageHash.ts']),
    ...under('hash-migration', ['migrationHash.ts']),
    ...under('hash-policy', ['policyHash.ts']),
    ...under('hash-relation', ['relationHash.ts']),
    ...under('hash-transition', ['transitionHash.ts']),
    ...under('hash-transition-spec', ['transitionSpecHash.ts']),
    ...terms('node.ts', 'ops/core.ts', 'path.ts', 'term.ts'),
    ...authentic('operationDefine.ts', 'transitionMade.ts', 'transitionRecorded.ts'),
    ...each('it serves the report of an index, which is in no hash', [
      'artifact.ts',
      'languageReadiness.ts',
      'toolingRelations.ts',
    ]),
    'transitionPreserve.ts': 'it makes the arms of a machine whose hashes are then taken',
  },
  'hash-signature': {
    ...ofInterface,
    ...under('hash-expr', ['artifactEntry.ts']),
    ...under('hash-definitions', ['definitionHash.ts', 'toolingAnalysis.ts']),
    ...under('hash-kept', ['keptHash.ts']),
    ...under('hash-language', ['languageHash.ts']),
    ...under('hash-migration', ['migrationHash.ts']),
    ...under('hash-policy', ['policyHash.ts']),
    ...under('hash-relation', ['relationHash.ts']),
    ...under('hash-transition', ['transitionHash.ts']),
    ...under('hash-transition-spec', ['transitionSpecHash.ts']),
    ...terms('node.ts', 'path.ts', 'term.ts'),
    ...authentic('operationDefine.ts', 'transitionMade.ts'),
    'toolingDefinitions.ts': 'the shapes of an entry, and its errors',
  },
  'hash-relation': {
    ...ofInterface,
    ...under('hash-expr', ['artifactCalls.ts', 'artifactEntry.ts']),
    ...under('hash-definitions', ['definitionHash.ts', 'toolingAnalysis.ts']),
    ...under('hash-kept', ['keptHash.ts']),
    ...under('hash-language', ['languageHash.ts']),
    ...under('hash-migration', ['migrationHash.ts']),
    ...under('hash-policy', ['policyHash.ts']),
    ...under('hash-transition', ['transitionHash.ts']),
    ...under('hash-transition-spec', ['transitionSpecHash.ts']),
    ...terms('node.ts', 'term.ts'),
    ...authentic('transitionMade.ts'),
    'toolingDefinitions.ts': 'the shapes of an entry, and its errors',
  },
  'hash-migration': {
    ...ofInterface,
    ...under('hash-expr', ['artifactCalls.ts', 'artifactCanonical.ts']),
    ...under('hash-definitions', ['definitionHash.ts']),
    'transitionHash.ts': 'it takes a digest and keeps the text beside it (`hashed`)',
    ...terms('term.ts'),
  },
  'hash-policy': {
    ...ofInterface,
    ...under('hash-expr', ['artifactCalls.ts']),
    ...bounds('artifactRequest.ts'),
    'transitionHash.ts': 'it takes a digest and keeps the text beside it (`hashed`)',
    ...terms('term.ts'),
  },
  'hash-kept': {
    ...authentic('made.ts'),
    'pathStore.ts': 'format prints the source in a refusal, which has no pipeline to hash',
    ...each('source overlap refuses extraction before a pipeline exists', [
      'ops/reads.ts',
      'pathSegments.ts',
    ]),
    ...ofInterface,
    ...under('hash-expr', ['artifactCalls.ts']),
    ...under('hash-relation', ['relationHash.ts']),
    ...bounds('artifactRequest.ts', 'optionReads.ts'),
    ...authentic('artifactRelations.ts', 'transitionMade.ts'),
    ...terms('node.ts', 'pathRoot.ts', 'term.ts'),
    ...each('a hash of a pipeline runs none and makes none', [
      'keptSourceKeys.ts',
      'implementationTable.ts',
      'keptMakeFolds.ts',
      'keptVariance.ts',
    ]),
    'ops/passedOn.ts':
      'it refuses a pipeline as it is built, and a pipeline that was refused has no hash',
    ...ofDefinitions,
    'ops/folds.ts': 'one fold (`the`) to bind the element of a row`s term; its name is in the hash',
  },
  'hash-language': {
    ...ofInterface,
    ...under('hash-expr', ['artifactCalls.ts']),
    ...authentic('transitionMade.ts'),
    ...terms('node.ts', 'term.ts'),
    ...ofDefinitions,
  },
  'hash-schema': ofInterface,
  'hash-evidence': {
    ...hashing,
    ...authentic('implementationTableMake.ts', 'made.ts', 'operationDefine.ts'),
    ...terms('node.ts'),
    ...each('it runs an implementation; a key holds the name given for one', [
      'handedOver.ts',
      'ops/foreignCall.ts',
    ]),
  },
  'hash-target': {
    ...hashing,
    'evaluationVersion.ts': 'the version is in the identity itself',
    'passes/front.ts': 'the id and the version of each pass of a front are in the identity itself',
  },
  'hash-output': {
    ...ofOrder,
    ...hashing,
    'collectionOrigin.ts':
      'it says what a `HashSet` or a `HashMap` is; which value it is does not turn on it',
    'platform.ts': 'it is JavaScript’s own functions, held against a page that changes them',
    'wholeCheckForms.ts': 'it says what a `ReadonlyMap` is, as the line above says of a `HashMap`',
    ...sha256,
    ...bounds('wireLimits.ts', 'wireTake.ts'),
  },
}
