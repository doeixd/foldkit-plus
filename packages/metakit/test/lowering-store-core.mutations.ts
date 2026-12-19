const target = '../src/artifactTarget.ts'
const store = '../src/evidenceStore.ts'

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/lowering-store-core.test.ts'],
})

export default [
  edit(
    'Target.identity omits declared Pass.facts from digest payload',
    target,
    'facts: facts.map(meta => ({ id: meta.id, version: meta.version })),',
    'facts: [],',
  ),
  edit(
    'Target.identity omits ending from digest payload',
    target,
    'ending: Option.match(ending, {\n      onNone: () => null,\n      onSome: meta => ({ id: meta.id, version: meta.version }),\n    }),',
    'ending: null,',
  ),
  edit(
    'Target.identity omits runtime contracts from digest payload',
    target,
    'runtime: runtime.map(item => ({ entry: item.entry, contract: item.contract })),',
    'runtime: [],',
  ),
  edit(
    'Target.identity omits backend from digest payload',
    target,
    'backend: Option.match(backend, {\n      onNone: () => null,\n      onSome: value => ({ name: value.name, encoding: value.encoding, version: value.version }),\n    }),',
    'backend: null,',
  ),
  edit(
    'Target.identity ignores explicit front on fixed-pipeline capability',
    target,
    'options.front !== undefined\n        ? [...options.front.passes, ...entry.passes]\n        : entry.passes',
    'entry.passes',
  ),
  edit(
    'Target.identity skips canonical sorting and deduplication of facts',
    target,
    'all.sort((a, b) => byCodeUnits(a.id, b.id) || a.version - b.version)',
    '// skipped sort',
  ),
  edit(
    'resolveKept skips self-binding key-mismatch check',
    store,
    'if (entry.key !== options.key) {',
    'if (false && entry.key !== options.key) {',
  ),
  edit(
    'resolveKept skips self-hash-mismatch check',
    store,
    'if (actual.success.hash !== entry.outputHash) {',
    'if (false && actual.success.hash !== entry.outputHash) {',
  ),
  edit(
    'resolveKept treats corrupt JSON as a miss even in verify mode',
    store,
    "if (Result.isFailure(decoded)) {\n      if (trust === 'verify') {",
    "if (Result.isFailure(decoded)) {\n      if (false && trust === 'verify') {",
  ),
  edit(
    'resolveKept skips relower-mismatch check in verify mode',
    store,
    'if (freshDigest.hash !== entry.outputHash || freshDigest.bytes !== actual.success.bytes) {',
    'if (false && (freshDigest.hash !== entry.outputHash || freshDigest.bytes !== actual.success.bytes)) {',
  ),
  edit(
    'resolveKept ignores shouldKeep predicate and always persists',
    store,
    'if (shouldKeep(value)) {',
    'if (true || shouldKeep(value)) {',
  ),
  edit(
    'layerFileSystem skips strict evidence key regex validation',
    store,
    "if (match === null) {\n    return Effect.fail(\n      storeError(method, 'invalid evidence key: expected ev:sha256:<64 lowercase hex>', key),\n    )\n  }",
    'if (match === null) return Effect.succeed(`${key}.json`)',
  ),
  edit(
    'layerFileSystem skips lstat SymbolicLink refusal',
    store,
    "if (fileInfo.type === 'SymbolicLink') {",
    "if (false && fileInfo.type === 'SymbolicLink') {",
  ),
  edit(
    'layerFileSystem skips 16 MiB entry cap on get',
    store,
    'if (info.value.size > MAX_ENTRY_BYTES_BIGINT) {',
    'if (false && info.value.size > MAX_ENTRY_BYTES_BIGINT) {',
  ),
]
