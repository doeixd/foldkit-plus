/** Each place that meets an Option its Schema does not declare, opening it (`wrapped-undeclared.test.ts`). */
const one = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'wrapped-undeclared',
) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})

export default [
  one(
    'a tuple body reads every row by its first position',
    'ops/tupleBody.ts',
    'positionOf(list.value, length, index)',
    'positionOf(list.value, length, 0)',
  ),
  one(
    'a tuple binder loses the field read inside another fold',
    'ops/tupleBody.ts',
    'place = fieldPlace(place, path.segments[i]!)',
    'place = Option.none()',
  ),
  one(
    'partial evaluation opens tuple rows by shape',
    'ops/partialRows.ts',
    'body(node, elements.length, index)',
    'node',
  ),
  one(
    'a projected record loses how each field was held',
    'ops/rows.ts',
    'answer(n, index, projection)',
    'answer(n, index)',
  ),
  one('the walk opens it', 'logicalWalk.ts', '!undeclared && !opensOption(guide)', 'false'),
  one(
    'evaluation opens one that is the value read',
    'placeReading.ts',
    "option.read === 'some' && opensOption(guide)",
    "option.read === 'some'",
  ),
  one(
    'a page opens one that is the value asked for',
    'loweredPlaced.ts',
    "option.read !== 'some' || entry?.option === undefined",
    "option.read !== 'some'",
  ),
  one(
    'evaluation steps into it',
    'pathRead.ts',
    '  const refused = undeclaredStep(value, reads)',
    '  const refused = undefined',
  ),
  one(
    'a page steps into it',
    'loweredCopy.ts',
    'stepsIntoOption(held, state.reads?.shape)',
    'false',
  ),
  one(
    'the judge takes a record nothing describes for one partly known, equal to itself',
    'ops/heldWhole.ts',
    '    return partsWhole(value, ast, open, reads)',
    '    return false',
  ),
  one(
    'an alternative that declares a number takes one',
    'placeChoice.ts',
    'at === null && !opens && effectOption(value, shape) !== undefined',
    'false',
    'place-guide-data',
  ),
  one('the judge steps into it', 'ops/partial.ts', 'undeclaredStep(current, reads)', 'undefined'),
]
