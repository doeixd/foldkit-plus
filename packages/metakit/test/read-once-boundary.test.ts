/**
 * Read-once hostile-JS boundary census (`census:read-once-boundary`; Rule 35,
 * row 298, W12 item 80 (c)).
 *
 * A deciding reader reads a caller's value once, snapshots it at the door, and
 * never acts on two readings of a getter or proxy. This scans every tracked
 * TypeScript module under `packages/metakit/src` through TypeScript's syntax
 * API (`ts.createSourceFile`) for three syntactic classes of Rule 35 risk:
 *
 * 1. A raw read of `options.foreign`, `options.rewritePolicy` or `options.facts`
 *    (property access or destructuring) anywhere outside the shared option
 *    readers (`ops/foreignCall.ts`, `readerOptions.ts`, `readerPolicy.ts`) and
 *    bindings already typed or initialized from those readers.
 * 2. A public function (reachable from `package.json` `exports`) reading the
 *    same field of a caller's option object (`options`, `opts`, or `*Options*`)
 *    two or more times on a single execution path (taking the max over mutually
 *    exclusive branches and counting loops and iteration callbacks as repeated).
 * 3. A public function walking a caller's `state`, `input`, `supplied`,
 *    `partial` or `rows` parameter two or more times on a single execution path
 *    (or inside a loop) without a shared snapshot (`reading()`, `copying()`,
 *    `copyRead`, `copyState`, `copyValue`, `copyInput`, `copySupplied`).
 *
 * Every site present today is recorded in the three tables below with its file,
 * function, offending fields/params, and why. The tables are compared exactly:
 * a new offence with no row fails, an extra field on a listed function fails,
 * and a row whose offence is gone fails so debt shrinks cleanly.
 *
 * What syntax alone cannot see:
 * - Dynamic property reads (`options[key]`, `Reflect.get`), `Object.entries` /
 *   `Object.values` / `{ ...options }` shallow spreads over option objects.
 * - Caller values or options aliased through helper calls, non-standard
 *   parameter names, or destructured parameter bindings.
 * - Two separate walks hidden inside two downstream helpers when the public
 *   function only passes the parameter once to a wrapper, or repeated reads of
 *   nested properties below the top-level parameter.
 * - Runtime reachability of branches or `try`/`catch` fallback paths that
 *   re-read a value after a first attempt throws.
 * - Whether a snapshot call (`reading()`, `copying()`) present in a public
 *   function is actually threaded into every walk inside that function.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import ts from 'typescript-6'
import { describe, expect, test } from 'vitest'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)
const read = (path: string, dir = packageDir): string =>
  readFileSync(new URL(path, dir), 'utf8').replaceAll('\r\n', '\n')
const readSource = (file: string): string => read(file, srcDir)

/** Shared option readers whose own reads of caller options are the one ingress home. */
const SHARED_READERS: ReadonlySet<string> = new Set([
  'ops/foreignCall.ts',
  'readerOptions.ts',
  'readerPolicy.ts',
])

const RAW_OPTION_FIELDS: ReadonlySet<string> = new Set(['foreign', 'rewritePolicy', 'facts'])
const RAW_OPTION_NAMES: ReadonlySet<string> = new Set([
  'options',
  'opts',
  'readerOptions',
  'reader',
  'claim',
])
const SNAPSHOTTED_TYPE =
  /\b(CheckedReaderOptions|Snapshotted\w*|safeReaderOptions|checkReaderOptions|Resolved)\b/
const SNAPSHOTTED_CALL =
  /\b(checkReaderOptions|safeReaderOptions|readForeignOption|readRewritePolicyOption|ownDataOption|snapshotForeign|snapshotPolicy|snapshotMigrationOptions|snapshotReaderOptions)\b/

const ITER_METHODS: ReadonlySet<string> = new Set([
  'map',
  'filter',
  'forEach',
  'every',
  'some',
  'flatMap',
  'reduce',
  'reduceRight',
  'find',
  'findIndex',
])

const CALLER_PARAMS: ReadonlySet<string> = new Set([
  'state',
  'input',
  'supplied',
  'partial',
  'rows',
])
/** Parameter types that name MetaKit AST nodes, kept-state handles or Schemas rather than caller runtime values. */
const NON_CALLER_PARAM_TYPE =
  /\b(Node\.Rows|Rows|FoldState|JoinState|OperatorState|PipelineState|Schema\.Top|ExprInput|PortableArtifact|boolean|ProverWitnessInput|FormattableDiff)\b|\bExpr\s*</
const PURE_GUARDS: ReadonlySet<string> = new Set([
  'isArray',
  'Array.isArray',
  'isTable',
  'isExpr',
  'isPortableArtifact',
  'isDiffReport',
  'Schema.isSchema',
  'isObject',
  'isPlainObject',
  'isExplicitOption',
  'isHeldList',
])
const SHARED_SNAPSHOT_RE =
  /\b(reading|copying)\(\)|\b(copyRead|copyState|copyValue|copyInput|copySupplied)\b/

interface CensusRow {
  readonly file: string
  readonly fn: string
  readonly detail: string
  readonly why: string
}

