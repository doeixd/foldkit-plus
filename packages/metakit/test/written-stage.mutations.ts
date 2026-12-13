/** W12 item 66 (a): mutations of the whole-check oracle and the `Written` stage, each killed by a test of the item. */
const oracle = ['packages/metakit/test/whole-check.test.ts']

export default [
  {
    name: 'switch union member on a representation failure',
    edits: [
      {
        file: '../src/wholeCheck.ts',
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
        replace: '    return invalid(place)\n  }\n  const failed',
      },
    ],
    tests: oracle,
  },
  {
    name: 'classify unavailability by its message instead of its Cause',
    edits: [
      {
        file: '../src/wholeCheck.ts',
        find: 'reasons.some(reason => Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect))',
        replace: 'reasons.some(reason => Cause.isDieReason(reason))',
      },
    ],
    tests: oracle,
  },
  {
    name: 'check a class by its instance test alone',
    edits: [
      {
        file: '../src/wholeCheck.ts',
        find: '    const parsed = parseAt(fields.value, value, place)\n',
        replace: '    const parsed: Outcome = passed\n',
      },
    ],
    tests: oracle,
  },
  {
    name: 'accept a string at Struct({})',
    edits: [
      {
        file: '../src/wholeCheck.ts',
        find: 'if (plain ? !isPlainObject(value) : typeof value !== ',
        replace:
          'if (plain ? !isPlainObject(value) && typeof value !== "string" : typeof value !== ',
      },
      {
        file: '../src/wholeCheck.ts',
        find: '  for (const key of Reflect.ownKeys(record)) {',
        replace: '  for (const key of typeof record === "string" ? [] : Reflect.ownKeys(record)) {',
      },
    ],
    tests: oracle,
  },
  {
    name: 'walk an issue path through a union that matched no member',
    edits: [
      {
        file: '../src/wholeCheck.ts',
        find: '  if (SchemaAST.isObjects(ast)) {\n    const declared',
        replace:
          '  if (SchemaAST.isUnion(ast)) return stepInto(ast.types[0]!, value, key)\n  if (SchemaAST.isObjects(ast)) {\n    const declared',
      },
      {
        file: '../src/wholeCheck.ts',
        find: "      case 'Composite':\n",
        replace:
          "      case 'AnyOf':\n        if (issue.issues[0] === undefined) return at\n        issue = issue.issues[0]\n        continue\n      case 'Composite':\n",
      },
      {
        file: '../src/wholeCheck.ts',
        find: "      case 'Encoding':\n      case 'AnyOf':\n",
        replace: "      case 'Encoding':\n",
      },
    ],
    tests: oracle,
  },
  {
    name: 'name a keyed row by its position, not its key',
    edits: [
      {
        file: '../src/wholeCheck.ts',
        find: 'segment: Segment.Key({ key: keyOfRow(row, field) }),',
        replace: 'segment: Segment.Index({ index }),',
      },
    ],
    tests: oracle,
  },
]
