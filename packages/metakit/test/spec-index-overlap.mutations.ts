const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-index-overlap.test.ts'],
})

export default [
  edit(
    'a selector defect authorizes class reconstruction',
    'return under(index, key)\n    } catch {\n      onFailure()\n      return false',
    'return under(index, key)\n    } catch {\n      onFailure()\n      return true',
    '../src/indexSignatures.ts',
  ),
  edit(
    'a speculative signature decides admission while copying',
    "import { signaturesForCopy } from './indexSignatures.js'",
    "import { signaturesOf as signaturesForCopy } from './indexSignatures.js'",
    '../src/stateCopyFields.ts',
  ),
  edit(
    'add an open storage alternative to a named field',
    'return specific.length ? specific : all',
    'return all',
  ),
  edit(
    'repeat a failing check to diagnose its defect',
    'const checked = parse(schema.ast, value)',
    'const checked = parse(schema.ast, value)\n  if (Exit.isFailure(checked)) parse(schema.ast, value)',
    './spec/step.ts',
  ),
  edit(
    'replace the original defect with another error carrying the same message',
    'thrown: Option.some(defect.success)',
    'thrown: Option.some(defect.success instanceof Error ? new Error(defect.success.message) : defect.success)',
    './spec/step.ts',
  ),
  edit(
    'treat a numeric property name as a bare string',
    'const selected = parse(keys, { [name]: true })',
    'if (SchemaAST.isNumber(parameter)) return Result.succeed(false)\n  const selected = parse(keys, { [name]: true })',
  ),
  edit(
    'forget the prefix of a carried check',
    'at: [...fieldsOf(owner.at), ...at]',
    'at',
    './spec/step.ts',
  ),
  edit(
    'require a declared absence for an unmatched direct write',
    'if (place.length === 0) return Result.succeed(Option.some(value))',
    '',
  ),
  edit(
    'keep an unmatched key on record replacement',
    'if (under.length === 0) return Result.succeed(Option.none())',
    '',
  ),
  edit(
    'flatten overlapping signatures into alternatives',
    'declarations.length > 1 ? [declarations] : declarations',
    'declarations',
  ),
  edit(
    'discard the named field of an open record',
    'const declarations = Option.toArray(fieldOf(struct, name))',
    'const declarations = []',
  ),
  edit(
    'intersect all union members',
    'for (const choice of place)',
    'for (const choice of [place.flatMap(together)])',
  ),
  edit(
    'prefer a throwing filter over omission',
    "if (Cause.hasDies(parsed.cause)) return 'throws'",
    "if (Cause.hasDies(parsed.cause)) return 'yes'",
  ),
  edit(
    'discard the only form when a check throws',
    "if (Cause.hasDies(parsed.cause)) return 'throws'",
    "if (Cause.hasDies(parsed.cause)) return 'no'",
  ),
  edit(
    'invent a field below the owning Schema for a thrown filter',
    'at: [], thrown: Option.some(defect.success)',
    "at: fieldsOf(['n']), thrown: Option.some(defect.success)",
    './spec/step.ts',
  ),
]