/** 1. Raw reads of `options.foreign`, `options.rewritePolicy` or `options.facts` outside the shared readers. */
const RAW_OPTION_READS: ReadonlyArray<CensusRow> = [
  {
    file: 'abstract/rowOf.ts',
    fn: 'abstractOf',
    detail: 'foreign, rewritePolicy',
    why: 'reads reader.foreign and reader.rewritePolicy twice from AbstractState; state was built from raw ReaderOptions in abstract/state.ts',
  },
  {
    file: 'abstract/state.ts',
    fn: 'constructor',
    detail: 'foreign, rewritePolicy',
    why: 'copies reader.foreign and reader.rewritePolicy directly without readForeignOption / readRewritePolicyOption',
  },
  {
    file: 'abstract/stepCheck.ts',
    fn: 'unreadCalls',
    detail: 'foreign, rewritePolicy',
    why: 'reads options?.rewritePolicy and options?.foreign raw inside a .filter() loop over foreign calls (Rule 35 debt)',
  },
  {
    file: 'change.ts',
    fn: 'plan',
    detail: 'facts',
    why: 'reads options.facts once by raw property access instead of ownDataOption',
  },
  {
    file: 'change.ts',
    fn: 'plans',
    detail: 'facts',
    why: 'reads options.facts once by raw property access instead of ownDataOption',
  },
  {
    file: 'drizzle.ts',
    fn: 'renderer',
    detail: 'foreign',
    why: 'reads ForeignLowerings from internal renderer options once by raw property access',
  },
  {
    file: 'drizzle.ts',
    fn: 'toUpdate',
    detail: 'foreign, rewritePolicy',
    why: 'destructures foreign (ForeignLowerings) and rewritePolicy raw from options ?? {}',
  },
  {
    file: 'drizzle.ts',
    fn: 'toWhere',
    detail: 'foreign, rewritePolicy',
    why: 'destructures foreign (ForeignLowerings) and rewritePolicy raw from options ?? {}',
  },
  {
    file: 'footprintApart.ts',
    fn: 'apartFor',
    detail: 'facts',
    why: 'reads options?.facts raw inside a nested write x read loop (Rule 35 debt)',
  },
  {
    file: 'interpreterBackend.ts',
    fn: 'makeMemoryBackend',
    detail: 'foreign, rewritePolicy',
    why: 'reads options?.foreign and options?.rewritePolicy raw when constructing a memory backend',
  },
  {
    file: 'journalVisibleCore.ts',
    fn: 'drop',
    detail: 'foreign',
    why: 'reads options?.foreign raw once instead of readForeignOption',
  },
  {
    file: 'journalVisibleCore.ts',
    fn: 'enqueue',
    detail: 'foreign',
    why: 'reads options?.foreign raw twice (for stepOne and evalDerivedAll; Rule 35 debt)',
  },
  {
    file: 'journalVisibleCore.ts',
    fn: 'make',
    detail: 'foreign',
    why: 'reads options?.foreign raw once instead of readForeignOption',
  },
  {
    file: 'journalVisibleCore.ts',
    fn: 'rebase',
    detail: 'foreign',
    why: 'reads options?.foreign raw twice (for base derived and pending replay; Rule 35 debt)',
  },
  {
    file: 'keptClassify.ts',
    fn: 'classifyOperation',
    detail: 'rewritePolicy',
    why: 'reads options?.rewritePolicy raw once instead of readRewritePolicyOption',
  },
  {
    file: 'keptMakeFolds.ts',
    fn: 'reduce',
    detail: 'rewritePolicy',
    why: 'reads options?.rewritePolicy raw once when defining a kept reduce fold',
  },
  {
    file: 'keptMakePipeline.ts',
    fn: 'fromExpr',
    detail: 'rewritePolicy',
    why: 'reads options?.rewritePolicy raw once when lowering an expression to a kept pipeline',
  },
  {
    file: 'ops/reduceProperties.ts',
    fn: 'reduceProperties',
    detail: 'foreign, rewritePolicy',
    why: 'reads options?.rewritePolicy and options?.foreign raw in a helper called per claim',
  },
  {
    file: 'pairs.ts',
    fn: 'snapshotReaderOptions',
    detail: 'foreign, rewritePolicy',
    why: 'reads options.foreign and options.rewritePolicy raw instead of checkReaderOptions / safeReaderOptions',
  },
  {
    file: 'pairs.ts',
    fn: 'walkPair',
    detail: 'foreign',
    why: 'reads options?.foreign raw once instead of readForeignOption',
  },
  {
    file: 'pairsEvidence.ts',
    fn: 'pairKeys',
    detail: 'foreign, rewritePolicy',
    why: 'reads options.foreign and options.rewritePolicy raw once instead of shared readers',
  },
  {
    file: 'passes/specialize.ts',
    fn: 'under',
    detail: 'foreign, rewritePolicy',
    why: 'reads options.foreign and options.rewritePolicy raw in two branch closures of a pass builder',
  },
  {
    file: 'prove.ts',
    fn: 'invariant',
    detail: 'facts',
    why: 'reads options?.facts and options.facts raw twice (check then map; Rule 35 debt)',
  },
  {
    file: 'prove/change.ts',
    fn: 'changeDecider',
    detail: 'facts',
    why: 'reads options?.facts raw once before prefixing facts',
  },
  {
    file: 'prove/direction.ts',
    fn: 'impliesSlices',
    detail: 'facts',
    why: 'reads options?.facts and options.facts raw twice (check then map; Rule 35 debt)',
  },
  {
    file: 'prove/fn.ts',
    fn: 'proveFn',
    detail: 'facts',
    why: 'reads options?.facts and options.facts raw three times (check, length, key; Rule 35 debt)',
  },
  {
    file: 'prove/fn.ts',
    fn: 'proveFnNow',
    detail: 'facts',
    why: 'reads options?.facts and options.facts raw three times (check, length, map; Rule 35 debt)',
  },
  {
    file: 'prove/machine.ts',
    fn: 'machine',
    detail: 'facts',
    why: 'reads options?.facts and options.facts raw three times (check, length, key; Rule 35 debt)',
  },
  {
    file: 'prove/refute.ts',
    fn: 'admitsNothing',
    detail: 'facts',
    why: 'reads options?.facts raw once inside internal prover helper',
  },
  {
    file: 'prove/refute.ts',
    fn: 'refute',
    detail: 'facts',
    why: 'reads options?.facts raw once inside internal prover helper',
  },
  {
    file: 'prove/refute.ts',
    fn: 'underFacts',
    detail: 'facts',
    why: 'reads options?.facts raw once inside internal prover helper',
  },
  {
    file: 'prove/transition.ts',
    fn: 'proveTransition',
    detail: 'facts',
    why: 'reads options?.facts raw once inside internal prover helper',
  },
  {
    file: 'sql.ts',
    fn: 'fragment',
    detail: 'foreign, rewritePolicy',
    why: 'reads options.foreign (ForeignLowerings) and options.rewritePolicy raw twice each in conditional spreads (Rule 35 debt)',
  },
  {
    file: 'sql.ts',
    fn: 'readiness',
    detail: 'rewritePolicy',
    why: 'reads options?.rewritePolicy raw once instead of readRewritePolicyOption',
  },
  {
    file: 'sql.ts',
    fn: 'toUpdate',
    detail: 'foreign, rewritePolicy',
    why: 'reads options?.foreign (ForeignLowerings) and options?.rewritePolicy raw once',
  },
  {
    file: 'sqlMigration.ts',
    fn: 'snapshotMigrationOptions',
    detail: 'foreign, rewritePolicy',
    why: 'reads options?.foreign (ForeignLowerings) and options?.rewritePolicy raw once into a local snapshot',
  },
  {
    file: 'sqlParameters.ts',
    fn: 'specializeUnder',
    detail: 'rewritePolicy',
    why: 'reads options?.rewritePolicy raw once from internal helper options',
  },
  {
    file: 'sqlPipeline.ts',
    fn: 'lowerExprPass',
    detail: 'foreign, rewritePolicy',
    why: 'reads options?.foreign (ForeignLowerings) once and options?.rewritePolicy raw twice (totalUnder and claimUnder; Rule 35 debt)',
  },
  {
    file: 'sqlPipeline.ts',
    fn: 'lowerStepPass',
    detail: 'foreign, rewritePolicy',
    why: 'reads options?.foreign (ForeignLowerings) and options?.rewritePolicy raw once',
  },
  {
    file: 'sqlStatements.ts',
    fn: 'lowerUpdate',
    detail: 'rewritePolicy',
    why: 'reads claim?.rewritePolicy and claim.rewritePolicy raw twice (specializeUnder and claimUnder; Rule 35 debt)',
  },
  {
    file: 'sqlStoredCompile.ts',
    fn: 'storedWith',
    detail: 'foreign',
    why: 'reads options?.foreign (ForeignLowerings) raw once',
  },
  {
    file: 'sqlTemplate.ts',
    fn: 'lowerExprTemplate',
    detail: 'foreign',
    why: 'reads options.foreign (ForeignLowerings) raw once',
  },
  {
    file: 'sqlTemplate.ts',
    fn: 'lowerUpdateTemplate',
    detail: 'foreign',
    why: 'reads options?.foreign (ForeignLowerings) raw once',
  },
  {
    file: 'sqlTemplate.ts',
    fn: 'templateRenderer',
    detail: 'foreign',
    why: 'reads options.foreign (ForeignLowerings) raw once',
  },
  {
    file: 'sqlText.ts',
    fn: 'renderer',
    detail: 'foreign',
    why: 'reads options.foreign (ForeignLowerings) raw once',
  },
  {
    file: 'syntax.ts',
    fn: 'testLanguage',
    detail: 'foreign',
    why: 'reads options.foreign raw inside a test-case loop and again in proof check (Rule 35 debt)',
  },
  {
    file: 'transitionCommutesReasons.ts',
    fn: 'notApplied',
    detail: 'foreign, rewritePolicy',
    why: 'reads options.rewritePolicy three times and options.foreign four times raw (Rule 35 debt)',
  },
  {
    file: 'transitionObserve.ts',
    fn: 'stepObserved',
    detail: 'foreign',
    why: 'reads args[1]?.foreign raw inside the per-write valueOf callback (Rule 35 debt)',
  },
  {
    file: 'transitionWrites.ts',
    fn: 'claimed',
    detail: 'foreign, rewritePolicy',
    why: 'reads options?.rewritePolicy and options?.foreign raw inside a claims.every() loop (Rule 35 debt)',
  },
]

