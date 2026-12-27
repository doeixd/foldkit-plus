const tests = ['packages/metakit/test/path-projection.test.ts']
const change = (name: string, find: string, replace: string, file = '../src/schemaAt.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
export default [
  change(
    'a projection drops its receiving schema root',
    'root: path.root,',
    '',
    '../src/replaceReads.ts',
  ),
  change(
    'a projection reads a row from the outer environment',
    'bound: path.bound,',
    '',
    '../src/replaceReads.ts',
  ),
  change(
    'a projection remembers only the final read form',
    'opensOnce(found.raw) ? found.form',
    'opensOnce(found.raw) && forms.length === rest.length - 1 ? found.form',
  ),
  change(
    'projection erases a layout refusal',
    "if (child?.kind === 'unsupported')",
    "if (child?.kind === 'unsupported') break; if (child?.kind === 'unsupported')",
  ),
  change(
    'substitution ignores the function body suffix',
    'Path: path => placed(path, read, at, computed),',
    'Path: path => path,',
    '../src/replaceReads.ts',
  ),
  change(
    'composition ignores the migration suffix',
    'at: 1,',
    'at: path.segments.length,',
    '../src/migrationAst.ts',
  ),
]
