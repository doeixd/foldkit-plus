import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readFlags, takeArguments } from './flags.mjs'
import ts from 'typescript-6'

const { check = false } = takeArguments('metakit-inventory', args =>
  readFlags(args, { check: 'switch' }, { most: 0 }),
).flags

const packageDir = new URL('../packages/metakit/', import.meta.url)
const output = new URL('docs/inventory.generated.md', packageDir)
const { name, exports } = JSON.parse(readFileSync(new URL('package.json', packageDir), 'utf8'))
const entries = Object.keys(exports)
  .sort()
  .map(subpath => {
    const source = exports[subpath]['foldkit-plus:source']
    if (typeof source !== 'string') throw new Error(`${subpath} needs a foldkit-plus:source export`)
    return { specifier: name + subpath.slice(1), file: fileURLToPath(new URL(source, packageDir)) }
  })

const config = ts.getParsedCommandLineOfConfigFile(
  fileURLToPath(new URL('tsconfig.json', packageDir)),
  { noEmit: true },
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: diagnostic => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    },
  },
)
if (config.errors.length > 0) throw new Error(ts.formatDiagnostics(config.errors, ts.sys))

/**
 * What each entry, and each export of the two kernel entries, is in the
 * calculus of `docs/semantics.md` §4. Written by hand, since a class is a
 * judgement and not a declaration's kind; the check fails on a name without
 * one and on one that names nothing, so no row is blank.
 */