/** 2. Public functions reading the same field of a caller's option object two or more times on one path. */
const DOUBLE_OPTION_READS: ReadonlyArray<CensusRow> = [
  {
    file: 'abstract/check.ts',
    fn: 'checkGoal',
    detail: 'goal',
    why: 'reads options.goal once to prove and a second time to search for a counterexample (Rule 35 debt)',
  },
  {
    file: 'abstract/factSource.ts',
    fn: 'facts',
    detail: 'labels, scopes',
    why: 'reads options?.scopes and options?.labels inside a loop over slice entries (Rule 35 debt)',
  },
  {
    file: 'artifactDecode.ts',
    fn: 'decodeExpr',
    detail: 'env',
    why: 'reads options.env for Schema.Struct and again inside the path resolver callback (Rule 35 debt)',
  },
  {
    file: 'artifactDecode.ts',
    fn: 'decodeForSchema',
    detail: 'schema',
    why: 'reads options.schema for the root AST and again inside the path resolver callback (Rule 35 debt)',
  },
  {
    file: 'artifactTarget.ts',
    fn: 'targetIdentity',
    detail: 'backend, capability, ending, front, target',
    why: 'reads target, capability, front, ending, and backend multiple times across lookup and digesting (Rule 35 debt)',
  },
  {
    file: 'bundleLoadable.ts',
    fn: 'encodeLoadable',
    detail: 'profile',
    why: 'reads options.profile four times across state, profile id, input, and supplied checks (Rule 35 debt)',
  },
  {
    file: 'conformanceLowerings.ts',
    fn: 'checkOpLowerings',
    detail: 'timeoutMs',
    why: 'reads options?.timeoutMs inside a loop over lowering cases',
  },
  {
    file: 'conformanceValues.ts',
    fn: 'valuesForSchema',
    detail: 'maxDiscards',
    why: 'reads options?.maxDiscards twice (undefined check then value copy)',
  },
  {
    file: 'domain/decimal.ts',
    fn: 'mul',
    detail: 'leftScale, rightScale, scale',
    why: 'validates options.leftScale/rightScale/scale then re-reads them to build the scaled term (Rule 35 debt)',
  },
  {
    file: 'evidenceStore.ts',
    fn: 'resolveKept',
    detail: 'compute, key, schema',
    why: 'reads options.key up to 14 times and options.schema/compute multiple times across cache lookup, check, and write (Rule 35 debt)',
  },
  {
    file: 'exprRefine.ts',
    fn: 'refine',
    detail: 'message',
    why: 'reads options?.message three times (check, annotation, fallback message)',
  },
  {
    file: 'exprTerms.ts',
    fn: 'opaque',
    detail: 'reads',
    why: 'reads options.reads twice (undefined check then map)',
  },
  {
    file: 'historyVerifyContract.ts',
    fn: 'verifyContract',
    detail: 'budget',
    why: 'reads options.budget twice (undefined check then conditional spread)',
  },
  {
    file: 'interpreterPrepare.ts',
    fn: 'prepare',
    detail: 'assumptions, foreignIdentities, schemaFingerprint',
    why: 'reads each optional field twice in conditional spreads when building the evidence key input',
  },
  {
    file: 'journalMigrate.ts',
    fn: 'replayAcross',
    detail: 'supplied',
    why: 'reads options.supplied twice (Rule 35 debt; the journal lane removes it)',
  },
  {
    file: 'journalVisibleCore.ts',
    fn: 'enqueue',
    detail: 'foreign',
    why: 'reads options?.foreign twice (once for stepOne and once for evalDerivedAll; Rule 35 debt)',
  },
  {
    file: 'journalVisibleCore.ts',
    fn: 'rebase',
    detail: 'confirmedIds, foreign',
    why: 'reads options?.confirmedIds twice and options?.foreign twice (Rule 35 debt)',
  },
  {
    file: 'keptMake.ts',
    fn: 'sort',
    detail: 'limit',
    why: 'validates options.limit as a non-negative integer then re-reads options.limit when constructing the SortOp (Rule 35 debt)',
  },
  {
    file: 'keptMakeFolds.ts',
    fn: 'reduce',
    detail: 'where',
    why: 'reads options?.where twice (undefined check then termFromBuilder)',
  },
  {
    file: 'mutantExpr.ts',
    fn: 'mutantsOfNode',
    detail: 'kinds',
    why: 'reads options?.kinds twice (undefined check then Set construction)',
  },
  {
    file: 'mutantMachine.ts',
    fn: 'mutantsOfMachine',
    detail: 'arms',
    why: 'reads options?.arms twice (undefined check then map)',
  },
  {
    file: 'mutantReport.ts',
    fn: 'checkExprMutants',
    detail: 'envs, prove',
    why: 'reads options.envs across loops and options.prove multiple times',
  },
  {
    file: 'mutantReport.ts',
    fn: 'checkMachineMutants',
    detail: 'prove',
    why: 'reads options.prove multiple times across mutant proof checks',
  },
  {
    file: 'mutantReport.ts',
    fn: 'checkTransitionMutants',
    detail: 'prove',
    why: 'reads options.prove multiple times across mutant proof checks',
  },
  {
    file: 'mutantTransition.ts',
    fn: 'mutantsOfTransition',
    detail: 'kinds',
    why: 'reads options?.kinds repeatedly across mutation sites',
  },
  {
    file: 'operationChecks.ts',
    fn: 'checkOperation',
    detail: 'sql',
    why: 'reads options?.sql three times across guard check and SQL lowering checks',
  },
  {
    file: 'operationChecksObligations.ts',
    fn: 'lawObligations',
    detail: 'dialects',
    why: 'reads options?.dialects inside an iteration over law obligations',
  },
  {
    file: 'ops/divRem.ts',
    fn: 'round',
    detail: 'fromScale, toScale',
    why: 'validates options.fromScale/toScale then re-reads them to compute diff (Rule 35 debt)',
  },
  {
    file: 'ops/divRem.ts',
    fn: 'toInt',
    detail: 'scale',
    why: 'validates options.scale then re-reads it for 10 ** options.scale (Rule 35 debt)',
  },
  {
    file: 'ops/mulScaled.ts',
    fn: 'mulScaled',
    detail: 'shift',
    why: 'validates options.shift with isShift then re-reads it when building the call node (Rule 35 debt)',
  },
  {
    file: 'prove.ts',
    fn: 'invariant',
    detail: 'facts',
    why: 'reads options?.facts and options.facts twice (check then map; Rule 35 debt)',
  },
  {
    file: 'relation.ts',
    fn: 'make',
    detail: 'foreignKey',
    why: 'reads options?.foreignKey twice (undefined check then fieldsOf)',
  },
  {
    file: 'sql.ts',
    fn: 'readiness',
    detail: 'lowerings',
    why: 'reads options?.lowerings twice in a conditional spread',
  },
  {
    file: 'syntax.ts',
    fn: 'testLanguage',
    detail: 'dialects, foreign, lowerings',
    why: 'reads options.foreign, options.dialects, and options.lowerings inside loops over test cases (Rule 35 debt)',
  },
  {
    file: 'toolingVerify.ts',
    fn: 'verify',
    detail: 'ref, targets',
    why: 'reads options?.ref twice and options?.targets five times across spread, check, and loop (Rule 35 debt)',
  },
  {
    file: 'transitionObserve.ts',
    fn: 'applyObserved',
    detail: 'schema',
    why: 'reads options?.schema four times (observedPlanOf before writes and checkData after writes; Rule 35 debt)',
  },
]

