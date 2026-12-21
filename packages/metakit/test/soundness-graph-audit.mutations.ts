/**
 * Mutations of the graph fixes of W12 item 80(d):
 *   `pnpm mutate packages/metakit/test/soundness-graph-audit.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-graph-audit.test.ts']

export default [
  {
    name: 'B6: a list known in part is copied as a whole one',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: `Option.map(Option.all(value.toArray().map(read)), () => value)`,
        replace: `Option.flatMap(Option.all(value.toArray().map(read)), rows => {
      const rebuilt = value.rebuild(rows)
      return Node.isRefusal(rebuilt) ? Option.none() : Option.some(rebuilt)
    })`,
      },
    ],
    tests,
  },
  {
    name: 'A: pruneStatic drops a folded binding named __proto__',
    edits: [
      {
        file: '../src/graph/prune.ts',
        find: `      put(staticValues, id, residual.node.value)`,
        replace: `      staticValues[id] = residual.node.value`,
      },
    ],
    tests,
  },
  {
    name: 'A: pruneStatic drops a live binding named __proto__',
    edits: [
      {
        file: '../src/graph/prune.ts',
        find: `      put(liveBindings, id, residual)`,
        replace: `      liveBindings[id] = residual`,
      },
    ],
    tests,
  },
  {
    name: 'B6: a list holding an unreadable element is read with a hole',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: `    else if (list) return Option.none()`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'B1: resume plans on the live state',
    edits: [
      {
        file: '../src/graph/resume.ts',
        find: `  const state = readOnce(machine.stateSchema, givenState, 'state')`,
        replace: `  const state = givenState`,
      },
    ],
    tests,
  },
  {
    name: 'B1: resume decides grants on the live principal',
    edits: [
      {
        file: '../src/graph/resume.ts',
        find: `  const principal = readOnce(policy.principalSchema, givenPrincipal, 'principal')`,
        replace: `  const principal = givenPrincipal`,
      },
    ],
    tests,
  },
  {
    name: 'B1: resume plans a binding read again after its check',
    edits: [
      {
        file: '../src/graph/resume.ts',
        find: `    bindings[id] = binding`,
        replace: `    bindings[id] = givenBindings[id]!`,
      },
    ],
    tests,
  },
  {
    name: 'B3: reachable consumes the messages it was given, not those it checked',
    edits: [
      {
        file: '../src/graph/reachable.ts',
        find: `  const candidates = new Set([...messages,`,
        replace: `  const candidates = new Set([...givenMessages,`,
      },
    ],
    tests,
  },
  {
    name: 'B3: reachable keeps the answers it was given, not those it checked',
    edits: [
      {
        file: '../src/graph/reachable.ts',
        find: `    replies.set(emit, answers)`,
        replace: `    replies.set(emit, givenAnswers)`,
      },
    ],
    tests,
  },
  {
    name: 'B6: readiness reads the caller environment live',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: `Option.getOrElse(readPartial(givenEnv), () => ({}))`,
        replace: `givenEnv`,
      },
    ],
    tests,
  },
  {
    name: 'B6: a set holding an unreadable part is known without it',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: `    return Option.map(Option.all([...value].map(read)), parts => new Set(parts))`,
        replace: `    return Option.some(new Set([...value].flatMap(part => Option.toArray(read(part)))))`,
      },
    ],
    tests,
  },
  {
    name: 'B6: readiness reads prepare again to call it',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: `      : prepare(residual)`,
        replace: `      : options!.prepare!(residual)`,
      },
    ],
    tests,
  },
]