const formation = 'formation rule'
const derived = 'derived abstraction'
const contract = 'domain contract'
const boundary = 'boundary'
const kernel = ['@doeixd/metakit', '@doeixd/metakit/build']
const entryClasses = {
  '@doeixd/metakit': [formation, 'the node kinds, their constructors and the transition'],
  '@doeixd/metakit/abstract': [boundary, 'a reader: the interval and zone checker'],
  '@doeixd/metakit/aggregates': [derived, 'folds paired with the laws that maintain them'],
  '@doeixd/metakit/aggregates/sql': [boundary, 'a reader: SQL for aggregates'],
  '@doeixd/metakit/artifact': [boundary, 'the wire: the portable codec'],
  '@doeixd/metakit/build': [
    formation,
    'the unchecked call, the fold node and the reference readers',
  ],
  '@doeixd/metakit/conformance': [boundary, 'readers compared with the reference'],
  '@doeixd/metakit/change': [
    derived,
    'change plans: what a step does to a derived value, decided before either runs',
  ],
  '@doeixd/metakit/domain': [derived, 'domain Schemas and their operators, built from the kernel'],
  '@doeixd/metakit/fn': [derived, 'functions: terms with parameters, substituted where called'],
  '@doeixd/metakit/graph': [derived, 'the dependency graph of reads and writes'],
  '@doeixd/metakit/graph/match': [derived, 'path overlap over reads and writes'],
  '@doeixd/metakit/graph/prune': [derived, 'partial evaluation of static bindings'],
  '@doeixd/metakit/graph/readiness': [boundary, 'a reader: whether a residual query lowers'],
  '@doeixd/metakit/history': [
    boundary,
    'typed portable histories: author, record, replay and verify runs',
  ],
  '@doeixd/metakit/inspect': [boundary, 'summaries of Schemas and functions for people'],
  '@doeixd/metakit/interpreter': [boundary, 'a reader: the prepared interpreter service'],
  '@doeixd/metakit/journal': [
    boundary,
    'segmented streams of recorded histories with checkpoints, retention, verification, codec, and evaluator-free replay',
  ],
  '@doeixd/metakit/journal/visible': [
    boundary,
    'optimistic visible model over an authoritative journal snapshot with incremental Kept views',
  ],
  '@doeixd/metakit/keyed': [derived, 'a keyed list held as a table, read as its rows'],
  '@doeixd/metakit/kept': [
    derived,
    'kept collections and folds maintained incrementally by row deltas',
  ],
  '@doeixd/metakit/key': [
    derived,
    "a key's equality, order, hash and encoding, read off its Schema",
  ],
  '@doeixd/metakit/address': [boundary, 'the wire: an instance named by its root and keys'],
  '@doeixd/metakit/language': [derived, 'vocabularies of operations, composed and restricted'],
  '@doeixd/metakit/language/sql': [boundary, 'a reader: SQL for a language'],
  '@doeixd/metakit/loadables': [boundary, 'the definitions this build wrote, by hash'],
  '@doeixd/metakit/machine': [contract, 'machine'],
  '@doeixd/metakit/migration': [
    contract,
    'declarative schema and machine migrations with reference evaluation',
  ],
  '@doeixd/metakit/operation': [derived, 'custom and derived operations on the kernel descriptor'],
  '@doeixd/metakit/operation/sql': [boundary, 'a reader: SQL for custom operations'],
  '@doeixd/metakit/pairs': [boundary, 'a reader: whether two transitions commute'],
  '@doeixd/metakit/policy': [contract, 'policy'],
  '@doeixd/metakit/prove': [boundary, 'a reader: the solver'],
  '@doeixd/metakit/relation': [derived, 'folds over related rows'],
  '@doeixd/metakit/sql': [boundary, 'a reader: SQL checks and filters'],
  '@doeixd/metakit/sql/writer': [
    boundary,
    'SQL written with a query library: its tables, columns and values',
  ],
  '@doeixd/metakit/sql/stored': [boundary, 'a reader: SQL kept under its definition hash'],
  '@doeixd/metakit/store': [contract, 'store: the guarantees a writer keeps'],
  '@doeixd/metakit/store/check': [boundary, 'probes of a store adapter'],
  '@doeixd/metakit/syntax': [derived, 'authoring helpers over languages'],
  '@doeixd/metakit/kit': [
    derived,
    'value-side kit for writing typed languages: refs, carriers, staged builders, dual and utility types',
  ],
  '@doeixd/metakit/temporal': [contract, 'transition: steps walked in several orders'],
  '@doeixd/metakit/tooling': [boundary, 'the semantic index of definitions'],
  '@doeixd/metakit/tooling/verify': [
    boundary,
    'bounded-timeout verification runner and semantic diff direction over the index',
  ],
  '@doeixd/metakit/node': [formation, 'the node kinds and their keys'],
  '@doeixd/metakit/vite': [boundary, 'the build step that writes definitions for a page'],
  '@doeixd/metakit/vitest': [
    boundary,
    'test-only Vitest matchers that print a result and assert its own verdict',
  ],
  '@doeixd/metakit/compile': [boundary, 'a reader: a definition lowered to plain code'],
  '@doeixd/metakit/compile/stored': [
    boundary,
    'a reader: a lowered ES module kept in an EvidenceStore by executable hash and target identity',
  ],
  '@doeixd/metakit/pass': [boundary, 'lowering as a pipeline of typed passes'],
  '@doeixd/metakit/pass/laws': [boundary, 'a reader: the laws that hold a pass to the reference'],
  '@doeixd/metakit/lowered': [boundary, 'what a lowered step calls on a page'],
  '@doeixd/metakit/lowered/structured': [
    boundary,
    'what a lowered step calls for a structured keyed list',
  ],
  '@doeixd/metakit/lowered/observed': [boundary, 'zero-Effect observed-write fold for a cold page'],
  '@doeixd/metakit/verdict': [formation, 'the judgement: what a reader may say of a term'],
  '@doeixd/metakit/path': [formation, 'refer: typed paths into a Schema'],
  '@doeixd/metakit/expr': [formation, 'the expression constructors: literal, reference, apply'],
  '@doeixd/metakit/transition': [contract, 'transition'],
  '@doeixd/metakit/bool': [formation, 'apply: boolean operators'],
  '@doeixd/metakit/eq': [formation, 'apply: equality operators'],
  '@doeixd/metakit/opt': [formation, 'apply: operators over optional values'],
  '@doeixd/metakit/ord': [formation, 'apply: ordering operators'],
  '@doeixd/metakit/num': [formation, 'apply: number operators'],
  '@doeixd/metakit/time': [formation, 'apply: time operators'],
  '@doeixd/metakit/str': [formation, 'apply: text operators'],
  '@doeixd/metakit/arr': [formation, 'apply: list operators'],
  '@doeixd/metakit/for': [formation, 'bind: folds over a list'],
  '@doeixd/metakit/rec': [formation, 'apply: record operators'],
  '@doeixd/metakit/sets': [formation, 'apply: set operators'],
}
const apply = `${formation}: apply`
const transition = `${contract}: transition`
const laws = `${boundary}: laws a reader may rewrite by`
const reader = `${boundary}: reader`
const schemaAbsence = `${derived}: absence read off a Schema`
const schemaChecks = `${derived}: checks read off a Schema`
const schemaVariants = `${derived}: tagged variants read off a Schema`
const kernelClasses = {
  '@doeixd/metakit': {
    Arr: `${formation}: apply, bind`,
    Bool: apply,
    CommuteCondition: transition,
    Direction: laws,
    Domain: laws,
    EnvOf: `${derived}: an environment from its Schemas`,
    Eq: apply,
    Expr: `${formation}: introduce, choose; and the readers`,
    Expression: `${formation}: the judgement`,
    FoldProperties: laws,
    For: `${derived}: iteration over a fixed shape`,
    IdempotentCondition: transition,
    NoSupplied: transition,
    Node: `${formation}: the node kinds`,
    Num: apply,
    OpProperties: laws,
    Opt: `${derived}: operations on presence and absence`,
    Ord: apply,
    Path: `${formation}: refer`,
    PathAccessor: `${formation}: refer`,
    Rec: `${formation}: apply, with derived record helpers`,
    SchemaOf: `${derived}: the Schemas a term is typed by`,
    Sets: apply,
    Side: laws,
    Str: apply,
    Time: apply,
    Transition: transition,
    TransitionDef: transition,
    Verdict: `${boundary}: what a reader gives back`,
    WayOfWriting: transition,
    WriteProperties: transition,
    addWrites: transition,
    anyFold: `${formation}: bind`,
    combineWrites: transition,
    countDistinctFold: `${formation}: bind`,
    countFold: `${formation}: bind`,
    everyFold: `${formation}: bind`,
    findFold: `${formation}: bind`,
    folds: `${formation}: bind`,
    keepFold: `${formation}: bind`,
    maxFold: `${formation}: bind`,
    minFold: `${formation}: bind`,
    patchFold: `${formation}: bind`,
    reduceFold: `${formation}: bind`,
    sumFold: `${formation}: bind`,
    theFold: `${formation}: bind`,
    foldProperties: laws,
    foldPropertiesOf: laws,
    opProperties: laws,
    reduceProperties: laws,
    setWrites: transition,
    writeProperties: transition,
  },
  '@doeixd/metakit/build': {
    AbsenceForms: schemaAbsence,
    AbsenceInfo: schemaAbsence,
    CheckKind: schemaChecks,
    CheckMeaning: schemaChecks,
    ClaimResult: `${boundary}: evidence`,
    ClaimSamples: `${boundary}: evidence`,
    DiscriminantKey: schemaVariants,
    DiscriminatedUnion: schemaVariants,
    EnvOfEach: apply,
    EnvOfInput: apply,
    ExprInput: apply,
    Facts: `${derived}: facts read off a term`,
    ForeignImplementation: `${boundary}: a custom operation's implementation`,
    ForeignImplementations: `${boundary}: a custom operation's implementation`,
    ForeignRewritePolicy: laws,
    HeldForm: reader,
    KNOWN_CHECK_IDS: schemaChecks,
    NullIn: apply,
    NullOf: apply,
    MayHold: schemaAbsence,
    NullWritePolicy: schemaAbsence,
    RewritePolicy: laws,
    Settled: reader,
    UnionToIntersection: apply,
    UnionVariant: schemaVariants,
    ValueOfInput: apply,
    absenceOf: schemaAbsence,
    mayHold: schemaAbsence,
    nullWriteOf: schemaAbsence,
    takenForms: schemaAbsence,
    admission: `${boundary}: read-once input/supplied admission against a transition contract`,
    ARRAY_INDEX: reader,
    applyCallOp: apply,
    canonicalDistinctKey: reader,
    foldList: reader,
    isRowObject: reader,
    partialListAt: reader,
    pinnedAt: reader,
    Authentic: `${boundary}: the type of a part MetaKit made; nothing published makes one`,
    AskedOptions: `${boundary}: the options of a reader, once they were read and none was refused`,
    CheckedReaderOptions: `${boundary}: the options of a reader, asked`,
    EMPTY_FOREIGN: `${boundary}: the table of a reader given no implementations`,
    applyForeign: `${boundary}: a custom operation's implementation`,
    checkReaderOptions: `${boundary}: the options of a reader`,
    attestClaims: `${boundary}: evidence`,
    call: apply,
    caseProblem: `${formation}: the judgement`,
    checkKindOfId: schemaChecks,
    compareCanonical: reader,
    coreArity: apply,
    coreOps: apply,
    declaresNoNul: `${derived}: facts read off a Schema`,
    discriminantOf: schemaVariants,
    discriminantOfSchema: schemaVariants,
    emitFieldsProblem: `${formation}: the judgement`,
    evalNode: reader,
    evaluateWith: reader,
    foreignArgsWithin: laws,
    formatValue: reader,
    heldFormOf: reader,
    isCoreOpId: apply,
    isEffectCause: reader,
    isEffectOption: reader,
    isEffectRedacted: reader,
    isExpr: `${formation}: the judgement`,
    isPlainObject: reader,
    describedPath: `${formation}: refer`,
    joinedReadForms: reader,
    judgeNode: reader,
    knownVerdict: reader,
    labelled: `${formation}: the judgement`,
    mapNodes: `${formation}: the judgement`,
    matchArm: reader,
    matchSubject: reader,
    nodeOf: `${formation}: the judgement`,
    normalizeRead: reader,
    ownNode: `${formation}: the judgement`,
    pathReadOf: reader,
    readCheck: schemaChecks,
    readForms: reader,
    readHeld: reader,
    readWhole: reader,
    readBy: reader,
    givenTo: reader,
    openedFor: reader,
    selectionOf: reader,
    madeOf: reader,
    movesAsHeld: reader,
    heldAs: reader,
    unheld: reader,
    carriedRecords: reader,
    passesRefusal: reader,
    dataCheckOf: reader,
    keyCheckOf: reader,
    readBigDecimal: reader,
    readHeldValue: reader,
    readPath: reader,
    readSegment: reader,
    readLiteral: reader,
    replaceReads: reader,
    ReadReplacement: reader,
    withValues: reader,
    readSegments: reader,
    readsOfNode: reader,
    readsRows: reader,
    readsOfTerm: reader,
    reduceProperties: laws,
    refuseClaim: `${formation}: the judgement`,
    residualizeNode: reader,
    same: reader,
    sameAnswer: reader,
    sameRead: reader,
    sameLawAnswer: reader,
    scalar: apply,
    scalarCall: apply,
    scalarNode: apply,
    settleNode: reader,
    takesReading: reader,
    toNode: `${formation}: the judgement`,
    wrap: `${formation}: the judgement`,
    writeTargetsProblem: `${formation}: the judgement`,
  },
}

