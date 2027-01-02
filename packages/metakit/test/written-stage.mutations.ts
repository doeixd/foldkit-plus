/** W12 item 66 (a): mutations of the whole-check oracle, the `Written` stage and the readers that match it, each killed by a test of the item. */
const oracle = ['packages/metakit/test/whole-check.test.ts']
const stage = ['packages/metakit/test/written-stage.test.ts']
const readers = ['packages/metakit/test/written-readers.test.ts']
const sql = ['packages/metakit-drizzle/test/sql-refusal-kept.test.ts']
const observed = ['packages/metakit/test/observed-domain.test.ts']
const domain = '../src/transitionObserveDomain.ts'
const projection = [
  'packages/metakit/test/resume-projection.test.ts',
  'packages/metakit/test/resume.test.ts',
]

export default [
  {
    name: 'an array with a record prototype passes as a struct',
    edits: [
      {
        file: '../src/platform.ts',
        find: "typeof value !== 'object' || value === null || isArray(value)",
        replace: "typeof value !== 'object' || value === null",
      },
    ],
    tests: oracle,
  },
  {
    name: 'delete the stage',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: '        const checked = transition.keeps.written.value.check(\n          read,\n          nextState,\n          transition.writes,\n          state,\n        )\n',
        replace: '        const checked = Result.succeed(nextState)\n',
      },
    ],
    tests: stage,
  },
  {
    name: 'skip a carried occurrence',
    edits: [{ file: '../src/transitionAssemble.ts', find: '    ...carried,\n  ]', replace: '  ]' }],
    tests: stage,
  },
  {
    name: 'tell onWrite of a write before the stage passes',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'if (onWrite !== undefined && notices !== undefined && Result.isSuccess(result))',
        replace: 'if (onWrite !== undefined && notices !== undefined)',
      },
    ],
    tests: stage,
  },
  {
    name: 'check the input by its recorded check, without decoded form',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: '  if (Option.isSome(whole)) {\n    const checked = admitting(whole.value, value, frame)',
        replace:
          '  if (Option.isSome(whole) && false) {\n    const checked = admitting(whole.value, value, frame)',
      },
    ],
    tests: stage,
  },
  {
    name: 'blame the selection where a write inside the place reaches it',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: 'find(targets, ({ stored }) => startsWith(stored, place))',
        replace: 'undefined',
      },
    ],
    tests: stage,
  },
  {
    name: 'switch union member on a representation failure',
    edits: [
      {
        file: '../src/wholeWalk.ts',
        find: '    if (!oneOf) return Result.succeed(Option.some(member))\n',
        replace: '    if (!oneOf) {\n      chosen = Option.some(member)\n      continue\n    }\n',
      },
    ],
    tests: oracle,
  },
  {
    name: 'read an unavailable check as false',
    edits: [
      {
        file: '../src/wholeCheck.ts',
        find: '    return Result.fail(WholeFailure.Unavailable())\n  }\n  const failed',
        replace: '    return invalid([])\n  }\n  const failed',
      },
    ],
    tests: oracle,
  },
  {
    name: 'classify unavailability by its message instead of its Cause',
    edits: [
      {
        file: '../src/wholeCheck.ts',
        find: 'some(reasons, reason => Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect))',
        replace: 'some(reasons, reason => Cause.isDieReason(reason))',
      },
    ],
    tests: oracle,
  },
  {
    name: 'check a class by its instance test alone',
    edits: [
      {
        file: '../src/wholeWalk.ts',
        find: '    const parsed = parse(fields.value, value)\n',
        replace: '    const parsed: Outcome = passed\n',
      },
    ],
    tests: oracle,
  },
  {
    name: 'accept a string at Struct({})',
    edits: [
      {
        file: '../src/wholeWalk.ts',
        find: 'if (plain ? !isPlainObject(value) : typeof value !== ',
        replace:
          'if (plain ? !isPlainObject(value) && typeof value !== "string" : typeof value !== ',
      },
      {
        file: '../src/wholeWalk.ts',
        find: '  const keys = ownKeys(record)\n',
        replace: '  const keys = typeof record === "string" ? [] : ownKeys(record)\n',
      },
    ],
    tests: oracle,
  },
  {
    name: 'issue localization replays every selector after a record value failed',
    edits: [
      {
        file: '../src/wholeCheckPath.ts',
        find: "import { positionOf } from './stateCopy.js'",
        replace:
          "import { positionOf } from './stateCopy.js'\nimport { signaturesOf } from './indexSignatures.js'",
      },
      {
        file: '../src/wholeCheckPath.ts',
        find: 'if (ast.indexSignatures.length === 0) return Option.none()',
        replace: 'if (signaturesOf(ast, key).length === 0) return Option.none()',
      },
    ],
    tests: oracle,
  },
  {
    name: 'a nested record issue loses the signature that failed',
    edits: [
      {
        file: '../src/wholeCheckPath.ts',
        find: 'ast = issue.ast',
        replace: 'if (ast === undefined) return at',
      },
    ],
    tests: oracle,
  },
  {
    name: 'walk an issue path through a union that matched no member',
    edits: [
      {
        file: '../src/wholeCheckPath.ts',
        find: '  if (SchemaAST.isObjects(ast)) {\n    const declared',
        replace:
          '  if (SchemaAST.isUnion(ast)) return stepInto(ast.types[0]!, value, key)\n  if (SchemaAST.isObjects(ast)) {\n    const declared',
      },
      {
        file: '../src/wholeCheckPath.ts',
        find: "      case 'Composite':\n",
        replace:
          "      case 'AnyOf':\n        if (issue.issues[0] === undefined) return at\n        issue = issue.issues[0]\n        continue\n      case 'Composite':\n",
      },
      {
        file: '../src/wholeCheckPath.ts',
        find: "      case 'Encoding':\n      case 'AnyOf':\n",
        replace: "      case 'Encoding':\n",
      },
    ],
    tests: oracle,
  },
  {
    name: "name a keyed row Effect's parse refused by its position, not its key",
    edits: [
      {
        file: '../src/wholeCheckPath.ts',
        find: 'segment: Segment.Key({ key: keyOfRow(row, value.keyField) }),',
        replace: 'segment: Segment.Index({ index }),',
      },
    ],
    tests: oracle,
  },
  {
    name: 'name a keyed row decoded form refused by its position, not its key',
    edits: [
      {
        file: '../src/wholeWalk.ts',
        find: 'below(Segment.Key({ key: keyOfRow(row, field) }), walked)',
        replace: 'below(Segment.Index({ index }), walked)',
      },
    ],
    tests: oracle,
  },
  {
    name: 'skip what a Redacted hides',
    edits: [
      {
        file: '../src/wholeWalk.ts',
        find: 'walk(hidden.value, Redacted.value(value), atLeaf)',
        replace: 'passed',
      },
    ],
    tests: [...readers, ...oracle],
  },
  {
    name: 'the lowered step skips the whole check',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: '  if (failed !== undefined) {\n',
        replace: '  if (false) {\n',
      },
    ],
    tests: readers,
  },
  {
    name: 'an update leaves out the Written screen',
    edits: [
      { file: '../src/sqlStatements.ts', find: '  refusals.push(screen.success)\n', replace: '' },
    ],
    tests: sql,
  },
  {
    name: 'a keyed update ignores a check above its columns',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: 'Option.exists(transition.stateSchema, schema => checkedAboveColumns(schema.ast, target[0]!))',
        replace: 'false',
      },
    ],
    tests: readers,
  },
  {
    name: 'the observed step publishes a value the wire cannot carry',
    edits: [
      {
        file: '../src/transitionObserve.ts',
        find: 'onSome: at => Result.fail(new Refused({ why: Why.Unobservable({ at }) })),',
        replace: 'onSome: () => Result.succeed(observed),',
      },
    ],
    tests: observed,
  },
  {
    name: 'wire traversal silently skips symbol fields',
    edits: [
      {
        file: '../src/transitionObserveSchema.ts',
        find: "if (typeof key === 'symbol') return 'a symbol key cannot be sent on the wire'",
        replace: "if (typeof key === 'symbol') continue",
      },
    ],
    tests: observed,
  },
  {
    name: 'a bigint is taken as a JSON value',
    edits: [
      {
        file: domain,
        find: '    default:\n      return outside',
        replace: '    default:\n      return Option.none()',
      },
    ],
    tests: observed,
  },
  {
    name: 'an object that is not plain data is taken',
    edits: [
      { file: domain, find: '  }\n  return outside\n}', replace: '  }\n  return Option.none()\n}' },
    ],
    tests: observed,
  },
  {
    name: 'a keyed row outside the wire is named by its position',
    edits: [
      {
        file: domain,
        find: '        return below(Segment.Key({ key }), found)',
        replace: '        return below(Segment.Index({ index: 0 }), found)',
      },
    ],
    tests: observed,
  },
  {
    name: 'a resumed page steps by the state Schema, not what it holds',
    edits: [
      {
        file: '../src/graph/resume.ts',
        find: 'Option.some(plan.schema as Schema.Codec<State, unknown, unknown, unknown>),',
        replace: 'transition.stateSchema,',
      },
    ],
    tests: projection,
  },
  {
    name: 'a projection cuts a node that checks across its parts',
    edits: [
      {
        file: '../src/graph/projection.ts',
        find: '          if (Option.isNone(nodes)) return [...tags, path.slice(0, depth)]',
        replace: '          if (Option.isNone(nodes)) return [...tags, path]',
      },
    ],
    tests: projection,
  },
  {
    name: 'a resumed page holds no more of what a check over its writes reads than the writes',
    edits: [
      {
        file: '../src/graph/resume.ts',
        find: '    const inputs = [...storage(reads), ...storage(checked)]',
        replace: '    const inputs = [...storage(reads)]',
      },
    ],
    tests: projection,
  },
  {
    name: 'a resume plan leaves out the place a recorded check reads',
    edits: [
      {
        file: '../src/graph/resume.ts',
        find: 'onSome: ({ owners }) => owners.map(({ at }) => at),',
        replace: 'onSome: () => [],',
      },
    ],
    tests: projection,
  },
  {
    name: 'a path through a tagged union drops its tag',
    edits: [
      {
        file: '../src/graph/projection.ts',
        find: '            for (const tag of Option.toArray(node.tag)) tags.push([...path.slice(0, depth), tag])',
        replace: '            for (const tag of Option.toArray(node.tag)) void tag',
      },
    ],
    tests: projection,
  },
  {
    name: 'a filtered struct is cut',
    edits: [
      {
        file: '../src/graph/projection.ts',
        find: '    (node.checks ?? []).length === 0',
        replace: '    true',
      },
    ],
    tests: projection,
  },
  {
    name: 'assembly records no plain check of the Schemas the stage keeps',
    edits: [
      {
        file: '../src/transitionAssemble.ts',
        find: 'owners: owed.map(({ schema, at }) => ({ at, check: checkOf(schema) })),',
        replace: 'owners: [],',
      },
    ],
    tests: readers,
  },
]
