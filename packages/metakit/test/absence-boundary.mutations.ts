/**
 * Mutation specification for `test/absence-boundary.test.ts`.
 *
 * The test reads `src` with `readFileSync`, which the mutation plugin never sees, so each
 * mutation edits the test's own read to append the offending line to one source file: it
 * proves the boundary reports the line, not that the file holds it.
 */
const tests = ['packages/metakit/test/absence-boundary.test.ts']
const find = '.map(file => [file, asked(file, read(file, srcDir))] as const)'
const reading = (appended: string, target: string) =>
  `.map(file => [file, asked(file, read(file, srcDir) + (file === '${target}' ? ${JSON.stringify(appended)} : ''))] as const)`
const declaredFind = 'read(file, srcDir).match(declaredAnswer)'
/** `sqlPresence.ts`, which decides over rows, read with `appended`. */
const planted = (appended: string) =>
  `(read(file, srcDir) + (file === 'sqlPresence.ts' ? ${JSON.stringify(appended)} : '')).match(declaredAnswer)`
/** `target` read with each `[now, before]` text put back as it stood before a repair. */
const restoring = (target: string, pairs: ReadonlyArray<readonly [string, string]>) =>
  `.map(file => [file, asked(file, file === '${target}' ? read(file, srcDir)${pairs.map(([now, before]) => `.replace(${JSON.stringify(now)}, ${JSON.stringify(before)})`).join('')} : read(file, srcDir))] as const)`

/**
 * The counts raised on 2026-12-15 and 16 (row 270 J4), each site put back as the raise left it:
 * the census must fail on every one (W12 item 69 phase 0).
 */
const raised = [
  {
    name: 'absence boundary: fnGuardedCall asks SchemaAST.isOptional again (dcbfa51f1)',
    target: 'fnGuardedCall.ts',
    pairs: [
      [
        'absenceOf(SchemaAST.toEncoded(schema.ast)).forms.omitted',
        'SchemaAST.isOptional(SchemaAST.toEncoded(schema.ast))',
      ],
      [
        'optional: absenceOf(schema.ast).forms.omitted',
        'optional: SchemaAST.isOptional(schema.ast)',
      ],
    ],
  },
  {
    name: 'absence boundary: fnGuardPlan asks null and undefined of its unions itself again (dcbfa51f1)',
    target: 'fnGuardPlan.ts',
    pairs: [
      ['absenceOf(ast).declaresNull ||', 'SchemaAST.isNull(ast) ||'],
      ['absenceOf(ast).declaresUndefined', 'membersAll.some(SchemaAST.isUndefined)'],
    ],
  },
] as const

export default [
  ...(
    [
      ['optionAmbiguity.ts', "const tagged = value => value._tag === 'Some'"],
      ['passes/heldAsts.ts', "const tagged = literal => literal === 'None'"],
      ['pathSchema.ts', 'const mayMiss = raw => SchemaAST.isOptional(raw)'],
      ['placeIntersection.ts', 'const optional = field => SchemaAST.isOptional(field)'],
      ['schemaAt.ts', 'const nullable = ast => SchemaAST.isNull(ast)'],
      [
        'can.ts',
        "import { keyOmitted as optional } from './absenceShape.js'\nconst asks = ast => optional(ast)",
      ],
      ['ops/str.ts', "import { keyOmitted } from '../absenceShape.js'\nconst omitted = keyOmitted"],
    ] as const
  ).map(([file, copy]) => ({
    name: 'absence boundary: another absence check in ' + file,
    edits: [
      { file: './absence-boundary.test.ts', find, replace: reading('\n' + copy + '\n', file) },
    ],
    tests,
  })),
  {
    name: 'absence boundary: a reader outside the list tests a held value for being an Option',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find,
        replace: reading(
          "\nimport { isEffectOption } from './effectValue.js'\nexport const held = (v: unknown) => isEffectOption(v)\n",
          'can.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: a reader outside the list tests a key for being optional',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find,
        replace: reading(
          "\nimport { SchemaAST } from 'effect'\nexport const omitted = (a: SchemaAST.AST) => SchemaAST.isOptional(a)\n",
          'ops/str.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: a listed file asks once more than its entry says',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find,
        replace: reading(
          "\nimport { isEffectOption as asks } from './effectValue.js'\nexport const again = (v: unknown) => isEffectOption(v)\n",
          'pairs.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: a listed entry says a question is asked that the file no longer asks',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find: "    isEffectOption: heldValue(1, 'reads the leaves of a held value, going inside an Option'),",
        replace:
          "    isEffectOption: heldValue(2, 'reads the leaves of a held value, going inside an Option'),",
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: an entry gives a held-value reason to a key question',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find: "    'SchemaAST.isOptional': keyOmitted(1, 'names the parameters a call may leave out'),",
        replace:
          "    'SchemaAST.isOptional': heldValue(1, 'names the parameters a call may leave out'),",
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: a reader outside the list tests a node for being null',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find,
        replace: reading(
          "\nimport { SchemaAST } from 'effect'\nexport const nullNode = (a: SchemaAST.AST) => SchemaAST.isNull(a)\n",
          'ops/str.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: a reader outside the list tests a node for being undefined',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find,
        replace: reading(
          "\nimport { SchemaAST } from 'effect'\nexport const undefinedNode = (a: SchemaAST.AST) => SchemaAST.isUndefined(a)\n",
          'ops/str.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: the shape reader works out null again instead of reading absenceOf',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find,
        replace: reading(
          "\nimport { SchemaAST } from 'effect'\nexport const again = (a: SchemaAST.AST) => SchemaAST.isNull(a)\n",
          'prove/shape.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: absenceOf summarises again whether a null leaves the key out (#892)',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find: '        read(file, srcDir),\n      ),\n    )',
        replace:
          "        read(file, srcDir) +\n          (file === 'absence.ts' ? 'omits: !isOption && forms.omitted && !forms.null,' : ''),\n      ),\n    )",
      },
    ],
    tests,
  },
  {
    name: "absence boundary: a reader outside the list recognises an Option by `_tag === 'Some'` (#903)",
    edits: [
      {
        file: './absence-boundary.test.ts',
        find,
        replace: reading(
          "\nexport const some = (v: { readonly _tag: string }) => v._tag === 'Some'\n",
          'journalRedactNormalize.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: a reader outside the list asks what a Schema declares',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find: declaredFind,
        replace: planted('\nconst asked = absenceOf(ast)\nconst no = asked.declaresNull\n'),
      },
    ],
    tests,
  },
  {
    name: 'absence boundary: a reader outside the list takes the declared answer apart',
    edits: [
      {
        file: './absence-boundary.test.ts',
        find: declaredFind,
        replace: planted('\nconst { declaresAbsence: no } = absenceOf(ast)\n'),
      },
    ],
    tests,
  },
  ...raised.map(({ name, target, pairs }) => ({
    name,
    edits: [{ file: './absence-boundary.test.ts', find, replace: restoring(target, pairs) }],
    tests,
  })),
]
