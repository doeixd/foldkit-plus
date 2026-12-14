/**
 * Explicit prover slot facts (`Prove.whole`, `Prove.assume`), broken in turn:
 * `pnpm mutate packages/metakit/test/prove-relation-facts.mutations.ts` checks
 * that a test fails for every one.
 */
const tests = ['packages/metakit/test/prove-relation-facts.test.ts']

export default [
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
    name: 'relatedSlotKey collapses same-name typed relations into one key',
    edits: [
      {
        file: '../src/prove/facts.ts',
        find: `  const relPart =
    id !== undefined
      ? id
      : ref !== undefined
        ? \`rel#\${relationIdentityOf(ref)}\`
        : \`name:\${relation}\``,
        replace: '  const relPart = `name:${relation}`',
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
        file: '../src/prove/solve.ts',
        find: `            Verdict.Proved(
              backend === z3Backend ? 'z3' : 'solver',
              {
                backend: backend.name,
                encoding: backend.encoding,
              },
              assumptions,
            ),`,
        replace: `            Verdict.Proved(backend === z3Backend ? 'z3' : 'solver', {
              backend: backend.name,
              encoding: backend.encoding,
            }),`,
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
        find: `      const evidence = Option.map(
        Option.fromNullOr(kept.value.proved),
        ({ tier, solver, assumptions }) => Verdict.Proved(tier, solver, assumptions),
      )`,
        replace: `      const evidence = Option.map(
        Option.fromNullOr(kept.value.proved),
        ({ tier, solver }) => Verdict.Proved(tier, solver),
      )`,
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
