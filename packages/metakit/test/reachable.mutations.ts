const reach = '../src/graph/reachable.ts'
const resume = '../src/graph/resume.ts'
const slice = '../src/graph/slice.ts'
const graph = 'packages/metakit/test/reachable.test.ts'
const list = 'packages/metakit/test/resume.test.ts'
const dialog = 'examples/metakit/test/resume-dialog.test.ts'

const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  ...tests: Array<string>
) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'ignore phase gates',
    reach,
    'if (!from.some(ref => phases.has(ref.name)))',
    'if (false)',
    graph,
    dialog,
  ),
  edit(
    'never revisit blocked arms',
    reach,
    'pending.push(...(waiting.get(to.name) ?? []))',
    'void to',
    graph,
    dialog,
  ),
  edit('miss a reply', reach, 'pending.push(answer)', 'void answer', graph),
  edit(
    'treat a missing reply declaration as terminal',
    reach,
    'if (answers === undefined) return unknown()',
    'if (answers === undefined) continue',
    graph,
  ),
  edit('accept a foreign emit', reach, 'if (!entries.has(emit))', 'if (false)', graph),
  edit(
    'drop answers to running work',
    reach,
    'all.filter(arm => !isClientArm(arm))',
    'all.filter(() => false)',
    graph,
  ),
  edit('trust an unrecorded phase change', reach, 'phasePath !== undefined &&', 'false &&', graph),
  edit('forget the gate of an excluded arm', resume, 'paths.push(...phase)', 'void phase', dialog),
  edit(
    'drop affected expressions from the code',
    resume,
    'code.push(binding.value.expr.node)',
    'void binding',
    list,
  ),
  edit('specialize a mutable price', resume, 'before.filter(fixed)', 'before', list),
  edit(
    'reuse a grant from a narrower schema',
    resume,
    'path.node.root?.ast !== machine.stateSchema.ast',
    'false',
    list,
  ),
  edit('skip the guard permission check', resume, 'if (privateRead)', 'if (false)', list),
  edit(
    'check only the residual for permission',
    resume,
    'const path = denied(before)',
    'const path = undefined',
    list,
  ),
  edit(
    'expose the root schema in the receipt',
    resume,
    '({ root: _root, ...path }) =>',
    'path =>',
    list,
  ),
  edit(
    'include a relation parent schema',
    resume,
    'before.some(unit => contains(unit, path.segments))',
    'true',
    list,
  ),
  edit(
    'forget unbounded reads',
    resume,
    'readPaths(fp.reads), () => whole',
    'readPaths(fp.reads), () => []',
    list,
  ),
  edit('retain the whole state', resume, 'state: project(state, kept)', 'state', list, dialog),
  edit(
    'copy entire parent records',
    slice,
    'project(state[key], rest)',
    'state[key]',
    list,
    dialog,
  ),
  edit(
    'lose the conditional emit operand',
    resume,
    '...storage(reads)',
    "...storage(reads).filter(path => !path.includes('stamp'))",
    list,
  ),
]
