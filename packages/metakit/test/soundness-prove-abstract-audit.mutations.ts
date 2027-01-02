/**
 * Mutations proving every High and Medium fix from Codex's retroactive
 * soundness audit of `Prove.*`, `Abstract.*`, and `mutantEquivalence*` can fail.
 *
 * Run: `pnpm mutate packages/metakit/test/soundness-prove-abstract-audit.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-prove-abstract-audit.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'H2: reuse the last reader before immutable proof requests',
    '../src/prove/evidence.ts',
    'version: `${PACKAGE_VERSION}+prove@',
    'version: `${PACKAGE_VERSION}+prove@14`, //',
  ),
  // H1: complete transition obligation comparison
  edit(
    'H1: sameTransitionSchemas omits stateSchema and owner checks (reverts to presence-only)',
    '../src/mutantEquivalenceGoals.ts',
    '  if (\n    !bothSame(t1.stateSchema, t2.stateSchema) ||\n    !bothSame(t1.inputSchema, t2.inputSchema) ||\n    !bothSame(t1.suppliedSchema, t2.suppliedSchema) ||\n    !sameChecks(t1.accepts.input, t2.accepts.input) ||\n    !sameChecks(t1.accepts.supplied, t2.accepts.supplied) ||\n    Option.isSome(t1.keeps.input) !== Option.isSome(t2.keeps.input) ||\n    Option.isSome(t1.keeps.supplied) !== Option.isSome(t2.keeps.supplied) ||\n    Option.isSome(t1.keeps.written) !== Option.isSome(t2.keeps.written) ||\n    !sameOwnerChecks(t1.keeps.owners, t2.keeps.owners) ||\n    !sameRecordedAdmission(t1.keeps.recorded, t2.keeps.recorded) ||',
    '  if (\n    !bothSame(t1.inputSchema, t2.inputSchema) ||\n    !bothSame(t1.suppliedSchema, t2.suppliedSchema) ||\n    Option.isSome(t1.keeps.input) !== Option.isSome(t2.keeps.input) ||\n    Option.isSome(t1.keeps.supplied) !== Option.isSome(t2.keeps.supplied) ||\n    Option.isSome(t1.keeps.written) !== Option.isSome(t2.keeps.written) ||',
  ),
  edit(
    'H1: sameCheck treats all recorded checks as identical',
    '../src/sameDuties.ts',
    'const sameCheck = (a: Check, b: Check): boolean => {\n  if (a === b) return true',
    'const sameCheck = (a: Check, b: Check): boolean => {\n  return true\n  if (a === b) return true',
  ),
  edit(
    'H1: sameTransitionSchemas omits write-hold comparison on shared targets',
    '../src/mutantEquivalenceGoals.ts',
    '      !sameWriteHoldsOpt(w1.holds, w2.holds) ||',
    '      false ||',
  ),
  edit(
    'H1: proveTransitionEquivalent skips differingWritesStateProblem check',
    '../src/mutantEquivalence.ts',
    '        const stateProblem = differingWritesStateProblem(stateSchema, t1)\n        if (Option.isSome(stateProblem)) return unknown(stateProblem.value)',
    '        const stateProblem = Option.none<string>()\n        if (Option.isSome(stateProblem)) return unknown(stateProblem.value)',
  ),

  // H2: single immutable ProofRequest snapshot
  edit(
    'H2: proveFn reads live rawOptions instead of snapshotting ProofRequest',
    '../src/prove/fn.ts',
    '  const options = snapshotProofRequest(rawOptions)',
    '  const options = rawOptions',
  ),
  edit(
    'H2: Prove.machine reads live rawOptions instead of snapshotting ProofRequest',
    '../src/prove/machine.ts',
    '  const options = snapshotProofRequest(rawOptions)',
    '  const options = rawOptions',
  ),
  edit(
    'H2: proveTransition reads live rawOptions instead of snapshotting ProofRequest',
    '../src/prove/transition.ts',
    '  const options = snapshotProofRequest(rawOptions)',
    '  const options = rawOptions',
  ),
  edit(
    'H2: changeDecider reads live rawOptions instead of snapshotting ProofRequest',
    '../src/prove/change.ts',
    '  const options = snapshotProofRequest(rawOptions)',
    '  const options = rawOptions',
  ),
  edit(
    'H2: snapshotProofRequest aliases live rawFacts array instead of copying',
    '../src/prove/evidence.ts',
    '    const copied: Array<ProveFact<any>> = []\n    const len = rawFacts.length\n    for (let i = 0; i < len; i++) {\n      copied.push(snapshotFact(rawFacts[i]!))\n    }\n    facts = Object.freeze(copied)',
    '    facts = rawFacts',
  ),

  // M1: shared concrete transition replay observer
  edit(
    'M1: Prove.transition treats every Invalid indiscriminately without observeTransitionStep',
    '../src/prove/transition.ts',
    "          const observed = observeTransitionStep(stateSchema, tr, {\n            state: before,\n            input,\n            supplied,\n          })\n          if (observed.kind === 'written-schema') {",
    "          const observed = observeTransitionStep(stateSchema, tr, {\n            state: before,\n            input,\n            supplied,\n          })\n          if (observed.kind === 'carried-owner' || observed.kind === 'eval-refusal') {\n            replayed = Option.some({\n              before,\n              input,\n              supplied: suppliedOpt,\n              after: Option.none(),\n              cause: RefutationCause.OutsideSchema(),\n            })\n            return true\n          }\n          if (observed.kind === 'written-schema') {",
  ),
  edit(
    'M1: observeTransitionStep misclassifies carried-owner rejection as written-schema',
    '../src/abstract/replay.ts',
    "    return invalid(check, invalidOutput.value)\n      ? { kind: 'written-schema', candidate: invalidOutput.value, why }\n      : { kind: 'carried-owner', candidate: invalidOutput.value, why }",
    "    return { kind: 'written-schema', candidate: invalidOutput.value, why }",
  ),

  // M2: discriminated witness provenance, supplied values, no silent before fallback
  edit(
    'M2: candidateOf silently falls back to before on reconstruction failure',
    '../src/prove/witness.ts',
    '  return Result.isSuccess(stepped) ? Option.some(stepped.success.state) : Option.none()',
    '  return Result.isSuccess(stepped) ? Option.some(stepped.success.state) : Option.some(before)',
  ),
  edit(
    'M2: witnessReport misattributes Ensures failure to state-Schema check',
    '../src/prove/witness.ts',
    '    Ensures: ({ expression }) => ({\n      ...base,\n      violated: [`ensures: ${expression}`],\n    }),',
    '    Ensures: schemaReport,',
  ),
  edit(
    'M2: witnessReport omits supplied from WitnessReport and reproducer',
    '../src/prove/witness.ts',
    '  const reproducer = Option.match(supplied, {\n    onNone: () => `Transition.run(${tag}, ${JSON.stringify(before)}, ${JSON.stringify(input)})`,\n    onSome: sup =>\n      `Transition.run(${tag}, ${JSON.stringify(before)}, ${JSON.stringify(input)}, ${JSON.stringify(sup)})`,\n  })',
    '  const reproducer = `Transition.run(${tag}, ${JSON.stringify(before)}, ${JSON.stringify(input)})`',
  ),

  // M3: prefix-substituted parent reachability in mutant writeSafetyGoals
  edit(
    'M3: writeSafetyGoals checks parent presence against pre-step state instead of prior writes',
    '../src/mutantEquivalenceGoals.ts',
    '  for (let i = 0; i < writes.length; i++) {\n    goals.push(...writePreconditionGoals(stateSchema.ast, writes[i]!, writes.slice(0, i), shape))\n  }',
    '  for (let i = 0; i < writes.length; i++) {\n    goals.push(...writePreconditionGoals(stateSchema.ast, writes[i]!, [], shape))\n  }',
  ),
]
