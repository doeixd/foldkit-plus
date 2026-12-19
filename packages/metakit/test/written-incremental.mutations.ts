/** Rows 229, 230 and 240: mutations of the incremental `Written` check, each killed by its differential law or a review's case. */
const law = ['packages/metakit/test/written-incremental.test.ts']
const step = '../src/stepCheck.ts'
const keyed = '../src/keyedList.ts'
const copy = '../src/copyWalk.ts'
const forms = '../src/stateCopyForms.ts'
const lowered = '../src/loweredWritten.ts'
const loweredCheck = '../src/loweredWrittenCheck.ts'

export default [
  {
    name: "admit a lowered step's next state without its check",
    edits: [
      { file: lowered, find: '    if (failed !== undefined) {\n', replace: '    if (false) {\n' },
    ],
    tests: law,
  },
  {
    name: 'remember a lowered value that passed but can change',
    edits: [
      {
        file: loweredCheck,
        find: '  if (shown && made.has(value) && !keysUntrusted.has(value)) known.add(value)\n',
        replace: '  if (shown && !keysUntrusted.has(value)) known.add(value)\n',
      },
    ],
    tests: law,
  },
  {
    name: 'take a lowered scalar as before from a struct not known to pass',
    edits: [
      {
        file: loweredCheck,
        find: '  const prior = was() as Record<string, unknown> | undefined\n',
        replace: '  const prior = (was() ?? earlier) as Record<string, unknown> | undefined\n',
      },
    ],
    tests: law,
  },
  {
    name: 'take a lowered scalar as before at a place a list of another length chose',
    edits: [
      {
        file: loweredCheck,
        find: 'isPlainArray(known) && known.length === value.length ? known : undefined',
        replace: 'isPlainArray(known) ? known : undefined',
      },
    ],
    tests: law,
  },
  {
    name: 'split a lowered tuple too short for the places after its rest',
    edits: [
      {
        file: loweredCheck,
        find: '  if (value.length < check.elements.length + check.rest.length - 1) return undefined\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'admit a new row of a lowered keyed list unchecked',
    edits: [
      {
        file: loweredCheck,
        find: '  if (fresh !== undefined) return every(fresh, row => dataAt(check.rest[0]!, row) === undefined)\n',
        replace: '  if (fresh !== undefined) return true\n',
      },
    ],
    tests: law,
  },
  {
    name: 'plan a struct with a filter as split over its fields',
    edits: [{ file: step, find: '    node.checks !== undefined\n', replace: '    false\n' }],
    tests: law,
  },
  {
    name: 'pass a node checked whole without checking it',
    edits: [
      {
        file: step,
        find: 'const wholePasses: Fallback = (node, value) => Result.isSuccess(checkData(node, value))\n',
        replace: 'const wholePasses: Fallback = () => true\n',
      },
    ],
    tests: law,
  },
  {
    name: 'check only the last of two declarations of one property key',
    edits: [
      {
        file: step,
        find: '    if (!passes(type, before, item, fallback)) return false\n',
        replace:
          '    if (at + 1 < fields.length && fields[at + 1]!.name === name) continue\n    if (!passes(type, before, item, fallback)) return false\n',
      },
    ],
    tests: law,
  },
  {
    name: 'read a field absent from the next state through its prototype',
    edits: [{ file: step, find: '    if (!hasOwn(value, name)) return undefined\n', replace: '' }],
    tests: law,
  },
  {
    name: 'take a struct whose field fails as passing',
    edits: [
      {
        file: step,
        find: '    if (!passes(type, before, item, fallback)) return false\n',
        replace: '    passes(type, before, item, fallback)\n',
      },
    ],
    tests: law,
  },
  {
    name: 'take a list whose position fails as passing',
    edits: [
      {
        file: step,
        find: '    if (!passes(position.value, before, item, fallback)) return false\n',
        replace: '    passes(position.value, before, item, fallback)\n',
      },
    ],
    tests: law,
  },
  {
    name: 'split a tuple too short for the elements after its rest',
    edits: [
      {
        file: step,
        find: 'value.length < list.elements.length + max(0, list.rest.length - 1)',
        replace: 'value.length < list.elements.length',
      },
    ],
    tests: law,
  },
  {
    name: 'take a scalar as before from a struct not known to pass',
    edits: [
      {
        file: step,
        find: '  const prior = was as Record<PropertyKey, unknown> | undefined\n',
        replace: '  const prior = (was ?? earlier) as Record<PropertyKey, unknown> | undefined\n',
      },
    ],
    tests: law,
  },
  {
    name: 'take a scalar as before from a list not known to pass',
    edits: [
      {
        file: step,
        find: 'const prior = isPlainArray(was) && was.length === value.length ? was : undefined',
        replace:
          'const prior = isPlainArray(earlier) && earlier.length === value.length ? earlier : undefined',
      },
    ],
    tests: law,
  },
  {
    name: 'take a scalar as before at a position a list of another length chose',
    edits: [
      {
        file: step,
        find: 'const prior = isPlainArray(was) && was.length === value.length ? was : undefined',
        replace: 'const prior = isPlainArray(was) ? was : undefined',
      },
    ],
    tests: law,
  },
  {
    name: 'take a scalar as before where the struct before did not hold the field',
    edits: [{ file: step, find: ' && hasOwn(prior, name) && same(', replace: ' && same(' }],
    tests: law,
  },
  {
    name: 'trust a state before the step that MetaKit did not make',
    survives:
      'equivalent in its answer: only a value MetaKit made is ever known to pass, so the state before is trusted only where it is one; the guard spares reading a value the caller holds, whose reads run its code',
    edits: [
      {
        file: step,
        find: '  if (!isObject(earlier) || earlier === value || !made.has(earlier)) return undefined\n',
        replace: '  if (!isObject(earlier) || earlier === value) return undefined\n',
      },
    ],
    tests: law,
  },
  {
    name: 'remember a value that passed but can change',
    edits: [
      {
        file: step,
        find: '  if (shown && made.has(value)) known.add(value)\n',
        replace: '  if (shown) known.add(value)\n',
      },
    ],
    tests: law,
  },
  {
    name: 'leave a copy unfrozen',
    edits: [{ file: copy, find: '  freeze(out)\n  ours.add(out)\n', replace: '  ours.add(out)\n' }],
    tests: law,
  },
  {
    name: 'copy a function as it is',
    edits: [
      {
        file: copy,
        find: "      return state.reads === undefined ? new Stop([], 'a function') : value\n",
        replace: '      return value\n',
      },
    ],
    tests: law,
  },
  {
    name: 'record a keyed list whose rows can change as made',
    edits: [
      {
        file: '../src/keyedCopy.ts',
        find: '    if (same && reader !== undefined) return remember(value, deep, state)\n',
        replace: '    if (same && reader !== undefined) return remember(value, true, state)\n',
      },
    ],
    tests: law,
  },
  {
    name: 'let a read of the next state that throws out of the copy',
    edits: [
      {
        file: copy,
        find: "    } catch {\n      // A read that throws (a revoked proxy, a trap that throws) leaves nothing to check.\n      return new Stop([], 'a value whose reading throws')\n    } finally {",
        replace: '    } finally {',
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
    name: 'take a key field of any parse as read as stored',
    survives:
      'not reachable since row 230: `Arr.keyed` takes a declaration as a key field only where it holds an `Option`, and a row holding an `Option` never seals, so its list is never known before a step and is checked whole (the case kept in "a key field whose parse is a declaration is not read as stored")',
    edits: [
      {
        file: step,
        find: '  if (SchemaAST.isUnion(node)) return every(node.types, parsesToItself)\n  return (',
        replace: '  return true || (',
      },
    ],
    tests: law,
  },
  {
    name: 'skip a new row in a leaf of the tree',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: '      add(fresh, [key, row] as const)\n',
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
        find: '    if (node.size > 0 && shared(node)) return true\n',
        replace: '    if (node !== table.tree) return true\n',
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
        find: '  for (let at = 0, length = rows.length; at < length; at++) add(held, rows[at]!)',
        replace: '  held.push(...rows.slice())',
      },
    ],
    tests: law,
  },
  {
    name: 'leave a Keyed open to a method of its own',
    edits: [
      {
        file: keyed,
        find: '    freeze(this)\n    setTableBuilder(keyedOfRows)',
        replace: '    setTableBuilder(keyedOfRows)',
      },
    ],
    tests: law,
  },
  {
    name: 'write a keyed row at an index the list holds no row at',
    edits: [
      {
        file: keyed,
        find: '    if (!isInteger(index) || index < 0 || index >= this.size) return this\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'move a keyed row to no index',
    edits: [{ file: keyed, find: '    if (index !== index) return this\n', replace: '' }],
    tests: law,
  },
  {
    name: 'check a keyed list by its rows under a structured key built by hand',
    edits: [
      {
        file: '../src/ops/arrKeyed.ts',
        find: 'structured === undefined || madeByKeyBy.has(structured)',
        replace: 'structured === undefined || structured !== null',
      },
    ],
    tests: law,
  },
]
