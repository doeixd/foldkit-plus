/**
 * Mutation spec for the seam map's test (W12 item 73 (b)).
 * `pnpm mutate packages/metakit/test/seams-map.mutations.ts`.
 * The test reads `src` and `docs/seams.md` as text. A text that is replaced is
 * an edit of the file itself, which `mutate:check` holds; one that is only added
 * goes to the test's own copy, after `readSources()`. An import that is dropped
 * is taken from another module: the name must stay declared.
 */
import { inSource } from './support/inSource.js'

const tests = ['packages/metakit/test/seams-map.test.ts']
const sourcesAnchor = 'const texts = readSources()'
const specAnchor = 'const specTexts = readSources(specDir)'

/** An edit of a module of `src`, which the test reads as text. */
const edit = (file: string, find: string, replace: string) => ({
  file: `../src/${file}`,
  find,
  replace,
})

/** The test's copy of `file` with `text` added. */
const plant = (file: string, text: string): string =>
  `${sourcesAnchor}\ntexts.set(${JSON.stringify(inSource('seams-map.mutations.ts', file))}, texts.get(${JSON.stringify(file)})! + ${JSON.stringify(`\n${text}\n`)})`

/** The specification module `file` with `text` added, as the test reads it. */
const plantInSpec = (file: string, text: string): string =>
  `${specAnchor}\nspecTexts.set(${JSON.stringify(file)}, specTexts.get(${JSON.stringify(file)})! + ${JSON.stringify(`\n${text}\n`)})`

