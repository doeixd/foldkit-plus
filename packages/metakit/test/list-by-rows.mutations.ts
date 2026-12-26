const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/list-by-rows.test.ts'],
})
export default [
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
    'withRows(checked, enterRow(list.forms, reads))',
    'withRows(checked, row => row ?? null)',
  ),
  change(
    'the row given back is not walked for an accessor',
    'pathRead.ts',
    'readSegments(row, [], reads, { positions: [], terminal: forms.terminal })',
    'readSegments(row, [], undefined, { positions: [], terminal: forms.terminal })',
  ),
  change(
    'a set is taken for a list before its members are converted',
    'pathRead.ts',
    'return rows && isList(raw) ? raw : enterRead(raw, forms, reads)',
    'return rows ? (raw instanceof Set ? [...raw] : raw) : enterRead(raw, forms, reads)',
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
    '(list !== undefined && refusedForRow(env, list, parts[0], walk)) ||',
    '',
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
    'const sourceValue = isRefusedForRow ? lookup(sourceNode) : found',
    'const sourceValue = found',
  ),
  change(
    'a partly known fold gives a row back unread',
    'ops/partialRows.ts',
    'if (isRefusedForRow && emitsRows) return keptOpen()',
    '',
  ),
  change(
    'a slice reads the elements before it',
    'platform.ts',
    'filled(end - start, at => list[start + at]!)',
    'splicedOf(splicedOf(list, end, list.length - end), 0, start)',
  ),
  change(
    'an element of a list that is no read keeps its Option',
    'ops/arrAt.ts',
    'elementOf(values, row => readHeld(row))',
    'elementOf(values, row => row ?? null)',
  ),
  change(
    'a row a step appends is taken as already stored',
    'ops/eval.ts',
    'opaque, byRows && i === 0',
    'opaque, byRows',
  ),
  change(
    'a list looked at by position is walked whole',
    'ops/partial.ts',
    'const copy = raw ? listRead(current, reads) : copyRead(current, reads)',
    'const copy = copyRead(current, reads)',
  ),
]
