const arr = '../src/ops/arr.ts'
const folds = '../src/ops/folds.ts'
const render = '../src/sqlRender.ts'
const tests = ['packages/metakit/test/reduce.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'Arr.reduce skips runtime CommutativeMonoid check',
    arr,
    "assertCommutativeMonoid(op.descriptor, 'Arr.reduce')",
    '// skipped',
  ),
  edit(
    'reduceFold does not skip null contributions',
    folds,
    'if (value === null || value === undefined) return undefined',
    'if (false && (value === null || value === undefined)) return undefined',
  ),
  edit(
    'reduceFold skips unsupported check on empty list',
    folds,
    'if (!Object.hasOwn(foreign, Node.foreignName(op))) return Node.unsupported(op)',
    'if (false && !Object.hasOwn(foreign, Node.foreignName(op))) return Node.unsupported(op)',
  ),
  edit(
    'sql reduce omits empty-count identity branch',
    render,
    "          Option.some(\n            join([\n              text('CASE WHEN COUNT(\"v\") = 0 THEN '),\n              idSql,\n              text(' ELSE '),\n              agg,\n              text(' END'),\n            ]),\n          ),",
    '          Option.some(agg),',
  ),
  edit(
    'invertible evidence outlives a rebound inverse',
    '../src/operationChecksDependencies.ts',
    "  if (inverse !== undefined && inverse !== 'self') enqueueKey(Node.foreignName(inverse))\n",
    '',
  ),
  edit(
    'reduceProperties reads the claims with no policy (K29)',
    '../src/ops/reduceProperties.ts',
    '    RewritePolicy.applies(options?.rewritePolicy, op, claim, options?.foreign)',
    '    claims[claim] !== undefined',
  ),
  edit(
    'reduceProperties reads invertible with no policy (K29)',
    '../src/ops/reduceProperties.ts',
    "    ...(applies('invertible') ? { invertible: { over: 'all' as const } } : {}),",
    "    ...(claims.invertible !== undefined ? { invertible: { over: 'all' as const } } : {}),",
  ),
]
