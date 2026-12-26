const tests = ['packages/metakit/test/place-reading.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
const guide = 'placeGuide.ts'
const reading = 'placeReading.ts'
export default [
  edit(
    'a missing field is left out',
    guide,
    'for (const name of missing) put(out, name, null)',
    '',
  ),
  edit('an undeclared key is read', guide, '!takes(wanted, refAt, key))', 'false)'),
  edit(
    'the first alternative that takes a value reads it',
    guide,
    'if (!same(read, also))',
    'if (false)',
  ),
  edit(
    'an alternative with a key it does not declare counts as much',
    guide,
    "place.kind === 'described' ? describes(place.raw, inside) : PARTLY",
    "place.kind === 'described' ? describes(place.raw, inside) : FULLY",
  ),
  edit(
    'an alternative is judged by its own keys alone',
    guide,
    "place.kind === 'described' ? describes(place.raw, inside) : PARTLY",
    "place.kind === 'described' ? FULLY : PARTLY",
  ),
  edit(
    'a row is not judged',
    guide,
    'onSome: type => describes(type, item),',
    'onSome: () => FULLY,',
  ),
  edit(
    'any value counts as a full description',
    guide,
    'declaresNothing(member) ? PARTLY : FULLY',
    'FULLY',
  ),
  edit(
    'an inner alternative is not asked whether it takes the value',
    guide,
    "purpose === 'read' && !passes(member, value)",
    'false',
  ),
  edit(
    'the better description of a literal wins',
    guide,
    'as: taken ? FULLY : NOT',
    'as: taken ? (declaresNothing(member) ? PARTLY : FULLY) : NOT',
  ),
  edit(
    'a place no path is built through is read as one of any value',
    guide,
    'refusing(place.detail)',
    'null',
  ),
  edit('the tag of a literal chooses nothing', guide, 'Option.isSome(tagged) &&', 'false &&'),
  edit(
    'the end of a tuple is read as its middle',
    'pathSchemaLists.ts',
    'fromEnd >= 0 ? fromEnd + 1 : 0',
    '0',
  ),
  edit(
    'a literal is of an alternative its fields do not fit',
    guide,
    'taken ? FULLY : NOT',
    'FULLY',
  ),
  edit(
    'a list is read as the record of its positions',
    guide,
    "isArray(made) ? 'it is a list, where its Schema declares a record' : finish(made)",
    'finish(made)',
  ),
  edit('a class is no record', guide, 'if (Option.isSome(fields)) entry.instance = true', ''),
  edit(
    'a literal may leave out any field',
    guide,
    'if (!hasOwn(record, name) && !declared.mayMiss(name))',
    'if (false)',
  ),
  edit(
    'a literal keeps an Option a place declares',
    guide,
    "purpose === 'read'\n        ? [member]",
    'true\n        ? [member]',
  ),
  edit(
    'a set is built in the order it was given',
    'placeMake.ts',
    'if (!set || !isArray(value)) return value',
    'return value',
  ),
  edit('a literal lists a set in its own order', guide, "if (purpose === 'literal')", 'if (false)'),
  edit(
    'a refused value is built into the record',
    'placeMake.ts',
    'if (isRefusal(value)) return value',
    '',
  ),
  edit(
    'a field given nothing is built undefined',
    'placeMake.ts',
    'if (value === undefined) return null',
    '',
  ),
  edit(
    'the walk passes by the alternatives',
    'logicalWalk.ts',
    'asked?.choose !== undefined',
    'false',
  ),
  edit(
    'the walk does not finish a record',
    'logicalWalk.ts',
    'asked?.finish === undefined ||',
    'true ||',
  ),
  edit(
    'a key no field declares is read, and refuses the record',
    'logicalWalk.ts',
    'undeclared ? null : read',
    'false ? null : read',
  ),
  edit('a row is read by its list', reading, 'eachOf(this.#guide)', 'this.#guide'),
  edit(
    'a reading gives a key no field declares',
    reading,
    'if (entryOf(this.#guide)?.child?.(this.#stored, name) === undefined) return null',
    '',
  ),
  edit(
    'a reading is stored at any place',
    reading,
    'mine !== undefined && mine === entryOf(guide)?.of',
    'mine !== undefined',
  ),
  edit('a list is read whole at once', reading, 'entry.child === undefined ? read', 'true ? read'),
]
