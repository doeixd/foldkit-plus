/** Mutations for `absence-by-variant.test.ts`: `pnpm mutate packages/metakit/test/absence-by-variant.mutations.ts`. */
const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/absence-by-variant.test.ts'],
})

export default [
  each(
    'a bundle states the form a reader of the whole union gives another variant',
    'bundleSlots',
    '  nullPlanOf(root, place).pipe(',
    '  Option.map(resolveAstSegments(root, place), ast => HoldPlan.Absence({ write: absenceOf(ast).absentWrite, forms: absenceOf(ast).forms, inner: Option.none() })).pipe(',
  ),
  each(
    'variants that store a null alike count as differing',
    'writeHoldsOf',
    '({ plan }) => alikeAsOne(plan)',
    '({ plan }) => plan',
  ),
  each(
    'a variant that has no such field has a say',
    'writeHoldsShape',
    '  return Option.getOrElse(agreedHoldPlan(members.map(([, inner]) => Option.some(inner))), () =>\n    HoldPlan.ByVariant({ ...plan, members }),\n  )',
    '  return HoldPlan.ByVariant({ ...plan, members })',
  ),
  each(
    'a definition that stores a null another way counts as the same',
    'sameDuties',
    'Option.isSome(agreedHoldPlan([nullPlanOf(state, target), Option.some(recorded.held)]))',
    'Option.isSome(nullPlanOf(state, target)) && recorded.held !== undefined',
  ),
  each(
    'a decoder believes what a null stores',
    'bundleDecode',
    'if (!sameAbsence(write.absence, given.absence)) {',
    'if (sameAbsence === undefined) {',
  ),
  each(
    'a loadable definition is believed as it was received',
    'bundleLoadable',
    'decodeWithOptions(raw, options), decoded =>',
    'Effect.succeed(raw as Effect.Success<ReturnType<typeof decodeWithOptions>>), decoded =>',
  ),
]
