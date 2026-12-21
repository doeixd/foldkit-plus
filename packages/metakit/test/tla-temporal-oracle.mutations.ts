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
        find: '    const bodyCore = [`((${guardExpr}) = TRUE)`, ...stateAdmitClauses, ...updateClauses].join(',
        replace: "    const bodyCore = ['TRUE', ...stateAdmitClauses, ...updateClauses].join(",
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
]
