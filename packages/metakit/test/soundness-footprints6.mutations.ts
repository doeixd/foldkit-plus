/**
 * Soundness fixes for H1–H6 of the sixth footprint soundness pass, broken in turn:
 * `pnpm mutate packages/metakit/test/soundness-footprints6.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-footprints6.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  // H1: observedPlanOf / fromHoldPlan preserves Option.onlyIfOption and replay respects it
  edit(
    'H1: fromHoldPlan drops onlyIfOption from HoldPlan.Option',
    '../src/transitionObservePlan.ts',
    '        ...(onlyIfOption === true ? { onlyIfOption: true as const } : {}),',
    '',
  ),
  edit(
    'H1: holdInterp converts plain Some structs when onlyIfOption is true',
    '../src/transitionObservePlan.ts',
    '          (plan.onlyIfOption !== true && keys.length === 2 && isPlainSome(value))',
    '          (keys.length === 2 && isPlainSome(value))',
  ),
  edit(
    'H1: loweredObservedTable hold runs Option inner plan on plain structs when onlyIfOption is true',
    '../src/loweredObservedTable.ts',
    '      if (plan.onlyIfOption === true && !isExplicitOption(value)) return value',
    '',
  ),

  // H2: observedPlanOf / fromHoldPlan preserves Set.element and replay hydrates set elements
  edit(
    'H2: fromHoldPlan drops Set.element from HoldPlan.Set',
    '../src/transitionObservePlan.ts',
    "      return sub === undefined ? { _tag: 'Set' } : { _tag: 'Set', element: sub }",
    "      return { _tag: 'Set' }",
  ),
  edit(
    'H2: holdInterp skips plan.element hydration on Set arrays',
    '../src/transitionObservePlan.ts',
    '        return new Set(plan.element === undefined ? value : holdInterpArray(value, plan.element))',
    '        return new Set(value)',
  ),
  edit(
    'H2: loweredObservedTable hold skips plan.element hydration on Set arrays',
    '../src/loweredObservedTable.ts',
    '        return new Set(plan.element === undefined ? value : holdArray(value, plan.element))',
    '        return new Set(value)',
  ),

  // H3: PathNode carries root Schema and lowerExpression wires optionSteps/rootAst/mayBeKeyed
  edit(
    'H3: Path carrier drops root Schema anchor on unbound PathNodes',
    '../src/path.ts',
    '    ...(bound === undefined && root !== undefined ? { root } : {}),',
    '',
  ),
  edit(
    'H3: lowerExpression stubs the Option steps instead of walking root Schema',
    '../src/compileLower.ts',
    '    read: (segments, path) => held.read(segments, path, refuser(scope, path)),',
    '    read: (segments, path) => ({ ...held.read(segments, path, refuser(scope, path)), options: Array<boolean>(segments.length + 1).fill(false) }),',
  ),
  edit(
    'H3: lowerExpression stubs the read places instead of walking root Schema',
    '../src/compileLower.ts',
    '    read: (segments, path) => held.read(segments, path, refuser(scope, path)),',
    '    read: (segments, path) => ({ ...held.read(segments, path, refuser(scope, path)), leaf: [] }),',
  ),
  edit(
    'H3: lowerExpression silently accepts unschematized paths instead of refusing them',
    '../src/passes/held.ts',
    '        return refuse(\n          `the path "${Path.format(segments)}" has no root Schema; build it with Path.from or Expr.in`,\n        )',
    '        result = { options: Array<boolean>(segments.length + 1).fill(false), leaf: [] }',
  ),

  // H4: Pairs.commutes disjoint-fields rejects writes modifying any part of a declared key
  edit(
    'H4: disjoint-fields skips preservesDeclaredKey on composite key writes',
    '../src/transitionWrites.ts',
    '        preservesDeclaredKey(wa) &&\n        preservesDeclaredKey(wb) &&',
    '        true &&',
  ),

  // H5: Machine.each lifts Transition.replace optionalKey null through absentWriteOf
  {
    ...edit(
      'H5: machineEachSubstitute ignores absentWrite when lifting Transition.replace fields',
      '../src/machineEachSubstitute.ts',
      "          if (absentWriteOf(property.type) !== 'omit') return [property.name, lifted] as const",
      '          if (true) return [property.name, lifted] as const',
    ),
    survives:
      "redundant since row 288: the lifted Transition.replace record's own field spec leaves a null optionalKey field out, so dropping the lift's wrapper stores the same row (absence.mutations.ts's 'Machine.each summarises …' is killed: a wrong rule here is seen)",
  },
  edit(
    'H5: absentWriteOf ranks the key left out before a null (omits null on optionalKey(NullOr))',
    '../src/absenceShape.ts',
    "  if (forms.null) return 'null'\n  if (forms.omitted) return 'omit'\n",
    "  if (forms.omitted) return 'omit'\n  if (forms.null) return 'null'\n",
  ),

  // H6: Compile lowers Lit(Absent) to ABSENT, loweredRows hold preserves ABSENT, nodeKey accepts Absent
  edit(
    'H6: compileNode fails to lower Lit(Absent) to runtime ABSENT',
    '../src/compileNode.ts',
    "      if (value === Absent) return use(scope.unit, 'ABSENT')",
    '',
  ),
  edit(
    'H6: loweredRows hold wraps ABSENT in Option instead of passing ABSENT through',
    '../src/loweredRows.ts',
    '  if (value === ABSENT) return ABSENT',
    '',
  ),
  edit(
    'H6: nodeKey rejects Absent symbol literal',
    '../src/nodeKey.ts',
    "  if (value === Symbol.for('metakit/Absent')) return 'absent'",
    '',
  ),
]
