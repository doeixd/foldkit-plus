/**
 * A published function that takes a table or a policy without asking whether
 * this copy made it: `pnpm mutate packages/metakit/test/option-takers.mutations.ts`.
 */
const tests = ['packages/metakit/test/option-takers.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
/** The options as the caller wrote them, asked nothing. */
const raw = '({ ok: true, ...(options as object) } as any)'

export default [
  mutation(
    'SQL reads supplied on the prototype chain',
    'sqlStatements.ts',
    "const supplied = givenOption(options, 'supplied', 'supplied')",
    'const supplied = {ok:true,value:options?.supplied}',
  ),
  mutation(
    'stored SQL binds the live supplied record',
    'sqlStoredCompile.ts',
    'supplied: admitted.supplied,',
    'supplied: options?.supplied,',
  ),

  mutation(
    'the checker asks for the goal again at replay',
    'abstract/check.ts',
    'goalCounterexample(state, stateSchema, own, assume, goal)',
    'goalCounterexample(state, stateSchema, own, assume, options.goal.node)',
  ),
  mutation(
    'a copied expression becomes a goal',
    'abstract/invariant.ts',
    'if (!isExpr(value)) throw Node.unmadePart',
    'if (false) throw Node.unmadePart',
  ),
  mutation(
    'a copied assumption becomes evidence',
    'optionReads.ts',
    'if (!isExpr(value)) throw new Error()',
    'if (false) throw new Error()',
  ),
  mutation(
    'a slice inherits its scope',
    'abstract/factSource.ts',
    'd = descriptorOf(table, slice)',
    'd = {value: Reflect.get(table,slice)}',
  ),

  mutation(
    'a numeric constructor uses the live property after validating its descriptor',
    'optionReads.ts',
    'if (accepts(value)) return value',
    'if (accepts(value)) return Reflect.get(options, key)',
  ),
  mutation(
    'numeric options accept an inherited or accessor value',
    'optionReads.ts',
    'const { value } = orThrow(givenOption(options, key, key))',
    'const value = options === undefined ? undefined : Reflect.get(options, key)',
  ),
  mutation(
    'an option takes what nobody made',
    'optionReads.ts',
    'value === undefined || isAuthentic(kind, value)',
    'true',
  ),
  mutation(
    'an option behind a getter runs it',
    'optionReads.ts',
    "return hasOwn(found, 'value') ?",
    "if (found.get) return { ok: true, value: found.get.call(options) }\n    return hasOwn(found, 'value') ?",
  ),
  mutation(
    'an option behind a getter counts as none',
    'optionReads.ts',
    'value: found.value } : { ok: false }',
    'value: found.value } : { ok: true, value: undefined }',
  ),
  mutation(
    'an option that is inherited counts as none',
    'optionReads.ts',
    'return key in options ? { ok: false } : { ok: true, value: undefined }',
    'return { ok: true, value: undefined }',
  ),
  mutation(
    'options that throw when asked for one hold none',
    'optionReads.ts',
    '    if (found === undefined) return key in options ?',
    '    let inherits = false\n    try {\n      inherits = key in options\n    } catch {}\n    if (found === undefined) return inherits ?',
  ),
  mutation(
    'a backend of the caller’s own is handed no rewrite policy',
    'interpreterRun.ts',
    '([supplied, asked] as',
    '([supplied, { foreign: asked.foreign }] as',
  ),
  mutation(
    'a backend is handed options where a step was given none',
    'interpreterRun.ts',
    'options === undefined ? args : ',
    '',
  ),
  mutation(
    'a step in a backend goes on with the options nobody asked about',
    'interpreterBackend.ts',
    'const options = { foreign: mergeForeign(foreign, given, allowlist) }',
    'const options = Expr.RewritePolicy === undefined ? {} : (callerOptions as any)',
  ),
  mutation(
    'a step in a backend runs the options it was given where they are refused',
    'interpreterBackend.ts',
    'Effect.fromResult(stepForeign(callerOptions))',
    'Effect.succeed(callerOptions?.foreign)',
  ),
  mutation(
    'an observed step reads the options again',
    'transitionObserve.ts',
    '[args[0], given] as SuppliedArgs<Supplied>',
    'args',
  ),
  mutation(
    'an intent is put in line with options nobody asked about',
    'journalVisibleCore.ts',
    '): Result.Result<VisibleModel<M, Specs>, DuplicateIntentError> => {\n  const { foreign } = readerOptions(options)',
    `): Result.Result<VisibleModel<M, Specs>, DuplicateIntentError> => {\n  const { foreign } = ${raw}`,
  ),
  mutation(
    'the rules of a policy are proved with options nobody asked about',
    'prove/policy.ts',
    'const asked = orThrow(checked)',
    `const asked = ${raw}`,
  ),
  mutation(
    'a function reads the options again at each clause of its contract',
    'fnRun.ts',
    'if (Expr.evaluate(w, paramsVal, asked) !== true) {',
    'if (Expr.evaluate(w, paramsVal, options) !== true) {',
  ),
  mutation(
    'a rule is checked by options read again',
    'policyChecks.ts',
    'const base = new AbstractState([...baseHypotheses, notTarget.node], fields, undefined, asked)',
    'const base = new AbstractState([...baseHypotheses, notTarget.node], fields, undefined, readerOptions(options))',
  ),
  mutation(
    'a history takes the table of a layer without asking',
    'historyForeign.ts',
    'orThrow(read).value',
    'service.implementations',
  ),
  mutation(
    'a kept reduce fold is taken for made',
    'keptMakeFolds.ts',
    "if (!isAuthentic('reduction', spec)) throw",
    'if (false) throw',
  ),
  mutation(
    'a kept reduce fold can change after it was asked',
    'keptMakeFolds.ts',
    "_tag: 'Reduce', ...parts } as const)",
    "_tag: 'Reduce', ...parts } as const, {})",
  ),
  mutation(
    'the type of an asked option has no name a library can write',
    'build.ts',
    "export type { Authentic } from './made.js'",
    '',
  ),
  mutation(
    'a claim is applied by a policy nobody made',
    'ops/rewritePolicy.ts',
    "madePolicy(policy, 'RewritePolicy.applies').applies(",
    '(policy as any).applies(',
  ),
  mutation(
    'a diagnosis asks nothing of the table',
    'ops/rewritePolicy.ts',
    "askTable(foreign, 'RewritePolicy.diagnose')",
    'foreign as any',
  ),
  mutation(
    'the foreign layer keeps a table nobody made',
    'historyRunner.ts',
    "askTable(implementations, 'History.foreignLayer')",
    'implementations as any',
  ),
  mutation(
    'a language is tested with a table nobody made',
    'syntax.ts',
    "askTable(orThrow(asked).foreign, 'testLanguage')",
    'options.foreign as any',
  ),
  mutation(
    'a derived operation keeps options nobody asked about',
    'operationDerived.ts',
    'const { foreign } = readerOptions(given)',
    'const foreign = given.foreign as any',
  ),
  mutation(
    'a fold kept from its parts takes a policy nobody made',
    'keptMakeFolds.ts',
    'const rewritePolicy = givenPolicy(options)',
    'const rewritePolicy = options?.rewritePolicy as any',
  ),
  mutation(
    'the evidence of a pair is keyed by options nobody asked about',
    'pairsEvidence.ts',
    '= readerOptions(options)',
    `= ${raw}`,
  ),
  mutation(
    'a drop that drops nothing says nothing of its options',
    'journalVisibleCore.ts',
    '  intentId: string,\n  options?: { readonly foreign?: ForeignImplementations },\n): VisibleModel<M, Specs> => {\n  const { foreign } = readerOptions(options)',
    `  intentId: string,\n  options?: { readonly foreign?: ForeignImplementations },\n): VisibleModel<M, Specs> => {\n  const { foreign } = ${raw}`,
  ),
  mutation(
    'a reduction asks nothing of its options',
    'ops/reduceProperties.ts',
    'const { foreign, rewritePolicy } = readerOptions(options)',
    `const { foreign, rewritePolicy } = ${raw}`,
  ),
  mutation(
    'SQL asks nothing of its options',
    'sqlStatements.ts',
    "checkReaderOptions(options, 'implementations')",
    raw,
  ),
  mutation(
    'what is no record of options counts as none',
    'optionReads.ts',
    '    if (options === undefined) return { ok: true, value: undefined }',
    "    if (typeof options !== 'object' || options === null) return { ok: true, value: undefined }",
  ),
  mutation(
    'what MetaKit made in place of the options counts as none',
    'optionReads.ts',
    '      isArray(options) ||\n      madeAs(options) !== undefined',
    '      isArray(options)',
  ),
  mutation(
    'a policy in place of the options counts as none',
    'optionReads.ts',
    'madeAs(options) !== undefined',
    "isAuthentic('table', options)",
  ),
  mutation(
    'a list in place of the options counts as none',
    'optionReads.ts',
    '      isArray(options) ||\n',
    '',
  ),
  mutation(
    'the answer of checkReaderOptions can change',
    'optionReads.ts',
    'return freeze({\n    ok: true,',
    'return ((own: any) => own)({\n    ok: true,',
  ),
  mutation(
    'the answer holds every table as foreign',
    'optionReads.ts',
    '[table]: given.value,',
    'foreign: given.value,',
  ),
  mutation(
    'facts that cannot be read count as none',
    'exprRead.ts',
    '      { ...asked, facts: facts.value as FactSources<Env> | undefined }\n    : facts',
    '      { ...asked, facts: facts.value as FactSources<Env> | undefined }\n    : { ...asked, facts: undefined }',
  ),
  mutation(
    'the assumptions of a front are read as the caller wrote them',
    'passes/specialize.ts',
    "const { value } = orThrow(givenOption(options, 'assumptions', 'the assumptions'))",
    'const { assumptions: value } = options',
  ),
  mutation(
    'a migration in a journal reads its supplied values when its Effect runs',
    'journalMigrate.ts',
    'Effect.fromResult(given)',
    'Effect.fromResult(Result.map(suppliedOf(options), value => prepareRun(mm.state, value)))',
  ),
  mutation(
    'the migrations a log crosses read their supplied values when the Effect runs',
    'journalMigrate.ts',
    'const request = takeAtCall(() => {',
    'const request = Effect.sync(() => {',
  ),
  mutation(
    'a segment crosses a migration with the supplied values its Effect finds',
    'historyMigrate.ts',
    'Effect.fromResult(given)',
    'Effect.fromResult(Result.map(suppliedOf(options), value => prepareRun(mm.state, value)))',
  ),
  mutation(
    'the migration copies nested supplied fields only at execution',
    'migrationRun.ts',
    'runWithForeign(migration, from, () => checked, foreign)',
    'runWithForeign(migration, from, () => (void checked, checkSupplied(migration, supplied)), foreign)',
  ),
  mutation(
    'supplied values a migration cannot read count as none',
    'migrationRun.ts',
    "    : fail(MigrationWhy.Unreadable({ stage: 'Supplied', at: [] }))",
    '    : Result.succeed(undefined)',
  ),
  mutation(
    'a recorded step runs under the options, read again',
    'historyRecord.ts',
    'const stepped = stepWritten(transition, rec.state, input, supplied, implementations)',
    'const stepped = stepWritten(transition, rec.state, input, supplied, options as any)',
  ),
  mutation(
    'a journal reads the table of an append when its Effect runs',
    'journalOps.ts',
    'recordUnder(started, message, options, orThrow(asked).value)',
    'recordUnder(started, message, options, orThrow(readForeignOption(options)).value)',
  ),
  mutation(
    'a kept reduce fold asks for a table it does not read',
    'keptMakeFolds.ts',
    'const rewritePolicy = givenPolicy(options)',
    "const rewritePolicy = givenPolicy(options)\n  const table = (options as any)?.foreign\n  if (table !== undefined && !isAuthentic('table', table)) throw Node.unmadeOp(op.descriptor)",
  ),
  mutation(
    'a kept reduce fold is made of an operation nobody made',
    'keptMakeFolds.ts',
    "  if (!isAuthentic('op', descriptor)) throw Node.unmadeOp(descriptor)\n",
    '',
  ),
  mutation(
    'a reduction reads the claims of an operation nobody made',
    'ops/reduceProperties.ts',
    "  if (!isAuthentic('op', op)) throw Node.unmadeOp(op)\n",
    '',
  ),
  mutation(
    'a sandbox keeps the list of the caller',
    'interpreterLayers.ts',
    'allowedOps(allowedForeignOps)',
    'allowedForeignOps',
  ),
  mutation(
    'a sandbox lets an operation through that nobody made',
    'interpreterBackend.ts',
    '      if (unmade !== undefined) throw unmade\n',
    '',
  ),
  mutation(
    'a front reads what it knows at each term',
    'passes/specialize.ts',
    'residualize(term, partial, asked)',
    'residualize(term, options.partial, asked)',
  ),
  mutation(
    'a host asks at every call of a batch',
    'hostBatch.ts',
    'executeCall(request.program, asked, e.call)',
    'executeCall(request.program, checkReaderOptions(request.program), e.call)',
  ),
  mutation(
    'a language is tested with the options its Effect finds',
    'syntax.ts',
    'orThrow(asked).foreign',
    'orThrow(checkReaderOptions(options)).foreign',
  ),
  mutation(
    'a policy is proved with the options its Effect finds',
    'prove/policy.ts',
    'orThrow(checked)',
    'orThrow(checkReaderOptions(options))',
  ),
  {
    name: 'the search follows no part of an intersection',
    edits: [
      {
        file: 'support/publishedTakers.ts',
        find: 'if (type.isUnionOrIntersection())',
        replace: 'if (type.isUnion())',
      },
    ],
    tests: ['packages/metakit/test/option-takers.test.ts'],
  },
  {
    name: 'the search counts a member of a union a step further in than the union',
    edits: [
      {
        file: 'support/publishedTakers.ts',
        find: 'type.types.some(each => within(each, 0))',
        replace: 'type.types.some(each => within(each))',
      },
    ],
    tests,
  },
  mutation(
    'a step of a kept reduce runs a fold MetaKit did not make',
    'keptReduce.ts',
    "askReduce(state.spec, 'Kept.stepFold')",
    'state.spec',
  ),
  mutation(
    'a kept reduce fold MetaKit did not make is given a hash',
    'keptHash.ts',
    "askReduce(given, 'Artifact.keptFingerprint')",
    'given',
  ),
]
