/** Row 245: mutations of each fix of the eleventh soundness review, each killed by its probe's case. */
const probes = 'packages/metakit/test/written-isolation-245.test.ts'
// The frame's own: `platform-watch.test.ts` names a test per built-in a check calls, which a
// mutation that makes a check call another would change, so it runs only for these.
const frame = [probes, 'packages/metakit/test/platform-watch.test.ts']

const one = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string> = [probes],
) => ({ name, edits: [{ file: `../src/${file}`, find, replace }], tests })

export default [
  one(
    'a frame names no built-in replaced while it ran',
    'platformWatch.ts',
    '  return changed === -1 ? undefined : names[changed]',
    '  return undefined',
    frame,
  ),
  one(
    'a frame begun on a changed platform takes it as the loaded one',
    'platformWatch.ts',
    '  const intact = changedFrom(loaded) === -1',
    '  const intact = true',
    frame,
  ),
  one(
    'what a frame recorded is kept though the platform changed under it',
    'platformWatch.ts',
    '  if (changed !== -1 || !intact) {',
    '  if (false) {',
    frame,
  ),
  one(
    'outside a frame, a value is recorded as trusted on any platform',
    'platformWatch.ts',
    '        if (changedFrom(loaded) === -1) held.add(value)',
    '        held.add(value)',
    frame,
  ),
  one(
    'a step is not refused for a built-in replaced while it ran',
    'transitionStep.ts',
    '  if (changed !== undefined)\n    return Result.fail(new Refused({ why: Why.PlatformChanged({ name: changed }) }))\n',
    '',
  ),
  one(
    'a whole check is not refused for a built-in replaced while it ran',
    'wholeCheck.ts',
    '  return changed === undefined\n    ? checked\n    : Result.fail(WholeFailure.PlatformChanged({ name: changed }))',
    '  return checked',
  ),
  one(
    'the lowered check is not refused for a built-in replaced while it ran',
    'loweredWritten.ts',
    "  return changed === undefined\n    ? checked\n    : { ok: false, why: { _tag: 'PlatformChanged', name: changed } }",
    '  return checked',
  ),
  one(
    "H-1: a structured key's tuple read by the live map",
    'keyRow.ts',
    '    return row => map(tuple, field => readField(row, field))',
    '    return row => tuple.map(field => readField(row, field))',
  ),
  one(
    "H-1: a structured key's text written by the live JSON",
    'keyRow.ts',
    '    admits(value) ? keyText(value) : undefined',
    '    admits(value) ? JSON.stringify(value) : undefined',
  ),
  one(
    "H-2: Text.schema's filter by the live includes",
    'domain/text.ts',
    'holdsNul(text) ?',
    "text.includes('\\u0000') ?",
  ),
  one(
    "H-2: Text.wellFormed's filter by the live isWellFormed",
    'domain/wellFormed.ts',
    '(holdsLoneSurrogate(text) ?',
    '(!text.isWellFormed() ?',
  ),
  one(
    "M-1: the copy refuses an Error's declared field that is not enumerable",
    'stateCopyForms.ts',
    '(descriptor.enumerable !== true && !constructs(proto, key, declares))',
    'descriptor.enumerable !== true',
  ),
  one(
    "M-1: the walk refuses an Error's declared field that is not enumerable",
    'wholeCheck.ts',
    'isDataField(record, property.name) || (constructed && isOwnData(record, property.name))',
    'isDataField(record, property.name)',
  ),
]
