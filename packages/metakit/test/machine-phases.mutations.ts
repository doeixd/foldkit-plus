/**
 * Phases over a literal field (plan §5.2, W5 step 5.2): the lowering of
 * `from`, `to` and `choose`, and the readers of their edges.
 * `pnpm mutate packages/metakit/test/machine-phases.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/machine-phases.test.ts',
  'examples/metakit/test/dialog.test.ts',
]
const phases = '../src/machinePhases.ts'
const graph = '../src/machinePhaseGraph.ts'
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'from admits every phase',
    phases,
    'const fromGuard = anyOf(',
    'const fromGuard = Node.Lit({ value: true }) ?? anyOf(',
  ),
  edit(
    'from of several phases admits only the last',
    phases,
    'nodes.reduce((left, right) => Node.Call({ op: orOp, args: [left, right] }))',
    'nodes.reduce((_, right) => right)',
  ),
  edit(
    'a later alternative is not negated by the earlier ones',
    phases,
    '...conditions.slice(0, index).map(negate),',
    '',
  ),
  edit(
    'without an otherwise the guard ignores the conditions',
    phases,
    'conditions.length < outcomes.length ? fromGuard : allOf([fromGuard, anyOf(conditions)])',
    'fromGuard',
  ),
  edit(
    'a transition to its own phase writes the phase anyway',
    phases,
    'leaving.every(ref => ref === outcome.to) && Option.isNone(outcome.with)',
    'false && Option.isNone(outcome.with)',
  ),
  edit(
    'a write that sets the phase itself is not refused',
    phases,
    'if (Path.meets(write.target, path)) {',
    'if (false) {',
  ),
  edit(
    'the last alternative wins where an earlier one holds',
    phases,
    'for (let index = outcomes.length - 2; index >= 0; index--) {',
    'for (let index = -1; index >= 0; index--) {',
  ),
  edit(
    'an outcome that does not write a target writes null',
    phases,
    '?.value ?? at(env.state, target).node',
    '?.value ?? Node.Lit({ value: null })',
  ),
  edit(
    'a reference of another field is accepted',
    phases,
    'if (!all.includes(ref)) {',
    'if (false) {',
  ),
  edit(
    'an otherwise before the last is accepted',
    phases,
    'if (otherwise && index !== given.length - 1) {',
    'if (false) {',
  ),
  edit(
    'from may name a phase twice',
    phases,
    'if (leaving.indexOf(ref) !== index) {',
    'if (false) {',
  ),
  edit(
    'a field holding other values than string literals names phases',
    phases,
    'if (literals.length > 0 && literals.length === members.length) {',
    'if (literals.length > 0) {',
  ),
  edit(
    'readers accept the phases of two fields',
    graph,
    'else if (space.value.phases !== own.value.phases) {',
    'else if (false) {',
  ),
  edit(
    'readers accept a transition that writes the phase unseen',
    graph,
    'Option.isNone(edges) &&',
    'false &&',
  ),
  edit(
    'the diagram draws no start',
    graph,
    'for (const start of Option.toArray(machine.start)) {',
    'for (const start of []) {',
  ),
  edit(
    'the diagram leaves out the condition of an alternative',
    graph,
    'When: ({ condition }) => `${arm.tag} when ${show(condition)}`,',
    'When: () => arm.tag,',
  ),
  edit(
    'the diagram leaves out that an alternative is the otherwise',
    graph,
    'Otherwise: () => `${arm.tag} otherwise`,',
    'Otherwise: () => arm.tag,',
  ),
  edit(
    'the diagram uses a name that is no Mermaid id',
    graph,
    '/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref.name)',
    'true',
  ),
  edit(
    'reachability does not follow edges',
    graph,
    'pending.push(...next.get(ref)!)',
    'next.get(ref)',
  ),
  edit(
    'a self-loop counts as leaving a phase',
    graph,
    '.some(to => to !== ref)',
    '.some(() => true)',
  ),
  edit(
    'the table lists an edge outside its from',
    graph,
    'edge.from.includes(ref) && may(edge.when.node, ref)',
    'may(edge.when.node, ref)',
  ),
  edit(
    'the table takes every guard as possible',
    graph,
    'return !Verdict.isFalse(',
    'return true || !Verdict.isFalse(',
  ),
]