const unclassified = [
  ...entries.map(entry => entry.specifier).filter(specifier => !(specifier in entryClasses)),
  ...Object.keys(entryClasses).filter(specifier => !entries.some(e => e.specifier === specifier)),
]
if (unclassified.length > 0)
  throw new Error(`Entries without a class, or classes of no entry: ${unclassified.join(', ')}`)

const program = ts.createProgram({
  rootNames: entries.map(entry => entry.file),
  options: config.options,
})
const checker = program.getTypeChecker()

function exportKind(symbol, specifier) {
  const { Alias, Class, Function, Interface, Module, TypeAlias } = ts.SymbolFlags
  let typeOnly = false
  while (symbol.flags & Alias) {
    typeOnly ||= symbol.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration) ?? false
    const target = checker.getImmediateAliasedSymbol(symbol)
    if (!target) break
    symbol = target
  }

  const kinds = []
  if (!typeOnly) {
    if (symbol.flags & Class) kinds.push('class')
    if (symbol.flags & Function) kinds.push('function')
    if (symbol.flags & Module) kinds.push('namespace re-export')
    if (symbol.valueDeclaration) {
      const declarationList = ts.findAncestor(symbol.valueDeclaration, ts.isVariableDeclarationList)
      if (declarationList && declarationList.flags & ts.NodeFlags.Const) kinds.push('const')
    }
  }
  if (symbol.flags & Interface) kinds.push('interface')
  if (symbol.flags & TypeAlias || (typeOnly && kinds.length === 0)) kinds.push('type')
  if (kinds.length === 0) throw new Error(`Unclassified export ${symbol.name} from ${specifier}`)
  return kinds.join(', ')
}

