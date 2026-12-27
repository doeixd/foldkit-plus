/**
 * What a principal may see of rows, broken in turn:
 * `pnpm mutate packages/remote-server/test/readable.mutations.ts`.
 */
const file = '../src/index.ts'
const tests = ['packages/remote-server/test/readable.test.ts']

export default [
  {
    name: 'a source read skips its filter',
    edits: [
      {
        file,
        find: '(source.filter === undefined\n    ? read({ fields })',
        replace: '(true\n    ? read({ fields })',
      },
    ],
    tests,
  },
  {
    name: 'a plan reads only the fields allowed',
    edits: [{ file, find: 'read({ fields: plan.fields,', replace: 'read({ fields,' }],
    tests,
  },
  {
    name: 'a live patch skips the filter',
    edits: [
      {
        file,
        // A live patch reads through `readAs`, which every live re-read shares.
        find: 'return readFiltered(source, principal, ids, allowed, asked =>',
        replace:
          'return ((_s: unknown, _p: unknown, _i: unknown, a: readonly string[], r: (f: { fields: readonly string[] }) => any) => r({ fields: a }))(source, principal, ids, allowed, asked =>',
      },
    ],
    tests,
  },
  {
    name: 'a row the principal may not read is read by id',
    edits: [
      {
        file,
        find: 'if (row === undefined || !readable(name, row)) return []',
        replace: 'if (row === undefined) return []',
      },
    ],
    tests,
  },
  {
    name: 'a query lists a row the principal may not read',
    edits: [
      {
        file,
        find: '.filter(row => readable(entity, row))',
        replace: '.filter(() => true)',
      },
    ],
    tests,
  },
  {
    name: 'a list keeps a ref to a row the principal may not read',
    edits: [{ file, find: 'return value.filter(shown)', replace: 'return value' }],
    tests,
  },
  {
    name: 'a one ref to a row the principal may not read is kept',
    edits: [{ file, find: 'return shown(value) ? value : null', replace: 'return value' }],
    tests,
  },
  {
    name: 'a query is asked of a link as it is stored',
    edits: [
      {
        file,
        find: 'Held.fromRefs(body, rowShown(readable, entity, row, viewer ?? Option.none()))',
        replace: 'Held.fromRefs(body, row)',
      },
    ],
    tests,
  },
  {
    name: 'a readable is given no row to follow',
    edits: [
      {
        file,
        find: '(entity, id) => Option.fromUndefinedOr(table(entity).get(id))',
        replace: '() => Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a filter may name an Entity the domain lacks',
    edits: [{ file, find: "    ['filter', filter],\n", replace: '' }],
    tests,
  },
]
