const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/path-declarations.test.ts'],
})

export default [
  change(
    'a missing record key reads as zero',
    'pathRead',
    'if (read === undefined) return MISSING',
    'if (read === undefined) return 0',
  ),
  change(
    'a tuple loses its first fixed position',
    'pathSchema',
    'const fixed = member.elements[+key]',
    'const fixed = member.elements[+key + 1]',
  ),
  change(
    'a nullable ancestor no longer makes the way miss',
    'pathSchema',
    'mayMiss ||= forms.null || forms.undefined || forms.omitted || forms.none',
    'mayMiss ||= forms.undefined || forms.omitted || forms.none',
  ),
  change(
    'a field on the first variant counts as shared',
    'pathSchema',
    'explicit = false\n      mayMiss = true',
    'explicit = false\n      mayMiss ||= choices.length === 0',
  ),
  change(
    'a record loses keys declared by its string signature',
    'pathSchema',
    'const first = declared[0]',
    "const first = declared.filter(field => 'name' in field)[0]",
  ),
  change(
    'an empty suffix replaces a declared place with its logical read',
    'path',
    'const identity = keepOuter({ ast: outerAst }, along)',
    'const identity = false',
  ),
  change(
    'an empty suffix cannot describe an untyped place',
    'readFormsJoin',
    'inner.segments.length === 0 && Option.isSome(outer.ast)',
    'inner.segments.length === 0',
  ),
  change(
    'a composed path outlives the body that supplied its element',
    'path',
    'scopeNode(path, path[NodeKey], elementOf(source))',
    'scopeNode(path, path[NodeKey], undefined)',
  ),
  change(
    'reflection can reopen a fold element',
    'path',
    'freeze({ binder, open, name })',
    '({ binder, open, name })',
  ),
  change(
    'an accessor retains a caller-owned element',
    'path',
    'element === undefined ? undefined : heldElement(element)',
    'element',
  ),
  change(
    'a bound suffix can replace a relative path',
    'path',
    'if (along.bound !== undefined)',
    'if (false)',
  ),
  change(
    'composition loses the Option form at the join',
    'readFormsJoin',
    "out[last] = place === 'storage' ? inner[from]! : place",
    'out[last] = inner[from]!',
  ),
]
