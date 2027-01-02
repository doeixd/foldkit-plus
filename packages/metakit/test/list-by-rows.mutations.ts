const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/list-by-rows.test.ts'],
})
export default [
  change(
    'the ordered members of an open set skip the selected row read',
    'ops/operands.ts',
    '(isReading(value) && !needsRowRead(path))',
    'isReading(value)',
  ),
  change(
    'partial evaluation forgets the form of the selected member',
    'ops/partial.ts',
    'needsRowRead(list) ? args :',
    'false ? args :',
  ),
  change(
    'a partially known predicate treats every set member as fully read',
    'ops/partial.ts',
    ' || needsRowRead(list)',
    '',
  ),
  change(
    'a partially known find returns a member without reading it',
    'ops/partialRows.ts',
    '(Option.isNone(given) || !needsRowRead(sourceNode))',
    'true',
  ),
  change(
    'an operator is given a set its list is made of',
    'ops/partial.ts',
    ': Option.filter(lookupHeld(partial, list, reads), isList)',
    ': lookupHeld(partial, list, reads)',
  ),
  change(
    'a fold is given a set its rows are made of',
    'ops/partialRows.ts',
    'Option.flatMap(given, storedRows)',
    'Option.filter(given, list => !Node.isRefusal(list))',
  ),
  change(
    'evaluation reads the whole list for an operator over positions',
    'ops/eval.ts',
    'const byRows = edit || readsRows(op, args) !== undefined',
    'const byRows = edit',
  ),
  change(
    'the prepared reader reads the whole list',
    'interpreterPrepare.ts',
    'const byRows = readsRows(op, args) !== undefined',
    'const byRows = false',
  ),
  change(
    'the row given back is not converted',
    'ops/eval.ts',
    'withRows(checked, enterRow(list, reads, positionIn(checked)))',
    'withRows(checked, row => row ?? null)',
  ),
  {
    // The walk that copies the row and the conversion after it each refuse one.
    name: 'the row given back is not walked for an accessor',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: 'readSegmentsRaw(row, [], reads, forms)',
        replace: 'readSegmentsRaw(row, [], undefined, forms)',
      },
      {
        file: '../src/logicalWalk.ts',
        find: "      if (!hasOwn(descriptor, 'value')) return accessor(at)\n      const name",
        replace: '      const name',
      },
    ],
    tests: ['packages/metakit/test/list-by-rows.test.ts'],
  },
  change(
    'a set is taken for a list before its members are converted',
    'pathRead.ts',
    'return Node.isRefusal(raw) || (rows && isList(raw)) ? raw : enterHeld(raw, path, reads)',
    'return Node.isRefusal(raw)\n    ? raw\n    : rows\n      ? raw instanceof Set\n        ? [...raw]\n        : raw\n      : enterHeld(raw, path, reads)',
  ),
  change(
    'a compiled fold tells a set`s members apart before their text is formed',
    'loweredSets.ts',
    'const name = wellFormed(k)',
    'const name = k',
  ),
  change(
    'a refused whole read is given to a read by position',
    'readOnce.ts',
    'const known = isStop(walked) ? undefined : walked',
    'const known = walked',
  ),
  change(
    'the judge refuses for a row the operator does not read',
    'ops/judge.ts',
    'list !== undefined && refusedForRow(env, list, parts[0], walk)',
    'false',
  ),
  change(
    'specializing refuses for a row the operator does not read',
    'ops/residualize.ts',
    'refusedForRow(env, list, first.value, reads)',
    'false',
  ),
  change(
    'a partly known fold refuses for a row it does not read',
    'ops/partialRows.ts',
    'const sourceValue = Option.orElse(stored, () => found)',
    'const sourceValue = found',
  ),
  {
    ...change(
      'a partly known fold judges a row its list is refused for',
      'ops/partialRows.ts',
      'if (isRefusedForRow && emitsRows) return kept()',
      '',
    ),
    tests: ['packages/metakit/test/refused-rows.test.ts'],
  },
  change(
    'a slice reads the elements before it',
    'platform.ts',
    'filled(end - start, at => list[start + at]!)',
    'splicedOf(splicedOf(list, end, list.length - end), 0, start)',
  ),
  change(
    'a row a step appends is taken as already stored',
    'ops/eval.ts',
    'reads, byRows && i === 0',
    'reads, byRows',
  ),
  change(
    'a list looked at by position is walked whole',
    'ops/partial.ts',
    'const copy = raw ? listRead(current, reads) : copyRead(current, reads)',
    'const copy = copyRead(current, reads)',
  ),
]
