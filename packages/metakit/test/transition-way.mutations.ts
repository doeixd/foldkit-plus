const file = '../src/transitionWay.ts'
const tests = ['packages/metakit/test/transition-way.test.ts']

const edit = (name: string, find: string, replace = 'return Way.set()') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit('wayOf: set', '  return Way.set()\n}', '  return Way.add({ amount: node })\n}'),
  ...[
    ['add', 'return Way.add({ amount: by })'],
    ['combine', 'return Way.combine({ op, value: by })'],
    ['insert', 'return Way.insert({ element: appendParts(otherwise.args), key })'],
    ['remove', 'return Way.remove({ key, value: right })'],
    ['removeWhere', 'return Way.removeWhere({ test: left, binder })'],
    ['patch', 'return Way.patch({ key, value: right, set, binder })'],
    ['patchWhere', 'return Way.patchWhere({ test, set, binder })'],
    ['include', 'return Way.include({ value: by })'],
    ['exclude', 'return Way.exclude({ value: by })'],
    ['move', 'return Way.move({ key: key.value, value: args[2]!, toIndex: args[3]! })'],
  ].map(([way, find]) => edit(`wayOf: ${way}`, find!)),
  edit(
    'wayOf: append',
    'namesFieldTwice(args) ? Way.set() : Way.append({ element: appendParts(args) })',
    'Way.set()',
  ),
  edit(
    'wayOf: keyed patchWhere stays broad',
    'return Way.patch({ key, value: right, set, binder })',
    'return Way.patchWhere({ test, set, binder })',
  ),
  edit(
    'wayOf: boolean-key removeWhere stays broad',
    'return Way.remove({ key, value: right })',
    "return Node.$is('Lit')(right) && right.value === true ? Way.removeWhere({ test: left, binder }) : Way.remove({ key, value: right })",
  ),
  edit(
    'wayOf: a key scoped to the element narrows a patch',
    'right !== undefined &&\n        Option.isNone(Node.unbound(right))',
    'right !== undefined',
  ),
  edit(
    'wayOf: a different key still names an insert',
    'Node.key(elementKey) !== byKey || valid.args.some(arg => Node.key(arg) !== byKey)',
    'valid.args.some(arg => Node.key(arg) !== byKey)',
  ),
  {
    name: 'wayOf: a read of another state field counts as the target',
    edits: [
      {
        file: '../src/transitionPatch.ts',
        find: 'target.every((segment, index) => node.segments[index + 1] === segment)',
        replace: 'true',
      },
    ],
    tests,
  },
  edit(
    'wayOf: a remove whose value reads the element stays broad',
    'if (key !== undefined && Option.isNone(Node.unbound(right)))',
    'if (key !== undefined)',
  ),
  edit(
    'wayOf: an insert whose key reads the searched element stays broad',
    'if (key === undefined || Option.isSome(Node.unbound(by))) return Way.set()',
    'if (key === undefined) return Way.set()',
  ),
  edit(
    'wayOf: an append of a field twice stays broad',
    'return namesFieldTwice(args) ? Way.set() : Way.append({ element: appendParts(args) })',
    'return Way.append({ element: appendParts(args) })',
  ),
  edit(
    'wayOf: an insert appending a field twice stays broad',
    'namesFieldTwice(otherwise.args) ||',
    '',
  ),
  {
    name: 'wayOf: lifting discards shared key terms',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: 'if (known !== undefined) return known',
        replace: '',
      },
    ],
    tests,
  },
]
