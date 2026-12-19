import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { Cause, Effect, Option, Redacted, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import * as EvidenceStore from '../src/evidenceStore.js'
import * as Expr from '../src/expr.js'
import * as Fn from '../src/fn.js'
import * as Kit from '../src/kit.js'
import * as Machine from '../src/machine.js'
import * as Bool from '../src/ops/bool.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Tooling from '../src/tooling.js'
import { runCli } from '../src/toolingCli.js'
import {
  MAX_FILE_BYTES,
  makeNodeFsEvidenceLayer,
  parseSafeJson,
  readManifestFile,
  resolveContainedPath,
  scanJsonDepth,
} from '../src/toolingCliFs.js'
import { CliCommand, MAX_TIMEOUT_MS, parseArgv, validateRawPath } from '../src/toolingCliParse.js'
import * as Transition from '../src/transition.js'

const FIXTURE_KEY = Symbol.for('metakit.toolingCli.test.fixtures')
type FixtureRegistry = Map<string, ReadonlyArray<Tooling.DefinitionEntry>>
const getRegistry = (): FixtureRegistry => {
  const g = globalThis as Record<symbol, FixtureRegistry | undefined>
  if (g[FIXTURE_KEY] === undefined) g[FIXTURE_KEY] = new Map()
  return g[FIXTURE_KEY]!
}

const SmallNonNeg = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const Pos = Schema.Int.check(Schema.isGreaterThan(0))
const NonNeg = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const addOneFn = Fn.params({ x: SmallNonNeg })
  .returns(Pos)
  .body(({ x }) => Num.add(x, 1))

const brokenFn = Fn.params({ x: SmallNonNeg })
  .returns(Pos)
  .body(({ x }) => x)

const AccountState = Schema.Struct({ balance: NonNeg })
const AmountInput = Schema.Struct({ amount: Pos })

const brokenDebitArm = Transition.make({
  state: AccountState,
  input: AmountInput,
  when: () => Expr.lit(true),
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
})

const brokenDebitMachine = Machine.make({
  state: AccountState,
  transitions: { Spend: brokenDebitArm },
})

const depositArm = Transition.make({
  state: AccountState,
  input: AmountInput,
  when: ({ state, input }) => Bool.and(Ord.lte(state.balance, 1000), Ord.lte(input.amount, 1000)),
  apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
})
const accountMachine = Machine.make({
  state: AccountState,
  start: { balance: 10 },
  transitions: { Deposit: depositArm },
})

const ContractBefore = Transition.contract({
  state: AccountState,
  input: AmountInput,
}).requires(({ state, input }) => Ord.gte(state.balance, input.amount))

const ContractAfter = Transition.contract({
  state: AccountState,
  input: AmountInput,
}).requires(({ state, input }) => Ord.gt(state.balance, input.amount))

const GoodRefs = Kit.refs('App', { addOneFn, accountMachine })
const BadRefs = Kit.refs('Bad', { brokenFn, brokenDebitMachine })
const AmbigA = Kit.refs('A.B', { c: addOneFn })
const AmbigB = Kit.refs('A', { 'B.c': addOneFn })
const DiffBeforeRefs = Kit.refs('Diff', { rule: ContractBefore })
const DiffAfterRefs = Kit.refs('Diff', { rule: ContractAfter })

const goodEntries = [
  Tooling.Definition.fn(GoodRefs.addOneFn),
  Tooling.Definition.machine(GoodRefs.accountMachine),
]
const badEntries = [
  Tooling.Definition.fn(BadRefs.brokenFn),
  Tooling.Definition.machine(BadRefs.brokenDebitMachine),
]
const ambigEntries = [Tooling.Definition.fn(AmbigA.c), Tooling.Definition.fn(AmbigB['B.c'])]
const diffBeforeEntries = [Tooling.Definition.transitionContract(DiffBeforeRefs.rule)]
const diffAfterEntries = [Tooling.Definition.transitionContract(DiffAfterRefs.rule)]

const captureCli = async (argv: ReadonlyArray<string>, cwd: string) => {
  const out: Array<string> = []
  const err: Array<string> = []
  const code = await runCli(argv, {
    cwd,
    stdout: text => out.push(text),
    stderr: text => err.push(text),
  })
  return { code, stdout: out.join('\n'), stderr: err.join('\n') }
}

describe('toolingCliParse (pure argv & raw path validation)', () => {
  test('parses context, obligations, verify, diff, help, and version', async () => {
    const ctx = await Effect.runPromise(
      parseArgv(['context', 'App.addOneFn', '--entry', './defs.mjs', '--format', 'json']),
    )
    expect(ctx._tag).toBe('Context')
    if (ctx._tag === 'Context') {
      expect(ctx.definition).toBe('App.addOneFn')
      expect(ctx.entry).toBe('./defs.mjs')
      expect(ctx.json).toBe(true)
    }

    const obl = await Effect.runPromise(
      parseArgv([
        'obligations',
        '--entry=defs.mjs',
        '--target',
        'portable',
        '--target=sqlite',
        '--format=text',
      ]),
    )
    expect(obl._tag).toBe('Obligations')
    if (obl._tag === 'Obligations') {
      expect(obl.targets).toEqual(['portable', 'sqlite'])
      expect(obl.json).toBe(false)
      expect(Option.isNone(obl.definition)).toBe(true)
    }

    const ver = await Effect.runPromise(
      parseArgv([
        'verify',
        'App.addOneFn',
        '--entry',
        'defs.mjs',
        '--export',
        'customDefs',
        '--no-strict',
        '--strict-walks',
        '--evidence-dir',
        '.evidence',
        '--allow-outside-root',
      ]),
    )
    expect(ver._tag).toBe('Verify')
    if (ver._tag === 'Verify') {
      expect(ver.strict).toBe(false)
      expect(ver.strictWalks).toBe(true)
      expect(ver.allowOutsideRoot).toBe(true)
      expect(Option.getOrUndefined(ver.exportName)).toBe('customDefs')
      expect(Option.getOrUndefined(ver.evidenceDir)).toBe('.evidence')
    }

    const diffFlags = await Effect.runPromise(
      parseArgv(['diff', '--before', 'a.json', '--after', 'b.json', '--json']),
    )
    expect(diffFlags._tag).toBe('Diff')
    if (diffFlags._tag === 'Diff') {
      expect(diffFlags.before).toBe('a.json')
      expect(diffFlags.after).toBe('b.json')
      expect(diffFlags.json).toBe(true)
    }

    const help = await Effect.runPromise(parseArgv(['--help']))
    expect(help._tag).toBe('Help')

    const version = await Effect.runPromise(parseArgv(['--version']))
    expect(version._tag).toBe('Version')
  })

  test('enforces timeout bounds [1, 3_600_000] and clamps timeoutMs <= totalTimeoutMs', async () => {
    const clamped = await Effect.runPromise(
      parseArgv(['verify', '--timeout', '20000', '--total-timeout', '5000']),
    )
    expect(clamped._tag).toBe('Verify')
    if (clamped._tag === 'Verify') {
      expect(clamped.timeoutMs).toBe(5000)
      expect(clamped.totalTimeoutMs).toBe(5000)
    }

    const maxOk = await Effect.runPromise(
      parseArgv(['verify', '--timeout', '1', '--total-timeout', String(MAX_TIMEOUT_MS)]),
    )
    expect(maxOk._tag).toBe('Verify')
    if (maxOk._tag === 'Verify') {
      expect(maxOk.timeoutMs).toBe(1)
      expect(maxOk.totalTimeoutMs).toBe(MAX_TIMEOUT_MS)
    }

    for (const bad of ['0', '-5', '1.5', 'abc', String(MAX_TIMEOUT_MS + 1)]) {
      const exit = await Effect.runPromiseExit(parseArgv(['verify', '--timeout', bad]))
      expect(exit._tag).toBe('Failure')
    }
    const overTotal = await Effect.runPromiseExit(
      parseArgv(['verify', '--total-timeout', String(MAX_TIMEOUT_MS + 1)]),
    )
    expect(overTotal._tag).toBe('Failure')
  })

  test('refuses mixed .json and module diff arguments', async () => {
    const a = await Effect.runPromiseExit(parseArgv(['diff', 'before.json', 'after.mjs']))
    expect(a._tag).toBe('Failure')
    const b = await Effect.runPromiseExit(parseArgv(['diff', 'before.ts', 'after.json']))
    expect(b._tag).toBe('Failure')
  })

  test('rejects control chars, UNC paths, and URI schemes while allowing Windows drive letters', async () => {
    for (const bad of [
      '',
      'a\0b.mjs',
      'a\nb.mjs',
      'a\x1fb.mjs',
      '\\\\server\\share\\defs.mjs',
      '//server/share/defs.mjs',
      'file:///etc/passwd',
      'data:text/javascript,export default []',
      'http://evil.example/defs.mjs',
      'node:fs',
      'C:relative-without-slash.mjs',
    ]) {
      const exit = await Effect.runPromiseExit(validateRawPath(bad, 'entry'))
      expect(exit._tag).toBe('Failure')
    }

    for (const ok of ['C:\\work\\defs.mjs', 'C:/work/defs.mjs', './defs.mjs', 'dir/defs.ts']) {
      const val = await Effect.runPromise(validateRawPath(ok, 'entry'))
      expect(val).toBe(ok)
    }
  })

  test('rejects unknown commands, unknown flags, and invalid --format', async () => {
    expect((await Effect.runPromiseExit(parseArgv(['bogus'])))._tag).toBe('Failure')
    expect((await Effect.runPromiseExit(parseArgv(['verify', '--bogus'])))._tag).toBe('Failure')
    expect((await Effect.runPromiseExit(parseArgv(['verify', '--format', 'yaml'])))._tag).toBe(
      'Failure',
    )
    expect((await Effect.runPromiseExit(parseArgv(['context'])))._tag).toBe('Failure')
    expect((await Effect.runPromiseExit(parseArgv(['diff', 'only-one.json'])))._tag).toBe('Failure')
  })
})

describe('toolingCliFs & runCli (hardened FS, manifest, EvidenceStore, and 4 commands)', () => {
  let outerDir: string
  let workDir: string
  let outsideEntry: string
  let goodEntry: string
  let badEntry: string
  let ambigEntry: string
  let diffBeforeEntry: string
  let diffAfterEntry: string
  let manifestBeforePath: string
  let manifestAfterPath: string

  beforeAll(async () => {
    outerDir = await fs.mkdtemp(path.join(os.tmpdir(), 'metakit-cli-test-'))
    workDir = path.join(outerDir, 'workspace')
    await fs.mkdir(workDir, { recursive: true })

    const reg = getRegistry()
    reg.set('good', goodEntries)
    reg.set('bad', badEntries)
    reg.set('ambig', ambigEntries)
    reg.set('diffBefore', diffBeforeEntries)
    reg.set('diffAfter', diffAfterEntries)

    const writeFixtureModule = async (
      filePath: string,
      key: string,
      exportName = 'definitions',
    ) => {
      const code = `const reg = globalThis[Symbol.for('metakit.toolingCli.test.fixtures')];\nexport const ${exportName} = reg.get(${JSON.stringify(key)});\n`
      await fs.writeFile(filePath, code, 'utf8')
    }

    goodEntry = path.join(workDir, 'good.mjs')
    badEntry = path.join(workDir, 'bad.mjs')
    ambigEntry = path.join(workDir, 'ambig.mjs')
    diffBeforeEntry = path.join(workDir, 'diff-before.mjs')
    diffAfterEntry = path.join(workDir, 'diff-after.mjs')
    outsideEntry = path.join(outerDir, 'outside.mjs')

    await writeFixtureModule(goodEntry, 'good')
    await writeFixtureModule(badEntry, 'bad')
    await writeFixtureModule(ambigEntry, 'ambig')
    await writeFixtureModule(diffBeforeEntry, 'diffBefore')
    await writeFixtureModule(diffAfterEntry, 'diffAfter')
    await writeFixtureModule(outsideEntry, 'good')
    await writeFixtureModule(path.join(workDir, 'named-export.mjs'), 'good', 'customExport')
    await fs.writeFile(path.join(workDir, 'not-allowed.txt'), 'hello', 'utf8')

    const mBefore = await Effect.runPromise(Tooling.manifest(diffBeforeEntries))
    const mAfter = await Effect.runPromise(Tooling.manifest(diffAfterEntries))
    manifestBeforePath = path.join(workDir, 'before.json')
    manifestAfterPath = path.join(workDir, 'after.json')
    await fs.writeFile(manifestBeforePath, JSON.stringify(mBefore, null, 2), 'utf8')
    await fs.writeFile(manifestAfterPath, JSON.stringify(mAfter, null, 2), 'utf8')
  })

  afterAll(async () => {
    const reg = getRegistry()
    reg.clear()
    await fs.rm(outerDir, { recursive: true, force: true })
  })

  test('enforces path containment, symlink escape refusal, and extension allowlist', async () => {
    // Path traversal outside root refused by default
    const traversal = await Effect.runPromiseExit(
      resolveContainedPath('../outside.mjs', workDir, { kind: 'entry', allowOutsideRoot: false }),
    )
    expect(traversal._tag).toBe('Failure')

    // Allowed when --allow-outside-root is true
    const allowed = await Effect.runPromise(
      resolveContainedPath('../outside.mjs', workDir, { kind: 'entry', allowOutsideRoot: true }),
    )
    expect(path.basename(allowed)).toBe('outside.mjs')

    // Disallowed extension refused
    const badExt = await Effect.runPromiseExit(
      resolveContainedPath('./not-allowed.txt', workDir, {
        kind: 'entry',
        allowOutsideRoot: false,
      }),
    )
    expect(badExt._tag).toBe('Failure')

    // Evidence dir outside root refused unless --allow-outside-root
    const outsideEv = await Effect.runPromiseExit(
      resolveContainedPath('../outside-ev', workDir, { kind: 'dir', allowOutsideRoot: false }),
    )
    expect(outsideEv._tag).toBe('Failure')

    // Directory symlink/junction escape refused for both entry and evidence-dir
    const escapedDir = path.join(outerDir, 'escaped-target')
    await fs.mkdir(escapedDir, { recursive: true })
    await fs.copyFile(outsideEntry, path.join(escapedDir, 'escaped.mjs'))
    const linkDir = path.join(workDir, 'linked-outside')
    await fs.symlink(escapedDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')

    const symEntry = await Effect.runPromiseExit(
      resolveContainedPath('./linked-outside/escaped.mjs', workDir, {
        kind: 'entry',
        allowOutsideRoot: false,
      }),
    )
    expect(symEntry._tag).toBe('Failure')

    const symEvDir = await Effect.runPromiseExit(
      resolveContainedPath('./linked-outside/sub-ev', workDir, {
        kind: 'dir',
        allowOutsideRoot: false,
      }),
    )
    expect(symEvDir._tag).toBe('Failure')
  })

  test('hardens manifest reading: depth > 64, __proto__/constructor/prototype, > 16 MiB, and invalid schema', async () => {
    // Depth 65 rejected
    const deep = '['.repeat(65) + ']'.repeat(65)
    expect((await Effect.runPromiseExit(scanJsonDepth(deep)))._tag).toBe('Failure')

    // Depth 64 accepted, and braces inside strings do not count toward depth
    const atLimit = '['.repeat(64) + JSON.stringify('{'.repeat(100)) + ']'.repeat(64)
    expect((await Effect.runPromiseExit(scanJsonDepth(atLimit)))._tag).toBe('Success')

    // Prototype pollution keys rejected
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const payload = `{"a": {${JSON.stringify(key)}: {"polluted": true}}}`
      expect((await Effect.runPromiseExit(parseSafeJson(payload)))._tag).toBe('Failure')
    }

    // Valid manifest decodes cleanly
    const decoded = await Effect.runPromise(readManifestFile(manifestBeforePath))
    expect(decoded.format).toBe('metakit/manifest@2')

    // Broken referential integrity rejected
    const brokenManifestPath = path.join(workDir, 'broken-manifest.json')
    await fs.writeFile(
      brokenManifestPath,
      JSON.stringify({
        format: 'metakit/manifest@2',
        definitions: [],
        names: [['["X","y"]', `sha256:${'a'.repeat(64)}`]],
        unhashable: [],
      }),
      'utf8',
    )
    expect((await Effect.runPromiseExit(readManifestFile(brokenManifestPath)))._tag).toBe('Failure')

    // > 16 MiB valid manifest JSON rejected specifically by the byte limit
    const hugePath = path.join(workDir, 'huge.json')
    const validManifestJson = await fs.readFile(manifestBeforePath, 'utf8')
    const padLen = MAX_FILE_BYTES + 1 - Buffer.byteLength(validManifestJson, 'utf8')
    await fs.writeFile(hugePath, validManifestJson + ' '.repeat(padLen), 'utf8')
    const hugeExit = await Effect.runPromiseExit(readManifestFile(hugePath))
    expect(hugeExit._tag).toBe('Failure')
    if (hugeExit._tag === 'Failure') {
      const err = Cause.squash(hugeExit.cause) as { readonly detail?: string }
      expect(err.detail).toContain('byte limit')
    }
  })

  test('runCli context: text, --json, named --export, unknown & AmbiguousDeclarationError -> exit 2', async () => {
    const textRes = await captureCli(['context', 'App.addOneFn', '--entry', './good.mjs'], workDir)
    expect(textRes.code).toBe(0)
    expect(textRes.stdout).toContain('["App","addOneFn"]')

    const jsonRes = await captureCli(
      [
        'context',
        'App.addOneFn',
        '--entry',
        './named-export.mjs',
        '--export',
        'customExport',
        '--json',
      ],
      workDir,
    )
    expect(jsonRes.code).toBe(0)
    const parsed = JSON.parse(jsonRes.stdout)
    expect(parsed.id).toBe('["App","addOneFn"]')
    expect(parsed.kind).toBe('fn')

    // Unknown definition -> exit 2
    const unknownRes = await captureCli(
      ['context', 'App.missing', '--entry', './good.mjs', '--json'],
      workDir,
    )
    expect(unknownRes.code).toBe(2)
    expect(JSON.parse(unknownRes.stderr).error._tag).toBe('UnknownDeclarationError')

    // AmbiguousDeclarationError -> exit 2 (L2)
    const ambigRes = await captureCli(
      ['context', 'A.B.c', '--entry', './ambig.mjs', '--json'],
      workDir,
    )
    expect(ambigRes.code).toBe(2)
    expect(JSON.parse(ambigRes.stderr).error._tag).toBe('AmbiguousDeclarationError')
  })

  test('runCli obligations: text and --format json with --target', async () => {
    const textRes = await captureCli(
      ['obligations', '--entry', './good.mjs', '--target', 'portable'],
      workDir,
    )
    expect(textRes.code).toBe(0)
    expect(textRes.stdout).toContain('Obligations:')

    const jsonRes = await captureCli(
      ['obligations', 'App.addOneFn', '--entry', './good.mjs', '--format', 'json'],
      workDir,
    )
    expect(jsonRes.code).toBe(0)
    const parsed = JSON.parse(jsonRes.stdout)
    expect(parsed.counts).toBeDefined()
    expect(Array.isArray(parsed.claims)).toBe(true)
  })

  test('runCli verify: exit 0 on pass, exit 1 on refutation, scrubs Redacted witnesses, persists --evidence-dir', async () => {
    const evDir = path.join(workDir, '.evidence-cache')

    // First verify run populates evidence dir
    const pass1 = await captureCli(
      ['verify', '--entry', './good.mjs', '--evidence-dir', './.evidence-cache', '--json'],
      workDir,
    )
    expect(pass1.code).toBe(0)
    const report1 = JSON.parse(pass1.stdout)
    expect(report1.ok).toBe(true)

    const evFiles = await fs.readdir(evDir)
    expect(evFiles.some(f => /^ev-sha256-[0-9a-f]{64}\.json$/.test(f))).toBe(true)

    // Second verify run reuses cached evidence from node:fs/promises store
    const pass2 = await captureCli(
      ['verify', '--entry', './good.mjs', '--evidence-dir', './.evidence-cache', '--json'],
      workDir,
    )
    expect(pass2.code).toBe(0)
    const report2 = JSON.parse(pass2.stdout)
    expect(report2.ok).toBe(true)
    const reusedClaims = report2.obligations.claims.filter(
      (c: { readonly status: { readonly _tag: string; readonly reused?: boolean } }) =>
        c.status._tag === 'Proven' && c.status.reused === true,
    )
    expect(reusedClaims.length).toBeGreaterThan(0)

    // Failing verify -> exit 1 with Refuted claim & reproducer
    const failJson = await captureCli(['verify', '--entry', './bad.mjs', '--json'], workDir)
    expect(failJson.code).toBe(1)
    const failReport = JSON.parse(failJson.stdout)
    expect(failReport.ok).toBe(false)
    expect(failReport.obligations.counts.Refuted).toBeGreaterThan(0)
    const spendClaim = failReport.obligations.claims.find(
      (c: { readonly claim: string }) => c.claim === 'arm:Spend',
    )
    expect(spendClaim?.status._tag).toBe('Refuted')
    expect(spendClaim?.status.reproducer).toContain('Transition.run(Spend,')

    const failText = await captureCli(['verify', '--entry', './bad.mjs'], workDir)
    expect(failText.code).toBe(1)
    expect(failText.stdout).toContain('Verify: FAIL')

    // Redacted error scrubbing: a thrown live Redacted value is never printed
    const secretVal = 'TOP_SECRET_CLI_TOKEN_42'
    ;(globalThis as Record<string, unknown>)['__metakitCliRedacted'] = Redacted.make(secretVal)
    const redactedThrowPath = path.join(workDir, 'redacted-throw.mjs')
    await fs.writeFile(redactedThrowPath, 'throw globalThis.__metakitCliRedacted;\n', 'utf8')
    const redactedErr = await captureCli(
      ['verify', '--entry', './redacted-throw.mjs', '--json'],
      workDir,
    )
    delete (globalThis as Record<string, unknown>)['__metakitCliRedacted']
    expect(redactedErr.code).toBe(2)
    expect(redactedErr.stderr).not.toContain(secretVal)
    expect(redactedErr.stdout).not.toContain(secretVal)
  })

  test('makeNodeFsEvidenceLayer refuses invalid keys and non-file entries', async () => {
    const storeDir = path.join(workDir, '.ev-unit')
    const layer = makeNodeFsEvidenceLayer(storeDir)

    // Invalid key rejected
    const badKeyExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const store = yield* EvidenceStore.EvidenceStore
        return yield* store.get('../escape')
      }).pipe(Effect.provide(layer)),
    )
    expect(badKeyExit._tag).toBe('Failure')

    // Non-file directory with valid evidence filename rejected by inspectEvidenceEntry (tested via `has`)
    const validKey = `ev:sha256:${'b'.repeat(64)}`
    await fs.mkdir(storeDir, { recursive: true })
    await fs.mkdir(path.join(storeDir, `ev-sha256-${'b'.repeat(64)}.json`), { recursive: true })
    const nonFileExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const store = yield* EvidenceStore.EvidenceStore
        return yield* store.has(validKey)
      }).pipe(Effect.provide(layer)),
    )
    expect(nonFileExit._tag).toBe('Failure')
    if (nonFileExit._tag === 'Failure') {
      const err = Cause.squash(nonFileExit.cause) as { readonly message?: string }
      expect(err.message).toContain('refusing non-file entry')
    }
  })

  test('runCli diff: manifest .json mode, module --no-prove mode, module prover mode, and mixed-mode refusal', async () => {
    // Manifest mode (.json + .json)
    const mDiff = await captureCli(['diff', './before.json', './after.json', '--json'], workDir)
    expect(mDiff.code).toBe(0)
    const mParsed = JSON.parse(mDiff.stdout)
    expect(mParsed.changed).toContain('["Diff","rule"]')

    const mDiffText = await captureCli(['diff', './before.json', './after.json'], workDir)
    expect(mDiffText.code).toBe(0)
    expect(mDiffText.stdout).toContain('Diff:')

    // Module mode with --no-prove
    const noProve = await captureCli(
      ['diff', './diff-before.mjs', './diff-after.mjs', '--no-prove', '--json'],
      workDir,
    )
    expect(noProve.code).toBe(0)
    expect(JSON.parse(noProve.stdout).changed).toContain('["Diff","rule"]')

    // Module mode with prover (diffDirection)
    const withProve = await captureCli(
      ['diff', './diff-before.mjs', './diff-after.mjs', '--json'],
      workDir,
    )
    expect(withProve.code).toBe(0)
    const pParsed = JSON.parse(withProve.stdout)
    expect(pParsed.diff.changed).toContain('["Diff","rule"]')
    expect(pParsed.directions.length).toBeGreaterThan(0)
    expect(pParsed.directions[0].direction._tag).toBe('Stronger')

    // Mixed-mode refusal -> exit 2
    const mixed = await captureCli(['diff', './before.json', './diff-after.mjs'], workDir)
    expect(mixed.code).toBe(2)
    expect(mixed.stderr).toContain('CliUsageError')
  })

  test('runCli --help and --version return exit 0', async () => {
    const h = await captureCli(['--help'], workDir)
    expect(h.code).toBe(0)
    expect(h.stdout).toContain('Usage: metakit')

    const v = await captureCli(['--version'], workDir)
    expect(v.code).toBe(0)
    expect(v.stdout).toContain('metakit ')
  })
})
