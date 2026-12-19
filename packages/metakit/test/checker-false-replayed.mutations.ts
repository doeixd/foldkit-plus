/** #786: public checker refutations require an admitted replay. */
const tests = ['packages/metakit/test/checker-false-replayed.test.ts']
const file = '../src/abstract/replay.ts'

export default [
  {
    name: 'publish universal False without replay',
    edits: [
      {
        file,
        find: '  if (!Verdict.isFalse(verdict)) return verdict',
        replace: '  return verdict',
      },
    ],
    tests,
  },
  {
    name: 'accept a guard refusal as a preservation counterexample',
    edits: [
      {
        file,
        find: '    return Option.isSome(invalidOutput)',
        replace: "    return result.failure.why._tag === 'Guard' || Option.isSome(invalidOutput)",
      },
    ],
    tests,
  },
  {
    name: 'accept a nested Invalid as an output refusal',
    edits: [
      {
        file,
        find: '          !valuesRefuse(state, transition, env)',
        replace: '          true',
      },
    ],
    tests,
  },
  {
    name: 'replay an invariant without checking the candidate against the Schema',
    edits: [
      {
        file,
        find: '      Result.isSuccess(check(value)) &&\n      assume.every(node => evalNode(node, value, state.foreign) === true) &&',
        replace: '      assume.every(node => evalNode(node, value, state.foreign) === true) &&',
      },
    ],
    tests,
  },
  {
    name: 'replay without admitting the state under the rebuilt bound Schema',
    edits: [{ file, find: '      admits(boundCheck, value) &&', replace: '' }],
    tests,
  },
  {
    name: 'trust the supplied filter instead of rebuilding the queried Schema',
    edits: [
      { file, find: 'const type = rebuiltType(schema.ast)', replace: 'const type = schema.ast' },
    ],
    tests,
  },
  {
    name: 'skip preservation checks on committed states',
    edits: [
      {
        file,
        find: '    if (Result.isSuccess(result)) return invalid(check, result.success.state)',
        replace: '    if (Result.isSuccess(result)) return false',
      },
    ],
    tests,
  },
  {
    name: 'hide programming errors during replay',
    edits: [
      {
        file,
        find: '  if (!Verdict.isFalse(verdict)) return verdict',
        replace:
          '  if (!Verdict.isFalse(verdict)) return verdict\n  try { replay() } catch {}\n  return verdict',
      },
    ],
    tests,
  },
  {
    name: 'accept a refused step as a goal counterexample',
    edits: [
      {
        file,
        find: '      Result.isSuccess(result) &&\n      fails(',
        replace: '      Result.isFailure(result) ||\n      fails(',
      },
    ],
    tests,
  },
  {
    name: 'replay a goal without its assumptions',
    edits: [
      {
        file,
        find: '    if (!assume.every(node => evalNode(node, env, state.foreign) === true)) return false',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'replay a goal with the pre-state as next',
    edits: [
      {
        file,
        find: 'next: result.success.state',
        replace: 'next: env.state',
      },
    ],
    tests,
  },
  {
    name: 'require exactly false for a goal to fail',
    edits: [
      {
        file,
        find: "    value !== true &&\n    !(Node.isRefusal(value) && value.reason === 'unsupported' && hostLacks.has(value.at))",
        replace: '    value === false',
      },
    ],
    tests,
  },
  {
    name: 'refute with a missing implementation',
    edits: [
      {
        file,
        find: "    value !== true &&\n    !(Node.isRefusal(value) && value.reason === 'unsupported' && hostLacks.has(value.at))",
        replace: '    value !== true',
      },
    ],
    tests,
  },
  {
    name: 'give up without searching a small integer interval',
    edits: [
      {
        file,
        find: '    for (let offset = 1; offset < hi - lo; offset++) points.push(lo + offset)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'omit Some candidates',
    edits: [
      {
        file,
        find: 'choices.push(...(forms.none ? values.map(Option.some) : values))',
        replace: 'if (!forms.none) choices.push(...values)',
      },
    ],
    tests,
  },
  {
    name: 'omit None candidates',
    edits: [{ file, find: '    if (forms.none) choices.push(Option.none())', replace: '' }],
    tests,
  },
  {
    name: 'omit absence where the inner type supplies no samples',
    edits: [
      {
        file,
        find: '    const values = samples(state, field, fields, key, present).slice(0, limit - choices.length)',
        replace:
          '    const values = samples(state, field, fields, key, present).slice(0, limit - choices.length)\n    if (values.length === 0) return []',
      },
    ],
    tests,
  },
  {
    name: 'ignore pinned booleans when sampling',
    edits: [
      { file, find: '  if (state.eqFacts.has(key)) return [state.eqFacts.get(key)]', replace: '' },
    ],
    tests,
  },
  {
    name: 'ignore a text equality when sampling',
    edits: [
      {
        file,
        find: "return state.eqFacts.has(key) ? [state.eqFacts.get(key), '', 'a'] : ['', 'a']",
        replace: "return ['', 'a']",
      },
    ],
    tests,
  },
  {
    name: 'omit the nonempty text sample',
    edits: [{ file, find: ": ['', 'a']", replace: ": ['']" }],
    tests,
  },
  {
    name: 'omit empty list candidates',
    edits: [
      {
        file,
        find: '    if (SchemaAST.isArrays(member) && member.elements.length === 0) return [[]]',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'omit empty set candidates',
    edits: [
      { file, find: '    if (Option.isSome(setListOf(member))) return [new Set()]', replace: '' },
    ],
    tests,
  },
  {
    name: 'sample only the first member of a record union',
    edits: [
      {
        file,
        find: '  const groups = present.map(',
        replace: '  const groups = present.slice(0, 1).map(',
      },
    ],
    tests,
  },
  {
    name: 'keep excluded literals in the sample',
    edits: [
      {
        file,
        find: 'Option.orElse(literalsLeft(state, key), () => field.literals)',
        replace: 'field.literals',
      },
    ],
    tests,
  },
  {
    name: 'keep absent candidates for a path known to have a value',
    edits: [{ file, find: '  if (isNull !== false) {', replace: '  {' }],
    tests,
  },
]
