const tests = ['packages/metakit/test/recorded-values.test.ts']
const each = (name: string, module: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${module}.ts`, find, replace }],
  tests,
})

export default [
  ...(['Range', 'Fields', 'Table'] as const).map(kind =>
    each(
      `a mark makes a For${kind}`,
      'ops/forSource',
      `isAuthentic('for-${kind.toLowerCase()}', value)`,
      `typeof value === 'object' && value !== null && For${kind}TypeId in value`,
    ),
  ),
  each(
    'For.table keeps the list it was given',
    'ops/forSource',
    'Object.freeze([...values])',
    'values',
  ),
  each(
    'a mark makes a reference',
    'kitRef',
    "isAuthentic('ref', value)",
    "typeof value === 'object' && value !== null && RefTypeId in value",
  ),
  each('a copy of a reference equals it', 'kitRef', '      isRef(this) &&\n', ''),
  each(
    'lookup answers from a table nobody made',
    'kitRef',
    '  const held = authentic(',
    '  const held = ((_kind: string, given: RefTableInternal<R, Values>, _refused: string) => given)(',
  ),
  each(
    'lookup answers for a reference put in the collection later',
    'kitRef',
    "  if (!held.has(ref)) throw notMember('Kit.lookup', ref)\n",
    "  resolve(refTable.refs, ref, 'Kit.lookup')\n",
  ),
  each(
    'a mark carries a reader',
    'kitCarrier',
    "isAuthentic('carried', cell) && cell.symbol === symbol",
    'cell.symbol === symbol',
  ),
  each(
    'a reader is carried under another slot',
    'kitCarrier',
    "isAuthentic('carried', cell) && cell.symbol === symbol",
    "isAuthentic('carried', cell)",
  ),
  each(
    'what carries a reader is a copy nobody made',
    'carriedCopy',
    '  if (kind === undefined) return copied(value, own)',
    '  if (kind === undefined || true) return copied(value, own)',
  ),
  each(
    'a path that carries a reader gives no field',
    'carriedCopy',
    '        : Reflect.get(path, key, receiver)',
    '        : undefined',
  ),
  each(
    'a path that carries a reader forgets the body it reads',
    'carriedCopy',
    'define(target, key, descriptorOf(from, key)!)',
    'define(target, key, { value: Reflect.get(from, key) })',
  ),
  each(
    'a machine that carries a reader forgets its placements',
    'carriedCopy',
    'madeMachine(partsOf(value, own), placementsOf(value))',
    'madeMachine(partsOf(value, own), [])',
  ),
  each(
    'Machine.make calls what a mark holds',
    'machineMake',
    '  authentic(\n    ',
    '  ((..._: ReadonlyArray<unknown>) => undefined)(\n    ',
  ),
  each(
    'Machine.states keeps the record it was given',
    'machineMakeStates',
    'Object.freeze({ ...members })',
    'members',
  ),
]
