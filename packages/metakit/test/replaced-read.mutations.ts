/** Mutations of what a checker or a prover puts in place of a read. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/replaced-read.test.ts'],
})

export default [
  change(
    'a read in any form is replaced by the value held',
    'abstract/replacedReads.ts',
    'gives(path, op !== undefined && INSIDE_UNREAD.has(op), value)',
    'gives(path, true, value) || !gives(path, true, value)',
  ),
  change(
    'no read is replaced',
    'abstract/replacedReads.ts',
    'gives(path, op !== undefined && INSIDE_UNREAD.has(op), value)',
    'gives(path, true, value) && !gives(path, true, value)',
  ),
  change(
    'a storage read of an Option in an Option is thought to open it once',
    'abstract/replacedReads.ts',
    'if (end === undefined || !opensOnce(end)) return false',
    'if (end === undefined) return false',
  ),
  change(
    'a read of a list element keeps the forms of the list alone',
    'prove/lowerLists.ts',
    '...Node.placedRead(Node.formsAlong(place), path),',
    '...Node.placedRead(Node.formsAlong(place), heldRead(path.segments)),',
  ),
  change(
    'a result no Schema describes is read as if one did',
    'abstract/replacedReads.ts',
    "(path.forms.terminal === 'declared' || insideUnread || declared(value))",
    "(path.forms.terminal === 'declared' || insideUnread || declared(value) || value !== path)",
  ),
]
