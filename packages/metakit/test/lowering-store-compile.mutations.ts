const compileStoredLower = '../src/compileStoredLower.ts'
const loadableStore = '../src/loadableStore.ts'
const vite = '../src/vite.ts'
const tests = ['packages/metakit/test/lowering-store-compile.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'compileStoredLower: dropping Target.identity version from reader key',
    compileStoredLower,
    `  version: Artifact.targetIdentity({
    target: compiler.target,
    capability,
    front,
    ending: 'print',
  }).digest,`,
    `  version: 'constant',`,
  ),
  edit(
    'compileStoredLower: dropping clientOnly from machineClient key assumptions',
    compileStoredLower,
    `        { kind: 'machine', clientOnly },`,
    `        { kind: 'machine' },`,
  ),
  edit(
    'compileStoredLower: using contract hash instead of executable hash for transition',
    compileStoredLower,
    `        const { executable } = yield* Artifact.transitionHashes(definition)
        const key = yield* keyOf(compiler, 'lowerStep', executable, { kind: 'transition' }, front)`,
    `        const { contract } = yield* Artifact.transitionHashes(definition)
        const key = yield* keyOf(compiler, 'lowerStep', contract, { kind: 'transition' }, front)`,
  ),
  edit(
    'compileStoredLower: ignoring options.front on transition',
    compileStoredLower,
    `        const front = options?.front ?? Kit.Front.standard
        const { executable } = yield* Artifact.transitionHashes(definition)`,
    `        const front = Kit.Front.standard
        const { executable } = yield* Artifact.transitionHashes(definition)`,
  ),
  edit(
    'compileStoredLower: dropping options.trust in resolveModule',
    compileStoredLower,
    `    ...(trust !== undefined ? { trust } : {}),`,
    ``,
  ),
  edit(
    'loadableStore: eagerly calling __compile in compileWrapperSource',
    loadableStore,
    `    \`  const desc = { kind, definition, options, realized: undefined }\`,`,
    `    \`  const desc = { kind, definition, options, realized: __compile[kind](definition, options) }\`,`,
  ),
  edit(
    'loadableStore: dropping options forwarding in compileWrapperSource',
    loadableStore,
    `    \`  if (desc.realized === undefined) desc.realized = __compile[desc.kind](desc.definition, desc.options)\`,`,
    `    \`  if (desc.realized === undefined) desc.realized = __compile[desc.kind](desc.definition)\`,`,
  ),
  edit(
    'loadableStore: swallowing EvidenceMismatchError tag in writeDefinitions',
    loadableStore,
    `      if (Result.isFailure(resolved)) {
        const error = resolved.failure
        if (error instanceof Artifact.EvidenceMismatchError) throw error`,
    `      if (Result.isFailure(resolved)) {
        const error = resolved.failure`,
  ),
  edit(
    'vite: marking all exports stale in diffOf instead of early cutoff',
    vite,
    `  return { namesChanged, changedExports, indexChanged, allStale: false }`,
    `  return { namesChanged, changedExports, indexChanged, allStale: true }`,
  ),
  edit(
    'vite: ignoring outputHash equality in diffOf',
    vite,
    `    if (prior === undefined || prior.outputHash !== entry.outputHash) {
      changedExports.add(entry.name)
    }`,
    `    changedExports.add(entry.name)`,
  ),
]
