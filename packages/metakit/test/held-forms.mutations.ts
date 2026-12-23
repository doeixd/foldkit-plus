/**
 * Mutations for the kernel `heldForms` table:
 * `pnpm mutate packages/metakit/test/held-forms.mutations.ts`
 */
const tests = ['packages/metakit/test/held-forms.test.ts']

export default [
  {
    name: 'heldFormOf fails to refuse BigInt',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  if (SchemaAST.isBigInt(current)) {',
        replace: '  if (false && SchemaAST.isBigInt(current)) {',
      },
    ],
    tests,
  },
  {
    name: 'heldFormOf fails to refuse DateTimeZoned',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: "    case 'effect/schema/DateTimeZoned':",
        replace: "    case 'effect/schema/NotDateTimeZoned':",
      },
    ],
    tests,
  },
  {
    name: 'heldFormOf fails to recognize DateTimeUtc',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: "    case 'effect/schema/DateTimeUtc':",
        replace: "    case 'effect/schema/NotDateTimeUtc':",
      },
    ],
    tests,
  },
  {
    name: 'heldFormOf fails to recognize ReadonlySet',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: "    case 'effect/schema/ReadonlySet':",
        replace: "    case 'effect/schema/NotReadonlySet':",
      },
    ],
    tests,
  },
  {
    name: 'readEpochMillis drops upper Date range check',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  if (ms < DATE_MIN_EPOCH_MILLIS || ms > DATE_MAX_EPOCH_MILLIS) {',
        replace: '  if (ms < DATE_MIN_EPOCH_MILLIS) {',
      },
    ],
    tests,
  },
  {
    name: 'readEpochMillis drops lower Date range check',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  if (ms < DATE_MIN_EPOCH_MILLIS || ms > DATE_MAX_EPOCH_MILLIS) {',
        replace: '  if (ms > DATE_MAX_EPOCH_MILLIS) {',
      },
    ],
    tests,
  },
  {
    name: 'readEpochMillis rounds fractional timestamp instead of refusing',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  if (!Number.isInteger(ms)) {',
        replace: '  if (false && !Number.isInteger(ms)) {',
      },
    ],
    tests,
  },
  {
    name: 'readDuration silently accepts Duration.infinity',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: "    onInfinity: () =>\n      Result.fail(\n        new Node.Refusal({\n          reason: 'non-finite',\n          at: 'held.duration',\n          detail: 'Duration.infinity is not finite',\n        }),\n      ),",
        replace: '    onInfinity: () => Result.succeed(Infinity),',
      },
    ],
    tests,
  },
  {
    name: 'readDuration rounds sub-millisecond nanos instead of refusing',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '      if (nanos % NANOS_PER_MILLI !== 0n) {',
        replace: '      if (false && nanos % NANOS_PER_MILLI !== 0n) {',
      },
    ],
    tests,
  },
  {
    name: 'readDuration drops upper safe-integer check on nanos',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '      if (ms < MIN_SAFE_BIGINT || ms > MAX_SAFE_BIGINT) {',
        replace: '      if (ms < MIN_SAFE_BIGINT) {',
      },
    ],
    tests,
  },
  {
    name: 'readDuration drops lower safe-integer check on nanos',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '      if (ms < MIN_SAFE_BIGINT || ms > MAX_SAFE_BIGINT) {',
        replace: '      if (ms > MAX_SAFE_BIGINT) {',
      },
    ],
    tests,
  },
  {
    name: 'readBigDecimal drops targetScale validation',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  if (!Number.isSafeInteger(targetScale) || targetScale < 0) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'readBigDecimal truncates excess fractional digits instead of refusing',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  if (norm.scale > targetScale) {',
        replace: '  if (false && norm.scale > targetScale) {',
      },
    ],
    tests,
  },
  {
    name: 'readBigDecimal drops upper safe-integer overflow check',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  if (units < MIN_SAFE_BIGINT || units > MAX_SAFE_BIGINT) {',
        replace: '  if (units < MIN_SAFE_BIGINT) {',
      },
    ],
    tests,
  },
  {
    name: 'readBigDecimal drops lower safe-integer overflow check',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  if (units < MIN_SAFE_BIGINT || units > MAX_SAFE_BIGINT) {',
        replace: '  if (units > MAX_SAFE_BIGINT) {',
      },
    ],
    tests,
  },
  {
    name: 'readHeldValue accepts DateTime.Zoned for DateTimeUtc timestamp',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '        if (!isEffectDateTime(value) || !DateTime.isUtc(value)) {',
        replace: '        if (!isEffectDateTime(value)) {',
      },
    ],
    tests,
  },
  {
    name: 'readHeldValue skips recursive inner read for Option',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '      return Option.isSome(innerForm) ? readHeldValue(innerForm.value, read) : Result.succeed(read)',
        replace: '      return Result.succeed(read)',
      },
    ],
    tests,
  },
  {
    name: 'readSet skips canonical sorting',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '  const list = canonicalizeSet(items, () => {\n    apart = true\n  })',
        replace: '  const list = items',
      },
    ],
    tests,
  },
  {
    name: 'readSet skips recursive element conversion',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: '    const converted = Option.isSome(elementForm)\n      ? readHeldValue(elementForm.value, raw)\n      : Result.succeed(raw)',
        replace: '    const converted = Result.succeed(raw)',
      },
    ],
    tests,
  },
  {
    name: 'normalizeSetElement drops NUL refusal on strings',
    edits: [
      {
        file: '../src/heldForms.ts',
        find: "    if (Node.holdsNul([value])) return Result.fail(Node.unportable('held.set'))",
        replace: "    if (false) return Result.fail(Node.unportable('held.set'))",
      },
    ],
    tests,
  },
]
