/**
 * The one way in for outside data, broken in turn:
 * `pnpm mutate packages/metakit/test/wire-ingress.mutations.ts`.
 */
const tests = ['packages/metakit/test/wire-ingress.test.ts']
const broken = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  broken(
    'a history a program holds is read as it is held',
    'historyTake',
    'taken(raw, HISTORY_VALUE_LIMITS, version.first)',
    '(void taken, Result.succeed(raw))',
  ),
  broken(
    "a history's format is read again with the rest",
    'historyTake',
    'HISTORY_VALUE_LIMITS, version.first)',
    'HISTORY_VALUE_LIMITS)',
  ),
  broken(
    'a history a program holds may hold one value more',
    'historyTake',
    'maxValues: 1_000_000,',
    'maxValues: 1_000_001,',
  ),
  broken(
    "a history's text may nest a level deeper than its readers go",
    'historyTake',
    'MAX_WIRE_DEPTH + 1',
    'MAX_WIRE_DEPTH + 2',
  ),
  broken('a forged Taken is opened', 'wireTake', 'if (!(#copy in taken)) {', 'if (false) {'),
  broken(
    'depth has no limit',
    'wireTake',
    "bound('maxDepth', depth + (before?.height ?? 0))",
    'void before',
  ),
  broken(
    'an object met again is not as deep as it stands',
    'wireTake',
    'depth + (before?.height ?? 0)',
    'depth',
  ),
  broken(
    'text has no limit',
    'wireTake',
    "    if (typeof value === 'string') bound('maxString', value.length)\n",
    '',
  ),
  broken(
    // With no count at all the hostile inputs run out of memory, so it is one value late.
    'one value past the limit is taken',
    'wireTake',
    "bound('maxValues', (values += more))",
    "bound('maxValues', (values += more) - 1)",
  ),
  broken(
    'a function is a value',
    'wireTake',
    "    if (typeof value !== 'object') return refuse(",
    "    if (typeof value === 'function') return [value, -1]\n    if (typeof value !== 'object') return refuse(",
  ),
  broken(
    'a list of a subclass is a list',
    'wireTake',
    "      if (Object.getPrototypeOf(value) !== Array.prototype) refuse({ kind: 'non-plain' })\n",
    '',
  ),
  broken(
    'a number JSON cannot write is taken',
    'wireTake',
    "typeof value === 'number' && Number.isFinite(value)",
    "typeof value === 'number'",
  ),
  broken(
    'undefined is taken',
    'wireTake',
    "    if (value === null || typeof value === 'string'",
    "    if (value === null || value === undefined || typeof value === 'string'",
  ),
  broken(
    'a field a list has besides its elements is dropped',
    'wireTake',
    "      if (Reflect.ownKeys(value).length !== size + 1) refuse({ kind: 'non-plain' })\n",
    '',
  ),
  broken(
    'a field under a symbol, or a hidden one, is dropped',
    'wireTake',
    "      if (Reflect.ownKeys(value).length !== keys.length) refuse({ kind: 'non-plain' })\n",
    '',
  ),
  broken(
    'a field is assigned, so `__proto__` is lost',
    'wireTake',
    'Object.defineProperty(out, key, {',
    'void Object.assign(out, { [key]: part }); Object.defineProperty({}, key, {',
  ),
  broken(
    'a version read first is read again',
    'wireTake',
    'key === read?.key ? read.value : Reflect.get(value, key)',
    'Reflect.get(value, key)',
  ),
  broken(
    'a throwing version crashes',
    'wireTake',
    "  } catch {\n    return { refusal: { kind: 'unreadable' } }",
    '  } catch (error) {\n    throw error',
  ),
  broken(
    'a path may carry any number of forms',
    'bundleCheck',
    'forms.length === segments.length + 1',
    'true',
  ),
  broken(
    "a bundle's names may hold half a character",
    'bundleCheck',
    '    if (halved !== undefined) {',
    '    if (false) {',
  ),
  broken(
    'a host decodes the program it was handed, not a copy',
    'hostJs',
    'yield* takeBundle(request.program, limits).pipe(',
    'yield* Effect.succeed(request.program).pipe(Effect.tap(() => Effect.void as ReturnType<typeof checkBundle>),',
  ),
  broken(
    'a host does not check a Match has each label once',
    'hostJs',
    'cases.map(([label]) => label),',
    '[],',
  ),
  broken(
    "a batch's version is not read first",
    'hostBatchTake',
    'if (first !== undefined && first.value !== version) {',
    'if (false) {',
  ),
  broken(
    'a call may be named by half a character',
    'hostBatch',
    "S.makeFilter(name => !holdsLoneSurrogate(name) || 'a name holds no lone surrogate')",
    'S.makeFilter(() => true)',
  ),
  broken(
    'an index may be -0',
    'hostBatch',
    "!Object.is(index, -0) || 'an index is not -0'",
    'index === index',
  ),
  broken(
    'a wire value is decoded live',
    'hostWire',
    'decodeNode(openTaken(got.taken), 0,',
    'decodeNode(wire, 0,',
  ),
  broken(
    'a decimal may have any scale',
    'hostWire',
    'Math.abs(scale) <= MAX_DECIMAL_SCALE',
    'true',
  ),
  broken(
    'a manifest is decoded live',
    'toolingDiff',
    'decodeManifestSchema(openTaken(got.taken), {',
    'decodeManifestSchema(raw, {',
  ),
  broken(
    "a manifest's hash is believed",
    'toolingDiff',
    'if (hashOf(executable) !== definition.hash)',
    'if (false)',
  ),
  broken(
    "a manifest's contract hash is believed",
    'toolingDiff',
    'if (hashOf(contract) !== definition.contract)',
    'if (false)',
  ),
  broken(
    "a manifest's node texts are believed",
    'toolingDiff',
    'return stray === -1 ? undefined',
    'return true ? undefined',
  ),
  broken(
    "a manifest's format is not read first",
    'toolingDiff',
    'if (first !== undefined && first.value !== ManifestFormat.literal) {',
    'if (false) {',
  ),
  broken(
    "a manifest's names may hold half a character",
    'toolingDiff',
    '    if (illFormed !== undefined) {',
    '    if (false) {',
  ),
  broken(
    'a kept entry may hold more than was kept',
    'evidenceStore',
    "    Schema.decodeUnknownResult(envelopeOf(schema))(openTaken(got.taken), {\n      onExcessProperty: 'error',\n    }),",
    '    Schema.decodeUnknownResult(envelopeOf(schema))(openTaken(got.taken)),',
  ),
  broken(
    'a kept entry nests without limit',
    'evidenceStore',
    'takeWire(parsed, KEPT_ENTRY_LIMITS)',
    'takeWire(parsed, { ...KEPT_ENTRY_LIMITS, maxDepth: 1e6 })',
  ),
  broken(
    'a key is decoded live',
    'keyCodec',
    '    Result.flatMap(taking(input, limits), read =>',
    '    Result.flatMap(Result.succeed(input), read =>',
  ),
  broken(
    'a key has no room for a near miss',
    'keyCodec',
    'maxDepth: levels + 4, maxValues: values * 4 + 64',
    'maxDepth: levels - 1, maxValues: values',
  ),
  broken(
    'a segment may be anything',
    'keyCodec',
    "given.every(segment => typeof segment === 'string')",
    'true',
  ),
  broken(
    "an address's segments are read live",
    'address',
    '    const input = read.success\n',
    '    const input = given\n',
  ),
  broken(
    "a runner's answer is decoded live",
    'historyRunner',
    '            openTaken(answer.taken),',
    '            rawAnswer,',
  ),
  broken(
    'an amount of any length is read as a number',
    'domain/fixed',
    'digits.length > MAX_UNIT_DIGITS ? Infinity : ',
    '',
  ),
]
