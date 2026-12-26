/**
 * Footprint roots (seventh soundness pass, H1), broken in turn:
 * `pnpm mutate packages/metakit/test/soundness-footprints7.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/soundness-footprints7.test.ts',
  'packages/metakit/test/graph.test.ts',
]

const edit = (name: string, find: string, replace: string, file = '../src/footprint.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'disjoint answers a mixed pair',
    '  refuseMixed(call, writes.root, reads.root)\n',
    '',
    '../src/footprintApart.ts',
  ),
  edit(
    'writesOverlapReads answers a mixed pair',
    "  refuseMixed('Graph.writesOverlapReads', writes.root, reads.root)\n",
    '',
  ),
  edit(
    'access answers a path of the other root',
    "  refuseMixed('Graph.access', reads.root, pathRoot(path, over))\n",
    '',
  ),
  edit(
    'refuseMixed refuses the same root, not the mixed one',
    '  if (writes !== reads)\n    throw',
    '  if (writes === reads)\n    throw',
  ),
  edit(
    'ofState strips a side already rooted at the state',
    '      reads.root === Root.State\n        ? { ...reads, root: Root.State }',
    '      reads.root === Root.Env\n        ? { ...reads, root: Root.State }',
  ),
  edit(
    'Transition.footprint is rooted at the state, whose places it starts with `state`',
    '    reads: found.reads(Root.Env),\n    writes: freezeWrites({ root: Root.Env,',
    '    reads: found.reads(Root.State),\n    writes: freezeWrites({ root: Root.State,',
  ),
  edit(
    'ofState labels the writes with the environment',
    '      : { root: Root.State, must: under(writes.must), may: under(writes.may) },',
    '      : { root: Root.Env, must: under(writes.must), may: under(writes.may) },',
  ),
  edit(
    'readsOf serves the reads cached under the root of the first walk',
    "const exprMemoState = new WeakMap<Node.Node, Reads<'state'>>()",
    "const exprMemoState = exprMemoEnv as unknown as WeakMap<Node.Node, Reads<'state'>>",
    '../src/footprintWalk.ts',
  ),
  edit(
    'writesOverlapReads says unknown reads are touched by no write',
    '    onNone: () => true,',
    '    onNone: () => false,',
  ),
  {
    ...edit(
      'SameRoot accepts every pair',
      '  ? [Side] extends [Other]\n    ? unknown\n    : RootMismatch\n  : RootMismatch',
      '  ? unknown\n  : unknown',
    ),
    survives:
      'a type only: Vitest does not typecheck, so the run-time refusal still throws; `tsc` (the `@ts-expect-error` lines of soundness-footprints7.test.ts and footprint-roots.test-d.ts) goes red as an unused directive.',
  },
]