/** 3. Public functions walking caller `state`, `input`, `supplied`, `partial` or `rows` twice without one snapshot. */
const DOUBLE_CALLER_WALKS: ReadonlyArray<CensusRow> = [
  {
    file: 'artifactEvidence.ts',
    fn: 'evidenceKey',
    detail: 'input (fields: foreignIdentities, reader, requiredForeignOps)',
    why: 'reads input.foreignIdentities twice, input.requiredForeignOps three times (including a loop), and input.reader twice without snapshotting (Rule 35 debt)',
  },
  {
    file: 'loweredObservedTable.ts',
    fn: 'keyedStructured',
    detail: 'rows',
    why: 'walks caller rows twice (keysOf then partsOf) without snapshotting rows into one array (Rule 35 debt)',
  },
  {
    file: 'loweredObservedTable.ts',
    fn: 'planAt',
    detail: 'state',
    why: 'passes raw state to resolveVariantPlan, unwrapSome, stepPlan, and childAt without a shared snapshot when called directly via /lowered/observed (compiled steps pass already-copied state)',
  },
  {
    file: 'loweredObservedTable.ts',
    fn: 'resolveVariantPlan',
    detail: 'state',
    why: 'calls readOwn(state, current.tag) inside a while loop without a shared snapshot when called directly via /lowered/observed',
  },
  {
    file: 'loweredObservedTable.ts',
    fn: 'stepPlan',
    detail: 'state',
    why: 'passes raw state to resolveVariantPlan and recursively inside a union-member loop without a shared snapshot when called directly via /lowered/observed',
  },
  {
    file: 'loweredStep.ts',
    fn: 'put',
    detail: 'state',
    why: 'walks state along target once for no-op equality and a second time inside store(state, ...) when called directly via /lowered (compiled steps pass already-copied state)',
  },
  {
    file: 'transitionObserve.ts',
    fn: 'stepObserved',
    detail: 'input, state',
    why: 'passes raw state and input to evaluateStep and also captures raw { state, input } in env evaluated by valueOf per write (Rule 35 debt)',
  },
]

