/** Mutations for decision 41: a fold's body reads its element through the fold's binder. */
const tests = ['packages/metakit/test/binders.test.ts']

export default [
  {
    name: 'evaluation reads a bound path from the environment, ignoring its binder',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'const base = path.bound === undefined ? safeRootOf(env) : Node.element(env, path.bound)',
        replace: 'const base = env',
      },
    ],
    tests,
  },
  {
    name: 'partial evaluation reads a bound path from the environment, ignoring its binder',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: `  return Option.flatMap(Node.held(partial, path.bound), element =>
    lookupPartial(element, path.segments, path.ast, raw, reads, path.forms, true),
  )`,
        replace: '  return lookupPartial(partial, path.segments, path.ast, raw, reads, path.forms)',
      },
    ],
    tests,
  },
  {
    name: 'Node.key writes a bound read as its level, not its distance',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: ': `^${scope.length - 1 - index}${read}`',
        replace: ': `^${index}${read}`',
      },
    ],
    tests,
  },
  {
    name: 'Node.key writes a bound read by its identity alone',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: '      return index === -1',
        replace: '      return true',
      },
    ],
    tests,
  },
  {
    name: "a body's accessor is used after its body has returned",
    edits: [
      {
        file: '../src/path.ts',
        find: '      if (element !== undefined && !element.open()) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a transition keeps a guard that reads the element of a body it is not inside',
    edits: [
      {
        file: '../src/transitionMake.ts',
        find: '  if (Option.isSome(Node.unbound(node))) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Node.unbound counts a read bound by an enclosing fold as unbound',
    edits: [
      {
        file: '../src/nodeReads.ts',
        find: '          first(rowsBody(rows), part => visit(part, [...scope, rows.binder])),',
        replace: '          first(rowsBody(rows), part => visit(part, scope)),',
      },
    ],
    tests,
  },
]
