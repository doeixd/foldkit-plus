/**
 * Mutations for the machine core review fixes (2026-12-06): H1, H3, H6, H8,
 * H9, H10, M3, M4, M5, L1 and Observation 2 / Observation 4.
 * `pnpm mutate packages/metakit/test/machine-core-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/machine-core-review.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  {
    ...edit(
      'holding a record term refuses duplicate keys as a write',
      '../src/loweredRows.ts',
      'reject => index.build(rows, reject),\n          () => rows,',
      '() => index.build(rows),\n          () => rows,',
    ),
    tests: [...tests, 'packages/metakit/test/compiled-key-hold.test.ts'],
  },
  // H1 & M4: footprintWalk.ts & footprint.ts
  edit(
    'H1: whole-row find/byKey does not emit row bases',
    '../src/footprintWalk.ts',
    "(rows.fold.id === 'find' && Option.isNone(rows.value))) {",
    "(false && rows.fold.id === 'find' && Option.isNone(rows.value))) {",
  ),
  edit(
    'H1: whole-row keep does not emit row bases',
    '../src/footprintWalk.ts',
    "rows.fold.id === 'keep' || (rows.fold.id === 'find'",
    "false || (rows.fold.id === 'find'",
  ),
  edit(
    'H1: a patch value drops the fields it carries through',
    '../src/footprintWalk.ts',
    "rows.fold.id === 'patch' || (rows.fold.id === 'keep' && negated)",
    "false || (rows.fold.id === 'keep' && negated)",
  ),
  edit(
    'H1: negated-pin keep narrows whole-row read to the excluded key',
    '../src/footprintWalk.ts',
    "(rows.fold.id === 'keep' && negated)",
    'false',
  ),
  edit(
    'H1: listProvenance drops provenance of inner keep/patch folds',
    '../src/footprintWalk.ts',
    "if (inner.fold.id === 'keep' || inner.fold.id === 'patch') {",
    "if (false && (inner.fold.id === 'keep' || inner.fold.id === 'patch')) {",
  ),
  edit(
    'H1: listProvenance drops provenance of arr.with',
    '../src/footprintWalk.ts',
    "if (!Node.isForeign(op) && op.id === 'arr.with' && args.length === 3) {",
    "if (false && !Node.isForeign(op) && op.id === 'arr.with' && args.length === 3) {",
  ),
  edit(
    'H1: a patch written to its own list reads the fields it carries through',
    '../src/footprint.ts',
    'walkRows(node, true, false, scope, found.out, found.unknown, false, Root.Env)',
    'walkRows(node, true, false, scope, found.out, found.unknown, true, Root.Env)',
  ),
  edit(
    'M4: scalar key rename does not widen writes to the whole list',
    '../src/keyedRegion.ts',
    '  const fields = declared.structured?.fields ?? [declared.field]\n  return rows.set.some(([field]) => fields.includes(field))',
    '  const fields = declared.structured?.fields ?? []\n  return rows.set.some(([field]) => fields.includes(field))',
  ),
  edit(
    'M4: If-selected list condition is downgraded from must',
    '../src/footprintWalk.ts',
    'If: ({ cond, then, otherwise }) => {\n      walk(cond, must, inBody, scope, out, unknown, root)',
    'If: ({ cond, then, otherwise }) => {\n      walk(cond, false, inBody, scope, out, unknown, root)',
  ),

  // H3: machinePhases.ts
  edit(
    'H3: choose writes do not coerce nullable condition with isTrue',
    '../src/machinePhases.ts',
    'cond: isTrue(Option.getOrThrow(outcomes[index]!.condition)),',
    'cond: Option.getOrThrow(outcomes[index]!.condition),',
  ),
  edit(
    'H3: choose conditions/edges do not coerce nullable condition with isTrue',
    '../src/machinePhases.ts',
    `export const isTrue = (node: Node.Node): Node.Node =>
  Node.Call({
    op: coalesceOp,
    args: [
      Node.If({
        cond: node,
        then: Node.Lit({ value: true }),
        otherwise: Node.Lit({ value: false }),
      }),
      Node.Lit({ value: false }),
    ],
  })`,
    'export const isTrue = (node: Node.Node): Node.Node => node',
  ),
  edit(
    'H3: choosing the first match evaluates later conditions',
    '../src/machinePhases.ts',
    '(otherwise, cond) => Node.If({ cond, then: Node.Lit({ value: whenMatched }), otherwise }),',
    '(otherwise, cond) => whenMatched ? Node.Call({ op: orOp, args: [cond, otherwise] }) : Node.If({ cond, then: Node.Lit({ value: false }), otherwise }),',
  ),
  edit(
    'H3: otherwise suppresses a refused predicate on a choice with no writes',
    '../src/machinePhases.ts',
    'if (conditions.length > 0) {',
    'if (conditions.length > 0 && conditions.length === outcomes.length) {',
  ),

  // H6: variantWrite.ts
  edit(
    'H6: variantChecks stops early when shared union field has multiple Schemas',
    '../src/variantWrite.ts',
    'if (types.size > 1) {\n      if (index + 1 >= target.length) break',
    'if (types.size > 1) {\n      break\n      if (index + 1 >= target.length) break',
  ),
  edit(
    'H6: mergeBranches ignores conflicting disallowed tags across surviving branches',
    '../src/variantWrite.ts',
    'if (disallowed.some(bad => allowed.some(ok => matchesTag(ok, bad)))) return conflict()',
    'void disallowed',
  ),

  // H8 & L1: machineMake.ts
  edit(
    'H8: oneWriter ignores guard proving arm runs in another state',
    '../src/machineMake.ts',
    'onSome: stateName => arm.when === undefined || !impossibleInState(arm.when.node, stateName),',
    'onSome: () => true,',
  ),
  edit(
    'H8: oneWriter allows Transition.opaque whole-state writes over placed children',
    '../src/machineMake.ts',
    "write.target.length < place.at.length &&\n          isPrefix(write.target, place.at) &&\n          (containsOpaque(write.value.node) ||\n            !allowsAncestor(write.value.node, write.target, place, stateAst, 'preserve'))",
    'false',
  ),
  edit(
    'H8: preservesEachList accepts arr.with (Transition.setAt)',
    '../src/machineMake.ts',
    ": op.id === 'arr.move' && preservesEachList(args[0]!, at, keepAllRows)),",
    ": (op.id === 'arr.move' || op.id === 'arr.with') && preservesEachList(args[0]!, at, keepAllRows)),",
  ),
  edit(
    'H8: preservesEachList ignores If-wrapped patches',
    '../src/machineMake.ts',
    'If: ({ then, otherwise }) =>\n      preservesEachList(then, at, keepAllRows) && preservesEachList(otherwise, at, keepAllRows),',
    'If: () => true,',
  ),
  edit(
    'L1: Machine.compose drops its start option',
    '../src/machineMake.ts',
    '...(config.start === undefined ? {} : { start: config.start }),',
    '',
  ),
  edit(
    'L1: Machine.attach drops lazyChildren',
    '../src/machineMake.ts',
    "if ('lazyChildren' in machine) extras['lazyChildren'] = machine.lazyChildren",
    '',
  ),
  edit(
    'L1: Machine.attach drops states',
    '../src/machineMake.ts',
    "if ('states' in machine) extras['states'] = machine.states",
    '',
  ),

  // H9: machineRecords.ts
  edit(
    'H9: null.coalesce falls back to non-union operand lookup',
    '../src/machineRecords.ts',
    "if (!Node.isForeign(op) && op.id === 'null.coalesce') {",
    "if (false && !Node.isForeign(op) && op.id === 'null.coalesce') {",
  ),
  edit(
    'H9: num.div/num.rem onZero null is not marked nullable',
    '../src/machineRecords.ts',
    "return policy !== undefined && Node.$is('Lit')(policy) && policy.value === 'null'",
    'return false',
  ),
  edit(
    'H9: Rows folds over nullable lists are not marked nullable',
    '../src/machineRecords.ts',
    'schema => orNull(schema, rowsMayBeAbsent(over, reads))',
    'schema => schema',
  ),
  edit(
    'H9: filters hide the absence of their source',
    '../src/machineRecords.ts',
    'return rowsMayBeAbsent(node.over, reads)',
    'return false',
  ),
  edit(
    'H9: pathSchema ignores Schema.optionalKey absence',
    '../src/machineRecords.ts',
    'const absent = absenceOf(ast).declaresAbsence',
    'const absent = false',
  ),
  edit(
    'H9: duplicate emit tags still throw in toTaggedUnion',
    '../src/machineRecords.ts',
    'const hasSharedTag = [...byTag.values()].some(group => group.length > 1)',
    'const hasSharedTag = false',
  ),

  // H10, M3, M5, Observation 2: machineMakeStates.ts & machinePhaseGraph.ts
  edit(
    'H10: ownGraphOf ignores StatesMachine declared phaseSpace',
    '../src/machinePhaseGraph.ts',
    'let space = phaseSpaceOf(machine)',
    'let space: Option.Option<PhaseSpace> = Option.none()',
  ),
  edit(
    'M3: state constructor rejects omitting Schema.optionalKey fields',
    '../src/machineMakeStates.ts',
    'if (Option.isSome(start)) return [[field, start.value] as const]\n        if (isOptionalMember(member)) return []',
    'if (Option.isSome(start)) return [[field, start.value] as const]',
  ),
  edit(
    'M3: state transition rejects omitting Schema.optionalKey fields',
    '../src/machineMakeStates.ts',
    'if (value !== undefined) return [[field, value]]\n        if (isOptionalMember(member)) return []',
    'if (value !== undefined) return [[field, value]]',
  ),
  edit(
    'M5: answers skips impossibleInState check on non-phaseEdges custom arms',
    '../src/machineMakeStates.ts',
    "} else if (\n          'when' in arm &&\n          impossibleInState(",
    "} else if (\n          false &&\n          'when' in arm &&\n          impossibleInState(",
  ),
]
