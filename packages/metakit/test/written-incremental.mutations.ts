/** Row 225 B: mutations of the incremental `Written` check, each killed by its differential law or a design review's case. */
const law = ['packages/metakit/test/written-incremental.test.ts']
const whole = '../src/wholeCheck.ts'
const keyed = '../src/keyedList.ts'

export default [
  {
    name: 'plan a struct with a filter as split over its fields',
    edits: [{ file: whole, find: '    node.checks !== undefined\n', replace: '    false\n' }],
    tests: law,
  },
  {
    name: 'certify a node checked whole without checking it',
    edits: [
      {
        file: whole,
        find: 'Whole: ({ type }) => Result.isSuccess(checkOfType(type, after)),',
        replace: 'Whole: () => true,',
      },
    ],
    tests: law,
  },
  {
    name: 'merge two declarations of one property key',
    edits: [{ file: whole, find: '    if (fields.has(name)) return Option.none()\n', replace: '' }],
    tests: law,
  },
  {
    name: 'skip the data-property test of a key the struct does not declare',
    edits: [
      {
        file: whole,
        find: '  for (const key of Reflect.ownKeys(after)) if (!isDataField(after, key)) return false\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: "skip the data-property test of a declared field's own value",
    edits: [
      {
        file: whole,
        find: '    if (own && !isDataField(after, name)) return false\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: "read a declared field's presence by `in` alone",
    edits: [
      {
        file: whole,
        find: 'if (present !== name in before || own !== Object.hasOwn(before, name)) return false',
        replace: 'if (present !== name in before) return false',
      },
    ],
    tests: law,
  },
  {
    name: 'let a list change length under the same positions',
    edits: [
      {
        file: whole,
        find: ' || after.length !== before.length) {',
        replace: ') {',
      },
    ],
    tests: law,
  },
  {
    name: 'take a key field of any parse as read as stored',
    edits: [
      {
        file: whole,
        find: '  if (SchemaAST.isUnion(node)) return node.types.every(parsesToItself)\n  return (',
        replace: '  return true || (',
      },
    ],
    tests: law,
  },
  {
    name: 'trust a state before the step that has not passed',
    edits: [
      {
        file: whole,
        find: '    if (Result.isFailure(checkOfType(type, value))) return false\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'let a check of the state before the step throw out of the stage',
    edits: [
      {
        file: whole,
        find: '    } catch {\n      return false\n    }',
        replace: '    } finally {\n    }',
      },
    ],
    tests: law,
  },
  {
    name: 'let reading the place before the step throw out of the stage',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: '  } catch {\n    return undefined\n  }',
        replace: '  } finally {\n  }',
      },
    ],
    tests: law,
  },
  {
    name: 'skip a new row in a leaf of the tree',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: '        fresh.push([node.keys[at], node.rows[at]])\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'take every subtree of the list as shared',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: '    if (node.size === 0 || shared(node)) return\n',
        replace: '    if (node.size === 0 || node !== table.tree) return\n',
      },
    ],
    tests: law,
  },
  {
    name: 'vouch for a list whose rows read their keys otherwise than they parse',
    edits: [
      {
        file: keyed,
        find: '  if (agrees) keyedByRows.add(made)',
        replace: '  keyedByRows.add(made)',
      },
    ],
    tests: law,
  },
  {
    name: 'compare lists the module does not vouch for',
    edits: [
      {
        file: keyed,
        find: '  if (!keyedByRows.has(list) || !keyedByRows.has(earlier)) return Option.none()\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'key a list by the rows a caller array gives other than by index',
    edits: [
      {
        file: keyed,
        find: '  for (let at = 0; at < rows.length; at++) held.push(rows[at]!)',
        replace: '  held.push(...rows.slice())',
      },
    ],
    tests: law,
  },
  {
    name: 'leave a Keyed open to a method of its own',
    edits: [{ file: keyed, find: '    Object.freeze(this)\n', replace: '' }],
    tests: law,
  },
]
