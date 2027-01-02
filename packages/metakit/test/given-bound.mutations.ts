const tests = ['packages/metakit/test/given-bound.test.ts']

/** `file` asks nothing of what it is given: `find`, one call of the check, is `value` alone. */
const unasked = (file: string, find: string, value: string) => ({
  name: `${file} takes any value: ${value}`,
  edits: [{ file: `../src/${file}`, find, replace: value }],
  tests,
})
const check = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/givenBound.ts', find, replace }],
  tests,
})

export default [
  check(
    'a value that is no whole number is a bound',
    'isSafeInteger(value) && value >= 0',
    '!(value < 0)',
  ),
  check(
    'a negative number is a bound',
    'isSafeInteger(value) && value >= 0',
    'isSafeInteger(value)',
  ),
  check(
    '0 is no bound',
    '(isSafeInteger(value) && value >= 0)',
    '(isSafeInteger(value) && value > 0)',
  ),
  check('Infinity is refused', 'value === Infinity || ', ''),
  check(
    'a time that is no number is a bound',
    "typeof value === 'number' && value >= 0 ? value : refused(name, 'a number",
    "!(value < 0) ? value : refused(name, 'a number",
  ),
  check(
    'a time may have no fraction',
    "typeof value === 'number' && value >= 0 ?",
    '(value === Infinity || isSafeInteger(value)) && value >= 0 ?',
  ),
  check('a text is shown', "typeof value === 'number' ? value : `a ${typeof value}`", 'value'),
  ...['maxDepth', 'maxNodes'].map(name =>
    unasked(
      'artifactLimits.ts',
      `givenBound('limits.${name}', limits?.${name} ?? otherwise.${name})`,
      `limits?.${name} ?? otherwise.${name}`,
    ),
  ),
  unasked(
    'artifactLimits.ts',
    `givenBound(
    'limits.maxStringLength',
    limits?.maxStringLength ?? otherwise.maxStringLength,
  )`,
    'limits?.maxStringLength ?? otherwise.maxStringLength',
  ),
  unasked('bundle.ts', 'Object.freeze(resolveLimits(limits))', 'limits'),
  unasked(
    'conformanceMigration.ts',
    "givenBound('samples', options?.samples ?? 200)",
    'options?.samples ?? 200',
  ),
  unasked('historyTake.ts', "givenBound('maxBytes', limits.maxBytes)", 'limits.maxBytes'),
  unasked('historyTake.ts', "givenBound('maxDepth', limits.maxDepth)", 'limits.maxDepth'),
  {
    name: 'a limit of a history is asked before the Effect runs',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: 'Effect.suspend(() => Effect.fromResult(takeHistoryText(json, options))).pipe(',
        replace: 'Effect.fromResult(takeHistoryText(json, options)).pipe(',
      },
    ],
    tests,
  },
  unasked(
    'hostJs.ts',
    'const limits = resolveLimits(options?.limits, profile.limits)',
    'const limits = { ...profile.limits, ...options?.limits }',
  ),
  unasked('change.ts', "givenBound('budget.questions', questions)", 'questions'),
  unasked('change.ts', "givenMillis('budget.millis', millis)", 'millis'),
  unasked(
    'conformanceLowerings.ts',
    "givenBound('samples', options.samples ?? 24)",
    'options.samples ?? 24',
  ),
  unasked(
    'fnCombinators.ts',
    `givenBound(
    'Fn.iterate maxNodes',
    options?.maxNodes ?? DEFAULT_MAX_EXPANSION_NODES,
  )`,
    'options?.maxNodes ?? DEFAULT_MAX_EXPANSION_NODES',
  ),
  unasked(
    'operationDerived.ts',
    `givenBound(
    'Operation.expandDerived maxNodes',
    options?.maxNodes ?? DEFAULT_MAX_DERIVED_NODES,
  )`,
    'options?.maxNodes ?? DEFAULT_MAX_DERIVED_NODES',
  ),
  ...['mutantExpr.ts', 'mutantTransition.ts'].map(file =>
    unasked(
      file,
      "givenBound('maxMutants', options?.maxMutants ?? DEFAULT_EXPR_MAX_MUTANTS)",
      'options?.maxMutants ?? DEFAULT_EXPR_MAX_MUTANTS',
    ),
  ),
  unasked(
    'mutantExpr.ts',
    "givenBound('maxDepth', options?.maxDepth ?? DEFAULT_MAX_DEPTH)",
    'options?.maxDepth ?? DEFAULT_MAX_DEPTH',
  ),
  unasked(
    'mutantMachine.ts',
    "givenBound('maxMutants', options?.maxMutants ?? DEFAULT_MACHINE_MAX_MUTANTS)",
    'options?.maxMutants ?? DEFAULT_MACHINE_MAX_MUTANTS',
  ),
  unasked(
    'mutantReport.ts',
    "givenBound('prove.maxProofs', prove?.maxProofs ?? DEFAULT_MAX_PROOFS)",
    'prove?.maxProofs ?? DEFAULT_MAX_PROOFS',
  ),
  unasked(
    'mutantReport.ts',
    "givenMillis('prove.timeoutMs', prove?.timeoutMs ?? DEFAULT_TIMEOUT_MS)",
    'prove?.timeoutMs ?? DEFAULT_TIMEOUT_MS',
  ),
  unasked(
    'prove/solve.ts',
    "givenMillis('timeoutMs', options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)",
    'options?.timeoutMs ?? DEFAULT_TIMEOUT_MS',
  ),
  unasked(
    'prove/diffDirection.ts',
    `givenMillis(
    'totalTimeoutMs',
    options?.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS,
  )`,
    'options?.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS',
  ),
  unasked(
    'toolingVerify.ts',
    "givenMillis('timeoutMs', options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)",
    'options?.timeoutMs ?? DEFAULT_TIMEOUT_MS',
  ),
  unasked(
    'toolingVerify.ts',
    `givenMillis(
    'totalTimeoutMs',
    options?.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS,
  )`,
    'options?.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS',
  ),
  {
    name: 'an endless limit of a host batch is handed to Schema as it is',
    edits: [{ file: '../src/hostBatch.ts', find: 'max === Infinity ?', replace: 'max < 0 ?' }],
    tests,
  },
  {
    name: 'an endless solver timeout is handed to Z3 as it is',
    edits: [
      { file: '../src/prove/solve.ts', find: 'Math.min(Z3_NO_TIMEOUT, ', replace: 'Math.max(1, ' },
    ],
    tests,
  },
  {
    name: 'a budget is refused before the plan runs',
    edits: [
      { file: '../src/change.ts', find: 'budget: boundedBudget(budget),', replace: 'budget,' },
      {
        file: '../src/change.ts',
        find: "const budget = snapshotBudget(partOf(options, 'budget'))",
        replace: "const budget = boundedBudget(snapshotBudget(partOf(options, 'budget')))",
      },
    ],
    tests,
  },
]
