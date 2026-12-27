/** What each part of the rule for a place that declares nothing keeps (`undeclared-parts.test.ts`). */
const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/undeclared-parts.test.ts'],
})

export default [
  one(
    'a value passed on keeps, in a step, what its Schema does not declare',
    'placeReading.ts',
    'withTextRead(stored, this.#shape, readNumber, this.#guide)',
    'withTextRead(stored, this.#shape, readNumber)',
  ),
  one(
    'a value passed on keeps, on a page, what its Schema does not declare',
    'loweredFields.ts',
    '? withTextRead(value, undefined, placeAt(guide, at))',
    '? value',
  ),
  one(
    'evaluation tells a held undefined from null',
    'nodeText.ts',
    '(a ?? null) === (b ?? null)',
    '(a === 0 && b === 0)',
  ),
  one(
    'a page tells a held undefined from null',
    'loweredBase.ts',
    '(a ?? null) === (b ?? null)',
    '(a === 0 && b === 0)',
  ),
  one(
    'a set below a place that declares nothing is read as its list',
    'logicalWalk.ts',
    '      if (!undeclared || !inside) return',
    '      if (true) return',
  ),
  one(
    'a set that is the value read is given as a set',
    'logicalWalk.ts',
    '      if (!undeclared || !inside) return',
    '      if (!undeclared) return',
  ),
  one(
    'a set below such a place keeps a text no database holds',
    'logicalWalk.ts',
    'next === items ? value : setFromRows(next)',
    'value',
  ),
  one(
    'a HashSet no Schema declares is read as a list',
    'logicalWalk.ts',
    '      return undeclared ? value : setOf(',
    '      return setOf(',
  ),
  one(
    'a keyed list no Schema declares is read as an array',
    'logicalWalk.ts',
    'guide !== undefined && !undeclared)',
    'guide !== undefined)',
  ),
  one(
    'an undefined below such a place is null',
    'logicalWalk.ts',
    'value === undefined && isUndeclared(part)',
    'false',
  ),
  one(
    'an Option below such a place is opened',
    'logicalWalk.ts',
    'if (undeclared) {\n        const next = member(option.held)',
    'if (false) {\n        const next = member(option.held)',
  ),
  one(
    'a union with a member that says nothing is taken to declare an undefined',
    'logicalGuide.ts',
    "typeof at === 'number' && from.guide[at]?.whole === true",
    'at === undefined',
  ),
  one(
    'any place is one that declares nothing',
    'logicalGuide.ts',
    '    ? entry.whole === true\n',
    '    ? true\n',
  ),
  one(
    'object is taken to declare what it holds',
    'declaresNothing.ts',
    ' || SchemaAST.isObjectKeyword(member)',
    '',
  ),
  one(
    'a symbol a Schema declares is not read as a field',
    'logicalWalk.ts',
    'const isField = callers && declaresKey(entry, key)',
    'const isField = false',
  ),
  one(
    'a symbol a Schema declares and the value lacks is left missing',
    'placeGuide.ts',
    'concat<string | symbol>(declared.names, declared.symbols)',
    'declared.names',
  ),
  one(
    'an index signature of symbols declares none',
    'placeParts.ts',
    '      signaturesOf(record, key),\n',
    '      [],\n',
  ),
  one(
    'what a declared symbol holds is stored with no look at what its place declares',
    'termText.ts',
    "(typeof key === 'string' || at?.reads(key) === true)",
    "typeof key === 'string'",
  ),
  one(
    'a member that declares a symbol does not describe the value better',
    'placeChoice.ts',
    'least(fieldKeys(value)',
    'least(ownNames(value)',
  ),
  one(
    'a page drops a symbol its guide cannot name',
    'placeGuideData.ts',
    '        untold = SYMBOLS',
    '        untold = undefined',
  ),
  one(
    'Path.get says a hidden field is missing',
    'pathRead.ts',
    '      if (desc === undefined) return MISSING',
    '      if (desc === undefined || !desc.enumerable) return MISSING',
  ),
  one(
    'a union asks what its member stored as if it were read by the value',
    'storeChoice.ts',
    'isRefusal(read) ? read : meantOf(read)',
    'isRefusal(read) ? read : read',
  ),
]