interface ModuleInfo {
  readonly sf: ts.SourceFile
  readonly declared: ReadonlyArray<string>
  readonly reexports: ReadonlyArray<{
    readonly from: string
    readonly names: ReadonlyArray<readonly [local: string, exported: string]> | '*'
  }>
  readonly imports: ReadonlyMap<string, readonly [from: string, name: string]>
  readonly localExports: ReadonlyArray<string>
}

const srcPrefix = new URL('./', srcDir).pathname
const resolveRelative = (file: string, from: string): string | undefined => {
  if (!from.startsWith('.')) return undefined
  const joined = new URL(from, new URL(file, srcDir)).pathname
  const relative = joined.startsWith(srcPrefix) ? joined.slice(srcPrefix.length) : joined
  return relative.endsWith('.js') ? relative.slice(0, -3) + '.ts' : relative
}

const infoOf = (file: string, text: string): ModuleInfo => {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const declared: Array<string> = []
  const reexports: Array<{
    readonly from: string
    readonly names: ReadonlyArray<readonly [local: string, exported: string]> | '*'
  }> = []
  const imports = new Map<string, readonly [string, string]>()
  const localExports: Array<string> = []
  for (const statement of sf.statements) {
    if (ts.isImportDeclaration(statement) && statement.importClause !== undefined) {
      const from = (statement.moduleSpecifier as ts.StringLiteral).text
      const bindings = statement.importClause.namedBindings
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements)
          imports.set(element.name.text, [from, (element.propertyName ?? element.name).text])
      } else if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        imports.set(bindings.name.text, [from, '*'])
      }
      continue
    }
    if (ts.isExportDeclaration(statement)) {
      const from =
        statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : undefined
      if (from === undefined) continue
      if (statement.exportClause === undefined || ts.isNamespaceExport(statement.exportClause)) {
        reexports.push({ from, names: '*' })
      } else if (ts.isNamedExports(statement.exportClause)) {
        reexports.push({
          from,
          names: statement.exportClause.elements.map(element => [
            (element.propertyName ?? element.name).text,
            element.name.text,
          ]),
        })
      }
      continue
    }
    const isExported =
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) === true
    if (!isExported) continue
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) declared.push(decl.name.text)
      }
    } else if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      declared.push(statement.name.text)
    }
  }
  for (const statement of sf.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    )
      for (const element of statement.exportClause.elements) localExports.push(element.name.text)
  }
  return { sf, declared, reexports, imports, localExports }
}

const publicNamesOf = (
  infos: ReadonlyMap<string, ModuleInfo>,
  manifestText: string,
): ReadonlyMap<string, ReadonlySet<string>> => {
  const manifest = JSON.parse(manifestText) as {
    readonly exports: Readonly<Record<string, { readonly 'foldkit-plus:source'?: string }>>
  }
  const out = new Map<string, Set<string>>()
  const queue: Array<string> = []
  const full = new Set<string>()
  for (const entry of Object.values(manifest.exports)) {
    const source = entry['foldkit-plus:source']
    if (typeof source === 'string') {
      const file = source.replace(/^\.\/src\//, '')
      queue.push(file)
      full.add(file)
    }
  }
  const visited = new Set<string>()
  for (const file of queue) {
    if (visited.has(file)) continue
    visited.add(file)
    const info = infos.get(file)
    if (info === undefined) continue
    const names = out.get(file) ?? new Set<string>()
    out.set(file, names)
    if (full.has(file)) for (const name of info.declared) names.add(name)
    for (const reexport of info.reexports) {
      const target = resolveRelative(file, reexport.from)
      if (target === undefined) continue
      queue.push(target)
      if (reexport.names === '*') {
        full.add(target)
        const targetInfo = infos.get(target)
        const targetNames = out.get(target) ?? new Set<string>()
        out.set(target, targetNames)
        for (const name of targetInfo?.declared ?? []) targetNames.add(name)
      } else {
        const targetNames = out.get(target) ?? new Set<string>()
        out.set(target, targetNames)
        for (const [local] of reexport.names) targetNames.add(local)
      }
    }
    for (const name of info.localExports) {
      const binding = info.imports.get(name)
      if (binding === undefined) {
        names.add(name)
        continue
      }
      const target = resolveRelative(file, binding[0])
      if (target === undefined) continue
      queue.push(target)
      const targetNames = out.get(target) ?? new Set<string>()
      out.set(target, targetNames)
      targetNames.add(binding[1])
    }
  }
  return out
}

const declarationOf = (node: ts.Node): string => {
  let name = 'module'
  for (let at = node; !ts.isSourceFile(at); at = at.parent) {
    if (
      (ts.isVariableDeclaration(at) ||
        ts.isFunctionDeclaration(at) ||
        ts.isMethodDeclaration(at)) &&
      at.name !== undefined &&
      ts.isIdentifier(at.name)
    )
      name = at.name.text
    else if (ts.isConstructorDeclaration(at)) name = 'constructor'
  }
  return name
}

const alwaysExits = (statement: ts.Statement | undefined): boolean => {
  if (statement === undefined) return false
  if (
    ts.isReturnStatement(statement) ||
    ts.isThrowStatement(statement) ||
    ts.isBreakStatement(statement) ||
    ts.isContinueStatement(statement)
  )
    return true
  if (ts.isBlock(statement)) return statement.statements.some(alwaysExits)
  if (ts.isIfStatement(statement))
    return (
      statement.elseStatement !== undefined &&
      alwaysExits(statement.thenStatement) &&
      alwaysExits(statement.elseStatement)
    )
  return false
}

const mergeSum = (
  a: ReadonlyMap<string, number>,
  b: ReadonlyMap<string, number>,
): Map<string, number> => {
  const out = new Map(a)
  for (const [k, v] of b) out.set(k, (out.get(k) ?? 0) + v)
  return out
}

const mergeMax = (
  a: ReadonlyMap<string, number>,
  b: ReadonlyMap<string, number>,
): Map<string, number> => {
  const out = new Map(a)
  for (const [k, v] of b) out.set(k, Math.max(out.get(k) ?? 0, v))
  return out
}

const doubleAll = (a: ReadonlyMap<string, number>): Map<string, number> => {
  const out = new Map<string, number>()
  for (const [k, v] of a) out.set(k, v * 2)
  return out
}

const unwrapCast = (expr: ts.Expression): ts.Expression => {
  let current = expr
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  )
    current = current.expression
  return current
}

