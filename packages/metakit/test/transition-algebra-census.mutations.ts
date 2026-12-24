/**
 * Planted offences: each is an ordinary way to rebuild a transition or reach
 * a maker of one outside the closed algebra, written into the source the
 * census's checker reads (`typescriptMutation`), and each must fail it.
 *
 * Run: `pnpm mutate packages/metakit/test/transition-algebra-census.mutations.ts`
 */
const tests = ['packages/metakit/test/transition-algebra-census.test.ts']

const anchor = 'const unboundRoot = ('
const T = 'Transition<unknown, unknown, unknown, unknown, unknown>'

/** `code` written into `transitionLift.ts`, which holds the names it uses. */
const planted = (name: string, code: string) => ({
  name: `planted offence: ${name}`,
  edits: [{ file: '../src/transitionLift.ts', find: anchor, replace: `${code}\n${anchor}` }],
  tests,
})

export default [
  planted(
    'a spread with a shorthand guard',
    `export const bad = (t: ${T}, when: ${T}['when']) => ({ ...t, when })`,
  ),
  planted(
    'a spread with shorthand keeps',
    `export const bad = (t: ${T}, keeps: ${T}['keeps']) => ({ ...t, keeps })`,
  ),
  planted('a spread of keeps', `export const bad = (t: ${T}) => ({ ...t.keeps })`),
  planted(
    'a recorded admission written as a literal of shorthands',
    `export const bad = ({ input, supplied, state }: ${T}['keeps']['recorded']) => {\n  const recorded = { input, supplied, state }\n  return recorded\n}`,
  ),
  planted(
    'Object.assign over a transition',
    `export const bad = (t: ${T}, when: ${T}['when']) => Object.assign({}, t, { when })`,
  ),
  planted(
    'parts copied to a variable first',
    `export const bad = (t: ${T}) => {\n  const parts = { ...t }\n  return parts\n}`,
  ),
  planted(
    'assemble imported under another name',
    `import { assemble as build } from './transitionReassemble.js'\nexport const bad = build`,
  ),
  planted(
    'the assembly of new definitions reached from a transform',
    `import { ofSchemas } from './transitionAssemble.js'\nexport const bad = ofSchemas`,
  ),
  planted(
    'a seal reached through a namespace',
    `import * as Recorded from './transitionRecorded.js'\nexport const bad = Recorded.sealRecorded`,
  ),
  planted(
    'a copy of an object by its descriptors',
    `export const bad = (o: object) => Object.create(Object.getPrototypeOf(o), Object.getOwnPropertyDescriptors(o))`,
  ),
  {
    name: 'planted offence: a second spread beside an allowed one, in the same declaration',
    edits: [
      {
        file: '../src/transitionReassemble.ts',
        find: '    ...bound,\n',
        replace: '    ...bound,\n    ...{ ...bound },\n',
      },
    ],
    tests,
  },
  {
    name: 'stale entry: a place the table lists that is gone',
    edits: [
      {
        file: '../src/mutantTransition.ts',
        find: "import { remade } from './transitionPreserve.js'",
        replace: "import { withProofView as remade } from './transitionPreserve.js'",
      },
    ],
    tests,
  },
]
