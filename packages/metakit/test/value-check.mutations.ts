const tests = ['packages/metakit/test/value-check.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

const check = '../src/valueAdmits.ts'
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
  edit('a struct takes an array', check, '        !isArray(value) &&\n', ''),
  edit(
    'a field named after a member of Object.prototype is found on the prototype',
    rules,
    'hasOwn(prototypeKeys, name) ? hasOwn(record, name) : name in record',
    'name in record',
  ),
  edit(
    'a required field may be left out',
    check,
    'return field.optional || (stillHeld && admits(field.check, null))',
    'return true',
  ),
  edit(
    'literals compare loosely',
    check,
    'some(check.values, each => each === value)',
    'some(check.values, each => each == value)',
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
    "option?.read === 'none' ||\n        (option?.read === 'some' && admits(check.value, option.held, shape))",
    "option !== undefined && admits(check.value, option.read === 'some' ? option.held : undefined)",
  ),
  edit('a pattern keeps its last index between tests', rules, '    pattern.lastIndex = 0\n', ''),
  edit('text holding a NUL is taken', rules, '!hasNul(value as string),', 'true,'),
  edit(
    'a Tested check is called portable',
    '../src/valueCheck.ts',
    '      Tested: () => false,',
    '      Tested: () => true,',
  ),
  edit(
    'an optional key is read as required',
    reader,
    'optional: SchemaAST.isOptional(property.type),',
    'optional: false,',
  ),
  edit('a oneOf union is read as anyOf', reader, "ast.options?.mode === 'oneOf'", 'false'),
  edit(
    'a strict lower bound is read as inclusive',
    reader,
    "? Rule.Min({ bound: value, exclusive: comparison === '>' })",
    "? Rule.Min({ bound: value, exclusive: comparison === '>=' })",
  ),
  edit(
    'a record is read as a struct of its declared fields',
    reader,
    'if (plain && ast.indexSignatures.length === 0)',
    'if (plain)',
  ),
  edit(
    'what the vocabulary cannot state admits everything',
    reader,
    '  return Check.Tested({ test: value => Exit.isSuccess(parse(value)) })',
    '  void parse\n  return Check.Anything()',
  ),
  edit(
    'a filter with no identity is dropped',
    reader,
    'flatChecks(ast.checks).length === 0 ? check() : untold(ast, () => ({ of: check() }))',
    'check()',
  ),
  edit('a Schema is read again each time', reader, '  memo.set(ast, made)\n', ''),
]
