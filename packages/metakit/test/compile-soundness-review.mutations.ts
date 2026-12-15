const tests = ['packages/metakit/test/compile-soundness-review.test.ts']

const loweredOps = '../src/loweredOps.ts'
const loweredPlaces = '../src/loweredPlaces.ts'
const loweredWrittenCheck = '../src/loweredWrittenCheck.ts'
const loweredBase = '../src/loweredBase.ts'
const compileMigration = '../src/compileMigration.ts'
const heldAsts = '../src/passes/heldAsts.ts'
const compileCheck = '../src/compileCheck.ts'

export default [
  {
    name: 'H1: kleene short-circuits before checking ill-typed operands',
    edits: [
      {
        file: loweredOps,
        find: `  const other = args.findIndex(arg => arg !== null && typeof arg !== 'boolean')
  if (other >= 0) throw ill(id, 'a boolean', args[other])
  if (args.includes(decided)) return decided`,
        replace: `  if (args.includes(decided)) return decided
  const other = args.findIndex(arg => arg !== null && typeof arg !== 'boolean')
  if (other >= 0) throw ill(id, 'a boolean', args[other])`,
      },
    ],
    tests,
  },
  {
    name: 'H2a: isIn checks Array.isArray before screening needle',
    edits: [
      {
        file: loweredOps,
        find: `  screenEquality('eq.in', [needle])
  if (!Array.isArray(haystack)) throw ill('eq.in', 'an array of candidates', haystack)`,
        replace: `  if (!Array.isArray(haystack)) throw ill('eq.in', 'an array of candidates', haystack)
  screenEquality('eq.in', [needle])`,
      },
    ],
    tests,
  },
  {
    name: 'H2b: isIn uses Array.prototype.some skipping sparse holes',
    edits: [
      {
        file: loweredOps,
        find: `  for (let i = 0; i < haystack.length; i++) {
    const item = haystack[i]
    if (same(needle, item === undefined ? null : item)) return true
  }
  return false`,
        replace: `  return haystack.some(item => same(needle, item === undefined ? null : item))`,
      },
    ],
    tests,
  },
  {
    name: 'H3: issueAt treats Some(null) as None',
    edits: [
      {
        file: loweredWrittenCheck,
        find: `      return !option.some || issueAt(check.value, option.held) === undefined`,
        replace: `      return (!option.some || option.held === null) || issueAt(check.value, option.held) === undefined`,
      },
    ],
    tests,
  },
  {
    name: 'H4a: read skips Set canonicalization',
    edits: [
      {
        file: loweredBase,
        find: `  value === undefined ? null : value === 0 ? 0 : isSet(value) ? canonicalSet(value) : value`,
        replace: `  value === undefined ? null : value === 0 ? 0 : value`,
      },
    ],
    tests,
  },
  {
    name: 'H4b: equalityRefusal ignores Set and KeyedTable',
    edits: [
      {
        file: loweredBase,
        find: `  const items = isSetObject(value) ? setItems(value) : tableRows(value)
  if (items !== undefined) {
    for (let index = 0; index < items.length; index++) {
      const refused = equalityRefusal(at, items[index], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }`,
        replace: `  const items = undefined
  if (items !== undefined) {
    return undefined
  }`,
      },
    ],
    tests,
  },
  {
    name: 'H5: same ignores Date and Effect Equal protocol',
    edits: [
      {
        file: loweredBase,
        find: `  const leftTime = dateTime(a)
  const rightTime = dateTime(b)
  if (leftTime !== undefined || rightTime !== undefined)
    return leftTime !== undefined && rightTime !== undefined && objectIs(leftTime, rightTime)`,
        replace: `  const leftTime = dateTime(a)
  const rightTime = dateTime(b)
  if (false && (leftTime !== undefined || rightTime !== undefined)) return false`,
      },
    ],
    tests,
  },
  {
    name: 'H6: at ignores KeyedTable indexed reads',
    edits: [
      {
        file: loweredBase,
        find: `  if (isTable(from)) {
    if (!matches(ARRAY_INDEX, key)) return null`,
        replace: `  if (false && isTable(from)) {
    if (!matches(ARRAY_INDEX, key)) return null`,
      },
    ],
    tests,
  },
  {
    name: 'H7: compileMigration returns GuardRefused instead of Guard(false) on non-boolean when',
    edits: [
      {
        file: compileMigration,
        find: `                    failure(unit, { _tag: 'Guard', answer: null }),
                    failure(unit, { _tag: 'Guard', answer: false }),`,
        replace: `                    failure(unit, { _tag: 'Guard', answer: null }),
                    failure(unit, { _tag: 'GuardRefused', refusal: null }),`,
      },
    ],
    tests,
  },
  {
    name: 'M2: compileMigration reports Input instead of State on invalid from',
    edits: [
      {
        file: compileMigration,
        find: `                    ['_tag', J.value('State')],`,
        replace: `                    ['_tag', J.value('Input')],`,
      },
    ],
    tests,
  },
  {
    name: 'H8: walkAstOptions allows Union([Option(T), Unknown/Any])',
    edits: [
      {
        file: heldAsts,
        find: `    if (hasOpt && others.some(member => SchemaAST.isUnknown(member) || SchemaAST.isAny(member))) {`,
        replace: `    if (false && hasOpt && others.some(member => SchemaAST.isUnknown(member) || SchemaAST.isAny(member))) {`,
      },
    ],
    tests,
  },
  {
    name: 'M1a: plainOption accepts extra keys on None',
    edits: [
      {
        file: loweredPlaces,
        find: `  if (tag === 'None') return keys.length === 1 && keys[0] === '_tag' ? { some: false } : undefined`,
        replace: `  if (tag === 'None') return { some: false }`,
      },
    ],
    tests,
  },
  {
    name: 'M1b: admits accepts extra keys on None',
    edits: [
      {
        file: compileCheck,
        find: `          and([
            J.binary('===', J.member(value, '_tag'), J.value('None')),
            J.binary('===', keyCount, J.value(1)),
          ]),`,
        replace: `          J.binary('===', J.member(value, '_tag'), J.value('None')),`,
      },
    ],
    tests,
  },
]
