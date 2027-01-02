/** `pnpm mutate packages/metakit/test/prover-domain.mutations.ts` */
const domainTests = ['packages/metakit/test/prover-domain.test.ts']

export default [
  {
    name: "the prover's witness check is Schema.is again, not covers (#891)",
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'slices.every(([under, schema]) => covers(schema)(at(env, under)))',
        replace: 'slices.every(([under, schema]) => Schema.is(schema)(at(env, under)))',
      },
    ],
    tests: domainTests,
  },
  {
    name: "Prove.transition's state after is checked by Schema.is again, not outside (#891)",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: 'const schemaOk = !leavesDomain(stepped.success)',
        replace: 'const schemaOk = Schema.is(stateSchema)(stepped.success)',
      },
    ],
    tests: domainTests,
    survives:
      'equivalent since #915: a write stores declared fields alone, so no step from a start in the domain is known to leave a state Schema.is admits and outside refuses (its one example, write-declared.test.ts, is now in the domain); the check stays as the guard should a write regress',
  },
  {
    name: "Prove.machineMigration's upcast value is checked by Schema.is again, not outside (#891)",
    edits: [
      {
        file: '../src/prove/machineMigration.ts',
        find: 'return Node.isRefusal(val) || leavesTarget(val)',
        replace: 'return Node.isRefusal(val) || !Schema.is(targetRebuilt)(val)',
      },
    ],
    tests: domainTests,
  },
  {
    name: "Prove.implements' emitted record is checked by Schema.is again, not outside (#891)",
    edits: [
      {
        file: '../src/prove/implementsEmits.ts',
        find: 'return leavesDomain(rec)',
        replace: 'return !Schema.is(declaredSchema)(rec)',
      },
      {
        file: '../src/prove/implementsEmits.ts',
        find: "import { Effect, Option, Result, type SchemaAST } from 'effect'",
        replace: "import { Effect, Option, Result, Schema, type SchemaAST } from 'effect'",
      },
    ],
    tests: ['packages/metakit/test/prove-implements.test.ts'],
  },
  {
    name: 'the domain of an answer is every value the Schema admits',
    edits: [
      {
        file: '../src/abstract/domain.ts',
        find: '  const checked = checkOfType(type, value)',
        replace: '  const checked: ReturnType<WholeCheck> = Result.succeed(value)',
      },
    ],
    tests: ['packages/metakit/test/prover-domain.test.ts'],
  },
  {
    name: 'the domain of an answer takes in a key the Schema does not declare',
    edits: [
      {
        file: '../src/abstract/domain.ts',
        find: '  holdsOnlyDeclared(type, copy) && ',
        replace: '  ',
      },
    ],
    tests: ['packages/metakit/test/prover-domain.test.ts'],
  },
  {
    name: 'the domain of an answer takes in an Effect Option at a place that declares none (#913)',
    edits: [
      {
        file: '../src/abstract/domain.ts',
        find: ' && Result.isSuccess(walk(type, copy, noUndeclaredOption))',
        replace: '',
      },
    ],
    tests: [
      'packages/metakit/test/prover-domain.test.ts',
      'packages/metakit/test/small-agreement-read-forms-provers.test.ts',
    ],
  },
  {
    name: 'the domain of an answer takes in an Effect Option held inside an Unknown value (#913)',
    edits: [
      {
        file: '../src/loweredOption.ts',
        find: '  return isPlainObject(value) && some(ownNames(value), key => holdsAnOption(dataOf(value, key)))',
        replace: '  return false',
      },
    ],
    tests: ['packages/metakit/test/prover-domain.test.ts'],
  },
  {
    name: 'the domain of an answer takes in an Effect Option held in a list at an Unknown place (#913)',
    edits: [
      {
        file: '../src/loweredOption.ts',
        find: '  if (isArray(value)) return some(value, holdsAnOption)',
        replace: '  if (isArray(value)) return false',
      },
    ],
    tests: ['packages/metakit/test/prover-domain.test.ts'],
  },
  {
    name: 'the boundary sweeps ask a reader of states outside the domain of its answer',
    edits: [
      {
        file: './support/proverBoundaryCases.ts',
        find: '    states: admitted.filter(within),',
        replace: '    states: admitted,',
      },
    ],
    tests: ['packages/metakit/test/prover-domain.test.ts'],
  },
  {
    name: "a refusal for an operation the host holds no implementation of counts as the goal's failure",
    edits: [
      {
        file: '../src/abstract/replay.ts',
        find: " && value.reason === 'unsupported' && hostLacks.has(value.at))",
        replace: ' && false)',
      },
    ],
    tests: ['packages/metakit/test/checker-false-replayed.test.ts'],
  },
]
