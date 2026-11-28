/**
 * Mutation specification for `Operation.derived` & `Operation.expandDerived`.
 */
const tests = ['packages/metakit/test/derivedOperation.test.ts']

export default [
  {
    name: 'Operation.derived skips missing paramOrder check',
    edits: [
      {
        file: '../src/operation.ts',
        find: '  if (seen.size !== expectedKeys.length) {',
        replace: '  if (false && seen.size !== expectedKeys.length) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived skips maxNodes budget check',
    edits: [
      {
        file: '../src/operation.ts',
        find: '    if (budget > maxNodes) {',
        replace: '    if (false && budget > maxNodes) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived drops the result guard',
    edits: [
      {
        file: '../src/operation.ts',
        find: 'for (const cond of resultPlan.conditions(expandedBody, operationGuardTerms, [])) {',
        replace:
          'for (const cond of resultPlan.conditions(expandedBody, operationGuardTerms, []).slice(0, 0)) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived drops the argument guard',
    edits: [
      {
        file: '../src/operation.ts',
        find: 'conditions.push({ cond: ownNulls ? allowNull(argNode, cond) : cond, contract })',
        replace: 'void cond',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived skips the unread-check test',
    edits: [
      {
        file: '../src/operation.ts',
        find: `          for (const cond of resultPlan.conditions(expandedBody, operationGuardTerms, [])) {
            conditions.push({ cond: allowNull(expandedBody, cond), contract: \`\${key}: result\` })
          }`,
        replace: `          try {
            for (const cond of resultPlan.conditions(expandedBody, operationGuardTerms, [])) {
              conditions.push({ cond: allowNull(expandedBody, cond), contract: \`\${key}: result\` })
            }
          } catch (error) {
            if (!(error instanceof UnstatedGuard)) throw error
          }`,
      },
    ],
    tests,
  },
]
