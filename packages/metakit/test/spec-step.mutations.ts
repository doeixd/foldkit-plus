/**
 * Mutations of the reference and the independent row reads the specification's comparison kills (W12
 * item 78 (b)): at least one per stage of a step, and the two rules of
 * evaluation it states apart (a refusal before null, and which refusal is
 * first). Each runs `spec-step.test.ts` alone, so a kill is the
 * specification's own and not another reader's.
 *
 * Run: `pnpm mutate packages/metakit/test/spec-step.mutations.ts`
 */
const tests = ['packages/metakit/test/spec-step.test.ts']
const step = '../src/transitionStep.ts'
const order = '../src/writeStepOrder.ts'
const writeOrder =
  "export const WriteOrder = ['Variant', 'InsideOption', 'MissingParent', 'Hold', 'Mutate'] as const"

const read = '../src/termText.ts'

export default [
  {
    name: 'reverse two successful declared emits',
    edits: [
      {
        file: './spec/step.ts',
        find: 'const [first] = refusals',
        replace:
          'if (transition.emits.every(entry => entry.destination !== undefined)) emitted.reverse()\n  const [first] = refusals',
      },
    ],
    tests,
  },
  {
    name: 'the step sweep confuses a declared record with its logical fields',
    edits: [{ file: './spec/step.ts', find: 'return [stored]', replace: 'return [record]' }],
    tests,
  },
  {
    name: 'the step sweep loses the place of a failed emit check',
    edits: [
      {
        file: './spec/step.ts',
        find: "Refused.named('ill-typed', 'emit')",
        replace: "Refused.named('ill-typed', 'write')",
      },
    ],
    tests,
  },
  {
    name: 'the spec reads every field to test the presence of a row',
    edits: [
      {
        file: './spec/evaluate.ts',
        find: 'return element.read(asList)',
        replace: 'return element.read(false)',
      },
    ],
    tests,
  },
  {
    name: 'the spec forgets the open place inside a declared Option',
    edits: [
      {
        file: './spec/held.ts',
        find: 'const undescribed = !isOpen(declared)',
        replace: 'const undescribed = true',
      },
    ],
    tests,
  },
  {
    name: 'the spec chooses the union member after opening a row',
    edits: [
      {
        file: './spec/held.ts',
        find: 'isOption(held) ? insidesOf(place) : place',
        replace: '[...place, ...insidesOf(place)]',
      },
    ],
    tests,
  },
  {
    name: 'a scalar row is opened as if no Schema declared its place',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: "isUndeclared(elementOf(list.ast.value, position)) ? 'value' : 'exact'",
        replace: "isUndeclared(elementOf(list.ast.value, position)) ? 'value' : 'storage'",
      },
    ],
    tests,
  },
  {
    name: 'a tuple gives the same place to every dynamic index',
    edits: [
      {
        file: '../src/readWhole.ts',
        find: 'childOf(list, `${position.index}`, () => position.length)',
        replace: "childOf(list, '0', () => position.length)",
      },
    ],
    tests,
  },
  {
    name: 'a list that holds half a character is stored with another item',
    edits: [
      {
        file: read,
        find: '    return out ?? part',
        replace: `    if (list && Array.isArray(out) && part.some(row =>
      row === '\\ud800' || (typeof row === 'object' && row !== null && Object.values(row).includes('\\ud800'))
    )) return [...out, 0]
    return out ?? part`,
      },
    ],
    tests,
  },
  {
    name: 'a key that holds half a character is dropped',
    edits: [
      {
        file: read,
        find: '      if (leaves) continue',
        replace: "      if (leaves || key === '\\ud800') continue",
      },
    ],
    tests,
  },
  {
    name: 'the input is checked by nothing',
    edits: [
      {
        file: step,
        find: `        const admitted = admission(transition, stage, env[part], frame)
        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)`,
        replace: `        const admitted = admission(transition, stage, env[part], frame)
        if (Result.isFailure(admitted)) { if (stage === 'Input') break; return Result.fail(admitted.failure) }`,
      },
    ],
    tests,
  },
  {
    name: 'the supplied values are checked by nothing',
    edits: [
      {
        file: step,
        find: `        const admitted = admission(transition, stage, env[part], frame)
        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)`,
        replace: `        const admitted = admission(transition, stage, env[part], frame)
        if (Result.isFailure(admitted)) { if (stage === 'Supplied') break; return Result.fail(admitted.failure) }`,
      },
    ],
    tests,
  },
  {
    name: 'the start is checked by nothing',
    edits: [
      {
        file: step,
        find: 'if (Result.isFailure(copied)) return Result.fail(copied.failure)',
        replace: 'if (Result.isFailure(copied)) break',
      },
    ],
    tests,
  },
  {
    name: 'the start is checked before the input',
    edits: [
      {
        file: order,
        find: `export const StepOrder = [
  'Input',
  'Supplied',
  'State',`,
        replace: `export const StepOrder = [
  'State',
  'Input',
  'Supplied',`,
      },
    ],
    tests,
  },
  {
    name: 'a guard that refuses lets the step go on',
    edits: [
      {
        file: step,
        find: 'if (refused !== undefined) return Result.fail(refused)',
        replace:
          "if (refused !== undefined && refused.why._tag === 'Guard') return Result.fail(refused)",
      },
    ],
    tests,
  },
  {
    name: "the emits are evaluated before the writes' values",
    edits: [
      {
        file: order,
        find: `  'WriteValues',
  'EmitValues',
  'Writes',
  'Written',
] as const`,
        replace: `  'EmitValues',
  'WriteValues',
  'Writes',
  'Written',
] as const`,
      },
    ],
    tests,
  },
  {
    name: 'the last refusal decides, not the first',
    edits: [
      {
        file: step,
        find: 'const refusal = refusals[0]',
        replace: 'const refusal = refusals[refusals.length - 1]',
      },
    ],
    tests,
  },
  {
    name: "a write's value is held before its parent is looked for",
    edits: [
      {
        file: order,
        find: writeOrder,
        replace:
          "export const WriteOrder = ['Variant', 'InsideOption', 'Hold', 'MissingParent', 'Mutate'] as const",
      },
    ],
    tests,
  },
  {
    name: 'a write under a variant that is not held is not refused',
    edits: [
      {
        file: step,
        find: 'problem = variantProblem(before, computedValue, write.variant)',
        replace: 'problem = Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'what the writes left is checked by nothing',
    edits: [
      {
        file: step,
        find: 'if (Result.isFailure(checked)) return Result.fail(checked.failure)',
        replace: 'if (Result.isFailure(checked)) break',
      },
    ],
    tests,
  },
  {
    name: 'a write that stores what is held makes a new state',
    edits: [
      { file: step, find: 'next = put.success', replace: 'next = { ...current, ...put.success }' },
    ],
    tests,
  },
  {
    name: 'an equal value written afresh is compared deeply and is no change',
    edits: [
      {
        file: step,
        find: 'next = put.success',
        replace:
          'next = JSON.stringify(put.success) === JSON.stringify(current) ? current : put.success',
      },
    ],
    tests,
  },
  {
    name: 'a null decides before a refusal',
    edits: [
      {
        file: '../src/nodeOps.ts',
        find: "  if (op.nulls === 'strict') {\n    for (let index = 0; index < values.length; index++)\n      if (isRefusal(values[index])) return values[index]",
        replace:
          "  if (op.nulls === 'strict') {\n    for (let index = 0; index < values.length; index++) if (values[index] === null) return null\n    for (let index = 0; index < values.length; index++)\n      if (isRefusal(values[index])) return values[index]",
      },
    ],
    tests,
  },
]