const lines = [
  '# MetaKit exports',
  '',
  'Generated by `node scripts/metakit-inventory.mjs`. See [the inventory](./inventory.md) for usage and judgments.',
  '',
  '## What each entry is in the calculus',
  '',
  "The class says where an entry, or an export of the kernel, sits in [the calculus](./semantics.md#4-the-calculus-on-one-page). A **formation rule** builds a term: it introduces a value, refers, applies, chooses or binds. A **derived abstraction** is built from formation rules and adds no node kind. A **domain contract** (transition, policy, machine) adds meaning a term cannot state, such as a write. A **boundary** is where a term meets what is not a term: a reader, a custom operation's implementation, evidence or the wire.",
  '',
  '| Entry | Class | What it holds |',
  '| --- | --- | --- |',
  ...entries.map(({ specifier }) => {
    const [kind, what] = entryClasses[specifier]
    return `| \`${specifier}\` | ${kind} | ${what} |`
  }),
]

for (const { specifier, file } of entries) {
  const source = program.getSourceFile(file)
  const module = source && checker.getSymbolAtLocation(source)
  if (!module) throw new Error(`No source module for ${specifier}: ${file}`)
  const symbols = checker.getExportsOfModule(module)
  const names = new Map(symbols.map(symbol => [symbol.name, symbol]))
  const classes = kernel.includes(specifier) ? kernelClasses[specifier] : undefined
  if (classes) {
    const missing = [
      ...[...names.keys()].filter(name => !(name in classes)),
      ...Object.keys(classes).filter(name => !names.has(name)),
    ]
    if (missing.length > 0) {
      throw new Error(
        `Kernel exports of ${specifier} without a class, or classes of no export: ${missing.join(', ')}`,
      )
    }
  }
  lines.push(
    '',
    `## \`${specifier}\``,
    '',
    classes ? '| Export | Kind | Class |' : '| Export | Kind |',
    classes ? '| --- | --- | --- |' : '| --- | --- |',
  )
  for (const name of [...names.keys()].sort()) {
    const kind = exportKind(names.get(name), specifier)
    lines.push(
      classes ? `| \`${name}\` | ${kind} | ${classes[name]} |` : `| \`${name}\` | ${kind} |`,
    )
  }
}

const markdown = lines.join('\n') + '\n'
if (check) {
  let current
  try {
    current = readFileSync(output, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (current !== markdown) {
    console.error('MetaKit export inventory is stale. Run node scripts/metakit-inventory.mjs.')
    process.exitCode = 1
  }
} else {
  writeFileSync(output, markdown)
}
