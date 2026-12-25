const change = (name: string, file: string, find: string, replace = '') => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/partial-ingress.test.ts'],
})

export default [
  change(
    'data literals accept instances by identity',
    'literalValue',
    'copy(value, { outside })',
    'copy(value, held)',
  ),
  change(
    'a data literal holds its mutable input',
    'nodeTree',
    'value: dataValue(value, outside)',
    'value',
  ),
  change(
    'the compiled walk trusts partial lists',
    'readOnce',
    'if (!state.reads?.knownRows && isPart(value)) return new Stop<Place>([], PARTIAL_LIST)',
  ),
  change(
    'opaque views give the caller incomplete rows',
    'callerView',
    'if (isPart(value)) return refuse(session, PARTIAL_LIST)',
  ),
  change(
    'opaque answers pass incomplete rows through',
    'logicalDomain',
    'if (isPart(value)) return unsupported(at, PARTIAL_LIST)',
  ),
  change(
    'literals retain incomplete rows',
    'literalValue',
    "if (isPart(value)) refuse('must not contain ' + PARTIAL_LIST)",
  ),
  change(
    'prepared paths skip the shared walk',
    'interpreterPrepare',
    'readSegments(env, segments, reads, forms, rows)',
    'readSegments(env, segments, undefined, forms, rows)',
  ),
  change(
    'a delegated callback reads the caller again',
    'interpreterPrepare',
    "evalNode(node, env, foreign, reads, 'view')",
    "evalNode(node, env, foreign, reading(), 'view')",
  ),
]
