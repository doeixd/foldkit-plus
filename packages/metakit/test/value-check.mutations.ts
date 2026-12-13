const tests = ['packages/metakit/test/value-check.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

const check = '../src/valueCheck.ts'
const reader = '../src/checkOf.ts'
const rules = '../src/loweredRules.ts'

export default [
  edit(
    'an inclusive maximum compares NaN as JavaScript does, not as Effect orders it',
    rules,
    ': order(value as number, rule.bound) !== 1',
    ': (value as number) <= rule.bound',
  ),
  edit(
    'an exclusive minimum takes its bound',
    rules,
    '? order(value as number, rule.bound) === 1',
    '? order(value as number, rule.bound) !== -1',
  ),
  edit('a struct takes an array', check, '      !Array.isArray(value) &&\n', ''),
  edit(
    'a field named after a member of Object.prototype is found on the prototype',
    rules,
    'includes(prototypeKeys, name) ? hasOwn(record, name) : name in record',
    'name in record',
  ),
  edit(
    'a required field may be left out',
    check,
    '          : field.optional,',
    '          : true,',
  ),
  edit(
    'literals compare loosely',
    check,
    'check.values.some(each => each === value)',
    'check.values.some(each => each == value)',
  ),
  edit(
    'a tuple takes elements past its last',
    check,
    'if (rest.length === 0 && length > elements.length) return false',
    '',
  ),
  edit(
    'the last elements after a rest are read by the rest',
    rules,
    'rest[index >= tailFrom ? index - tailFrom + 1 : 0]!',
    'rest[0]!',
  ),
  edit(
    'an Option that holds none is read as some',
    check,
    'Option.isOption(value) && (Option.isNone(value) || admits(check.value, value.value))',
    'Option.isOption(value) && admits(check.value, (value as { readonly value?: unknown }).value)',
  ),
  edit('a pattern keeps its last index between tests', rules, '    pattern.lastIndex = 0\n', ''),
  edit('text holding a NUL is taken', rules, "!apply(textIncludes, value, ['\\u0000']),", 'true,'),
  edit(
    'a Tested check is called portable',
    check,
    '      Tested: () => false,',
    '      Tested: () => true,',
  ),
  edit(
    'an optional key is read as required',
    reader,
    'optional: SchemaAST.isOptional(property.type),',
    'optional: false,',
  ),
  edit(
    'a oneOf union is read as anyOf',
    reader,
    "SchemaAST.isUnion(ast) && ast.options?.mode !== 'oneOf'",
    'SchemaAST.isUnion(ast)',
  ),
  edit(
    'a strict lower bound is read as inclusive',
    reader,
    "? Rule.Min({ bound: value, exclusive: comparison === '>' })",
    "? Rule.Min({ bound: value, exclusive: comparison === '>=' })",
  ),
  edit(
    'a record is read as a struct of its declared fields',
    reader,
    'ast.indexSignatures.length > 0 || ',
    '',
  ),
  edit(
    'what the vocabulary cannot state admits everything',
    reader,
    'const tested = (ast: SchemaAST.AST): Check => Check.Tested({ test: Schema.is(Schema.make(ast)) })',
    'const tested = (_ast: SchemaAST.AST): Check => Check.Anything()',
  ),
  edit(
    'a filter with no identity is dropped',
    reader,
    'flatChecks(ast.checks).length === 0 ? check() : tested(ast)',
    'check()',
  ),
  edit('a Schema is read again each time', reader, '  memo.set(ast, made)\n', ''),
]
