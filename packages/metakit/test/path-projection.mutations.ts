const tests = ['packages/metakit/test/path-projection.test.ts']
const change = (name: string, find: string, replace: string, file = '../src/schemaAt.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
export default [
  change('a projection drops its receiving schema root', 'root: path.root,', ''),
  change('a projection reads a row from the outer environment', 'bound: path.bound,', ''),
  change(
    'a projection remembers only the final read form',
    'forms.push(child.form)',
    "forms.push(forms.length === path.segments.length + rest.length ? child.form : 'storage')",
  ),
  change(
    'projection erases a layout refusal',
    "if (child.kind === 'unsupported')",
    "if (child.kind === 'unsupported') return path; if (child.kind === 'unsupported')",
  ),
  change(
    'substitution ignores the function body suffix',
    'Path: path => projectPath(path, rest),',
    'Path: path => path,',
    '../src/fnSubstitute.ts',
  ),
  change(
    'composition ignores the migration suffix',
    'Path: path => projectPath(path, rest),',
    'Path: path => path,',
    '../src/migrationAst.ts',
  ),
]
