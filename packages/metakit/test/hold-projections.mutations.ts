const tests = ['packages/metakit/test/hold-projections.test.ts']
const change = (
  name: string,
  find: string,
  replace: string,
  file = '../src/writeHoldsShape.ts',
) => ({ name, edits: [{ file, find, replace }], tests })
export default [
  change('the last projection discards earlier keys', '...one.known.names,', ''),
  change(
    'a shared field may be omitted by either declaration',
    'a.forms.omitted && b.forms.omitted',
    'a.forms.omitted || b.forms.omitted',
  ),
  change(
    'a third field denying a common absence fails at execution',
    "return at === 'field' || a.write === 'refused'",
    "return a.write === 'refused'",
  ),
  change(
    'an incompatible option takes precedence over plain storage',
    'Option.isSome(first) !== Option.isSome(second) && !forms.null',
    'false',
  ),
  change(
    'a child loses a literal null constraint',
    'intersection ? shared : planAt',
    'planAt',
    '../src/writeHoldsOf.ts',
  ),
  change(
    'a direct destination loses its overlapping declaration',
    'intersection ? underIntersection(planAt) : planAt',
    'planAt',
    '../src/writeHoldsOf.ts',
  ),
]
