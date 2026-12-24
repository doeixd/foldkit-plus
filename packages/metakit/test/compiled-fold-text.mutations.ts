const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/compiled-fold-text.test.ts'],
})

export default [
  change(
    'read the fold source eagerly',
    'compileSets.ts',
    'if (rows) return J.invoke',
    'if (false) return J.invoke',
  ),
  change('skip the found row read', 'compileRows.ts', ": id === 'find'", ': false'),
  change(
    'pass kept rows through as storage',
    'compileNode.ts',
    'return J.invoke(termReader(scope), [endRead(scope, result)])',
    'return result',
  ),
  change('trust an unreadable kept field', 'compileNode.ts', 'endRead(scope, result)', 'result'),
  change(
    'let a throwing list trap escape',
    'readOnce.ts',
    "return new Stop<Place>([], 'a value whose reading throws')",
    "throw new Error('unreadable')",
  ),
  change(
    'read surviving storage as a new term',
    'compileLower.ts',
    'writeTakes(write)',
    'undefined',
  ),
  change(
    'read list positions again on an all-pass filter',
    'copyWalk.ts',
    'dataOf<S>(value, `${at}`, state)\n    if (isStop(read)) return read.under(indexSegment(at))',
    'dataOf<S>(value, `${at}`)\n    if (isStop(read)) return read.under(indexSegment(at))',
  ),
]
