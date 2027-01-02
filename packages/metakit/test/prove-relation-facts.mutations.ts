/**
 * Explicit prover slot facts (`Prove.whole`, `Prove.assume`), broken in turn:
 * `pnpm mutate packages/metakit/test/prove-relation-facts.mutations.ts` checks
 * that a test fails for every one.
 */
const tests = ['packages/metakit/test/prove-relation-facts.test.ts']

export default [
  {
    name: 'a prefixed fact forgets explicit storage',
    edits: [
      {
        file: '../src/nodePaths.ts',
        find: 'const forms = placedRead(outer, path)',
        replace: 'const forms = placedForms(outer, formsAlong(path))',
      },
    ],
    tests,
  },
  {
    name: 'a moved guard forgets explicit storage',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: 'Node.placedRead(rootForms, path, 1)',
        replace: 'Node.placedForms(rootForms, Node.formsAlong(path), 1)',
      },
    ],
    tests,
  },
  {
    name: 'a lift takes a bound element for the state root',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: 'if (bound !== undefined)',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'Prove.whole clears bodyRefused, making refusable where bodies falsely provable',
    edits: [
      {
        file: '../src/prove/lowerRows.ts',
        find: `    const bodyRefused = bodyCannotRefuse(rows)
      ? z3.Bool.val(false)
      : flagVar(\`relBodyRefused:\${slotKey}:\${whereKey}:\${valueKey}\`)`,
        replace: '    const bodyRefused = z3.Bool.val(false)',
      },
    ],
    tests,
  },
  {
    name: 'Prove.whole forgets to clear relAbsent',
    edits: [
      {
        file: '../src/prove/solve.ts',
        find: `  for (const slotKey of problem.wholeSlots ?? []) {
    solver.add(z3.Not(flagVar(\`relAbsent:\${slotKey}\`)))
    solver.add(z3.Not(flagVar(\`relRefused:\${slotKey}\`)))
  }`,
        replace: `  for (const slotKey of problem.wholeSlots ?? []) {
    solver.add(z3.Not(flagVar(\`relRefused:\${slotKey}\`)))
  }`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.whole forgets to clear relRefused',
    edits: [
      {
        file: '../src/prove/solve.ts',
        find: `  for (const slotKey of problem.wholeSlots ?? []) {
    solver.add(z3.Not(flagVar(\`relAbsent:\${slotKey}\`)))
    solver.add(z3.Not(flagVar(\`relRefused:\${slotKey}\`)))
  }`,
        replace: `  for (const slotKey of problem.wholeSlots ?? []) {
    solver.add(z3.Not(flagVar(\`relAbsent:\${slotKey}\`)))
  }`,
      },
    ],
    tests,
  },
  {
    name: 'changeDecider keeps the synthetic envelope distinct from the lifted facts',
    edits: [
      {
        file: '../src/prove/change.ts',
        find: '    const question = overSlices(rawQuestion)',
        replace: '    const question = rawQuestion',
      },
    ],
    tests,
  },
  {
    name: 'relatedSlotKey conflates different owner reads',
    edits: [
      {
        file: '../src/prove/facts.ts',
        find: 'Node.relatedKey(Node.termKey(of), relation)',
        replace: 'Node.relatedKey(Node.key(of), relation)',
      },
    ],
    tests,
  },
  {
    name: 'relatedSlotKey collapses same-name typed relations into one key',
    edits: [
      {
        file: '../src/prove/facts.ts',
        find: '  Node.relatedKey(Node.termKey(of), relation)',
        replace: '  `${Node.termKey(of)}${relation.name}`',
      },
    ],
    tests,
  },
  {
    name: 'Prove.assume skips runtime validation of evidence kind',
    edits: [
      {
        file: '../src/prove/facts.ts',
        find: `  if (evidence !== 'declared' && evidence !== 'trusted') {
    throw new Error(
      \`[metakit] Prove.assume: evidence must be "declared" or "trusted", got \${JSON.stringify(evidence)}.\`,
    )
  }`,
        replace: '  // validation removed',
      },
    ],
    tests,
  },
  {
    name: 'Z3 proof verdict omits assumptions',
    edits: [
      {
        file: '../src/prove/refute.ts',
        find: '              ...Verdict.Proved(evidence.tier, evidence.solver, assumptions),',
        replace: '              ...Verdict.Proved(evidence.tier, evidence.solver),',
      },
    ],
    tests,
  },
  {
    name: 'changeDecider omits factAssumptions from EvidenceStore key',
    edits: [
      {
        file: '../src/prove/change.ts',
        find: `  ...(facts === undefined || facts.length === 0
    ? {}
    : { factAssumptions: factAssumptionsKey(facts) }),`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'EvidenceStore recall drops persisted assumptions',
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: '          ...Verdict.Proved(tier, solver, assumptions),\n          ...(vacuous === undefined ? {} : { vacuous }),',
        replace:
          '          ...Verdict.Proved(tier, solver),\n          ...(vacuous === undefined ? {} : { vacuous }),',
      },
    ],
    tests,
  },
  {
    name: 'changeDecider forgets to prefix facts with state',
    edits: [
      {
        file: '../src/prove/change.ts',
        find: `    const prefixedFacts = options?.facts?.map(fact => prefixFact(fact, ['state']))`,
        replace: '    const prefixedFacts = options?.facts',
      },
    ],
    tests,
  },
]
