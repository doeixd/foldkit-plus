/** Row 244: mutations of each fix of the tenth soundness review, each killed by its probe's case. */
const tests = ['packages/metakit/test/written-isolation-244.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

// Row 245: these probes' swaps last past the copy, so the step's frame refuses it
// (`PlatformChanged`) whatever the list's code calls; `check-builtins.test.ts` still refuses a live
// call in these modules, which is what holds the copy itself.
const EVERY_FRAME =
  "equivalent since row 245: the probe's swap lasts past the copy, so the frame refuses the step whatever the list's code calls; check-builtins refuses the live call"

export default [
  {
    ...one(
      'H-1: build a keyed list with a live Set',
      'keyedList.ts',
      '  const found = seen()\n',
      '  const found = new Set<unknown>()\n',
    ),
    survives: EVERY_FRAME,
  },
  {
    name: 'H-2, H-3: gather the rows a write added with a live push',
    survives: EVERY_FRAME,
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: '  const fresh = scratch<readonly [unknown, unknown]>()\n',
        replace: '  const fresh: Array<readonly [unknown, unknown]> = []\n',
      },
      {
        file: '../src/keyedTable.ts',
        find: '      add(fresh, [key, row] as const)\n',
        replace: '      fresh.push([key, row] as const)\n',
      },
    ],
    tests,
  },
  one('H-4: leave the refusal class open', 'nodeOps.ts', 'Object.freeze(Refusal) // at load\n', ''),
  one(
    "M-1: leave Effect's shared none open",
    'nodeOps.ts',
    'Object.freeze(Option.none()) // at load\n',
    '',
  ),
  one(
    'M-2: refuse a subclass at a union before looking for its own class',
    'stateCopyForms.ts',
    '    else if (inheritsFrom(proto, each.proto)) ancestor = each\n',
    '    else if (inheritsFrom(proto, each.proto)) return subclassOf(proto, each)\n',
  ),
  one(
    "M-3: read an Error class's own stack as a field",
    'stateCopyForms.ts',
    '  if (!inheritsFrom(proto, errorProto)) return keys\n',
    '  return keys\n',
  ),
  one(
    "M-3: check an Error class's own stack as a field",
    'wholeCheck.ts',
    '    if (constructed && descriptorOf(record, key)?.enumerable === false) continue\n',
    '',
  ),
]
