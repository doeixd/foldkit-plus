// @vitest-environment node
/**
 * A page pays for a published package what it pays for the package's source
 * (#215). Each package is built with its own `tsdown.config.ts`, and a page
 * reading one export is bundled twice: against that build, and against the
 * source. Linked into one file, a build kept far more than the source did:
 * `sideEffects: false` drops whole files, and a linked package is one file,
 * while its `export * as` namespaces became objects whose getters keep every
 * member (#241).
 */
import { rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { buildPublished, packages, pageModules, scratchIn } from './pageBuild.js'

const made: Array<string> = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/** The bytes a page keeps from files under `dir`, importing `entry` as `pkg`. */
const keptFrom = async (
  root: string,
  page: string,
  entry: string,
  dir: string,
): Promise<number> => {
  const prefix = dir.replaceAll('\\', '/')
  return (await pageModules(root, page, [{ find: 'pkg', replacement: entry }]))
    .filter(({ id }) => id.startsWith(prefix))
    .reduce((sum, { length }) => sum + length, 0)
}

/**
 * Each package a page loads, with a page that reads a small part of it. The
 * published build writes the same code a little differently (about 30 bytes
 * a page), so it may keep 5% more than the source; linked, every one kept
 * more (the mutation spec relinks each). A page under about 600 bytes is
 * within those 30 bytes of failing, so each reads more, or is allowed them
 * (`Math.max` below): `remote-domain` exports one small Schema, whose 30 bytes
 * are a quarter of it.
 */
const cases: ReadonlyArray<readonly [name: string, page: string]> = [
  ['mixins', `import { Behaviors } from 'pkg'\nexport const used = Behaviors.Disclosure`],
  ['metadata', `import { Metadata } from 'pkg'\nexport const used = Metadata.combine`],
  ['metakit', `import { Transition } from 'pkg'\nexport const used = Transition.run`],
  ['bundle', `import { Resource } from 'pkg'\nexport const used = Resource.lazy`],
  ['media', `import { Icon } from 'pkg'\nexport const used = Icon.draw`],
  ['entity', `import { Collation } from 'pkg'\nexport const used = Collation.binary`],
  ['primitives', `import { Motion } from 'pkg'\nexport const used = Motion.reduced`],
  ['crud', `import { Sort } from 'pkg'\nexport const used = Sort`],
  ['form', `import { Input } from 'pkg'\nexport const used = Input`],
  ['guard', `import { Guards } from 'pkg'\nexport const used = Guards.attach`],
  ['ssr', `import { metaMarkup } from 'pkg'\nexport const used = metaMarkup`],
  ['remote', `import { refreshIsInFlight } from 'pkg'\nexport const used = refreshIsInFlight`],
  ['surface', `import { MessageSet } from 'pkg'\nexport const used = MessageSet`],
  ['builder', `import { editWords } from 'pkg'\nexport const used = editWords`],
  ['composition', `import { Operation } from 'pkg'\nexport const used = Operation`],
  ['data-grid', `import { GridProjection } from 'pkg'\nexport const used = GridProjection`],
  ['durable', `import { EffectFailedError } from 'pkg'\nexport const used = EffectFailedError`],
  ['mixins-builder', `import { BuilderSlots } from 'pkg'\nexport const used = BuilderSlots`],
  ['mixins-crud', `import { DetailView } from 'pkg'\nexport const used = DetailView`],
  ['mixins-data-grid', `import { GridLegend } from 'pkg'\nexport const used = GridLegend`],
  ['mixins-richtext', `import { blockStyleMenu } from 'pkg'\nexport const used = blockStyleMenu`],
  ['mixins-surface', `import { SurfaceView } from 'pkg'\nexport const used = SurfaceView`],
  ['react', `import { FoldkitComponent } from 'pkg'\nexport const used = FoldkitComponent`],
  ['remote-domain', `import { Receipt } from 'pkg'\nexport const used = Receipt`],
  ['remote-drizzle', `import { compileCall } from 'pkg'\nexport const used = compileCall`],
  ['richtext', `import { decodeDocument } from 'pkg'\nexport const used = decodeDocument`],
  ['richtext-markdown', `import { parse } from 'pkg'\nexport const used = parse`],
  ['sync', `import { indexedDb } from 'pkg'\nexport const used = indexedDb`],
]

const keepsNoMore = async (name: string, page: string) => {
  const packageDir = join(packages, name)
  const root = scratchIn(name, 'published-')
  made.push(root)
  const imported = await buildPublished(name, root)
  const source = await keptFrom(
    root,
    page,
    join(packageDir, 'src', 'index.ts'),
    join(packageDir, 'src'),
  )
  const published = await keptFrom(root, page, imported, join(root, 'dist'))
  expect(source).toBeGreaterThan(0)
  expect(published).toBeLessThanOrEqual(Math.max(source * 1.05, source + 30))
}

test.each(cases)(
  'a page keeps no more of the published %s than of its source',
  keepsNoMore,
  120_000,
)

/**
 * `foldkit-mixins-ui`'s two namespaces of one file per member (#589): a page
 * reading one recipe or one Bundle keeps that member's files, built as from
 * source. It holds only while `tsdown.config.ts` writes one output per source
 * file with relative imports external; linked, `export * as` is an object of
 * getters and either page keeps every member.
 */
test.each([
  ['Recipes.Avatar', `import { Recipes } from 'pkg'\nexport const used = Recipes.Avatar`],
  ['Bundles.TagsInput', `import { Bundles } from 'pkg'\nexport const used = Bundles.TagsInput`],
] as const)(
  'a page reading %s keeps no more of the published mixins-ui than of its source',
  (_, page) => keepsNoMore('mixins-ui', page),
  240_000,
)

test('a page reading one Bundle keeps no other Bundle and no recipe, built or source', async () => {
  const root = scratchIn('mixins-ui', 'published-')
  made.push(root)
  const page = `import { Bundles } from 'pkg'\nexport const used = Bundles.TagsInput`
  const kept = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const built = await kept(await buildPublished('mixins-ui', root))
  const source = await kept(join(packages, 'mixins-ui', 'src', 'index.ts'))
  expect(built.some(id => /\/dist\/bundles\/tagsInput\.js$/.test(id))).toBe(true)
  expect(source.some(id => /\/src\/bundles\/tagsInput\.ts$/.test(id))).toBe(true)
  expect(
    [...built, ...source].filter(id =>
      /\/(bundles\/combobox|recipes\/[a-zA-Z]+)\.(js|ts)$/.test(id),
    ),
  ).toEqual([])
}, 240_000)

/**
 * The Calendar's adapter re-exports its state and its options-level view,
 * each a file of its own (#589). A page that draws a calendar itself, through
 * `toView`, keeps neither, so not the module-level Schema over upstream's
 * Model that the state holds, nor the `configure` merge; the DatePicker's
 * adapter is held to the same. `pnpm mutate` cannot
 * edit what tsdown reads from the disk, so it was broken by hand: a
 * `console.log(Model)` at the top level of `src/calendar.ts` turned it red.
 */
test('a page drawing a calendar or a date picker through its adapter keeps no state or view of either, built or source', async () => {
  const root = scratchIn('mixins-ui', 'published-')
  made.push(root)
  const published = await buildPublished('mixins-ui', root)
  // One build serves both pages: a second would be another copy of the package on disk.
  for (const [name, leaf] of [
    ['Calendar', 'calendar/selection'],
    ['DatePicker', 'datePickerView'],
  ] as const) {
    const page = [`import { ${name} } from 'pkg'`, `export const used = ${name}.toView`].join('\n')
    const kept = async (entry: string) =>
      (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
    const built = await kept(published)
    const source = await kept(join(packages, 'mixins-ui', 'src', 'index.ts'))
    expect(built.some(id => id.endsWith(`/dist/${leaf}.js`))).toBe(true)
    expect(source.some(id => id.endsWith(`/src/${leaf}.ts`))).toBe(true)
    expect(
      [...built, ...source].filter(id =>
        /\/((calendar|datePicker)\/(state|view)|bundles\/[a-zA-Z]+|configure)\.(js|ts)$/.test(id),
      ),
    ).toEqual([])
  }
}, 240_000)

/**
 * The Combobox's `fluid` and `overlayBars` mixins, and its options-level
 * view, are files of their own re-exported by the adapter (#589). Each was a
 * module-level value in `combobox.ts`, which kept `FluidHover`, `Measure` and
 * `ScrollBars` in every page drawing a combobox. Broken by hand as the
 * Calendar's was: a `console.log(fluid)` in `src/combobox.ts` turned it red.
 */
test('a page drawing a combobox through its adapter keeps no fluid, overlayBars or view module, built or source', async () => {
  const root = scratchIn('mixins-ui', 'published-')
  made.push(root)
  const page = `import { Combobox } from 'pkg'\nexport const used = Combobox.toView`
  const kept = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const built = await kept(await buildPublished('mixins-ui', root))
  const source = await kept(join(packages, 'mixins-ui', 'src', 'index.ts'))
  expect(built.some(id => /\/dist\/combobox\/slots\.js$/.test(id))).toBe(true)
  expect(source.some(id => /\/src\/combobox\/slots\.ts$/.test(id))).toBe(true)
  expect(
    [...built, ...source].filter(id =>
      /\/(combobox\/(fluid|overlayBars|view|filters)|configure)\.(js|ts)$/.test(id),
    ),
  ).toEqual([])
}, 240_000)

/**
 * The Listbox's `fluid` and `overlayBars` mixins and its options-level view
 * are files of their own re-exported by the adapter (#589), as the Combobox's
 * are: each was a module-level value in `listbox.ts`, which kept
 * `FluidHover`, `Measure` and `ScrollBars` in every page drawing a listbox.
 * Broken by hand: a `console.log(fluid)` in `src/listbox.ts` turned it red.
 */
test('a page drawing a listbox through its adapter keeps no fluid, overlayBars or view module, built or source', async () => {
  const root = scratchIn('mixins-ui', 'published-')
  made.push(root)
  const page = `import { Listbox } from 'pkg'\nexport const used = Listbox.toView`
  const kept = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const built = await kept(await buildPublished('mixins-ui', root))
  const source = await kept(join(packages, 'mixins-ui', 'src', 'index.ts'))
  expect(built.some(id => /\/dist\/listbox\/slots\.js$/.test(id))).toBe(true)
  expect(source.some(id => /\/src\/listbox\/slots\.ts$/.test(id))).toBe(true)
  expect(
    [...built, ...source].filter(id =>
      /\/(listbox\/(fluid|overlayBars|view)|configure)\.(js|ts)$/.test(id),
    ),
  ).toEqual([])
}, 240_000)

/**
 * The size check above catches Evidence linked into the entry; this one, a
 * module of the source that keeps Evidence (an import run for its effect),
 * which both builds would keep alike. `pnpm mutate` cannot edit what tsdown
 * and this build read from the disk, so it was broken by hand: an
 * `Evidence.issuedBy` call at the top of `src/index.ts` turned it red.
 */
test('a page reading only Metadata keeps no Evidence module, built or source', async () => {
  const root = scratchIn('metadata', 'published-')
  made.push(root)
  const page = cases.find(([name]) => name === 'metadata')![1]
  const kept = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const built = await kept(await buildPublished('metadata', root))
  const source = await kept(join(packages, 'metadata', 'src', 'index.ts'))
  expect(built.some(id => id.endsWith('/dist/index.js'))).toBe(true)
  expect(source.some(id => id.endsWith('/metadata/src/index.ts'))).toBe(true)
  expect([...built, ...source].filter(id => /\/evidence\.(js|ts)$/.test(id))).toEqual([])
}, 120_000)

/**
 * Rule 3 of the unification plan's byte rules: a page carries the node
 * constructors and the operation modules it names, and nothing else of
 * metakit. So this is the list of what a page may keep, and any other module
 * fails: one renamed or added is off a page until it is named here. A page
 * that reaches entity keeps `node`, `verdict`, `path` and the evaluator and
 * judge of a partly known environment (`ops/*`; never `ops/residualize`,
 * which builds the expression left over, `ops/lawEquations`, which attests
 * custom claims, nor `ops/textChecks`, which the
 * checker and the prover read); the reading of related rows (`ops/rows`,
 * `ops/partialRows`, `ops/folds`) comes only with an `Expr.exists`, which a
 * test below holds. Of the graph, only the path matcher (`graph/match`); of
 * the domains, those a page names. `foldkit-*`'s own `metakit` adapter
 * entries are also off a page. Broken by hand: a module-level read of
 * `@doeixd/metakit/prove` in guard's `src/index.ts`, and a new module imported and
 * read at the top of metakit's `src/verdict.ts`, each turned the guard row red.
 */
// Not the lowered runtime's list (`support/loweredRuntime.ts`): these pages hold the evaluator, no lowered step.
const ON_A_PAGE: ReadonlyArray<RegExp> = [
  // `absenceShape` is what `path` asks of a Schema (is it an `Option`, of what).
  // `pathStore` is how `path` reads and writes a stored value by its segments; `flatChecks` opens a
  // Schema's check groups, which `ops/laws` reads. Both were `path` and `ops/lawsSchema` code before
  // W12 item 41 moved them to modules of their own, so a page keeps them as it kept those.
  // `nodeText` (text identity, NUL and well-formedness) was `nodeOps` code until W3 split it out;
  // the judge and the evaluator a page keeps call it. `schemaAdmits` (what a Schema admits: present,
  // finite, integer, text) was `ops/kind` code until W12 item 41 (b) moved it out of the judge's module.
  // `schemaNumericChecks` and `intCheck` are the one table of check identities `schemaAdmits` and
  // `ops/laws` now read through; before W12 item 28 they named the identities inline in those modules.
  // `pathSchema` exports `readerAst`, which `ops/partial` calls (f4f50610f, residualize R-H4/R-H5)
  // to unwrap keyed/set declaration ASTs when deciding whether a partial value is whole.
  // `pathSchemaLists` (how a declaration says it holds a keyed list or a set) was `pathSchema`
  // code until row 244 moved it out to keep each file within the size limit.
  // `passes/shapeSchema` is what a Schema bounds (a number's range and integrality): `ops/kind`,
  // `ops/judge` and `ops/laws` read it since compile-passes item C, where they read the checks
  // themselves, so a page keeps it as it kept that code in `ops/`.
  /^(node(Key|Ops|Paths|Reads|Text|Tree)?|plain|verdict|path|pathSchema|pathSchemaLists|pathStore|flatChecks|absenceShape|schemaAdmits|schemaNumericChecks|intCheck|passes\/shapeSchema)$/,
  // The evaluator reads the caller's environment once (rule 35, 137228bd3 and 545566abb): `readOnce`
  // over the one descriptor walk `copyWalk` and its marks, `loweredOption` to know an Option without
  // Effect, `effectValue` to tell any value Effect made from data that spells its key, `effectOptions` for Effect's Option prototypes, and the built-ins `platform` captured at
  // load. They are evaluator code a page that evaluates already runs; their bytes were accepted with
  // the read-once ceilings (f2140830d).
  /^(readOnce|copyWalk|arrayLayout|stateCopyMarks|stateCopyStop|loweredOption|effectValue|effectOptions|platform)$/,
  // `heldRead` is how the evaluator reads a path's declared forms (1e0399f07); `nodeOrder` is the
  // canonical order of values `nodeText` used to hold (c1dadd868), and `textOrder` the order of text
  // cut out of it as a leaf. All are evaluator code.
  // `pathRead` is the evaluator's reader of a path, `ops/eval` code until 275e5958f (#963).
  /^(heldRead|pathRead|nodeOrder|textOrder)$/,
  // `portable` (whether text holds a NUL or a lone surrogate) was `nodeText` and `nodeOps` code
  // until 94e2a29a8 (#899) made it the one leaf every reader asks; `plainOption` (the one
  // recogniser of a plain Option) was `loweredOption` and `heldRead` code until 4c8a7684e (#903);
  // `absent` (the `Absent` symbol for a key left out) was tested inline in `nodeKey` and
  // `loweredBase` until ce46bd8a2 (#887) read the one leaf. None imports Effect, and the evaluator
  // a page keeps calls them.
  /^(absent|portable|plainOption)$/,
  // `term` (whether a value is an expression or a path) was `path` and `ops/core` code until
  // ffac1de89; `made` is the private record it asks, so that decoded data is never run as a term.
  /^(term|made)$/,
  // A list operand's Schema, read by the judge, the folds and `Arr.with` (fb87ef9b1), joined over a
  // conditional's branches (`schemaJoin`); the hold-plan compiler stays off the page.
  /^(nodeListAst|schemaJoin)$/,
  // A node is made only by its constructor, of parts it asked and copied (8db2a2cb8): what each asks of
  // a part and of a literal, the walks over a node's parts, what a fold's body reads, and the names
  // and marks a node's key is read with. Every term a page makes, walks or keys runs them. How a path
  // says it is read is taken and held apart from the node (`readPlan`), and the symbols a relation's
  // rows are held under were `foldMade` code.
  /^(nodeParts|literalValue|nodeWalks|foldScope|foreignNames|fieldHold|foldMade)$/,
  /^(readPlan|readPlanTaken|keptSchemas|relationSlots)$/,
  // An implementation runs only where MetaKit made it (cccc9ac0b): evaluation and the judge ask the
  // table they are given (`optionReads`) and call through it (`implementationTable`).
  /^(implementationTable|optionReads)$/,
  // Evaluation and the partial judge read declared fields and complete fold answers
  // through readDeclared. termText normalizes their nested keys before ordering (8f8605b15).
  /^(readDeclared|termText)$/,
  // Evaluation recognizes list operands retained in storage through the same classifier as a step.
  // The judge reads key fields and projected array checks through the declaration's parser identity.
  /^(collectionOrigin|keyDeclaration|keyFields)$/,
  // What a Redacted, a class and a map declare: `ops/partial` held a copy until 26d716f03.
  /^wholeCheckForms$/,
  /^ifArm$/,
  /^listEdit$/,
  // What a value read without a Schema is: taken into the logical domain (7a438e390), an `Option`
  // known (`heldOption`) and opened at every level (12201f0b7), a keyed table known by its mark
  // (`loweredTable`). Evaluation, equality and a node's key ask them.
  // The walk was `logicalDomain` code until a page's lowered step ran the same one (`logicalWalk`), told
  // by a guide where a plain Option stands (`logicalGuide`).
  /^(logicalDomain|logicalGuide|logicalWalk|heldOption|loweredTable)$/,
  // Entity takes any MetaKit term as an operand, an application's `Expr.opaque` included, so the judge
  // runs its function over a view of the environment (`callerView`, 29d60cc95), and `Node.Opaque`
  // hands a function copies (`handedOver`, 9ebe60477); both rebuild a built-in or a class instance by
  // the other two. A page that passes no such term carries the four unrun (#960).
  /^(callerView|handedOver|rebuiltAround|stateCopyBuiltins)$/,
  /^ops\/(?!(residualize|lawEquations|textChecks)$)[^/]+$/,
  /^graph\/match$/,
  /^domain\/[^/]+$/,
]
type PageModule = Awaited<ReturnType<typeof pageModules>>[number]

// nodeText and equalityBy traverse the same declared keys. Only a term
// evaluator constructs the detached symbol-field snapshot.
const nodeEquality = [
  'equalityBy',
  'sameByEffect',
  'isComparedRecord',
  'comparisonKeys',
  'screenRecord',
]

// Form and maintained Remote judge Entity terms. A field now builds a describedPath, which
// supplies the readers of its Schema (row 307, step 3 F). Every export below also reaches
// a page judging Expr.eq on a single string field. Pin the exports, so another use of the
// same module (e.g. building accessors through pathReadOf.schemaOf) still fails.
const entityReaders = new Map<string, ReadonlyArray<string>>([
  ['valueEquality', [...nodeEquality, 'ComparedRecord']],
  ['memoized', ['memoized']],
  ['absence', ['absenceOf']],
  ['absenceWrite', ['absentWriteOf', 'writtenForm']],
  ['checkIdentity', ['annotation', 'identityOf', 'namedByEffect', 'sameDomain', 'sameNamed']],
  ['classFields', ['classFields']],
  ['copyMarks', ['bitMarks', 'enclosing', 'lazyMarks']],
  ['declaresNothing', ['declaresNothing']],
  ['decodedBy', ['decodeOf', 'decodedBy']],
  // Form and maintained aggregates read whole lists through placeGuide and placeReading.
  ['directHeld', ['directHeld', 'readsEveryRow', 'rememberList']],
  ['enterPlace', ['elementBy', 'enterAtEnd']],
  ['heldAlike', ['partsMoveAsHeld']],
  ['heldKind', ['heldKindOf', 'representationId']],
  ['heldPlace', ['heldPlace']],
  ['heldText', ['HOLDERS', 'withTextRead']],
  [
    'indexSignatures',
    ['indexKeys', 'isPlainStringIndex', 'settledAt', 'signaturesOf', 'signaturesForCopy'],
  ],
  ['keySelection', ['keyedDeclarations']],
  // Judgment now keeps a compound list read when selecting a tuple position
  // could change its answer. It shares positionalList with maintained aggregates.
  ['listElement', ['elementAstOfList', 'itemPlace', 'positionOf', 'positionalList']],
  ['listItems', ['sameItems']],
  ['logicalSchema', ['conversionOf']],
  ['loweredBase', ['UNDECLARED_SET', 'isPlain', 'isSetObject', 'same', 'tableRows']],
  ['loweredRefusal', ['Refusal']],
  ['loweredRules', ['holds', 'inherited', 'isDataField']],
  ['loweredSets', ['sets']],
  ['madeBy', ['madeBy', 'noteMade']],
  ['mayHold', ['mayHold', 'takenForms']],
  ['memberName', ['memberName']],
  ['openedFor', ['openedFor', 'storedOf']],
  ['optionAmbiguity', ['optionAmbiguity', 'requiresOutsideOption']],
  ['ownFields', ['heldOfRows', 'isPlain', 'ownField', 'storedName', 'without']],
  ['pathReadOf', ['describedPath']],
  ['placeChoice', ['NO_ALTERNATIVE', 'chooserOf', 'onlyDeclared']],
  ['placeEntails', ['entails']],
  ['placeGuide', ['movesAsHeld', 'openedGuideOf', 'readGuideOf']],
  ['placeIntersection', ['intersectDeclarations']],
  [
    'placeParts',
    [
      'fieldPlace',
      'fieldsOf',
      'inOption',
      'leavesOut',
      'mayBeObject',
      'partsOf',
      'placeOfFields',
      'tagOf',
    ],
  ],
  ['placeReaders', ['withPlaceReaders']],
  // Both partial fold readers distinguish stored rows from converted set members.
  ['placeReading', ['enter', 'isReading', 'storedRows']],
  ['placeSeen', ['seenBy']],
  ['readText', ['choosesMember', 'readTextOf', 'storedTextOf']],
  ['readWhole', ['elementGuide', 'elementOf', 'read', 'readAtEnd', 'readElement', 'unsupported']],
  ['recordFields', ['fieldList', 'literalFields']],
  ['sameData', ['sameData']],
  ['schemaAt', ['structAstOf']],
  ['schemaInside', ['walkSchema']],
  ['schemaUnion', ['flatUnion', 'hasPassed', 'holdsNothing', 'unwrapSuspend']],
  ['setElement', ['setElementOf']],
  ['stateCopy', ['copyOf']],
  ['stateCopyClass', ['classCopy']],
  ['stateCopyDecimal', ['dateTimeAt', 'dateTimeId', 'decimalAt', 'decimalId']],
  ['stateCopyFields', ['dataAt', 'fieldsAt', 'sameKeys', 'unownedAt']],
  ['stateCopyForms', ['copyUnder', 'elementAt', 'noneOf', 'noneProto', 'someOf', 'someProto']],
  ['stateCopyNodes', ['NONE', 'declarationsOf', 'flat', 'kindCopiers', 'rootOf', 'structsOf']],
  ['storedPath', ['Segment']],
  ['tableRowsCopy', ['copyTableRows', 'key', 'rowsCopy']],
  ['termValue', ['givenTo', 'isUnopened', 'itemsMade', 'madeOf', 'openedWhole']],
  ['typeAdmits', ['admitsType', 'takes', 'typeAdmits']],
  ['unheld', ['fitsLiteral', 'mappedOption', 'unheld']],
  // Row 327. These readers project supplied fields only when a tag has not
  // selected a member. Both operations run inside the shared place reader.
  ['unionProjection', ['supplemental']],
  ['unopposed', ['unopposed']],
  ['variantTags', ['literalTagOf', 'tagsOfStructs']],
  ['storedOrder', ['precedes']],
  ['wholeCheckPath', ['keyOfRow', 'positionAst', 'unwrap']],
  ['wholeWalk', ['WholeFailure', 'invalid', 'passed', 'takesHeld', 'walkBy']],
])

// Guard shares these node operations with the evaluators, without the Schema readers.
const nodeHelpers = new Map<string, ReadonlyArray<string>>([
  // Step 3 H moved the expression constructor out of ops/core so rewrites can use it too.
  // The page still needs it to lift operands, without the separate literal prototype.
  ['termPrototype', ['RecordSchemasKey', 'wrap']],
  ['valueEquality', nodeEquality],
  ['objectNumber', ['identityOf']],
  ['unheld', ['mappedOption']],
])

const metakitKeptOffAPage = (
  { id, renderedExports }: PageModule,
  evaluator: 'field' | 'aggregate' | 'guard' | false,
) => {
  const file = /\/metakit\/(?:src|dist)\/(.+)\.(?:js|ts)$/.exec(id)?.[1]
  if (file === undefined) return /\/metakit\.(js|ts)$/.test(id)
  if (file === 'termPrototype' && !evaluator) return true
  const readsEntity = evaluator === 'field' || evaluator === 'aggregate'
  const allowed = (readsEntity ? entityReaders.get(file) : undefined) ?? nodeHelpers.get(file)
  if (allowed !== undefined)
    return renderedExports.length === 0 || renderedExports.some(key => !allowed.includes(key))
  return !ON_A_PAGE.some(pattern => pattern.test(file))
}

/**
 * Form, Guard, Sync, Agent and the form view read metakit through a subpath of their own
 * (`foldkit-form/metakit`, `foldkit-guard/check`, `foldkit-sync/metakit`,
 * `foldkit-agent/metakit`, `foldkit-mixins-form/declared`), so
 * a page using the main entry keeps none of it beyond the `Verdict` entity
 * answers with, built or source. Broken by
 * hand: a module-level `console.log(fieldSpecs)` in form's `src/form.ts`
 * turned it red (a bare re-export of `Declared` there does not: the page drops
 * it unread), as did putting `check` back on `Guards` or an `Expr.eval` back
 * in sync's `make.ts`.
 */
test.each([
  ['form', `import { Form } from 'pkg'\nexport const used = Form.make`, 'form.js'],
  ['guard', `import { Guards } from 'pkg'\nexport const used = Guards.attach`, 'attach.js'],
  ['sync', `import { Sync } from 'pkg'\nexport const used = Sync.forApplication`, 'make.js'],
  ['agent', `import { Agent } from 'pkg'\nexport const used = Agent.forApplication`, 'index.mjs'],
  [
    'mixins-form',
    `import { FormView } from 'pkg'\nexport const used = FormView.define`,
    'index.mjs',
  ],
] as const)(
  'a page reading the main entry of foldkit-%s keeps no metakit module the plan keeps off a page, built or source',
  async (name, page, index) => {
    const root = scratchIn(name, 'published-')
    made.push(root)
    const kept = async (entry: string) =>
      pageModules(root, page, [{ find: 'pkg', replacement: entry }])
    const built = await kept(await buildPublished(name, root))
    const source = await kept(join(packages, name, 'src', 'index.ts'))
    expect(built.some(({ id }) => id.endsWith(`/dist/${index}`))).toBe(true)
    // `foldkit-agent`'s index only re-exports its namespace, so a page keeps its modules, not the index.
    expect(source.some(({ id }) => id.includes(`/${name}/src/`))).toBe(true)
    expect(
      [...built, ...source].filter(module =>
        metakitKeptOffAPage(module, name === 'guard' ? 'guard' : name === 'form' && 'field'),
      ),
    ).toEqual([])
  },
  120_000,
)

/**
 * The date and amount renderers and the declared attrs live in
 * `foldkit-mixins-form/declared`: a page that draws a form with the main entry
 * keeps none of that module, built or source.
 */
test('a page drawing a form keeps none of foldkit-mixins-form/declared, built or source', async () => {
  const root = scratchIn('mixins-form', 'published-')
  made.push(root)
  const page = `import { FormView } from 'pkg'\nexport const used = FormView.define`
  const kept = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const built = await kept(await buildPublished('mixins-form', root))
  const source = await kept(join(packages, 'mixins-form', 'src', 'index.ts'))
  expect(built.some(id => /\/dist\/index\.m?js$/.test(id))).toBe(true)
  expect(source.some(id => id.endsWith('/mixins-form/src/index.ts'))).toBe(true)
  expect([...built, ...source].filter(id => /\/declared\.(m?js|ts)$/.test(id))).toEqual([])
}, 240_000)

/**
 * An Entity's write is read as a metakit transition through
 * `foldkit-entity/transition`: a page that declares writes and binds them
 * with the main entry keeps none of `writeTransition`, built or source.
 */
test('a page reaching the main entry of foldkit-entity keeps no writeTransition module, built or source', async () => {
  const root = scratchIn('entity', 'published-')
  made.push(root)
  const page = `import { Write } from 'pkg'\nexport const used = Write.update`
  const kept = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const built = await kept(await buildPublished('entity', root))
  const source = await kept(join(packages, 'entity', 'src', 'index.ts'))
  expect(built.some(id => /\/dist\/write\.js$/.test(id))).toBe(true)
  expect(source.some(id => id.endsWith('/entity/src/write.ts'))).toBe(true)
  expect([...built, ...source].filter(id => /\/writeTransition\.(m?js|ts)$/.test(id))).toEqual([])
}, 240_000)

/**
 * `Expr` is a namespace and the reading of a `Rows` node arrives with its
 * constructor: a page that judges an `eq` keeps no related-rows constructor
 * (`expr/relation`) and none of metakit's folds (`ops/rows`, `ops/partialRows`,
 * `ops/folds`); a page that builds an `Expr.exists` keeps them all.
 */
test.each([
  ['judges an eq', 'Expr.eq(Item.fields.name, "a")', false],
  ['builds an exists', 'Expr.exists(Item.relations.parent)', true],
] as const)(
  'a page that %s keeps the reading of related rows only with its constructor, built or source',
  async (_, built_, keeps) => {
    const root = scratchIn('entity', 'published-')
    made.push(root)
    const page = [
      `import { Schema } from 'effect'`,
      `import { Entity, Expr, Relation, truthOver } from 'pkg'`,
      `const Plain = Entity.define('Item', Schema.Struct({ id: Schema.String, name: Schema.String }))`,
      `const { Item } = Entity.relate({ Item: Plain }, { Item: { parent: Relation.one(Plain) } })`,
      `export const used = () => truthOver(${built_}, {})`,
    ].join('\n')
    const kept = async (entry: string) =>
      (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
    const ids = [
      ...(await kept(await buildPublished('entity', root))),
      ...(await kept(join(packages, 'entity', 'src', 'index.ts'))),
    ]
    const reading = ids.filter(id =>
      /\/(entity\/(src|dist)\/expr\/relation|metakit\/(src|dist)\/ops\/(rows|partialRows|folds))\.(m?js|ts)$/.test(
        id,
      ),
    )
    expect(reading.length > 0).toBe(keeps)
  },
  240_000,
)

/**
 * `Laws.check` runs metakit's checker, so it is `foldkit-entity/laws`: a
 * page reaching the main entry keeps neither the check nor its witness
 * search, built or source.
 */
test('a page reaching the main entry of foldkit-entity keeps no laws or pairCheck module, built or source', async () => {
  const root = scratchIn('entity', 'published-')
  made.push(root)
  const page = `import { Write } from 'pkg'\nexport const used = Write.update`
  const kept = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const built = await kept(await buildPublished('entity', root))
  const source = await kept(join(packages, 'entity', 'src', 'index.ts'))
  expect(built.some(id => /\/dist\/write\.js$/.test(id))).toBe(true)
  expect(source.some(id => id.endsWith('/entity/src/write.ts'))).toBe(true)
  expect(
    [...built, ...source].filter(id =>
      /\/entity\/(src|dist)\/(laws|pairCheck)\.(m?js|ts)$/.test(id),
    ),
  ).toEqual([])
}, 240_000)

/**
 * Declared writes are read through `foldkit-surface/writes`, so a page with a
 * Surface and no declared writes keeps no metakit and no lazy slot; and the
 * development check is a file of its own, which a page that reaches it only
 * in a branch the build folds away drops, built or source. The last page
 * reaches the check outright and keeps it, so the one before can fail.
 */
test('a page keeps no metakit for a Surface without declared writes, and no write check outside development', async () => {
  const root = scratchIn('surface', 'published-')
  made.push(root)
  const index = await buildPublished('surface', root)
  const entries = {
    index: [index, join(packages, 'surface', 'src', 'index.ts')],
    writes: [join(dirname(index), 'writes.js'), join(packages, 'surface', 'src', 'writes.ts')],
  } as const
  // One build at a time: each writes the page it bundles into `root`.
  const kept = async (entry: keyof typeof entries, page: string) => {
    const [built, source] = entries[entry]
    const ids = async (file: string) =>
      (await pageModules(root, page, [{ find: 'pkg', replacement: file }])).map(({ id }) => id)
    return [await ids(built), await ids(source)]
  }
  const holds = (ids: ReadonlyArray<string>, file: RegExp) => ids.some(id => file.test(id))
  const metakit = /\/metakit\/(src|dist)\//
  const writes = /\/writesCore\.(js|ts)$/
  const check = /\/writesCheck\.(js|ts)$/

  for (const ids of await kept(
    'index',
    `import { Surface } from 'pkg'\nexport const used = Surface.rootView`,
  )) {
    expect(holds(ids, /\/(dist\/core\.js|src\/core\.ts)$/)).toBe(true)
    expect(ids.filter(id => metakit.test(id) || writes.test(id) || check.test(id))).toEqual([])
  }
  for (const ids of await kept(
    'writes',
    // What a production build makes of `import.meta.env.DEV ? … : …`; this build runs as a test's.
    `import { Writes, WritesCheck } from 'pkg'\nexport const used = false ? WritesCheck.verify : Writes.of`,
  )) {
    expect(holds(ids, writes)).toBe(true)
    expect(ids.filter(id => check.test(id))).toEqual([])
  }
  for (const ids of await kept(
    'writes',
    `import { WritesCheck } from 'pkg'\nexport const used = WritesCheck.verify`,
  )) {
    expect(holds(ids, check)).toBe(true)
  }
}, 240_000)

/**
 * Remote keeps its maintained values behind a separate entry. Both entries
 * keep the page's metakit module budget, including when a page keeps a list
 * without supplying an aggregate from `@doeixd/metakit/aggregates`.
 */
test.each([
  ['index', `import { Remote } from 'pkg'\nexport const used = Remote.make`, 'remote'],
  [
    'maintained/index',
    `import { Maintained } from 'pkg'\nexport const used = Maintained.value`,
    'maintained/definition',
  ],
] as const)(
  'a page reading foldkit-remote/%s keeps no metakit module the plan keeps off a page, built or source',
  async (file, page, kept) => {
    const root = scratchIn('remote', 'published-')
    made.push(root)
    const modules = async (entry: string) =>
      pageModules(root, page, [{ find: 'pkg', replacement: entry }])
    const index = await buildPublished('remote', root)
    const built = await modules(join(dirname(index), `${file}.js`))
    const source = await modules(join(packages, 'remote', 'src', `${file}.ts`))
    expect(built.some(({ id }) => id.endsWith(`/dist/${kept}.js`))).toBe(true)
    expect(source.some(({ id }) => id.endsWith(`/remote/src/${kept}.ts`))).toBe(true)
    const maintained = /\/(dist|remote\/src)\/maintained\//
    // The maintained entry folds an aggregate through its readers (`Rows.evaluate`, the deltas),
    // which are a module of their own since a value no longer carries its runner (W12 item 41 b).
    // The row evaluator reads each patch through the same field plan as a child transition.
    const aggregateReaders =
      /\/metakit\/(src|dist)\/(aggregatesRun|machineEachRow|readRowField)\.(js|ts)$/
    const forbidden = (module: PageModule) =>
      (metakitKeptOffAPage(module, file === 'maintained/index' && 'aggregate') &&
        !(file !== 'index' && aggregateReaders.test(module.id))) ||
      (file === 'index' && maintained.test(module.id))
    expect([...built, ...source].filter(forbidden)).toEqual([])
  },
  120_000,
)

/**
 * A page that keeps a Remote Model or a snapshot asks metakit whether Effect
 * made a value (`isEffectOption`, `isEffectRedacted`), which is
 * `effectValue` and the `platform` it reads values by. Nothing else of metakit
 * comes along until a page reads an Entity's rules or a maintained value.
 */
test.each([
  ['index', `import { Remote } from 'pkg'\nexport const used = Remote.make`],
  [
    'persistence',
    `import { RemotePersistence } from 'pkg'\nexport const used = RemotePersistence.dehydrate`,
  ],
] as const)(
  'a page reading foldkit-remote/%s keeps two modules of metakit and no other, built or source',
  async (file, page) => {
    const root = scratchIn('remote', 'published-')
    made.push(root)
    const index = await buildPublished('remote', root)
    for (const entry of [
      join(dirname(index), `${file}.js`),
      join(packages, 'remote', 'src', `${file}.ts`),
    ]) {
      const modules = await pageModules(root, page, [{ find: 'pkg', replacement: entry }])
      const metakit = modules.filter(({ id }) => /\/metakit\/(src|dist)\//.test(id))
      expect(
        metakit.map(({ id }) => id.slice(id.lastIndexOf('/') + 1).replace(/\.(js|ts)$/, '')).sort(),
      ).toEqual(['effectValue', 'platform'])
    }
  },
  120_000,
)

test('a page reading only Expr.eval and Num.lte from metakit keeps no sql, prove, conformance, z3, or zone modules', async () => {
  const root = scratchIn('metakit', 'published-')
  made.push(root)
  const page = `import { Expr, Num, Path } from 'pkg'\nexport const used = (row: { balance: number }) => Expr.eval(Num.lte(Path.field('balance'), 100), row)`
  const kept = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const built = await kept(await buildPublished('metakit', root))
  const source = await kept(join(packages, 'metakit', 'src', 'index.ts'))
  expect(built.some(id => /\/dist\/ops\/ord\.js$/.test(id))).toBe(true)
  expect(source.some(id => /\/src\/ops\/ord\.ts$/.test(id))).toBe(true)
  const forbidden =
    /\/(sql|sqlLowering|drizzle|prove|conformance|domain|aggregates|aggregatesSql|machine|inspect|graph|policy|store|temporal|abstract\/(zone|interval|check)|ops\/(num|null|eq|str|arr))\.(js|ts)$|z3-solver|drizzle-orm/
  expect([...built, ...source].filter(id => forbidden.test(id))).toEqual([])
}, 120_000)

test('metakit keeps the checker off the root and temporal evidence off a commutes-only import', async () => {
  const root = scratchIn('metakit', 'published-')
  made.push(root)
  const index = await buildPublished('metakit', root)
  const source = join(packages, 'metakit', 'src')
  const kept = async (entry: string, imported: string) =>
    (
      await pageModules(
        root,
        `import { ${imported} } from 'pkg'\nexport const used = ${imported}`,
        [{ find: 'pkg', replacement: entry }],
      )
    )
      .filter(({ length }) => length > 0)
      .map(({ id }) => id)

  for (const entry of [index, join(source, 'index.ts')]) {
    const modules = await kept(entry, 'Transition')
    expect(modules.some(id => /\/transition\.(js|ts)$/.test(id))).toBe(true)
    expect(modules.filter(id => /\/abstract(?:\/|\.(js|ts)$)/.test(id))).toEqual([])
  }
  for (const entry of [join(dirname(index), 'pairs.js'), join(source, 'pairs.ts')]) {
    const modules = await kept(entry, 'commutes')
    expect(modules.some(id => /\/transitionCommutes\.(js|ts)$/.test(id))).toBe(true)
    expect(modules.filter(id => /\/temporal\.(js|ts)$/.test(id))).toEqual([])
  }
}, 120_000)

/**
 * The subpaths of metakit a page may import carry no SQL lowering, no Drizzle
 * and no solver, built or source. Broken by hand: `import './sqlLowering.js'`
 * with a module-level read of `sqlOps` in `src/aggregates.ts` turned the
 * `aggregates` row red.
 */
test.each([
  [
    'domain',
    'domain',
    `import { Money } from 'pkg'\nexport const used = Money.add`,
    'domain/money',
  ],
  ['machine', 'machine', `import { make } from 'pkg'\nexport const used = make`, 'machineMake'],
  [
    'inspect',
    'inspect',
    `import { fieldSpecs } from 'pkg'\nexport const used = fieldSpecs`,
    'inspect',
  ],
  [
    'aggregates',
    'aggregates',
    `import { evaluate, sum } from 'pkg'\nexport const used = [sum, evaluate]`,
    'aggregatesRun',
  ],
  [
    'graph/match',
    'graph/match',
    `import { affectedTags } from 'pkg'\nexport const used = affectedTags`,
    'graph/match',
  ],
])(
  'a page reading metakit/%s keeps no SQL lowering, Drizzle or solver module',
  async (_, file, page, kept) => {
    const root = scratchIn('metakit', 'published-')
    made.push(root)
    const modules = async (entry: string) =>
      (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
    const index = await buildPublished('metakit', root)
    const built = await modules(join(dirname(index), `${file}.js`))
    const source = await modules(join(packages, 'metakit', 'src', `${file}.ts`))
    expect(built.some(id => id.endsWith(`/dist/${kept}.js`))).toBe(true)
    expect(source.some(id => id.endsWith(`/src/${kept}.ts`))).toBe(true)
    const server =
      /\/(sql|sqlLowering|aggregatesSql|drizzle|prove|graph|conformance)\.(js|ts)$|z3-solver|drizzle-orm/
    expect([...built, ...source].filter(id => server.test(id))).toEqual([])
  },
  120_000,
)

/**
 * A page that runs transitions through a machine and reads their footprints
 * keeps no partial evaluation: `can`, `intent` and `affordances` are a
 * module of their own, and the reads walker is `ops/reads`. The second page
 * asks `Machine.intent` and keeps it, so the first can fail.
 */
test('a page running transitions keeps no judge unless it asks what a partial state allows, and never ops/residualize', async () => {
  const root = scratchIn('metakit', 'published-')
  made.push(root)
  const index = await buildPublished('metakit', root)
  const page = (asked: string) =>
    [
      `import { Schema } from 'effect'`,
      `import { Bool, Transition } from 'pkg'`,
      `import * as Machine from 'pkg/machine'`,
      `const State = Schema.Struct({ n: Schema.Int, todos: Schema.Array(Schema.Struct({ id: Schema.String, done: Schema.Boolean })) })`,
      `const Added = Transition.make({ state: State, input: Schema.Struct({ id: Schema.String }), apply: ({ state, input }) => [Transition.add(state.n, 1), Transition.patch(state.todos, input.id, todo => ({ done: Bool.not(todo.done) }))], emits: ({ input }) => [Transition.emit('Added', { id: input.id })] })`,
      `const machine = Machine.make({ state: State, transitions: { Added } })`,
      `export const used = [Machine.update, machine, Transition.footprint(Added)${asked}]`,
    ].join('\n')
  const kept = async (source: string, entries: readonly [string, string]) =>
    (
      await pageModules(root, source, [
        { find: 'pkg/machine', replacement: entries[1] },
        { find: 'pkg', replacement: entries[0] },
      ])
    )
      .filter(({ length }) => length > 0)
      .map(({ id }) => id)
  const built = [index, join(dirname(index), 'machine.js')] as const
  const source = [
    join(packages, 'metakit', 'src', 'index.ts'),
    join(packages, 'metakit', 'src', 'machine.ts'),
  ] as const
  const residualize = /\/ops\/residualize\.(js|ts)$/
  for (const entries of [built, source]) {
    const running = await kept(page(''), entries)
    expect(running.some(id => /\/transitionMake\.(js|ts)$/.test(id))).toBe(true)
    expect(running.some(id => /\/machineRun\.(js|ts)$/.test(id))).toBe(true)
    expect(
      running.filter(id => residualize.test(id) || /\/(can|ops\/judge)\.(js|ts)$/.test(id)),
    ).toEqual([])
    // Asking judges with the lean judge (`ops/judge`, since 103e5f790), which builds no residual.
    const asking = await kept(page(', Machine.intent'), entries)
    expect(asking.some(id => /\/ops\/judge\.(js|ts)$/.test(id))).toBe(true)
    expect(asking.filter(id => residualize.test(id))).toEqual([])
  }
}, 240_000)

/**
 * `num.mulScaled` is one module (`ops/mulScaled`): a page that names no decimal
 * multiplication keeps none of it, from the main entry or from `@doeixd/metakit/domain`,
 * which holds `Decimal.mul` and `Money.mul` beside `Money.add`. The pages that
 * name it keep it, so the others can fail. Broken by hand: a call of
 * `isShift` from `./mulScaled.js` inside the evaluator of `num.add` turned
 * the first three rows red.
 */
test.each([
  [
    'Num.add from the main entry',
    'index',
    `import { Num } from 'pkg'\nexport const used = Num.add`,
    false,
  ],
  [
    'Money.add from metakit/domain',
    'domain',
    `import { Money } from 'pkg'\nexport const used = Money.add`,
    false,
  ],
  [
    'Decimal.add from metakit/domain',
    'domain',
    `import { Decimal } from 'pkg'\nexport const used = Decimal.add`,
    false,
  ],
  [
    'Num.mulScaled from the main entry',
    'index',
    `import { Num } from 'pkg'\nexport const used = Num.mulScaled`,
    true,
  ],
  [
    'Money.mul from metakit/domain',
    'domain',
    `import { Money } from 'pkg'\nexport const used = Money.mul`,
    true,
  ],
  [
    'Decimal.mul from metakit/domain',
    'domain',
    `import { Decimal } from 'pkg'\nexport const used = Decimal.mul`,
    true,
  ],
])(
  'a page naming %s keeps the decimal product only if it names one',
  async (_, file, page, keeps) => {
    const root = scratchIn('metakit', 'published-')
    made.push(root)
    const index = await buildPublished('metakit', root)
    const modules = async (entry: string) =>
      (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
    const built = await modules(
      index.endsWith(`${file}.js`) ? index : join(dirname(index), `${file}.js`),
    )
    const source = await modules(
      join(packages, 'metakit', 'src', file === 'index' ? 'index.ts' : `${file}.ts`),
    )
    const product = (ids: ReadonlyArray<string>) =>
      ids.filter(id => /\/ops\/mulScaled\.(js|ts)$/.test(id))
    expect(product(built).length > 0).toBe(keeps)
    expect(product(source).length > 0).toBe(keeps)
  },
  120_000,
)

/**
 * `foldkit-remote-server` checks a writer's store on every server, so
 * `@doeixd/metakit/store` is that one module: no expression, transition or walk code.
 * Broken by hand: a read of `rulesOf` from `./expr.js` inside `mount` turned
 * it red, built and source.
 */
test('a server reading metakit/store keeps no other metakit module, built or source', async () => {
  const root = scratchIn('metakit', 'published-')
  made.push(root)
  const page = `import { mount } from 'pkg'\nexport const used = mount`
  const modules = async (entry: string) =>
    (await pageModules(root, page, [{ find: 'pkg', replacement: entry }])).map(({ id }) => id)
  const index = await buildPublished('metakit', root)
  const built = await modules(join(dirname(index), 'store.js'))
  const source = await modules(join(packages, 'metakit', 'src', 'store.ts'))
  const metakit = (ids: ReadonlyArray<string>) =>
    ids.filter(id => /\/(src|dist)\//.test(id) && !id.includes('node_modules'))
  expect(metakit(built).map(id => id.slice(id.lastIndexOf('/') + 1))).toEqual(['store.js'])
  expect(metakit(source).map(id => id.slice(id.lastIndexOf('/') + 1))).toEqual(['store.ts'])
}, 120_000)

test('a page residualizing a node keeps the rewrite rules without the claim equations', async () => {
  const root = scratchIn('metakit', 'published-')
  made.push(root)
  const index = await buildPublished('metakit', root)
  const page = `export { residualizeNode } from 'pkg'`
  const kept = (
    await pageModules(root, page, [{ find: 'pkg', replacement: join(dirname(index), 'build.js') }])
  ).map(({ id }) => id)
  expect(kept).toContainEqual(expect.stringMatching(/\/dist\/ops\/laws\.js$/))
  expect(kept).not.toContainEqual(expect.stringMatching(/\/dist\/ops\/lawEquations\.js$/))
}, 120_000)
