/**
 * What a place that declares nothing is given.
 * `pnpm mutate packages/metakit/test/undeclared-places.mutations.ts`
 */
const tests = ['packages/metakit/test/undeclared-places.test.ts']
const of = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
export default [
  of(
    'a record of any key holds nothing as another does',
    'heldAlike.ts',
    '!unnamedAlike(from, to, asked) ||',
    'to.indexSignatures.length > 0 ||',
  ),
  of(
    'a place that declares nothing is given an Option inside opened',
    'heldAlike.ts',
    "if (some(taking, to => to.kind === 'none' && to.any)) return true",
    '',
  ),
  of(
    'a member that declares nothing is not asked beside another',
    'heldAlike.ts',
    "if (some(taking, to => to.kind === 'none' && to.any)) return true",
    "if (every(taking, to => to.kind === 'none' && to.any)) return true",
  ),
  of(
    'a null given for a key that may be left out is stored',
    'ops/passedOn.ts',
    'Option.exists(givenFor(node, name), mayBeNothing)',
    'false',
  ),
  of(
    'a field its author gave nothing for is refused',
    'ops/passedOn.ts',
    '!Option.exists(givenFor(node, name), mayBeNothing)',
    'false',
  ),
  of(
    'a field that takes a null is refused one',
    'ops/passedOn.ts',
    'absenceOf(type).declaresNull ||',
    '',
  ),
  of(
    'a term that never gives nothing is refused',
    'ops/passedOn.ts',
    'mayGiveNull({ place: path => placeOfAst(path.ast) })(node)',
    'mayGiveNull({ place: path => placeOfAst(path.ast) })(node) || true',
  ),
  of(
    'a key left out inside a value read is stored as null',
    'ops/passedOn.ts',
    'ast === part ? undefined : absentOtherwise(ast)',
    'undefined',
  ),
  of(
    'a page keeps a set that is itself the value',
    'loweredPlaced.ts',
    "asItIs === 'passed' ||",
    '',
  ),
  of(
    'a step keeps a set that is itself the value',
    'placeReading.ts',
    'if (this.#shape.prototypeOf(stored) === setProto && declaresNothing(inOption(place)))\n      return Option.none()',
    '',
  ),
  {
    ...of(
      'a part of a kept row is read by the first place alone',
      'placeReading.ts',
      'if (!isReading(part) || (from ?? this.#held) === undefined) return part',
      'if (true) return part',
    ),
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    ...of(
      'rows kept take what is held of the rows they stand beside',
      'ownFields.ts',
      'while (at < own.length && !same(own[at], kept[each])) at++',
      '',
    ),
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  of(
    'the value a term makes is stored plain',
    'ops/writtenBeside.ts',
    'if (Option.isSome(place)) refuseMadeApart(place.value, node, value, at)',
    '',
  ),
  of(
    'a value read into a record made there is stored plain',
    'ops/passedOn.ts',
    'reads !== undefined && declaresNothing(inOption(place))\n      ?',
    'reads !== undefined && false\n      ?',
  ),
  of(
    'a literal a residual made is asked for nothing',
    'ops/passedOn.ts',
    "if (from !== node && Node.$is('Lit')(node) && isObject(node.value))",
    'if (false)',
  ),
  of(
    'two migrations composed skip the place between',
    'replaceReads.ts',
    'const given = written === undefined ? off : heldBetween(off, read, computed)',
    'const given = off',
  ),
  of(
    'a migration composed stores plain what the first makes',
    'migrationMake.ts',
    'read => substituteRoot(read,',
    'read => (true as boolean) ? read : substituteRoot(read,',
  ),
  of(
    'an UPDATE binds the plain value',
    'sqlStatements.ts',
    'if (Option.isSome(loses)) return Result.fail(unsupportedError(loses.value, source))',
    '',
  ),
]
