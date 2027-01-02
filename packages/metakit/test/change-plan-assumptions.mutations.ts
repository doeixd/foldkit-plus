const mutation = (name: string, find: string, replace: string, file = '../src/change.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/change-plan-assumptions.test.ts'],
})
export default [
  mutation(
    'reuse an answer conditioned on decider facts about a value',
    'asked.admission !== 0 || asked.values !== 0',
    'asked.admission !== 0',
  ),
  mutation(
    'forget the condition that refuted admission',
    'asked.admission !== 0 || asked.values !== 0',
    'asked.values !== 0',
  ),
  mutation(
    'trust assumptions inherited by a narrowed source',
    'const roots = schemaRoots.get(source)',
    'const roots = schemaRoots.get(source) ?? []',
  ),
  mutation('accept a different Schema for the same slice', 'slice.schema === schema', 'true'),
  mutation(
    'let a caller replace the Schema behind an existing proof',
    'const held = ownSchema(schema)',
    'const held = schema',
    '../src/abstract/factSource.ts',
  ),
  mutation(
    'leave the assumptions array mutable',
    'freeze(assumptions)',
    'void assumptions',
    '../src/abstract/factSource.ts',
  ),
]
