/**
 * Judging rows one at a time, broken in turn:
 * `pnpm mutate packages/entity/test/evaluateEach.mutations.ts`.
 */
export default [
  {
    name: 'judging ignores the table it is given',
    edits: [
      {
        file: '../src/evaluate.ts',
        find: `const operators = options.operators ?? kernelOperators
  const { context } = options
  assertSupported(body, operators)
  const terms = orderFor(body, input)
  checkTerms`,
        replace: `const operators = kernelOperators
  const { context } = options
  assertSupported(body, operators)
  const terms = orderFor(body, input)
  checkTerms`,
      },
    ],
    tests: ['packages/entity/test/evaluateEach.test.ts'],
  },
  {
    name: 'a refused row refuses the run',
    edits: [
      {
        file: '../src/evaluate.ts',
        find: '!(error instanceof QueryEvaluateError) ||',
        replace: 'true ||',
      },
    ],
    tests: ['packages/entity/test/evaluateEach.test.ts'],
  },
  {
    name: 'an input holding a NUL is set aside per row',
    edits: [
      {
        file: '../src/given.ts',
        find: 'if (isUnportable(own(input, name)))',
        replace: 'if (false)',
      },
    ],
    tests: ['packages/entity/test/evaluateEach.test.ts'],
  },
  {
    name: 'an input the body does not read is checked too',
    edits: [
      {
        file: '../src/given.ts',
        find: 'if (isUnportable(own(input, name)))',
        replace: 'if (isUnportable(Object.values(input)))',
      },
    ],
    tests: ['packages/entity/test/evaluateEach.test.ts'],
  },
  {
    name: 'an order alternative the input did not choose is read too',
    edits: [
      {
        file: '../src/evaluate.ts',
        find: '  checkTermsGiven(terms, input)',
        replace: '  checkGiven(body.orderBy, body.orderBy, input)',
      },
    ],
    tests: ['packages/entity/test/evaluateEach.test.ts'],
  },
  {
    name: 'a refused order key is still kept',
    edits: [
      {
        file: '../src/evaluate.ts',
        find: 'keyed.push({ row, keys: keysOf(row, terms, scope) })',
        replace: 'keyed.push({ row, keys: [] })',
      },
    ],
    tests: ['packages/entity/test/evaluateEach.test.ts'],
  },
  {
    name: 'order kinds across rows go unchecked',
    edits: [
      {
        file: '../src/evaluate.ts',
        find: `    terms,
    body.entity.name,
  )
  return {`,
        replace: `    [],
    body.entity.name,
  )
  return {`,
      },
    ],
    tests: ['packages/entity/test/evaluateEach.test.ts'],
  },
  {
    name: 'matched rows are left unordered',
    edits: [
      {
        file: '../src/evaluate.ts',
        find: `matched: keyed
      .sort((left, right) => byTerms(terms, left.keys, right.keys))`,
        replace: 'matched: keyed',
      },
    ],
    tests: ['packages/entity/test/evaluateEach.test.ts'],
  },
]
