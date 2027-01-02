const mutation = (name: string, find: string, replace: string, file = '../src/openedFor.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/build-selection.test.ts'],
})

export default [
  mutation(
    'a stable selection equates opposite signed zeros',
    '!same(own[at], kept[each])',
    '!same(own[at], kept[each]) && own[at] !== kept[each]',
    '../src/ownFields.ts',
  ),
  mutation(
    'a selection reuses the same source position',
    'project(at++, each)',
    'project(at, each)',
    '../src/ownFields.ts',
  ),
  mutation(
    'a tuple reads at the original position after selection',
    '{ index: at, length: kept.length }',
    '{ index, length: kept.length }',
  ),
  mutation(
    'the shared source is reflected a second time',
    'shape.descriptor(list, `${i}`)',
    'shapeOnce().descriptor(list, `${i}`)',
  ),
  mutation(
    'a selected array fetches its properties instead of descriptor values',
    'put(rows, i, field.value)',
    'put(rows, i, list[i])',
  ),
  mutation(
    'a selection treats an accessor as an undefined field',
    "!field || !hasOwn(field, 'value')",
    '!field',
  ),
  mutation('a selection trusts array subclasses', ' || shape.prototypeOf(list) !== arrayProto', ''),
  mutation(
    'a selection leaks a hostile reflection failure',
    'catch {\n    return Option.none()',
    'catch (error) {\n    throw error',
  ),
  mutation(
    'a receiver is called even where the original storage suffices',
    'return Option.getOrElse(storedOf(value, ast)',
    'if (receive) return receive(value)\n  return Option.getOrElse(storedOf(value, ast)',
  ),
  mutation(
    'a receiver gets a fully opened row',
    ': receive(value),',
    ': receive(openedWhole(value)),',
  ),
]
