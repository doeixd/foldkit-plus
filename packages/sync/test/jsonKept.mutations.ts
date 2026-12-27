/** Mutations for the two checks of an encoded value: `pnpm mutate packages/sync/test/jsonKept.mutations.ts`. */
const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/sync/test/jsonKept.test.ts'],
})

const durable = '../../durable/src/journal.ts'
const surface = '../../surface/src/jsonForm.ts'

export default [
  one(
    'durable follows a cycle',
    durable,
    "within.has(value) ? 'a value that holds itself' : unkept(value)",
    'unkept(value)',
  ),
  one(
    'durable takes a shared object for a cycle',
    durable,
    'within.delete(value)\n  return value',
    'return value',
  ),
  one(
    "durable takes a list's toJSON",
    durable,
    "if (tag !== (Array.isArray(value) ? 'Array' : 'Object')) return `a ${tag}`",
    "if (Array.isArray(value)) return undefined\n  if (tag !== 'Object') return `a ${tag}`",
  ),
  one(
    'surface follows a cycle',
    surface,
    "if (within.has(value)) return Option.some('a value that holds itself')",
    '',
  ),
  one(
    'surface takes a shared object for a cycle',
    surface,
    'within.delete(value)\n  return Option.none()',
    'return Option.none()',
  ),
  one(
    "surface takes a list's toJSON",
    surface,
    "if (tag !== (Array.isArray(value) ? 'Array' : 'Object')) return Option.some(`a ${tag}`)",
    "if (Array.isArray(value)) return Option.none()\n  if (tag !== 'Object') return Option.some(`a ${tag}`)",
  ),
]
