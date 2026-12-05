const guard = ['packages/metakit/test/w2-r1-guard.test.ts']
const expansion = ['packages/metakit/test/w2-r1-expansion.test.ts']

export default [
  {
    name: 'the guard drops tagged union membership',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '      compare(inOp, tag, values),\n',
        replace: '',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guard drops required field presence',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '        return [isNotNullNode(field), ...rules]',
        replace: '        return rules',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guard accepts a required nullable field it cannot check for presence',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '        if (!optional && plan.nullable) {',
        replace: '        if (false && !optional && plan.nullable) {',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guard drops the element fold',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '      return [rowsOver(everyFold, target, { binder, where })]',
        replace: '      return []',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guard ignores an unread element check',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: "          const rules = member.conditions(value, terms, [...at, '*'])",
        replace: '          const rules = []',
      },
    ],
    tests: guard,
  },
  {
    name: 'expansion omits literal parameter guards',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'for (const cond of planConditions(plan, argNode, GuardSubject.Param({ name }), integer)) {',
        replace:
          'for (const cond of integer === deferredInteger ? [] : planConditions(plan, argNode, GuardSubject.Param({ name }), integer)) {',
      },
    ],
    tests: expansion,
  },
  {
    name: 'expansion drops an unused argument that may refuse',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: '          } else {\n            return Node.Call({ op, args: expandedArgs })\n          }',
        replace: '          }',
      },
    ],
    tests: expansion,
  },
  {
    name: 'ensures leaves a whole params read in the caller environment',
    edits: [
      {
        file: '../src/fnSubstitute.ts',
        find: '      if (head === undefined) {\n        const entries: Array<readonly [string, unknown]> = []',
        replace:
          '      if (head === undefined) return Option.none()\n      {\n        const entries: Array<readonly [string, unknown]> = []',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guard requires a non-null optional parameter',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '    if (!optional && !plan.nullable) {',
        replace: '    if (!plan.nullable) {',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guard substitutes the encoded literal',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: 'Node.Lit({ value: decode(node.value) })',
        replace: '(decode(node.value), node)',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guard silently accepts a transformed symbolic argument',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '    if (needsDecoding) {',
        replace: '    if (false && needsDecoding) {',
      },
    ],
    tests: guard,
  },
  {
    name: 'guards discharge isInt for unsafe integer literals',
    edits: [
      {
        file: '../src/ops/integerTerm.ts',
        find: 'Number.isSafeInteger(node.value)',
        replace: 'Number.isInteger(node.value)',
      },
    ],
    tests: [...guard, ...expansion],
  },
]
