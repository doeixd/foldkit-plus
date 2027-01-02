const tests = ['packages/metakit/test/prove-list-folds.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'a scalar set constrains elements past its count',
    '../src/prove/shape.ts',
    'const posFlag = bounds.value.positionFlags.get(index)',
    'const posFlag = setReading.setElement === undefined ? bounds.value.positionFlags.get(index) : undefined',
  ),
  mutation(
    'membership treats a position past the count as a nullable element',
    '../src/prove/lowerOpsSets.ts',
    'Number(positions.positionFlags.has(index))',
    '0',
  ),
  mutation(
    'a list with no greatest length is read at an assumed length',
    '../src/passes/shapeSchema.ts',
    'max: list.rest.length === 0 ? list.elements.length : Infinity',
    'max: list.rest.length === 0 ? list.elements.length : 9',
  ),
  mutation(
    'a tuple with a rest is read at its fixed positions alone',
    '../src/prove/shape.ts',
    '  const into = { min: length.value.min, max: length.value.max }',
    '  const into = { min: length.value.min, max: list.elements.length }',
  ),
  mutation(
    "a position is read by the list's Schema, not its element's",
    '../src/prove/shape.ts',
    'inner.elements[index] ?? inner.rest[0]!,',
    'inner,',
  ),
  mutation(
    "a position is read by the rest's Schema, not the tuple's own",
    '../src/prove/shape.ts',
    'inner.elements[index] ?? inner.rest[0]!,',
    'inner.rest[0] ?? inner.elements[index]!,',
  ),
  mutation(
    'every position is held, whatever the count',
    '../src/prove/lowerLists.ts',
    'held: count.gt(index),',
    'held: z3.Bool.val(true),',
  ),
  mutation(
    'the count is not bounded by the Schema',
    '../src/prove/lowerLists.ts',
    'const within = z3.And(count.ge(info.positions.min), count.le(info.positions.max))',
    'const within = count.ge(0)',
  ),
  mutation(
    "the list's members are not its held elements",
    '../src/prove/lowerOpsSets.ts',
    '          agree(info, set)\n',
    '',
  ),
  mutation(
    'a test that is false or null does not fail every',
    '../src/prove/lowerLists.ts',
    'onSome: t => z3.And(held, z3.Not(t.refused), z3.Not(holds(t))),',
    'onSome: t => z3.And(held, z3.Not(t.refused), t.isNull),',
  ),
  mutation(
    'a witness list holds every position',
    '../src/prove/witness.ts',
    'if (element !== undefined && element.index >= countOf(element.list)) continue',
    'if (element !== undefined && element.index >= 9) continue',
  ),
  mutation(
    'the checks before the solver ignore timeoutMs',
    '../src/prove/solve.ts',
    'withinTime(timeoutMs, run)',
    'withinTime(Infinity, run)',
  ),
  mutation(
    'the checker never stops at its deadline',
    '../src/abstract/support.ts',
    'if (Date.now() > deadline) throw new OutOfTime()',
    'if (Date.now() > Infinity) throw new OutOfTime()',
  ),
]
