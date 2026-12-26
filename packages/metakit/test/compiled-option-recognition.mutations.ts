/**
 * Each Option recogniser #850 merged into `loweredOption.ts`, restored in turn:
 * `pnpm mutate packages/metakit/test/compiled-option-recognition.mutations.ts`.
 */
const tests = ['packages/metakit/test/compiled-option-recognition.test.ts']
const option = '../src/loweredOption.ts'
const plain = '../src/plainOption.ts'
const copy = '../src/loweredCopy.ts'

export default [
  {
    name: 'loweredOption.heldBy: an Effect Some with another own key reads as a None',
    edits: [
      {
        file: option,
        find: "  if (tag?.value !== 'Some') return tag?.value === 'None' ? NONE : undefined",
        replace: "  if (tag?.value !== 'Some' || Reflect.ownKeys(value).length !== 1) return NONE",
      },
    ],
    tests,
  },
  {
    name: 'compileScope isOpt: the Option.toJSON record with its _id is read as a plain Option',
    edits: [
      {
        file: option,
        find: "import { found, isEffectOption } from './effectValue.js'",
        replace:
          "import { found, isEffectOption } from './effectValue.js'\nimport { jsonOption } from './plainOption.js'",
      },
      {
        file: option,
        find: '(effectOption(value, shape) ?? plainOption(value, shape))',
        replace: '(effectOption(value, shape) ?? plainOption(value, shape) ?? jsonOption(value))',
      },
    ],
    tests,
  },
  {
    name: 'compileScope isOpt / loweredRows isPlainOpt: keys counted by Object.keys, so a symbol key passes',
    edits: [
      {
        file: plain,
        find: '  const keys = shape.ownKeys(value).length - (withId ? 1 : 0)',
        replace: '  const keys = Object.keys(value).length - (withId ? 1 : 0)',
      },
    ],
    tests,
  },
  {
    name: "compileScope unwrapOpt: an Effect Some's value read by running its getter",
    edits: [
      {
        file: option,
        find: "  return isAccessor(held) ? ACCESSOR : { read: 'some', held: held?.value }",
        replace:
          "  return { read: 'some', held: held?.get !== undefined ? held.get.call(value) : held?.value }",
      },
    ],
    tests,
  },
  {
    name: "loweredPlaces.plainOption: a plain Some's accessor value read as no value",
    edits: [
      {
        file: plain,
        find: "  return isAccessor(held) ? ACCESSOR : { read: 'some', held: held.value }",
        replace: "  return { read: 'some', held: held.value }",
      },
    ],
    tests,
  },
  {
    name: 'loweredBase equalityRefusal: an Effect Some with an accessor screened as a None',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: "        return refusedWithin(at, option.held, within)\n      case 'accessor':\n        return accessorRefusal(at)",
        replace:
          "        return refusedWithin(at, option.held, within)\n      case 'accessor':\n        return undefined",
      },
    ],
    tests: [...tests, 'packages/metakit/test/equality-kernel.test.ts'],
  },
  {
    name: 'loweredCopy: an Effect Option with an accessor refused as an unknown kind, not by name',
    edits: [
      {
        file: copy,
        find: "    if (option?.read === 'accessor')\n      return new Stop<Segment>([], 'an Option whose tag or value is an accessor')\n",
        replace: '',
      },
    ],
    tests,
  },
]