const unwrapDefaultExpr = (expr: ts.Expression): ts.Expression => {
  let current = unwrapCast(expr)
  while (
    ts.isBinaryExpression(current) &&
    (current.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      current.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  )
    current = unwrapCast(current.left)
  return current
}

/** Max reads per field of `paramName` along any single execution path inside `fn`. */
const maxFieldReads = (
  fn: ts.FunctionLikeDeclarationBase,
  paramName: string,
  sf: ts.SourceFile,
): Map<string, number> => {
  const visitBlock = (stmts: ts.NodeArray<ts.Statement>): Map<string, number> => {
    const go = (i: number): Map<string, number> => {
      if (i >= stmts.length) return new Map()
      const st = stmts[i]!
      if (ts.isIfStatement(st)) {
        const cond = visit(st.expression)
        const thenMap = visit(st.thenStatement)
        const rest = go(i + 1)
        if (st.elseStatement !== undefined) {
          const elseMap = visit(st.elseStatement)
          const t = alwaysExits(st.thenStatement) ? thenMap : mergeSum(thenMap, rest)
          const e = alwaysExits(st.elseStatement) ? elseMap : mergeSum(elseMap, rest)
          return mergeSum(cond, mergeMax(t, e))
        }
        const t = alwaysExits(st.thenStatement) ? thenMap : mergeSum(thenMap, rest)
        return mergeSum(cond, mergeMax(t, rest))
      }
      if (alwaysExits(st)) return visit(st)
      return mergeSum(visit(st), go(i + 1))
    }
    return go(0)
  }

  const visit = (node: ts.Node | undefined): Map<string, number> => {
    if (node === undefined || ts.isTypeNode(node)) return new Map()
    if (
      node !== fn &&
      ts.isFunctionLike(node) &&
      node.parameters.some(p => ts.isIdentifier(p.name) && p.name.text === paramName)
    )
      return new Map()
    if (ts.isBlock(node)) return visitBlock(node.statements)
    if (ts.isIfStatement(node)) {
      const cond = visit(node.expression)
      const t = visit(node.thenStatement)
      const e = node.elseStatement !== undefined ? visit(node.elseStatement) : new Map()
      return mergeSum(cond, mergeMax(t, e))
    }
    if (ts.isConditionalExpression(node))
      return mergeSum(visit(node.condition), mergeMax(visit(node.whenTrue), visit(node.whenFalse)))
    if (ts.isSwitchStatement(node)) {
      const expr = visit(node.expression)
      let best = new Map<string, number>()
      for (const clause of node.caseBlock.clauses)
        best = mergeMax(best, visitBlock(clause.statements))
      return mergeSum(expr, best)
    }
    if (
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) {
      let out = doubleAll(visit(node.statement))
      if (ts.isForStatement(node)) {
        if (node.initializer !== undefined) out = mergeSum(out, visit(node.initializer))
        if (node.condition !== undefined) out = mergeSum(out, doubleAll(visit(node.condition)))
        if (node.incrementor !== undefined) out = mergeSum(out, doubleAll(visit(node.incrementor)))
      } else if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
        out = mergeSum(out, visit(node.expression))
      } else {
        out = mergeSum(out, doubleAll(visit(node.expression)))
      }
      return out
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ITER_METHODS.has(node.expression.name.text) &&
      node.arguments.length > 0 &&
      (ts.isArrowFunction(node.arguments[0]!) || ts.isFunctionExpression(node.arguments[0]!))
    ) {
      let out = visit(node.expression)
      out = mergeSum(out, doubleAll(visit(node.arguments[0])))
      for (let i = 1; i < node.arguments.length; i++) out = mergeSum(out, visit(node.arguments[i]))
      return out
    }

    let acc = new Map<string, number>()
    if (ts.isPropertyAccessExpression(node)) {
      const target = unwrapCast(node.expression)
      if (ts.isIdentifier(target) && target.text === paramName) acc.set(node.name.text, 1)
    }
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      const target = unwrapCast(node.expression)
      if (ts.isIdentifier(target) && target.text === paramName)
        acc.set(node.argumentExpression.text, 1)
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined
    ) {
      const init = unwrapDefaultExpr(node.initializer)
      if (ts.isIdentifier(init) && init.text === paramName) {
        for (const el of node.name.elements) {
          const field =
            el.propertyName !== undefined
              ? el.propertyName.getText(sf)
              : ts.isIdentifier(el.name)
                ? el.name.text
                : undefined
          if (field !== undefined) acc.set(field, (acc.get(field) ?? 0) + 1)
        }
      }
    }
    ts.forEachChild(node, child => {
      acc = mergeSum(acc, visit(child))
    })
    return acc
  }

  return visit(fn.body)
}

