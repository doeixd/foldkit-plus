/**
 * Mutations for the footprint soundness pass fixes (2026-12-06, H1-H5, H7).
 * `pnpm mutate packages/metakit/test/soundness-footprints.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-footprints.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'emitting a record loses the index even for distinct keys',
    '../src/loweredRows.ts',
    'reject => index.build(rows, reject),\n          () => rows,',
    '() => rows,\n          () => rows,',
  ),
  // H1: keyedRegion.ts
  edit(
    'H1: If inherits keyed declaration from one arm even when the other is unkeyed',
    '../src/keyedRegion.ts',
    'if (isNullLit(node.then)) return declaredKeyOfList(node.otherwise)\n    if (isNullLit(node.otherwise)) return declaredKeyOfList(node.then)\n    const left = declaredKeyOfList(node.then)\n    const right = declaredKeyOfList(node.otherwise)\n    return left !== undefined &&\n      right !== undefined &&\n      left.field === right.field &&\n      left.structured === right.structured\n      ? left\n      : undefined',
    'return declaredKeyOfList(node.then) ?? declaredKeyOfList(node.otherwise)',
  ),
  edit(
    'H1: If drops key declaration when opposite arm is a null literal',
    '../src/keyedRegion.ts',
    'if (isNullLit(node.otherwise)) return declaredKeyOfList(node.then)',
    'if (false && isNullLit(node.otherwise)) return declaredKeyOfList(node.then)',
  ),
  edit(
    'H1: changesKey ignores pinned key renames on unkeyed lists',
    '../src/keyedRegion.ts',
    'if (declared === undefined) {\n    return Option.exists(pinOf(rows), found => rows.set.some(([field]) => field === found.field))\n  }',
    'if (declared === undefined) return false',
  ),

  // H2: ops/reads.ts
  edit(
    'H2: readsOfRows omits whole-row read for value-less find / byKey',
    '../src/ops/reads.ts',
    "(rows.fold.id === 'find' && Option.isNone(rows.value))",
    'false',
  ),
  edit(
    'H2: readsOfRows omits whole-row read for keep',
    '../src/ops/reads.ts',
    "rows.fold.id === 'keep' ||\n      rows.fold.id === 'patch' ||",
    "false ||\n      rows.fold.id === 'patch' ||",
  ),
  edit(
    'H2: visitListSource emits whole-row read for inner streaming keep',
    '../src/ops/reads.ts',
    'const sources = visitRows(inner, onAux, returnsRows)',
    'const sources = visitRows(inner, onAux, true)',
  ),

  // H3: footprint.ts
  edit(
    'H3: Transition.footprint skips absent-capable ancestor reads',
    '../src/footprint.ts',
    'for (const place of ancestorReads(transition)) found.out({ place, must: true })',
    'void ancestorReads',
  ),
  edit(
    'H3: ancestorReads ignores declaresAbsence on NullOr/optionalKey/Option ancestors',
    '../src/footprint.ts',
    'const info = absenceOf(prop.type)\n          if (\n            info.declaresAbsence ||',
    'const info = absenceOf(prop.type)\n          if (\n            false ||',
  ),
  edit(
    'H3: ancestorReads emits required struct ancestors unconditionally',
    '../src/footprint.ts',
    'if (uncertain) prefixes.push(target.slice(0, index + 1))',
    'prefixes.push(target.slice(0, index + 1))',
  ),

  // H4: footprint.ts
  edit(
    'H4: checked marks optionalKey fields as must instead of may',
    '../src/footprint.ts',
    'fields.map(field => ({ place: [slice, field.name], must: !field.optional }))',
    'fields.map(field => ({ place: [slice, field.name], must: true }))',
  ),
  edit(
    'H4: checked omits required Check.Anything (Unknown) fields',
    '../src/footprint.ts',
    'fields.map(field => ({ place: [slice, field.name], must: !field.optional }))',
    "fields.flatMap(field => (Check.$is('Anything')(field.check) ? [] : [{ place: [slice, field.name], must: !field.optional }]))",
  ),

  // H5: transitionObserve.ts
  edit(
    'H5: stepObserved skips rewritesTarget guard before calling observeStructured',
    '../src/transitionObserve.ts',
    'isHeldList(prior) && isHeldList(next) && rewritesTarget(target, write.value.node)',
    'isHeldList(prior) && isHeldList(next)',
  ),
  edit(
    'H5: rewritesTarget disables structured observation even for in-place target writes',
    '../src/transitionObserve.ts',
    'isHeldList(prior) && isHeldList(next) && rewritesTarget(target, write.value.node)',
    'false',
  ),

  // H7: the shared front (`passes/normalize.ts`), which Compile runs before it lowers
  edit(
    'H7: lowered Lit does not normalize -0 to 0',
    '../src/passes/normalize.ts',
    '  if (Object.is(node.value, -0)) return scalar(0)\n',
    '',
  ),
]
