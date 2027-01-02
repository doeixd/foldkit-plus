/**
 * What a row holds, as JSON and back, broken in turn:
 * `pnpm mutate packages/remote/test/rowValues.mutations.ts`.
 */
const file = '../src/runtimeJson.ts'
const jsonForm = '../../surface/src/jsonForm.ts'
const rowValues = ['packages/remote/test/rowValues.test.ts']
const kept = [...rowValues, 'packages/remote/test/outboxJson.test.ts']

const one = (name: string, find: string, replace: string, at = file, tests = rowValues) => ({
  name,
  edits: [{ file: at, find, replace }],
  tests,
})

export default [
  one(
    'a view writes the whole of its buffer',
    'Base64.encode(value)',
    'Base64.encode(new Uint8Array(value.buffer))',
  ),
  one(
    'data that reads as a tag is not wrapped',
    "Object.hasOwn(record, TAG) ? tagged('object', record) : record",
    'record',
  ),
  one(
    'wrapped data is read as the tag it holds',
    '        ? entries(inner)\n',
    '        ? revive(inner, path)\n',
  ),
  one('a bigint is read whatever its text', '&& /^-?\\d+$/.test(inner)', ''),
  one('a bigint is read however long', 'inner.length <= MAX_DIGITS && ', ''),
  one('a bigint is sent however long', 'digits.length > MAX_DIGITS', 'false'),
  one(
    'a date that is none is read',
    'return date === undefined || Number.isNaN(date.getTime())',
    'return date === undefined',
  ),
  one(
    'an invalid date is sent',
    'return Number.isNaN(value.getTime())',
    'return value.getTime() === 0.5',
  ),
  one('a value nested past the stack is walked', 'path.length >= MAX_DEPTH', 'false'),
  one(
    'a refusal is thrown rather than given as an issue',
    'if (!(error instanceof Uncrossable)) throw error',
    'throw error',
  ),
  one(
    'a key called __proto__ sets a prototype',
    'put(out, field, form(value, [field]))',
    'out[field] = form(value, [field])',
  ),
  one(
    'an unknown kind is read as nothing',
    "      return refuse('a value of an unknown kind', path)\n",
    '      return undefined\n',
  ),
  one(
    'a saved cache holds rows as they are',
    'values: encodeRowValues(entry.values)',
    'values: entry.values',
    '../src/persistenceCore.ts',
  ),
  one(
    'a cache of the version before is read',
    'candidate.version !== REMOTE_CACHE_VERSION',
    'Number(candidate.version) > REMOTE_CACHE_VERSION',
    '../src/persistenceCore.ts',
  ),
  one(
    'a resumed page holds rows as they are',
    '  values: rowValues,\n  present',
    '  values: Schema.Record(Schema.String, Schema.Unknown),\n  present',
    '../src/resume.ts',
  ),
  one(
    'a stored write holds rows as they are',
    '    values: rowValues,\n',
    '    values: Schema.Record(Schema.String, Schema.Unknown),\n',
    '../src/outboxStore.ts',
    kept,
  ),
  one(
    'a date answered again is a change',
    'return Equal.equals(left, right)',
    'return false',
    '../src/data.ts',
  ),
  one(
    'a field that stores a class instance is taken',
    '  if (!walk(SchemaAST.toEncoded(schema.ast)))\n',
    '  if (!walk(SchemaAST.toEncoded(schema.ast)) && where.length === 0)\n',
    jsonForm,
  ),
  one('a secret cannot be a row’s field', 'kind === SECRET ||', 'false ||', jsonForm),
  one(
    'a secret in a row is refused as any instance',
    "if (isEffectRedacted(value)) return refuse('a secret (Schema.Redacted)', path)",
    '',
  ),
  one(
    'a class instance inside an Option is not found',
    'ast.typeParameters.every(each => walk(SchemaAST.toEncoded(each)))',
    'ast.typeParameters.length >= 0',
    jsonForm,
  ),
]