/** Max walks of a caller parameter (and its non-reassigned direct aliases) along one execution path. */
const maxCallerWalks = (
  fn: ts.FunctionLikeDeclarationBase,
  pname: string,
  sf: ts.SourceFile,
): number => {
  if (fn.body === undefined) return 0
  const reassigned = new Set<string>()
  const findReassigned = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    )
      reassigned.add(node.left.text)
    ts.forEachChild(node, findReassigned)
  }
  findReassigned(fn.body)

  const fixedAliases = new Set<string>([pname])
  const mutableAliases = new Set<string>()
  const findAliases = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined
    ) {
      const init = node.initializer
      const holds =
        (ts.isIdentifier(init) && fixedAliases.has(init.text)) ||
        (ts.isObjectLiteralExpression(init) &&
          init.properties.some(
            prop =>
              (ts.isShorthandPropertyAssignment(prop) && fixedAliases.has(prop.name.text)) ||
              (ts.isPropertyAssignment(prop) &&
                ts.isIdentifier(prop.initializer) &&
                fixedAliases.has(prop.initializer.text)) ||
              (ts.isSpreadAssignment(prop) &&
                ts.isIdentifier(prop.expression) &&
                fixedAliases.has(prop.expression.text)),
          ))
      if (holds) {
        if (reassigned.has(node.name.text)) mutableAliases.add(node.name.text)
        else fixedAliases.add(node.name.text)
      }
    }
    ts.forEachChild(node, findAliases)
  }
  findAliases(fn.body)

  const visitBlock = (stmts: ts.NodeArray<ts.Statement>, inLoop: boolean): number => {
    const go = (i: number): number => {
      if (i >= stmts.length) return 0
      const st = stmts[i]!
      if (ts.isIfStatement(st)) {
        const cond = visit(st.expression, inLoop)
        const t = visit(st.thenStatement, inLoop)
        const rest = go(i + 1)
        if (st.elseStatement !== undefined) {
          const e = visit(st.elseStatement, inLoop)
          return (
            cond +
            Math.max(
              alwaysExits(st.thenStatement) ? t : t + rest,
              alwaysExits(st.elseStatement) ? e : e + rest,
            )
          )
        }
        return cond + Math.max(alwaysExits(st.thenStatement) ? t : t + rest, rest)
      }
      if (alwaysExits(st)) return visit(st, inLoop)
      return visit(st, inLoop) + go(i + 1)
    }
    return go(0)
  }

  let mutableWalked = false
  const visit = (node: ts.Node | undefined, inLoop: boolean): number => {
    if (node === undefined || ts.isTypeNode(node)) return 0
    if (
      node !== fn &&
      ts.isFunctionLike(node) &&
      node.parameters.some(
        q =>
          ts.isIdentifier(q.name) &&
          (fixedAliases.has(q.name.text) || mutableAliases.has(q.name.text)),
      )
    )
      return 0
    if (ts.isBlock(node)) return visitBlock(node.statements, inLoop)
    if (ts.isIfStatement(node))
      return (
        visit(node.expression, inLoop) +
        Math.max(
          visit(node.thenStatement, inLoop),
          node.elseStatement !== undefined ? visit(node.elseStatement, inLoop) : 0,
        )
      )
    if (ts.isConditionalExpression(node))
      return (
        visit(node.condition, inLoop) +
        Math.max(visit(node.whenTrue, inLoop), visit(node.whenFalse, inLoop))
      )
    if (ts.isSwitchStatement(node)) {
      let best = 0
      for (const cl of node.caseBlock.clauses)
        best = Math.max(best, visitBlock(cl.statements, inLoop))
      return visit(node.expression, inLoop) + best
    }
    if (
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) {
      const bodyW = visit(node.statement, true) * 2
      let headW = 0
      if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
        headW +=
          ts.isIdentifier(node.expression) && fixedAliases.has(node.expression.text)
            ? 1
            : visit(node.expression, inLoop)
      } else if (ts.isForStatement(node)) {
        if (node.initializer !== undefined) headW += visit(node.initializer, inLoop)
        if (node.condition !== undefined) headW += visit(node.condition, true) * 2
        if (node.incrementor !== undefined) headW += visit(node.incrementor, true) * 2
      } else {
        headW += visit(node.expression, true) * 2
      }
      return headW + bodyW
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ITER_METHODS.has(node.expression.name.text) &&
      node.arguments.length > 0 &&
      (ts.isArrowFunction(node.arguments[0]!) || ts.isFunctionExpression(node.arguments[0]!))
    ) {
      let w = visit(node.expression, inLoop) + visit(node.arguments[0], true) * 2
      for (let i = 1; i < node.arguments.length; i++) w += visit(node.arguments[i], inLoop)
      return w
    }
    let self = 0
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf)
      if (!PURE_GUARDS.has(callee)) {
        for (const arg of node.arguments) {
          if (ts.isIdentifier(arg)) {
            if (fixedAliases.has(arg.text)) self += 1
            else if (mutableAliases.has(arg.text)) mutableWalked = true
          }
        }
      }
    }
    if (
      (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) &&
      ts.isIdentifier(node.expression)
    ) {
      if (fixedAliases.has(node.expression.text)) self += 1
      else if (mutableAliases.has(node.expression.text)) mutableWalked = true
    }
    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
      if (fixedAliases.has(node.expression.text)) self += 1
      else if (mutableAliases.has(node.expression.text)) mutableWalked = true
    }
    ts.forEachChild(node, child => {
      self += visit(child, inLoop)
    })
    return self
  }

  return visit(fn.body, false) + (mutableWalked ? 1 : 0)
}

