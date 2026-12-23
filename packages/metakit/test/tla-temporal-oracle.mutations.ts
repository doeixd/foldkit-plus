/**
 * Mutations proving that `tla-temporal-oracle.test.ts` catches regressions in
 * the independent structural `machineToTla.ts` oracle (W12 item 81 Bridge B).
 *
 * Run: `pnpm mutate packages/metakit/test/tla-temporal-oracle.mutations.ts`
 */
const tests = ['packages/metakit/test/tla-temporal-oracle.test.ts']
const translator = './support/machineToTla.ts'

export default [
  {
    name: 'Bridge B treats a null condition as false',
    edits: [
      {
        file: translator,
        find: 'ELSE IF (${c}) = FALSE THEN (${e}) ELSE ${TLA_NULL}',
        replace: 'ELSE (${e})',
      },
    ],
    tests,
  },
  {
    name: 'Bridge B ignores a match fallback',
    edits: [
      {
        file: translator,
        find: 'onSome: other => translate(other),',
        replace: 'onSome: () => TLA_NULL,',
      },
    ],
    tests,
  },
  {
    name: 'Bridge B: machineToTla includes internal arms in client mode',
    edits: [
      {
        file: translator,
        find: "    if (mode === 'client' && !isClientArm(rawArm)) continue",
        replace: "    if (false && mode === 'client' && !isClientArm(rawArm)) continue",
      },
    ],
    tests,
  },
  {
    name: 'Bridge B: machineToTla drops arm guard in emitted TLA+ action',
    edits: [
      {
        file: translator,
        find: '`((${guardExpr}) = TRUE)\\n',
        replace: '`TRUE\\n',
      },
    ],
    tests,
  },
  {
    name: 'Bridge B: machineToTla treats admitted self-loops as dead ends',
    edits: [
      {
        file: translator,
        find: '        if (!edges.has(edgeKey)) {',
        replace: '        if (fromKey !== toKey && !edges.has(edgeKey)) {',
      },
    ],
    tests,
  },
  {
    name: 'Bridge B: machineToTla silently ignores ensures postcondition instead of refusing by name',
    edits: [
      {
        file: translator,
        find: '    if (Option.isSome(arm.ensures)) {',
        replace: '    if (false && Option.isSome(arm.ensures)) {',
      },
    ],
    tests,
  },
  {
    name: 'Bridge B: machineToTla counts a refused write as no more than a refused guard',
    edits: [
      { file: translator, find: '          defects.add(defectKey(fromKey, arm))\n', replace: '' },
    ],
    tests,
  },
  {
    name: 'Bridge B: machineToTla reads a tuple one element late',
    edits: [
      {
        file: translator,
        find: '? `(${args[0]!})[(${args[1]!}) + 1]`',
        replace: '? `(${args[0]!})[(((${args[1]!}) + 1) % 3) + 1]`',
      },
    ],
    tests,
  },
  {
    name: 'Bridge B: machineToTla drops the rules on the whole state',
    edits: [
      {
        file: translator,
        find: 'exact.rules.filter(rule => rule.at.length === 0)',
        replace: 'exact.rules.filter(() => false)',
      },
    ],
    tests,
  },
  {
    name: 'Bridge B: machineToTla counts every element in a fold, held or not',
    edits: [{ file: translator, find: ': ${holds}})`', replace: ': TRUE})`' }],
    tests,
  },
]
