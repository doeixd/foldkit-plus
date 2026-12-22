// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build, type Metafile } from 'esbuild'
import { expect, it } from 'vitest'

const packageDir = new URL('../', import.meta.url)
const manifest: {
  readonly exports: Readonly<Record<string, { 'foldkit-plus:source': string }>>
  readonly dependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
  readonly devDependencies?: Readonly<Record<string, string>>
} = JSON.parse(readFileSync(new URL('package.json', packageDir), 'utf8'))

const bannedTla = /^(?:tla(?:\/|$)|.*machineToTla(?:\.ts)?$)/

const sql =
  /^(?:sql|sqlLowering|sqlPieces|sqlShapes|sqlBuilders|sqlRefusal|sqlOperandKinds|sqlRelatedRows|sqlOperators|sqlHas|sqlIntegerDivision|sqlKeyed|sqlRender|operationSql|aggregatesSql|drizzle|language\/sql)\.ts$/
const drizzle = /^drizzle-orm(?:\/|$)/
const solver = /^(?:prove(?:\/.*)?\.ts|z3-solver(?:\/|$))/
const lawChecks = /^(?:operationChecks\w*\.ts|temporal\w*\.ts|effect\/Arbitrary)$/
const storeCheck = /^storeCheck\.ts$/
const checker = /^abstract(?:\/.*|)\.ts$/
const inMemory = [sql, drizzle, solver, storeCheck]
const readers = /^ops\/(?:judge|laws\w*|leftover|residualize|partial|reads)\.ts$/
const beyondBase = [/^ops\//, /^(?:expr\w*|transition\w*)\.ts$/]
const beyondNode = [/^path\w*\.ts$/, /^absence\w*\.ts$/]
const beyondTerms = [lawChecks, checker, /^(?:interpreter|tooling|artifact(?!Limits))\w*\.ts$/]

const entries = [
  { entry: '.', excludes: [...inMemory, checker, /^ops\/lawEquations\.ts$/] },
  { entry: './abstract', excludes: [...inMemory, lawChecks] },
  { entry: './domain', excludes: inMemory },
  { entry: './aggregates', excludes: inMemory },
  // Change plans are read where a build plans and a page follows: no SQL, solver, checker or law checks.
  { entry: './change', excludes: [...inMemory, checker, lawChecks] },
  { entry: './aggregates/sql', excludes: [drizzle, solver, storeCheck] },
  { entry: './artifact', excludes: [...inMemory, /^interpreter\w*\.ts$/] },
  { entry: './drizzle', excludes: [solver, storeCheck] },
  { entry: './fn', excludes: inMemory },
  { entry: './machine', excludes: inMemory },
  { entry: './history', excludes: inMemory },
  { entry: './journal', excludes: inMemory },
  { entry: './journal/visible', excludes: [...inMemory, checker, lawChecks] },
  { entry: './migration', excludes: [...inMemory, /^history.*\.ts$/, /^hash.*\.ts$/] },
  { entry: './inspect', excludes: [...inMemory, /^interpreter\w*\.ts$/] },
  { entry: './interpreter', excludes: [...inMemory, lawChecks] },
  // Kept collections run where a page runs: no SQL, solver, store checker or law checks.
  { entry: './kept', excludes: [...inMemory, checker, lawChecks] },
  // The authoring kit builds definitions where the build runs: no SQL, solver or law checks. Its
  // fronts rewrite terms with no evaluator: specializing, which needs one, stays with its targets.
  { entry: './kit', excludes: [...inMemory, checker, lawChecks, /^ops\//, /^expr\w*\.ts$/] },
  // The index of definitions a build wrote, as a page has it without the plugin: no MetaKit and no Effect.
  { entry: './loadables', excludes: [/^(?!loadables\.ts$)/] },
  // The build step: it reads MetaKit through the server it evaluates definitions with, never by import.
  {
    entry: './vite',
    excludes: [
      /^(?!(?:vite\.ts|loadableWrite\.ts|loadableStore\.ts|effect|vite|node:fs\/promises|node:path)$)/,
    ],
  },
  // Lowering runs where the build runs: no SQL, solver or law checks.
  { entry: './compile', excludes: [...inMemory, lawChecks, checker] },
  { entry: './compile/stored', excludes: [...inMemory, lawChecks, checker] },
  // Passes and pipelines are values (rule 26): their own modules and Effect, no MetaKit reader.
  {
    entry: './pass',
    excludes: [/^(?!(?:pass|passes\/(?:pass|pipeline|error|target))\.ts$|effect$)/],
  },
  // The laws take their oracles from the caller: their own modules and Effect, nothing else.
  // With the count of cases compared (`comparedCases`, a leaf), as every bounded check reads it.
  {
    entry: './pass/laws',
    excludes: [/^(?!(?:passLaws|passes\/laws|comparedCases)\.ts$|effect$)/],
  },
  // What a lowered step calls on a page: its own modules, the keyed table with its index and tree
  // (`keyedIndex`, `keyedTree`), and the copy its whole check shares with the interpreter's
  // (`stateCopy` on the walk `copyWalk`, row 240) with the platform functions it captures at load
  // (`platform`, row 241), and the read-once of an expression's environment it shares with
  // evaluation (`readOnce`), and the answer to whether text is portable it shares with evaluation
  // (`portable`, #899), and a row's key as evaluation reads and compares it (`keyRow`, #900),
  // and the one marker of a key left out (`absent`, a leaf of one symbol, #887), and what stood where a write goes with the absence a null
  // stores there (`placeBefore`, which imports `absent` and `platform` alone); not even Effect.
  {
    entry: './lowered',
    excludes: [
      /^(?!(?:lowered\w*|keyedTable|keyedTree|keyedIndex|keyRow|effectValue|stateCopy|stateCopyStop|stateCopyMarks|stateCopyBuiltins|copyWalk|readOnce|platform|portable|plainOption|absent|placeBefore)\.ts$)/,
    ],
  },
  // What a lowered step calls for a structured keyed list: its own runtime entry and the keyed
  // table with its index and tree, whose records of the tables it vouches for are asked through
  // the platform functions captured at load (`platform`, row 243), the answer to whether
  // text is portable (`portable`, #899), a row's key as evaluation reads it (`keyRow`, #900) and
  // the one marker of a key left out (`absent`, #887); not even Effect.
  {
    entry: './lowered/structured',
    excludes: [
      /^(?!(?:lowered\w*|keyedTable|keyedTree|keyedIndex|keyRow|effectValue|platform|portable|plainOption|absent)\.ts$)/,
    ],
  },
  // Zero-Effect observed-write fold for a cold page: its own runtime entry, not even Effect.
  {
    entry: './lowered/observed',
    // The keyed table brings its index and tree (`keyedIndex.ts`, `keyedTree.ts`) and the mark every table carries (`loweredTable.ts`),
    // whose records are asked through the platform functions captured at load (`platform.ts`, row 243),
    // and knows an Effect Option by its type id without importing Effect (`loweredOption.ts`, over `effectValue.ts`, the one leaf that tells Effect's own values), and the plain Option forms both it and the shared equality kernel read (`plainOption.ts`, #903).
    // The NUL, NaN and accessor-Option screens a read applies are one more lowered module (`loweredScreen.ts`),
    // over the one answer to whether text is portable (`portable.ts`, #899), and a key's text and
    // the refusal of two rows of one key are evaluation's (`keyRow.ts`, #900), and `loweredBase.ts`
    // names the one marker of a key left out (`absent.ts`, a leaf of one symbol, #887).
    excludes: [
      /^(?!(?:loweredObserved\w*|loweredBase|loweredKey|loweredRefusal|loweredScreen|loweredOption|effectValue|loweredTable|keyedTable|keyedTree|keyedIndex|keyRow|platform|portable|plainOption|absent)\.ts$)/,
    ],
  },
  { entry: './graph', excludes: [...inMemory, /^graph\/readiness\.ts$/] },
  {
    entry: './graph/match',
    excludes: [/^(?!(?:graph\/match\.ts|pathSegments\.ts|effect\/Option)$)/],
  },
  { entry: './graph/prune', excludes: [...inMemory, /^graph\/readiness\.ts$/] },
  { entry: './graph/readiness', excludes: [drizzle, solver, storeCheck] },
  { entry: './policy', excludes: inMemory },
  { entry: './operation', excludes: inMemory },
  { entry: './operation/sql', excludes: [drizzle, solver, storeCheck] },
  { entry: './language', excludes: [...inMemory, lawChecks] },
  { entry: './language/sql', excludes: [drizzle, solver, storeCheck, lawChecks] },
  { entry: './store', excludes: [/^(?!(?:store\.ts|effect)$)/] },
  { entry: './store/check', excludes: [/^(?!(?:storeCheck\.ts|comparedCases\.ts|effect)$)/] },
  { entry: './syntax', excludes: [...inMemory, lawChecks] },
  { entry: './pairs', excludes: [...inMemory, /^graph(?:\/.*)?\.ts$/] },
  { entry: './temporal', excludes: inMemory },
  {
    entry: './tooling',
    excludes: [
      ...inMemory,
      lawChecks,
      /^node:/,
      /^(?:vite|@vitejs\/|foldkit|@effect\/ui|monaco-editor)/,
    ],
  },
  {
    entry: './tooling/verify',
    excludes: [
      sql,
      drizzle,
      storeCheck,
      /^node:/,
      /^(?:vite|@vitejs\/|foldkit|@effect\/ui|monaco-editor)/,
    ],
  },
  // The test-only matchers: the printers and the results they read, no solver (they read a
  // proof, never make one), SQL, Drizzle, store checker or Node. Vitest is types only.
  {
    entry: './vitest',
    excludes: [
      sql,
      drizzle,
      storeCheck,
      solver,
      /^node:/,
      /^(?:vite(?:\/|$)|@vitejs\/|foldkit|@effect\/ui|monaco-editor)/,
    ],
  },
  { entry: './sql', excludes: [drizzle, solver, storeCheck] },
  { entry: './sql/stored', excludes: [drizzle, solver, storeCheck] },
  { entry: './prove', excludes: [sql, drizzle, storeCheck] },
  // `checkOpLowerings` holds the SQL lowerings and the solver to evaluation, so the
  // entry reaches both by design. Drizzle and the store checker stay out.
  { entry: './conformance', excludes: [drizzle, storeCheck] },
  { entry: './build', excludes: [...inMemory, checker] },
  { entry: './relation', excludes: inMemory },
  // A keyed list is a value: it keeps no operator, expression or transition, nor any reader,
  // but `ops/kind` and `ops/admitted`, which tell it whether a conjunct beside a pinned key can refuse.
  {
    entry: './keyed',
    excludes: [
      ...inMemory,
      readers,
      /^ops\/(?!(?:admitted|kind)\.ts$)/,
      /^(?:expr\w*|transition\w*)\.ts$/,
    ],
  },
  // Key.by builds selectors using the existing append and record terms. It brings no array
  // builders or folds, transitions, evaluator or SQL into the key entry.
  {
    entry: './key',
    excludes: [
      ...inMemory,
      readers,
      /^ops\/(?!(?:arrOps|bool|core|eq|opt|optOps|rec|recGet|recSchema|str|traits)\.ts$)/,
      /^(?:expr\w*|transition\w*|keyed(?!Terms\.ts$)\w*|address)\.ts$/,
    ],
  },
  // An address holds keys: the key's codec, and nothing a key's equality or order needs.
  {
    entry: './address',
    excludes: [...inMemory, /^ops\//, /^(?:expr\w*|transition\w*|keyed\w*|key)\.ts$/],
  },
  // The namespaces of the root entry, each by itself. A term's constructors keep no reader, and
  // the base (`node`, `verdict`, `path`) keeps no operator at all.
  { entry: './node', excludes: [...inMemory, ...beyondBase, ...beyondNode] },
  { entry: './verdict', excludes: [/^(?!(?:verdict\.ts|effect)$)/] },
  { entry: './path', excludes: [...inMemory, ...beyondBase] },
  { entry: './expr', excludes: [...inMemory, ...beyondTerms, /^transition\w*\.ts$/] },
  { entry: './transition', excludes: [...inMemory, ...beyondTerms] },
  ...['bool', 'eq', 'opt', 'ord', 'num', 'time', 'str', 'arr', 'for', 'rec', 'sets'].map(name => ({
    entry: `./${name}`,
    excludes: [...inMemory, ...beyondTerms, readers, /^(?:expr\w*|transition\w*)\.ts$/],
  })),
]

it('covers every MetaKit export', () => {
  expect(entries.map(({ entry }) => entry).sort()).toEqual(Object.keys(manifest.exports).sort())
})

it('never lists tla in MetaKit package manifests', () => {
  for (const field of [
    'dependencies',
    'peerDependencies',
    'optionalDependencies',
    'devDependencies',
  ] as const) {
    const deps = Object.keys(manifest[field] ?? {})
    expect(
      deps.filter(name => bannedTla.test(name)),
      `packages/metakit/package.json ${field}`,
    ).toEqual([])
  }
})

let bundled: Promise<Metafile> | undefined

/** One build of every entry: each module it holds, with that module's own imports. */
const everyEntry = () =>
  (bundled ??= build({
    absWorkingDir: fileURLToPath(packageDir),
    stdin: {
      contents: Object.values(manifest.exports)
        .map((exported, at) => `export * as e${at} from '${exported['foldkit-plus:source']}'`)
        .join('\n'),
      resolveDir: fileURLToPath(packageDir),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'browser',
    conditions: ['foldkit-plus:source'],
    // `vite` and Node's modules: only the build step (`./vite`) imports them; `vitest` only `./vitest`.
    // `tla` / `tla/*` stay external so any leaked import surfaces explicitly in `closure` and fails.
    external: ['effect', 'drizzle-orm', 'z3-solver', 'vite', 'vitest', 'node:*', 'tla', 'tla/*'],
    // Check the entry's whole runtime closure, including code a caller could shake out.
    treeShaking: false,
  }).then(({ metafile }) => metafile))

/** The modules `from` reaches, itself included, as a build of it alone holds them. */
const reachedFrom = (from: string, { inputs }: Metafile) => {
  const reached = new Map<string, Metafile['inputs'][string]>()
  const visit = (path: string) => {
    const input = inputs[path]
    if (input === undefined) throw new Error(`${path} is not in the build`)
    if (reached.has(path)) return
    reached.set(path, input)
    for (const link of input.imports) if (!link.external) visit(link.path)
  }
  visit(from)
  return [...reached]
}

it.each(entries)(
  '$entry stays within its documented import boundary',
  async ({ entry, excludes }) => {
    const exported = manifest.exports[entry]!
    const source = exported['foldkit-plus:source'].replace(/^\.\//, '')
    const modules = reachedFrom(source, await everyEntry())
    const externals = modules.flatMap(([, input]) => input.imports.filter(link => link.external))
    const closure = new Set([
      ...modules.map(([path]) => path.replace(/^src\/|^.*\/node_modules\//, '')),
      ...externals.map(({ path }) => path),
    ])
    expect([...closure].filter(path => excludes.some(pattern => pattern.test(path)))).toEqual([])
    expect(
      [...closure].filter(path => bannedTla.test(path)),
      `${entry} must never import tla or test/support/machineToTla`,
    ).toEqual([])
    if (entry !== './vitest') expect([...closure].filter(path => /^vitest/.test(path))).toEqual([])

    if (entry === './prove' || entry === './conformance' || entry === './tooling/verify') {
      const z3 = externals.filter(({ path }) => path === 'z3-solver')
      expect(z3.map(({ kind }) => kind)).toEqual(['dynamic-import'])
    }
  },
)
