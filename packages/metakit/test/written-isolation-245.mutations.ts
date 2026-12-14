/**
 * Row 245: mutations of each fix of the eleventh soundness review that row 246 keeps, each killed
 * by its probe's case. Row 246 removed the frame and its mutations with it.
 */
const probes = 'packages/metakit/test/written-isolation-245.test.ts'

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: [probes],
})

export default [
  one(
    "H-1: a structured key's tuple read by the live map",
    'keyRow.ts',
    '    return row => map(tuple, field => readField(row, field))',
    '    return row => tuple.map(field => readField(row, field))',
  ),
  one(
    "H-1: a structured key's text written by the live JSON",
    'keyRow.ts',
    '    admits(value) ? keyText(value) : undefined',
    '    admits(value) ? JSON.stringify(value) : undefined',
  ),
  one(
    "H-2: Text.schema's filter by the live includes",
    'domain/text.ts',
    'holdsNul(text) ?',
    "text.includes('\\u0000') ?",
  ),
  one(
    "H-2: Text.wellFormed's filter by the live isWellFormed",
    'domain/wellFormed.ts',
    '(holdsLoneSurrogate(text) ?',
    '(!text.isWellFormed() ?',
  ),
  one(
    "M-1: the copy refuses an Error's declared field that is not enumerable",
    'stateCopyForms.ts',
    '(descriptor.enumerable !== true && !constructs(proto, key, declares))',
    'descriptor.enumerable !== true',
  ),
  one(
    "M-1: the walk refuses an Error's declared field that is not enumerable",
    'wholeCheck.ts',
    'isDataField(record, property.name) || (constructed && isOwnData(record, property.name))',
    'isDataField(record, property.name)',
  ),
]
