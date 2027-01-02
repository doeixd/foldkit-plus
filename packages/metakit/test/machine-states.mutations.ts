/**
 * Mutations of a machine that declares its states, of the children its
 * states hold, and of the readers that answer for a parent with its
 * children's states nested.
 *   `pnpm mutate packages/metakit/test/machine-states.mutations.ts`
 */
const states = ['packages/metakit/test/machine-states.test.ts']
const tree = ['packages/metakit/test/machine-tree-phases.test.ts']
const make = '../src/machineMakeStates.ts'
const graph = '../src/machinePhaseGraph.ts'

export default [
  {
    name: 'a transition that stays in its state replaces it whole instead of writing its fields',
    edits: [
      {
        file: make,
        find: '        if (stays || Object.keys(config.states[target.name]!).length === 0) {',
        replace: '        if (Object.keys(config.states[target.name]!).length === 0) {',
      },
    ],
    tests: states,
  },
  {
    name: 'a state entered gives its children nothing for their start',
    edits: [
      {
        file: make,
        find: '          return [[field, plainHeld(Option.getOrThrow(childStart(member, target, field)))]]',
        replace: '          return [[field, null]]',
      },
    ],
    // `Machine.make` refuses it, and `states` builds its machine as it loads: that file builds them in its tests.
    tests: ['packages/metakit/test/hold-plan.test.ts'],
  },
  {
    name: "a child's transition is not asked which state its parent is in",
    edits: [
      {
        file: make,
        find: '              Node.Lit({ value: state }),\n            ],\n          }),\n          then: Path.nodeOf(transition.when),',
        replace:
          "              Node.Path({ segments: ['state', '_tag'], ast: Option.none() }),\n            ],\n          }),\n          then: Path.nodeOf(transition.when),",
      },
    ],
    tests: states,
  },
  {
    name: 'a list entered empty is held as a plain array',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '  const built = keyed(held)',
        replace: '  const built: unknown = held',
      },
    ],
    tests: states,
  },
  {
    name: "a transition does not compile its state's hold plan",
    edits: [
      {
        file: '../src/transitionAssemble.ts',
        find: '  const rootPlan = Option.flatMap(state, ast => destinationPlanOf(ast, []))',
        replace: '  const rootPlan = Option.none<import("./writeHoldsOf.js").CompiledHold>()',
      },
    ],
    // Only a write of the whole state reads this plan, and that file makes one.
    tests: ['packages/metakit/test/hold-plan.test.ts'],
  },
  {
    name: 'a transition finds no keyed list inside a union of its state',
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: '  if (SchemaAST.isUnion(current)) return current.types.flatMap(nonNullMembers)',
        replace: '  if (SchemaAST.isUnion(current)) return []',
      },
    ],
    // A state's own writes give a member's record, held by `Rec.make`: a union written whole is that file's.
    tests: ['packages/metakit/test/hold-plan.test.ts'],
  },
  {
    name: 'two transitions that share a tag: the later wins',
    edits: [{ file: make, find: '    if (first !== undefined) {', replace: '    if (false) {' }],
    tests: states,
  },
  {
    name: 'the when conditions of a transition are dropped',
    edits: [
      {
        file: make,
        find: '      if (conditions.length === 0) {',
        replace: '      if (true) {',
      },
    ],
    tests: states,
  },
  {
    name: 'a child is drawn at the top, not inside the state that holds it',
    edits: [
      {
        file: graph,
        find: '      Option.getOrNull(child.state) === Option.getOrNull(state) ? [[child, index] as const] : [],',
        replace: '      Option.isNone(state) ? [[child, index] as const] : [],',
      },
    ],
    tests: tree,
  },
  {
    name: "a child's messages keep the child's own names",
    edits: [
      {
        file: graph,
        find: '      tag => rename(child.tags.get(tag) ?? tag),\n      options,',
        replace: '      tag => tag,\n      options,',
      },
    ],
    tests: tree,
  },
  {
    name: 'a parent with no phases of its own and a child is refused',
    edits: [
      {
        file: graph,
        find: '  if (Option.isNone(own) && childrenOf(machine).length === 0) {',
        replace: '  if (Option.isNone(own)) {',
      },
    ],
    tests: tree,
  },
  {
    name: "a child's walk begins in every phase",
    edits: [
      {
        file: graph,
        find: "        onSome: state => [phaseOf(own, state, 'Machine.reachability start')],",
        replace: '        onSome: () => own.phases,',
      },
    ],
    tests: tree,
  },
  {
    name: 'a transition may give a member its state does not hold',
    edits: [
      {
        file: make,
        find: '      if (!Object.hasOwn(config.states[target]!, field)) {',
        replace: '      if (false) {',
      },
    ],
    tests: states,
  },
  {
    name: 'a transition entering a state may give its child',
    edits: [
      {
        file: make,
        find: '  const entered = (target: string, given: object): object => {\n    checkGiven(target, given)\n',
        replace: '  const entered = (target: string, given: object): object => {\n',
      },
    ],
    tests: states,
  },
]
