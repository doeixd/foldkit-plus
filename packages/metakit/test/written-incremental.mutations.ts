/** Rows 229 and 230: mutations of the incremental `Written` check, each killed by its differential law or a review's case. */
const law = ['packages/metakit/test/written-incremental.test.ts']
const step = '../src/stepCheck.ts'
const keyed = '../src/keyedList.ts'
const seal = '../src/seal.ts'
const lowered = '../src/loweredWritten.ts'

export default [
  {
    name: "admit a lowered step's next state without its check",
    edits: [
      {
        file: lowered,
        find: '    if (passesFrom(check, earlierAt(owned, before), held.value)) continue\n',
        replace: '    continue\n',
      },
    ],
    tests: law,
  },
  {
    name: 'remember a lowered value that passed but is not sealed',
    edits: [
      {
        file: lowered,
        find: '  if (shown === Sealed) known.add(value)\n',
        replace: '  if (shown !== Fails) known.add(value)\n',
      },
    ],
    tests: law,
  },
  {
    name: 'skip the lowered data-property test of a key the struct does not declare',
    edits: [
      {
        file: lowered,
        find: '  for (const own of Reflect.ownKeys(value)) if (!isDataField(value, own)) return Fails\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'take a lowered scalar as before from a struct not known to pass',
    edits: [
      {
        file: lowered,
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
        file: lowered,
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
        file: lowered,
        find: 'value.length < check.elements.length + check.rest.length - 1 || ',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'admit a new row of a lowered keyed list unchecked',
    edits: [
      {
        file: lowered,
        find: '    if (wholeAt(check.rest[0]!, row) !== undefined) return Fails\n',
        replace: '',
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
        find: '  return Result.isFailure(checkOfType(node, value)) ? Fails : sealed ? Sealed : Passes\n}',
        replace: '  return sealed ? Sealed : Passes\n}',
      },
    ],
    tests: law,
  },
  {
    name: 'merge two declarations of one property key',
    edits: [{ file: step, find: '    if (fields.has(name)) return Option.none()\n', replace: '' }],
    tests: law,
  },
  {
    name: 'skip the data-property test of a key the struct does not declare',
    edits: [
      {
        file: step,
        find: '  for (const key of Reflect.ownKeys(value)) if (!isDataField(value, key)) return Fails\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'read a field absent from the next state through its prototype',
    edits: [
      { file: step, find: '    if (!Object.hasOwn(value, name)) return undefined\n', replace: '' },
    ],
    tests: law,
  },
  {
    name: 'take a struct whose field fails as passing',
    edits: [
      {
        file: step,
        find: '    if (part === Fails) return Fails\n    shown = least(shown, part)\n  }\n  return shown\n}\n\n/**\n * A list',
        replace:
          '    if (part === Fails) continue\n    shown = least(shown, part)\n  }\n  return shown\n}\n\n/**\n * A list',
      },
    ],
    tests: law,
  },
  {
    name: 'take a list whose position fails as passing',
    edits: [
      {
        file: step,
        find: '    if (part === Fails) return Fails\n    shown = least(shown, part)\n  }\n  return shown\n}\n\n/**\n * A keyed',
        replace:
          '    if (part === Fails) continue\n    shown = least(shown, part)\n  }\n  return shown\n}\n\n/**\n * A keyed',
      },
    ],
    tests: law,
  },
  {
    name: 'split a tuple too short for the elements after its rest',
    edits: [
      {
        file: step,
        find: 'value.length < list.elements.length + Math.max(0, list.rest.length - 1)',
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
    edits: [{ file: step, find: '      Object.hasOwn(prior, name) &&\n', replace: '' }],
    tests: law,
  },
  {
    name: 'trust a state before the step that passes but is not sealed',
    edits: [
      {
        file: step,
        find: '=== Sealed ? earlier : undefined',
        replace: '!== Fails ? earlier : undefined',
      },
    ],
    tests: law,
  },
  {
    name: 'remember a value that passed but is not sealed',
    edits: [
      {
        file: step,
        find: '  if (shown === Sealed) known.add(value)\n',
        replace: '  if (shown !== Fails) known.add(value)\n',
      },
    ],
    tests: law,
  },
  {
    name: 'leave a value unfrozen as its check reads it',
    edits: [{ file: seal, find: '    Object.freeze(value)\n', replace: '' }],
    tests: law,
  },
  {
    name: 'trust a value that refused to freeze',
    edits: [
      {
        file: seal,
        find: '    return true\n  } catch {\n    return false\n  }',
        replace: '    return true\n  } catch {\n    return true\n  }',
      },
    ],
    tests: law,
  },
  {
    name: 'seal a Set, a Map, a class instance or an Option as a plain object',
    edits: [
      {
        file: seal,
        find: '  if (!(isPlainRecord(value) || isPlainArray(value)) || open.has(value) || !frozen(value)) {',
        replace: '  if (open.has(value) || !frozen(value)) {',
      },
    ],
    tests: law,
  },
  {
    name: 'seal a value holding an accessor',
    survives:
      'equivalent in its answer: the whole check refuses an accessor wherever it reads one, so a value holding one passes only where nothing reads it, and what nothing reads cannot change a verdict',
    edits: [
      {
        file: seal,
        find: "descriptor === undefined || !('value' in descriptor) || ",
        replace: 'descriptor === undefined || ',
      },
    ],
    tests: law,
  },
  {
    name: 'seal a function',
    edits: [{ file: seal, find: "  if (typeof value === 'function') return false\n", replace: '' }],
    tests: law,
  },
  {
    name: 'take a function a Schema passed as sealed',
    edits: [
      {
        file: step,
        find: "    return typeof value === 'function' ? Passes : Sealed\n",
        replace: '    return Sealed\n',
      },
    ],
    tests: law,
  },
  {
    name: 'seal a keyed list the module does not vouch for',
    survives:
      'not reachable by a test: a list the module does not vouch for is a proxy of one or a page table read by `fromTable`, whose rows a page keeps as values; sealing it freezes rows no caller changes in place',
    edits: [
      {
        file: step,
        find: 'Option.isSome(rowsSince(value, value)) && ',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'seal a keyed list whose new row holds a part that cannot freeze',
    edits: [{ file: step, find: '    if (!sealed) shown = Passes\n', replace: '' }],
    tests: law,
  },
  {
    name: 'let a read of the next state that throws out of the stage',
    edits: [
      {
        file: step,
        find: '    } catch {\n      shown = Fails\n    }',
        replace: '    } finally {\n    }',
      },
    ],
    tests: law,
  },
  {
    name: 'let a check of the state before the step throw out of its walk',
    survives:
      "equivalent in its answer: the throw reaches the step's own catch, which answers by the whole check of the next state; it costs the shortcut, not the verdict",
    edits: [
      {
        file: step,
        find: '=== Sealed ? earlier : undefined\n  } catch {\n    return undefined\n  }',
        replace: '=== Sealed ? earlier : undefined\n  } finally {\n  }',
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
        find: '  if (SchemaAST.isUnion(node)) return node.types.every(parsesToItself)\n  return (',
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
  {
    name: 'write a keyed row at an index the list holds no row at',
    edits: [
      {
        file: keyed,
        find: '    if (!Number.isInteger(index) || index < 0 || index >= this.size) return this\n',
        replace: '',
      },
    ],
    tests: law,
  },
  {
    name: 'move a keyed row to no index',
    edits: [{ file: keyed, find: '    if (Number.isNaN(index)) return this\n', replace: '' }],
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
