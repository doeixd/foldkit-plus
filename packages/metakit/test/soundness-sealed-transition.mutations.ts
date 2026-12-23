/** Mutations for `soundness-sealed-transition.test.ts`: `pnpm mutate packages/metakit/test/soundness-sealed-transition.mutations.ts`. */

const each = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'soundness-sealed-transition',
) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})

export default [
  each(
    'a slot written by hand carries a reader',
    'kitCarrier',
    'if (slot.symbol !== symbol) {',
    'if (false) {',
  ),
  each(
    'a slot is asked for its id again',
    'kitCarrier',
    '  return { id, symbol }',
    '  return { id, symbol: symbolOf(slot.id) }',
  ),
  each(
    'what a getter of a note gives is asked for each time',
    'copiedWith',
    'define(copy, keys[at]!, { value, enumerable: own.enumerable === true, configurable: true })',
    'define(copy, keys[at]!, { ...own, configurable: true })',
  ),
  each(
    'a requirement of a tag may be at any slot',
    'interpreterLoad',
    'slot.length < 2 ||',
    'false && slot.length < 2 ||',
  ),
  each(
    'a note that names a part is written over it',
    'transitionMade',
    'if (descriptorOf(copy, parts[at]!)?.value !== own[parts[at]!])',
    'if (false)',
  ),
  each(
    'a copy a caller made is noted',
    'transitionMade',
    'const own = ownTransition<{ readonly [K in Part]?: unknown }>(transition)',
    'const own: any = transition',
  ),
  each(
    'a transition holds the Schema object it was given',
    'transitionAssemble',
    'stateSchema = frozenOption(Option.map(parts.stateSchema, ownSchema))',
    'stateSchema = frozenOption(parts.stateSchema)',
  ),
  each(
    'the input Schema is the object it was given',
    'transitionAssemble',
    'inputSchema = frozenOption(Option.map(parts.inputSchema, ownSchema))',
    'inputSchema = frozenOption(parts.inputSchema)',
  ),
  each(
    'a carried owner is the Schema object it was given',
    'transitionAssemble',
    'schema: ownSchema(schema),',
    'schema,',
  ),
  each(
    'the placement of an arm may be changed',
    'machineTypes',
    'state: frozenOption(place.state),',
    '',
  ),
  each(
    'the operations of a copy are read',
    'operationChecksObligations',
    'const t = ownTransition(given)',
    'const t = given',
  ),
  each(
    'two plans of other symbol keys are the same',
    'writeHolds',
    '      live.push(known.symbols)\n',
    '',
  ),
  each(
    'symbol keys are the same in one order alone',
    'writeHolds',
    'a.every(each => b.includes(each))',
    'a.every((each, at) => each === b[at])',
  ),
  each(
    'a plan with no test of a union is any with one',
    'writeHolds',
    'live.push(beside?.of)',
    'if (beside !== undefined) live.push(beside.of)',
  ),
  each(
    'two plans are compared by their descriptors alone',
    'writeHolds',
    'refs.length !== firstRefs.length || refs.some((ref, at) => !sameRef(ref, firstRefs[at]))',
    'false',
  ),
  each(
    'a zero is its negative',
    'sameDuties',
    'a.allowed.every((tag, i) => Object.is(tag, b.allowed[i]))',
    'a.allowed.every((tag, i) => tag === b.allowed[i])',
  ),
  each(
    'the tag a loaded write keeps gives way to that of the Schema',
    'transitionReassemble',
    '!sameTagWrite(first.tagWrite.value, second.tagWrite.value)',
    'false',
  ),
  each(
    'a write of the same tag is refused',
    'transitionReassemble',
    '!sameTagWrite(first.tagWrite.value, second.tagWrite.value)',
    'true',
  ),
  each(
    'a policy is over the state Schema of a machine only as one object',
    'graph/resume',
    'policy.rowSchema.ast !== machine.stateSchema.ast',
    'policy.rowSchema !== machine.stateSchema',
  ),
  each(
    'one Schema assumed twice is two',
    'ops/factQuery',
    'return `Schema:${id}:',
    'return `Schema:${trace.assumptions.length}${id}:',
  ),
  each(
    'a tag kept is written twice',
    'bundleSlots',
    'of Option.toArray(tagWrite)) {',
    'of [...Option.toArray(tagWrite), ...Option.toArray(tagWrite)]) {',
  ),
  each(
    'the second tag a definition keeps is dropped',
    'interpreterLoad',
    'if (second !== undefined)',
    'if (false)',
  ),
  each(
    'a transition is not frozen',
    'made',
    '  freeze(target)\n',
    "  if (kind !== 'transition') freeze(target)\n",
  ),
  each(
    'the pairs of an emit are not frozen',
    'transitionRecorded',
    'freeze([pair[0], ownNode(pair[1])] as const)',
    '[pair[0], ownNode(pair[1])] as const',
  ),
  each(
    'a node of a term may be changed',
    'made',
    '  freeze(target)\n',
    "  if (kind !== 'node') freeze(target)\n",
  ),
  each(
    'what a fold carries may be changed',
    'foldMade',
    'freeze(descriptorOf(fold, keys[at]!)?.value)',
    'void keys[at]',
  ),
  each(
    'a postcondition may be replaced',
    'transitionRecorded',
    'const ensures = frozenOption(Option.map(parts.ensures, ownTerm))',
    'const ensures = Option.map(parts.ensures, ownTerm)',
  ),
]
