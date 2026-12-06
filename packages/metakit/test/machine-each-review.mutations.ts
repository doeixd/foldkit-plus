/**
 * Mutations for the `Machine.each` reader-review fixes (H1–H9, M2–M5, L3):
 *   `pnpm mutate packages/metakit/test/machine-each-review.mutations.ts`
 */
const tests = ['packages/metakit/test/machine-each-review.test.ts']
const each = '../src/machineEach.ts'
const fold = '../src/machineEachFold.ts'
const input = '../src/machineEachInput.ts'
const substitute = '../src/machineEachSubstitute.ts'

export default [
  {
    name: 'H1: whole-state writes (target: []) are silently dropped again',
    edits: [
      {
        file: substitute,
        find: '  if (wholeWrite !== undefined) {',
        replace: '  if (false && wholeWrite !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'H1: whole-state Rec.make writes null instead of deleting an omitted optionalKey',
    edits: [
      {
        file: substitute,
        find: '            : ([property.name, Node.Lit({ value: Absent })] as const)',
        replace: '            : ([property.name, Node.Lit({ value: null })] as const)',
      },
    ],
    tests,
  },
  {
    name: 'H1: opaque whole-state write skips steppedField',
    edits: [
      {
        file: substitute,
        find: '    if (holdsOpaque(wholeWrite.value.node)) {',
        replace: '    if (false && holdsOpaque(wholeWrite.value.node)) {',
      },
    ],
    tests,
  },
  {
    name: 'H2: eachPatchFold skips variantRefusal check',
    edits: [
      {
        file: fold,
        find: '        if (Option.isSome(variant)) {\n          return firstEmitRefusal(packed, plan, rowEnv, run) ?? wrapRefused(variant.value)\n        }',
        replace:
          '        if (false && Option.isSome(variant)) {\n          return firstEmitRefusal(packed, plan, rowEnv, run) ?? wrapRefused(variant.value)\n        }',
      },
    ],
    tests,
  },
  {
    name: 'H2: eachPatchFold skips unwritableAt check',
    edits: [
      {
        file: fold,
        find: '        if (Option.isSome(unwritable)) {\n          return firstEmitRefusal(packed, plan, rowEnv, run) ?? wrapRefused(unwritable.value)\n        }',
        replace:
          '        if (false && Option.isSome(unwritable)) {\n          return firstEmitRefusal(packed, plan, rowEnv, run) ?? wrapRefused(unwritable.value)\n        }',
      },
    ],
    tests,
  },
  {
    name: 'H2: eachPatchFold ignores Evaluation refusal from writeCheck RHS before Unwritable',
    edits: [
      {
        file: fold,
        find: '      const value = run(packed[i]!, rowEnv)\n      if (Node.isRefusal(value)) return value',
        replace:
          '      const value = run(packed[i]!, rowEnv)\n      if (false && Node.isRefusal(value)) return value',
      },
    ],
    tests,
  },
  {
    name: 'H3: declared set holds (Sets.of) are not attached to patched fields',
    edits: [
      {
        file: fold,
        find: '      if (readers.set !== undefined) {\n        holds = readers.set(',
        replace: '      if (false && readers.set !== undefined) {\n        holds = readers.set(',
      },
    ],
    tests,
  },
  {
    name: 'H4: keyed list holds (Arr.keyed) are not attached to patched fields',
    edits: [
      {
        file: fold,
        find: '        readers.keyed === undefined ? Option.none() : readers.keyed(rowAst, [field])',
        replace: '        Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H5/H6: colliding key field in child input is flattened instead of nested',
    edits: [
      {
        file: input,
        find: '  const nested = Option.isSome(keyPropertyOf(childSchema.ast, key))',
        replace: '  const nested = false',
      },
    ],
    tests,
  },
  {
    name: 'H7: writing an optionalKey below row top is accepted instead of refused',
    edits: [
      {
        file: substitute,
        find: '        if (absenceOf(property.type).forms.omitted) {',
        replace: '        if (entry === undefined && absenceOf(property.type).forms.omitted) {',
      },
    ],
    tests,
  },
  {
    name: 'H8: duplicate matching keys on a plain array are not refused',
    edits: [
      {
        file: fold,
        find: '            if (matchCount === 1) {\n              matched = element\n            } else {',
        replace:
          '            if (matchCount >= 1) {\n              matched = element\n            } else {',
      },
    ],
    tests,
  },
  {
    name: 'H9: child guard return value is collapsed to boolean instead of returned raw',
    edits: [
      {
        file: fold,
        find: '          return run(where.then, withEach(env, found.value, rows.binder))',
        replace:
          '          return run(where.then, withEach(env, found.value, rows.binder)) === true',
      },
    ],
    tests,
  },
  {
    name: 'M2: single-member union is not unwrapped in keyPropertyOf',
    edits: [
      {
        file: input,
        find: '    if (SchemaAST.isUnion(current) && current.types.length === 1) {',
        replace: '    if (false && SchemaAST.isUnion(current) && current.types.length === 1) {',
      },
    ],
    tests,
  },
  {
    name: 'M4: outer key is not stripped from input handed to opaque children',
    edits: [
      {
        file: input,
        find: "  if (input === null || typeof input !== 'object' || !Object.hasOwn(input, key)) return input",
        replace: '  return input',
      },
    ],
    tests,
  },
  {
    name: 'M5: union with diverging sub-structs is not refused at definition',
    edits: [
      {
        file: substitute,
        find: '      tagged.members.some(member => declaresShallow(member, below) && !declaresTree(member, below))',
        replace: '      false',
      },
    ],
    tests,
  },
  {
    name: 'L3: structured Key.by check in eachAt is skipped',
    edits: [
      {
        file: each,
        find: '  if (keyDeclarationOfNode(list.node)?.structured !== undefined) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
]