/** Tracked TypeScript files under `src`: untracked work in flight is not the census's to judge. */
const trackedSrcFiles = (): ReadonlyArray<string> =>
  execFileSync('git', ['ls-files', 'src'], { cwd: packageDir, encoding: 'utf8' })
    .split(/\r?\n/)
    .map(file => file.replace(/^src\//, ''))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))

const scan = (): {
  readonly rawOptions: ReadonlyArray<string>
  readonly doubleOptions: ReadonlyArray<string>
  readonly doubleWalks: ReadonlyArray<string>
} => {
  const files = trackedSrcFiles()
  const infos = new Map<string, ModuleInfo>()
  for (const file of files) infos.set(file, infoOf(file, readSource(file)))
  const publics = publicNamesOf(infos, read('package.json'))

  // 1. Raw reads of options.{foreign,rewritePolicy,facts} outside shared readers
  const rawOptions = new Map<string, Set<string>>()
  for (const [file, { sf }] of infos) {
    if (SHARED_READERS.has(file)) continue
    const visit = (node: ts.Node, snapshotted: Set<string>): void => {
      let nextSnap = snapshotted
      if (ts.isFunctionLike(node) && 'body' in node && node.body !== undefined) {
        nextSnap = new Set(snapshotted)
        for (const p of node.parameters) {
          if (ts.isIdentifier(p.name)) {
            const typeText = p.type !== undefined ? p.type.getText(sf) : ''
            if (SNAPSHOTTED_TYPE.test(typeText)) nextSnap.add(p.name.text)
            else nextSnap.delete(p.name.text)
          }
        }
      }
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer !== undefined &&
        SNAPSHOTTED_CALL.test(node.initializer.getText(sf))
      ) {
        nextSnap.add(node.name.text)
      }
      if (ts.isPropertyAccessExpression(node) && RAW_OPTION_FIELDS.has(node.name.text)) {
        const expr = unwrapCast(node.expression)
        const hit =
          (ts.isIdentifier(expr) && RAW_OPTION_NAMES.has(expr.text) && !nextSnap.has(expr.text)) ||
          (ts.isElementAccessExpression(expr) &&
            ts.isIdentifier(expr.expression) &&
            expr.expression.text === 'args')
        if (hit) {
          const key = `${file}#${declarationOf(node)}`
          const set = rawOptions.get(key) ?? new Set<string>()
          set.add(node.name.text)
          rawOptions.set(key, set)
        }
      }
      if (
        ts.isVariableDeclaration(node) &&
        ts.isObjectBindingPattern(node.name) &&
        node.initializer !== undefined
      ) {
        const init = unwrapDefaultExpr(node.initializer)
        if (ts.isIdentifier(init) && RAW_OPTION_NAMES.has(init.text) && !nextSnap.has(init.text)) {
          for (const el of node.name.elements) {
            const prop =
              el.propertyName !== undefined
                ? el.propertyName.getText(sf)
                : ts.isIdentifier(el.name)
                  ? el.name.text
                  : undefined
            if (prop !== undefined && RAW_OPTION_FIELDS.has(prop)) {
              const key = `${file}#${declarationOf(node)}`
              const set = rawOptions.get(key) ?? new Set<string>()
              set.add(prop)
              rawOptions.set(key, set)
            }
          }
        }
      }
      ts.forEachChild(node, child => visit(child, nextSnap))
    }
    visit(sf, new Set())
  }

  // Collect top-level public functions reachable from package.json exports
  const publicFns: Array<{
    readonly file: string
    readonly sf: ts.SourceFile
    readonly name: string
    readonly fn: ts.FunctionLikeDeclarationBase
  }> = []
  for (const [file, { sf }] of infos) {
    const pubs = publics.get(file)
    if (pubs === undefined || pubs.size === 0) continue
    for (const st of sf.statements) {
      if (
        ts.isFunctionDeclaration(st) &&
        st.name !== undefined &&
        pubs.has(st.name.text) &&
        st.body !== undefined
      ) {
        publicFns.push({ file, sf, name: st.name.text, fn: st })
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || !pubs.has(d.name.text) || d.initializer === undefined)
            continue
          let init: ts.Expression = d.initializer
          while (
            ts.isParenthesizedExpression(init) ||
            ts.isAsExpression(init) ||
            ts.isSatisfiesExpression(init)
          )
            init = init.expression
          if (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
            publicFns.push({ file, sf, name: d.name.text, fn: init })
        }
      }
    }
  }

  // 2. Public function reading the same option field >= 2 times on one path
  const doubleOptions = new Map<string, ReadonlyArray<string>>()
  for (const { file, sf, name, fn } of publicFns) {
    for (const p of fn.parameters) {
      if (!ts.isIdentifier(p.name)) continue
      const pname = p.name.text
      const typeText = p.type !== undefined ? p.type.getText(sf) : ''
      if (!/^(options|opts)$/.test(pname) && !/Options\b/.test(typeText)) continue
      const reads = maxFieldReads(fn, pname, sf)
      const dupes = [...reads]
        .filter(([, n]) => n >= 2)
        .map(([k]) => k)
        .sort()
      if (dupes.length > 0) doubleOptions.set(`${file}#${name}`, dupes)
    }
  }

  // 3. Public function walking caller state/input/supplied/partial/rows twice without one snapshot
  const doubleWalks = new Map<string, ReadonlyArray<string>>()
  for (const { file, sf, name, fn } of publicFns) {
    if (SHARED_SNAPSHOT_RE.test(fn.getText(sf))) continue
    const hits: Array<string> = []
    for (const p of fn.parameters) {
      if (!ts.isIdentifier(p.name)) continue
      const pname = p.name.text
      if (!CALLER_PARAMS.has(pname)) continue
      const typeText = p.type !== undefined ? p.type.getText(sf) : ''
      if (NON_CALLER_PARAM_TYPE.test(typeText)) continue
      const walks = maxCallerWalks(fn, pname, sf)
      const dupFields = [...maxFieldReads(fn, pname, sf)]
        .filter(([, n]) => n >= 2)
        .map(([k]) => k)
        .sort()
      if (walks >= 2 || dupFields.length > 0) {
        hits.push(dupFields.length > 0 ? `${pname} (fields: ${dupFields.join(', ')})` : pname)
      }
    }
    if (hits.length > 0) doubleWalks.set(`${file}#${name}`, hits.sort())
  }

  return {
    rawOptions: [...rawOptions]
      .map(([place, fields]) => `${place}: ${[...fields].sort().join(', ')}`)
      .sort(),
    doubleOptions: [...doubleOptions]
      .map(([place, fields]) => `${place}: ${fields.join(', ')}`)
      .sort(),
    doubleWalks: [...doubleWalks].map(([place, params]) => `${place}: ${params.join(', ')}`).sort(),
  }
}

const listed = (rows: ReadonlyArray<CensusRow>): ReadonlyArray<string> =>
  rows.map(row => `${row.file}#${row.fn}: ${row.detail}`).sort()

describe('read-once hostile-JS boundary census (Rule 35)', () => {
  const found = scan()

  test('no raw reads of options.foreign, options.rewritePolicy or options.facts outside the shared readers beyond the table', () => {
    expect(found.rawOptions).toEqual(listed(RAW_OPTION_READS))
  })

  test('no public function reads the same option field twice on one path beyond the table', () => {
    expect(found.doubleOptions).toEqual(listed(DOUBLE_OPTION_READS))
  })

  test('no public function walks a caller state, input, supplied, partial or rows twice without one snapshot beyond the table', () => {
    expect(found.doubleWalks).toEqual(listed(DOUBLE_CALLER_WALKS))
  })

  test('every table row names its file, function, detail, and why', () => {
    for (const rows of [RAW_OPTION_READS, DOUBLE_OPTION_READS, DOUBLE_CALLER_WALKS]) {
      const seen = new Set<string>()
      for (const row of rows) {
        const key = `${row.file}#${row.fn}`
        expect(seen.has(key), `duplicate row ${key}`).toBe(false)
        seen.add(key)
        expect(row.file.endsWith('.ts'), key).toBe(true)
        expect(row.fn.length, key).toBeGreaterThan(0)
        expect(row.detail.length, key).toBeGreaterThan(0)
        expect(row.why.length, key).toBeGreaterThan(20)
      }
    }
  })
})
