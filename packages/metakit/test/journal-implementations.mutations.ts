/**
 * A fault of an implementation is recorded nowhere:
 * `pnpm mutate packages/metakit/test/journal-implementations.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-implementations.test.ts']

const each = (name: string, file: string, find: string, replace: string, by = tests) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: by,
})

const call = 'ops/foreignCall'

export default [
  each(
    'an operation with no implementation is not noted',
    'implementationTable',
    "    noteFault(table, op, 'missing')\n    return unsupported(op)",
    '    return unsupported(op)',
  ),
  each(
    'a reduction finds no implementation and says nothing',
    'ops/folds',
    'const held = heldForeign(op, foreign)',
    'const held = Object.hasOwn(foreign, Node.foreignName(op)) ? (void heldForeign, undefined) : Node.unsupported(op)',
  ),
  each(
    'a reduction asks only whether there is an implementation',
    'ops/folds',
    'const held = heldForeign(op, foreign)',
    'const held = Object.hasOwn(foreign, Node.foreignName(op)) ? undefined : heldForeign(op, foreign)',
  ),
  each(
    'an implementation of another operation is not noted',
    'ops/foreignCall',
    "      noteFault(table, op, 'missing')\n",
    '',
  ),
  each('a throw is not noted', 'ops/foreignCall', ": faulty('threw', refusal)", ': refusal'),
  each(
    'an answer of another kind is not noted',
    'ops/foreignCall',
    'return unfit(result, Node.illTyped(',
    'return ((_: unknown, refusal: Node.Refusal) => refusal)(result, Node.illTyped(',
  ),
  each(
    'an answer the result Schema refuses is not noted',
    call,
    `        return faulty(
          'ill-typed',
          new Node.Refusal({`,
    `        return ((_: string, refusal: Node.Refusal) => refusal)(
          'ill-typed',
          new Node.Refusal({`,
  ),
  each(
    'an infinite integer is an answer',
    'ops/foreignCall',
    'declares(op, gave) ? refusal',
    "declares(op, gave) || typeof gave === 'number' ? refusal",
  ),
  each(
    'an infinite number is a fault',
    'ops/foreignCall',
    'declares(op, gave) ? refusal',
    "declares(op, gave) && typeof gave !== 'number' ? refusal",
  ),
  each(
    'a contract that did not hold is thrown',
    'operationDerived',
    'return Node.failed(op.descriptor, result.failure)',
    'throw result.failure',
  ),
  each(
    'one fault is noted once for each call',
    'implementationTableMake',
    'if (!known) faults.push(met)',
    'void known\n    faults.push(met)',
  ),
  each(
    'a step that failed is recorded',
    'historyRecord',
    'return faults.length === 0\n',
    'return faults.length >= 0\n',
  ),
  each(
    'what is no table is none',
    'journalOps',
    'orThrow(asked).value',
    '(asked.ok ? asked.value : (void orThrow, undefined))',
  ),
  each(
    'a run that failed is an answer',
    'historyRunner',
    'Result.try(() =>\n            hosted(implementations, foreign =>',
    'Result.try(() =>\n            ((table: never, run: (table: never) => never) => Result.succeed(run(table)))((void hosted, implementations) as never, foreign =>',
  ),
  each(
    'a report leaves out what failed',
    'historyVerify',
    '...(faults === undefined ? {} : { faults }),',
    '...(faults === undefined ? {} : {}),',
  ),
  each(
    'a journal’s report leaves out what failed',
    'journalVerify',
    '...(faults === undefined ? {} : { faults }),',
    '...(faults === undefined ? {} : {}),',
  ),
  each(
    'a predicate that could not be asked does not hold',
    'historyVerify',
    'hosted(implementations, foreign => evalNode(node, env, foreign) === true)',
    'Result.succeed(evalNode(node, env, implementations) === true)',
  ),
  each(
    'a runner names what it likes',
    'historyRunnerInput',
    'called.has(operation) && FAULTS.includes(fault)',
    '(void called, FAULTS.includes(fault))',
  ),
  each(
    'a claim that could not be asked is broken',
    'historyBuild',
    'hosted(implementations, foreign =>\n        Match',
    '((table: never, run: (table: never) => never) => Result.succeed(run(table)))(implementations as never, foreign =>\n        Match',
  ),
  each(
    'a generated history holds steps that failed',
    'historyBuild',
    'hosted(implementations, foreign =>\n          stepObserved',
    '((table: never, run: (table: never) => never) => Result.succeed(run(table)))(implementations as never, foreign =>\n          stepObserved',
  ),
  each(
    'a migration that failed is in the log',
    'journalMigrate',
    'hosted(implementations, foreign => migrated(mm, state, supplied, { foreign }))',
    'Result.succeed(migrated(mm, state, supplied, { foreign: implementations }))',
  ),
  each(
    'a migration loses the commands its host failed',
    'journalMigrate',
    'hosted(implementations, foreign =>\n        inFlight',
    '((table: never, run: (table: never) => never) => Result.succeed(run(table)))(implementations as never, foreign =>\n        inFlight',
  ),
  each(
    'a migration that failed agrees with the start',
    'journalMigrate',
    'hosted(implementations, table =>\n                migrated(mm, state, supplied[each], { foreign: table }),\n              )',
    'Result.succeed(migrated(mm, state, supplied[each], { foreign: implementations }))',
  ),
  each(
    'a crossing gives what a host threw as its refusal',
    'journalMigrate',
    'ImplementationError: () => Option.none(),',
    'ImplementationError: Option.some,',
  ),
  each(
    'a history begins at a migration that failed',
    'historyMigrate',
    'hosted(implementations, foreign =>',
    '((table: never, run: (table: never) => never) => Result.succeed(run(table)))(implementations as never, foreign =>',
  ),
  each(
    'a shrink ends at a candidate no implementation ran',
    'temporalShrink',
    `assumptions: gen.assumptions,
            }).pipe(
              Effect.map(h => Option.some(h as H)),
              Effect.catchTag(['UnrecordableError', 'ImplementationError'], () =>`,
    `assumptions: gen.assumptions,
            }).pipe(
              Effect.map(h => Option.some(h as H)),
              Effect.catchTag(['UnrecordableError'], () =>`,
  ),
  each(
    'an answer its Schema admits and no term holds is a fault',
    'ops/foreignCall',
    'Option.isSome(gave) ? unfit(gave.value, refusal)',
    "Option.isSome(gave) ? faulty('ill-typed', refusal)",
    ['packages/metakit/test/history-altered.test.ts'],
  ),
  each(
    'an answer that throws when it is read is one that threw',
    'ops/foreignCall',
    'Option.isSome(gave) ? unfit',
    'Option.isNone(gave) ? unfit',
  ),
  each(
    'an answer that throws when it is held to its Schema throws in the evaluator',
    'ops/foreignCall',
    '  } catch {\n    return false\n  }',
    '  } catch (error) {\n    throw error\n  }',
  ),
  each(
    'what an opaque body throws goes through a verification',
    'historyRunner',
    "if (Result.isFailure(ran))\n            return Result.fail(new RunFailed({ reason: 'crashed', at: [] }))",
    'if (Result.isFailure(ran)) throw ran.failure',
  ),
  each(
    'a state that throws when it is read goes through a verification',
    'historyWitness',
    'Result.getOrElse(\n      Result.try(() =>',
    'Result.getOrElse(\n      ((run: () => ReadonlyArray<string>) => Result.succeed(run()))(() =>',
  ),
]
