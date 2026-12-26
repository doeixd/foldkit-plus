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
        find: '          if (val === undefined) return [property.name, Node.Lit({ value: Absent })] as const',
        replace:
          '          if (val === undefined) return [property.name, Node.Lit({ value: null })] as const',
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
        find: '        if (Option.isSome(variant)) return unwritable(check.target, variant.value)',
        replace:
          '        if (false && Option.isSome(variant)) return unwritable(check.target, variant.value)',
      },
    ],
    tests,
  },
  {
    name: 'H2: eachPatchFold skips unwritableAt check',
    edits: [
      {
        file: fold,
        find: '        if (Option.isSome(inside)) return unwritable(target, inside.value)',
        replace:
          '        if (false && Option.isSome(inside)) return unwritable(target, inside.value)',
      },
      {
        file: fold,
        find: '        if (Option.isSome(missing)) return unwritable(target, missing.value)',
        replace:
          '        if (false && Option.isSome(missing)) return unwritable(target, missing.value)',
      },
    ],
    tests,
  },
  {
    name: 'H2: eachPatchFold ignores Evaluation refusal from writeCheck RHS before Unwritable',
    edits: [
      {
        file: fold,
        find: '      const value = run(packed[i]!, rowEnv, fieldTakes(packed[i]!, plan.targets[i]!, rows.binder))\n      if (Node.isRefusal(value)) return value',
        replace:
          '      const value = run(packed[i]!, rowEnv, fieldTakes(packed[i]!, plan.targets[i]!, rows.binder))\n      if (false && Node.isRefusal(value)) return value',
      },
    ],
    tests,
  },
  {
    name: 'H3/H4: fieldHoldsOf skips Schema-driven row holds (Sets.of and nested Arr.keyed)',
    edits: [
      {
        file: fold,
        find: '    if (Option.isSome(compiled)) {\n      fieldHolds.set(field, compiled.value)\n    }',
        replace:
          '    if (false && Option.isSome(compiled)) {\n      fieldHolds.set(field, compiled.value)\n    }',
      },
    ],
    tests,
  },
  {
    name: 'H5/H6: colliding key field in child input is flattened instead of nested',
    edits: [
      {
        file: input,
        find: '    Option.isSome(keyPropertyOf(childAst, key)) ||\n',
        replace: '',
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
        find: '              if (matchCount === 1) {\n                matched = element\n              } else {\n                return duplicateKeyRefusal(element, keyField)',
        replace:
          '              if (matchCount >= 1) {\n                matched = element\n              } else {\n                return duplicateKeyRefusal(element, keyField)',
      },
    ],
    tests,
  },
  {
    name: 'H9: child guard return value is collapsed to boolean instead of returned raw',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: '  return run(whereThen, withEach(env, checked.row, rows.binder))',
        replace: '  return run(whereThen, withEach(env, checked.row, rows.binder)) === true',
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
