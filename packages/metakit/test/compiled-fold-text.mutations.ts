const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/compiled-fold-text.test.ts'],
})

export default [
  change(
    'read the fold source eagerly',
    'compileSets.ts',
    'J.invoke(rows || scalar ?',
    'J.invoke(scalar ?',
  ),
  change('skip the found row read', 'compileRows.ts', ": id === 'find'", ': false'),
  change(
    'pass kept rows through as storage',
    'compileNode.ts',
    "(rows.fold.id !== 'keep' && rows.fold.id !== 'patch') || takes === 'state'",
    "rows.fold.id !== 'patch' || takes === 'state'",
  ),
  change('trust an unreadable kept field', 'compileNode.ts', 'endRead(scope, result)', 'result'),
  change(
    'let a throwing list trap escape',
    'readOnce.ts',
    'return read\n  } catch {\n    return throwingStop()',
    'return read\n  } catch (error) {\n    throw error',
  ),
  change(
    'read surviving storage as a new term',
    'compileLower.ts',
    'fieldTakes(source, write.target)',
    'undefined',
  ),
  change(
    'read list positions again on an all-pass filter',
    'copyWalk.ts',
    'dataOf<S>(value, `${at}`, state)\n    if (isStop(read)) return read.under(indexSegment(at))',
    'dataOf<S>(value, `${at}`)\n    if (isStop(read)) return read.under(indexSegment(at))',
  ),
]
