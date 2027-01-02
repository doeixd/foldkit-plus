const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/pathSchema.ts', find, replace }],
  tests: ['packages/metakit/test/place-resolution.test.ts'],
})

export default [
  edit(
    'leave a class field undeclared',
    'Option.getOrUndefined(classFields(parent)) ?? parent',
    'parent',
  ),
  edit(
    'place resolver consults a caller filter before refusing a checked layout',
    'if (unsaid !== undefined) {',
    'if (unsaid !== undefined) { SchemaAST.getIndexSignatureKeys({ [key]: true }, unsaid.parameter)',
  ),
  edit(
    'place resolver reports a template as a checked string',
    'const detail = SchemaAST.isTemplateLiteral(unsaid.parameter)',
    'const detail = false',
  ),
  edit(
    'place resolver takes the first of conflicting field and record declarations',
    'if (agreed === undefined)',
    'if (false)',
  ),
  edit(
    'place resolver loses the record signature for a key without an explicit field',
    'const first = declared[0]',
    "const first = declared.filter(d => 'name' in d)[0]",
  ),
  edit(
    'place resolver forgets a missing ancestor when descending to a required field',
    'mayMiss ||= forms.null || forms.undefined || forms.omitted || forms.none',
    'mayMiss = forms.null || forms.undefined || forms.omitted || forms.none',
  ),
  edit(
    'place resolver treats a nullable ancestor as always present',
    'mayMiss ||= forms.null || forms.undefined',
    'mayMiss ||= forms.undefined',
  ),
  edit('place resolver drops an optional key at the leaf', 'mayMiss ||= keyOmitted(raw)', ''),
  edit(
    'place resolver treats a field declared by one variant as guaranteed',
    'explicit = false\n      mayMiss = true',
    'explicit = false\n      if (members.length === 1) mayMiss = true',
  ),
  edit(
    'place resolver replaces the stored type with its present members',
    'raw = oneOfAsts(choices)',
    'raw = oneOfAsts(membersDroppingChecks(oneOfAsts(choices)))',
  ),
  edit(
    'place resolver reports the root form for a child',
    'form: formOf(raw), mayMiss, explicit',
    'form: formOf(root), mayMiss, explicit',
  ),
  edit(
    'place resolver accepts noncanonical integer spellings for list positions',
    'SchemaAST.isArrays(member) && matches(ARRAY_INDEX, key)',
    'SchemaAST.isArrays(member) && Number.isInteger(Number(key))',
  ),
  edit(
    'place resolver treats trailing tuple elements as undeclared',
    'if (member.rest.length > 1)',
    'if (false)',
  ),
]
