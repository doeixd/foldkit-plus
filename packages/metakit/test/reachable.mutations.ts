const reach = '../src/graph/reachable.ts'
const resume = '../src/graph/resume.ts'
const slice = '../src/graph/slice.ts'
const exprRead = '../src/exprRead.ts'
const make = '../src/transitionMake.ts'
const text = './support/text.ts'
const paths = 'packages/metakit/test/transition-path.test.ts'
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
    'code.push(nodeOf(binding.value.expr))',
    'void binding',
    list,
  ),
  edit('specialize a mutable price', resume, 'before.filter(fixed)', 'before', list),
  edit(
    'reuse a grant from a narrower schema',
    resume,
    'root?.ast !== machine.stateSchema.ast',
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
    'always ship saved',
    resume,
    'const kept = minimizePaths(paths)',
    "const kept = minimizePaths([...paths, ['saved']])",
    dialog,
  ),
  edit(
    'ship the whole phase for its tag',
    resume,
    'const phase = storage([gate.path])',
    'const phase = storage([gate.path.slice(0, -1)])',
    dialog,
  ),
  edit(
    'accept a specialized binding',
    resume,
    'if (Expr.isSpecialized(binding))',
    'if (false)',
    list,
  ),
  edit('forget what the specializer built', exprRead, 'if (!kept.has(node))', 'if (false)', list),
  edit('mark the input kept in a residual', exprRead, 'if (!kept.has(node))', 'if (true)', list),
  edit(
    'leave residualize unmarked',
    exprRead,
    'record(given, residualizeNode(',
    '((_: unknown, node: Node.Node) => node)(given, residualizeNode(',
    list,
  ),
  edit(
    'skip Set members when searching for text',
    text,
    'if (current instanceof Set && [...current].some(visit)) return true',
    '',
    list,
  ),
  edit(
    'take a path outside the environment',
    '../src/transitionEntries.ts',
    'if (Option.isSome(outside))',
    'if (false)',
    paths,
  ),
  edit(
    "forget the postcondition's next",
    make,
    "['state', 'input', 'supplied', 'next']",
    "['state', 'input', 'supplied']",
    paths,
  ),
  edit(
    'lose the conditional emit operand',
    resume,
    '...storage(reads)',
    "...storage(reads).filter(path => !path.includes('stamp'))",
    list,
  ),
]
