/**
 * Each way a claimed value would be another value to one of its readers:
 *   `pnpm mutate packages/metakit/test/claimed-value.mutations.ts`
 */
const tests = ['packages/metakit/test/claimed-value.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a field a claimed value leaves out is not said',
    'operationDefine.ts',
    'at === undefined ? held : writtenBy(at.ast, held)',
    'held',
  ),
  mutation(
    'a claimed value its argument does not admit is lost',
    'operationDefine.ts',
    'Node.isRefusal(whole) ? held : whole,',
    'Node.isRefusal(whole) ? null : whole,',
  ),
  mutation(
    'a claimed Option is a plain object',
    'operationDefine.ts',
    'const held = toLogicalValue(value, id)',
    'const held: unknown = JSON.parse(JSON.stringify(value))',
  ),
  mutation(
    'a claimed value no literal can hold is kept',
    'operationDefine.ts',
    '  return dataValue(\n    Node.isRefusal(whole) ? held : whole,\n    () => `cannot be the ${claim} of "${id}": it holds a value no term can`,\n  )',
    '  return held',
  ),
  mutation(
    'validate asks the Schema of a stored value',
    'operationSchema.ts',
    '!parameterOf(at).is(value)',
    '!at.is(value)',
  ),
  mutation(
    'a fold of no row gives the identity as it is claimed',
    'ops/folds.ts',
    'let acc = held.none(op)',
    'let acc: unknown = op.claims.identity.value',
  ),
  mutation(
    'a kept fold of no row gives the identity as it is claimed',
    'keptReduce.ts',
    'return Node.isRefusal(held) ? held : held.none(op)',
    'return Node.isRefusal(held) ? held : op.claims!.identity!.value',
  ),
  mutation(
    'an identity outside the result Schema is an answer',
    'ops/foreignCall.ts',
    'if (op.checkResult === undefined || identity === null) return identity',
    'if (op.checkResult === undefined || typeof identity !== "object") return identity',
  ),
  mutation(
    'a kept fold starts from a refusal as if it were a total',
    'keptReduce.ts',
    'let dirty = Node.isRefusal(none)',
    'let dirty = false',
  ),
]