export default [
  {
    name: 'places: the compiler walking fields and list positions itself is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant(
          'passes/heldAsts.ts',
          'const child = (s, k) => s.propertySignatures.find(p => p.name === k)?.type ?? s.elements[Number(k)] ?? s.rest[0]',
        ),
      },
    ],
    tests,
  },
  {
    name: 'places: a second segment walk in a resolver consumer is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant(
          'fnSubstitute.ts',
          'function guessed(ast, segments) { for (const key of segments) ast = ast.propertySignatures.find(p => p.name === key).type; return ast }',
        ),
      },
    ],
    tests,
  },
  {
    name: 'the independent class maker importing the step copier is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: specAnchor,
        replace: plantInSpec(
          'classes.ts',
          "import { classCopy } from '../../src/stateCopyClass.js'",
        ),
      },
    ],
    tests,
  },
  {
    name: "the specification step importing the kernel's table of absence is caught",
    edits: [
      {
        file: './seams-map.test.ts',
        find: specAnchor,
        replace: plantInSpec('held.ts', "import { absenceOf } from '../../src/absence.js'"),
      },
    ],
    tests,
  },
  {
    name: 'the specification step calling the reference through the package is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: specAnchor,
        replace: plantInSpec('step.ts', "import { Transition } from '@doeixd/metakit'"),
      },
    ],
    tests,
  },
  {
    name: 'a copy by design in another column is caught',
    edits: [
      {
        file: '../docs/seams.md',
        find: '*own copy* in `loweredRefusal.ts`, #898',
        replace: '*own copy* in `test/spec/`, by design',
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'a reader that drops its import of the kernel export is caught (named import)',
    edits: [
      edit(
        'compileLower.ts',
        "import { StepOrder, WriteOrder } from './writeStepOrder.js'",
        "import { WriteOrder } from './writeStepOrder.js'\nimport { StepOrder } from './portable.js'",
      ),
    ],
    tests,
  },
  {
    name: 'a reader that drops its import of the kernel export is caught (through a re-export)',
    edits: [
      edit(
        'sqlStatements.ts',
        'import { absenceOf, admission,',
        "import { absenceOf } from './portable.js'\nimport { admission,",
      ),
    ],
    tests,
  },
  {
    name: 'a reader that drops its import of the kernel export is caught (namespace member)',
    edits: [edit('prove/transition.ts', 'Transition.run(', 'Transition.step(')],
    tests,
  },
  {
    name: 'a second list of the stages, planted in another module, is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant(
          'portable.ts',
          "export const stages = ['Input', 'Supplied', 'State'] as const",
        ),
      },
    ],
    tests,
  },
  {
    name: 'a second marker for a key left out, planted in another module, is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant(
          'portable.ts',
          "export const Gone: unique symbol = Symbol('metakit/leftOut')",
        ),
      },
    ],
    tests,
  },
  {
    name: 'a second domain check, planted in a prover module, is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant(
          'prove/refute.ts',
          'export const inDomain = (schema: any) => Schema.is(schema)',
        ),
      },
    ],
    tests,
  },
  {
    name: 'an own copy that names no issue is caught',
    edits: [
      {
        file: '../docs/seams.md',
        find: '*own copy* in `loweredRefusal.ts`, #898',
        replace: '*own copy* in `loweredRefusal.ts`',
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'a second domain check, planted in the pairs reader, is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant('pairs.ts', 'export const inDomain = (schema: any) => Schema.is(schema)'),
      },
    ],
    tests,
  },
  ...['temporalInputs.ts', 'toolingVerifyWitness.ts'].map(file => ({
    name: `a second domain check, planted in ${file}, is caught`,
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant(file, 'export const inDomain = (schema: any) => Schema.is(schema)'),
      },
    ],
    tests,
  })),
  {
    name: 'domain: a prover module that drops its import of covers is caught',
    edits: [
      edit(
        'prove/witness.ts',
        "import { covers, heldRead } from '../abstract/readers.js'",
        "import { heldRead } from '../abstract/readers.js'\nimport { covers } from './shape.js'",
      ),
    ],
    tests,
  },
  ...[
    {
      row: 'read forms',
      drop: edit(
        'compileNode.ts',
        "import { formAt } from './heldRead.js'",
        "import { heldAt as formAt } from './heldRead.js'",
      ),
      plant: plant(
        'portable.ts',
        "export const p = Node.Path({ segments: ['a'], ast: Option.some(ast) })",
      ),
    },
    {
      row: 'refusal and its order',
      drop: edit(
        'ops/residualize.ts',
        "import { nullBesideUnrefused, rewrite } from './laws.js'",
        "import { rewrite } from './laws.js'\nimport { nullBesideUnrefused } from './leftover.js'",
      ),
      plant: plant(
        'portable.ts',
        'export class Refusal { constructor(readonly reason: string) {} }',
      ),
    },
    {
      row: 'numeric and text portability',
      drop: edit(
        'ops/arith.ts',
        "import { notFinite } from './nonFinite.js'",
        "import { notFinite } from './leftover.js'",
      ),
      plant: plant(
        'textOrder.ts',
        "export const holdsNul = (text: string) => text.includes('\\u0000')",
      ),
    },
    {
      row: 'key identity',
      drop: edit(
        'ops/arrKeyed.ts',
        'import { keyedFromRows, rowKey, rowsSince,',
        "import { rowKey } from './leftover.js'\nimport { keyedFromRows, rowsSince,",
      ),
      plant: plant(
        'textOrder.ts',
        "export const twice = () => new Refusal({ reason: 'duplicate-key', at: 'keyed', detail: '' })",
      ),
    },
    {
      row: 'redaction and printing',
      drop: edit(
        'provePretty.ts',
        "import { safeJsonStringify } from './valueJson.js'",
        "import { safeJsonStringify } from './portable.js'",
      ),
      plant: plant('portable.ts', "export const hidden = '[Redacted]'"),
    },
  ].flatMap(({ row, drop, plant: planted }) => [
    {
      name: `${row}: a reader that drops its import of the kernel export is caught`,
      edits: [drop],
      tests,
    },
    {
      name: `${row}: a second answer, planted in another module, is caught`,
      edits: [{ file: './seams-map.test.ts', find: sourcesAnchor, replace: planted }],
      tests,
    },
  ]),
  // #897: residualize and the judge each given back their own rule for the value left as a read.
  ...['ops/residualize.ts', 'ops/judge.ts'].map(file => ({
    name: `read forms: a rule for the value left as a read restored in ${file} is caught`,
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant(
          file,
          "const waitsAgain = (at: never) => asksHeld(at, 0) || Node.RowsOver.$is('Related')(at)",
        ),
      },
    ],
    tests,
  })),
  // #900: each reader that consumes the key kernel now, given its copy back.
  ...(
    [
      [
        'machineEachFold.ts',
        "const again = (detail: string) => new Node.Refusal({ reason: 'duplicate-key', at: 'keyed', detail })",
      ],
      [
        'loweredRows.ts',
        "const again = (detail: string) => new Refusal('duplicate-key', 'keyed', detail)",
      ],
      [
        'loweredStep.ts',
        "const again = (detail: string) => new Refusal('duplicate-key', 'keyed', detail)",
      ],
      [
        'loweredObservedTable.ts',
        'const rowKeyText = (v: unknown): string =>\n  Array.isArray(v) ? `[${v.map(e => rowKeyText(e))}]` : JSON.stringify(v)',
      ],
    ] as const
  ).map(([file, copy]) => ({
    name: `key identity: a copy restored in ${file} is caught`,
    edits: [{ file: './seams-map.test.ts', find: sourcesAnchor, replace: plant(file, copy) }],
    tests,
  })),
  // #904: a new operator that reads storage by the runtime shape of its operand.
  ...[
    ['ops/str.ts', 'export const unwrapped = (v: unknown) => readHeld(v)'],
    ['ops/optOps.ts', 'export const opened = (v: unknown) => readable(v)'],
  ].map(([file, copy]) => ({
    name: `read forms: a storage read by runtime shape planted in the operator module ${file} is caught`,
    edits: [{ file: './seams-map.test.ts', find: sourcesAnchor, replace: plant(file!, copy!) }],
    tests,
  })),
  {
    name: 'key identity: the compiled step dropping the kernel scalar key is caught',
    edits: [
      edit(
        'loweredKey.ts',
        "import { hasNul, wellFormed, type KeyRefusals, scalarKey } from './portable.js'",
        "import { hasNul, wellFormed, type KeyRefusals } from './portable.js'\nimport { scalarKey } from './textOrder.js'",
      ),
    ],
    tests,
  },
  ...(
    [
      [
        'absence: the compiled step declaring its own marker again is caught',
        'loweredBase.ts',
        'export { Absent as ABSENT }',
        "export const ABSENT: unique symbol = Symbol.for('metakit/Absent')",
      ],
      [
        'absence: a node key testing the marker inline is caught',
        'nodeKey.ts',
        'if (value === Absent)',
        "if (value === Symbol.for('metakit/Absent'))",
      ],
      [
        'stages: the compiled step spelling its stages again is caught',
        'loweredBase.ts',
        'export type Why = Exclude<',
        "export type Stage = 'Input' | 'Supplied' | 'State' | 'Written'\nexport type Why = Exclude<",
      ],
      [
        'Schemas: a second walk of two of them, in a module that asked the kernel, is caught',
        'migrationAst.ts',
        'export const unwrapStructAst = (',
        'const sameKind = (a: SchemaAST.AST, b: SchemaAST.AST): boolean =>\n  SchemaAST.isString(a) && SchemaAST.isString(b)\nvoid sameKind\nexport const unwrapStructAst = (',
      ],
      [
        'places: SQL no longer asks which Schema a numeric key sits under',
        'sqlLowering.ts',
        "import { resolvePlace } from './pathSchema.js'",
        "import { resolvePlace } from './portable.js'",
      ],
    ] as const
  ).map(([name, file, find, replace]) => ({
    name,
    edits: [edit(file, find, replace)],
    tests,
  })),
]
