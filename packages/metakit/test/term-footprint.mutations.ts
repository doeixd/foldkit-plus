const structural = (name: string, file: string, find: string) => ({
  name,
  edits: [{ file, find, replace: find.replace('Node.termKey', 'Node.key') }],
  tests: ['packages/metakit/test/term-footprint.test.ts'],
})

const walk = '../src/footprintWalk.ts'
const apart = '../src/footprintApart.ts'
export default [
  structural('drop a distinct row key', walk, 'Node.termKey(value)'),
  structural('drop a distinct position', walk, 'Node.termKey(index)'),
  structural('drop a distinct ordered key', walk, 'Node.termKey(key.value)'),
  structural(
    'collapse region predicates that differ under the binder',
    '../src/keyedRegion.ts',
    'Node.termKeyWithin(region.test, [region.binder])',
  ),
  structural('skip a conflicting write in the guard', apart, 'Node.termKey(built.value.term)'),
  structural('lose a projected write key', apart, 'Node.termKey(built.value.writeKey)'),
]
