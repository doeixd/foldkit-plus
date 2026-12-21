#!/usr/bin/env node
/**
 * Fail-closed formal verification runner for MetaKit's TLA+ models and TLAPS
 * proofs (`pnpm tla:check`, Row 299 / W12 item 81).
 *
 * Reads `packages/metakit/test/tla/manifest.json` and verifies:
 * 1. Exact pinned `tla` version in root `package.json` `devDependencies` and
 *    installed `node_modules/tla/package.json`.
 * 2. Every manifest model completes via programmatic `check()` within its
 *    state and wall-clock budgets, matches its `checkDeadlock` contract,
 *    reaches at least `minDistinctStates`, and exercises every `requiredAction`.
 * 3. Every model mutant fails with its manifest-designated `expectedStatus`
 *    and `expectedViolation` (parse errors, crashes, timeouts, or unrelated
 *    violations fail as invalid mutants).
 * 4. Every manifest proof completes via programmatic `prove()` with 0 missing
 *    or omitted proofs, at least `minObligations` obligations, and every
 *    obligation `proved` (plus `trivial` only when `allowTrivial: true`).
 * 5. Every proof mutant parses cleanly with obligations and leaves at least
 *    `minUnproved` obligations unproved (`failed` / `unsupported`).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { check, parseConfig, prove } from 'tla'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tlaDir = join(rootDir, 'packages', 'metakit', 'test', 'tla')
const manifestPath = join(tlaDir, 'manifest.json')

const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const readText = path => readFileSync(path, 'utf8')

const failures = []
const fail = msg => {
  failures.push(msg)
  console.error(`FAIL  ${msg}`)
}

const ok = msg => {
  console.log(`ok    ${msg}`)
}

const makeModuleLoader = baseDir => name => {
  const candidates = [join(baseDir, `${name}.tla`), join(tlaDir, `${name}.tla`)]
  for (const file of candidates) {
    try {
      return readText(file)
    } catch {
      // Fall through to built-in standard modules when not found locally.
    }
  }
  return undefined
}

const checkToolchainPin = manifest => {
  const rootPkg = readJson(join(rootDir, 'package.json'))
  const installedPkg = readJson(join(rootDir, 'node_modules', 'tla', 'package.json'))
  const declared = rootPkg.devDependencies?.tla
  if (declared !== manifest.tlaVersion) {
    fail(
      `toolchain: root package.json devDependencies.tla is "${String(declared)}", expected exact "${manifest.tlaVersion}"`,
    )
    return
  }
  if (installedPkg.version !== manifest.tlaVersion) {
    fail(
      `toolchain: installed tla is "${installedPkg.version}", expected "${manifest.tlaVersion}"`,
    )
    return
  }
  ok(`toolchain pinned exact tla@${installedPkg.version}`)
}

const runModel = async (entry, scratchDir) => {
  const modPath = join(tlaDir, entry.module)
  const cfgPath = join(tlaDir, entry.config)
  const source = readText(modPath)
  const cfgSource = readText(cfgPath)
  const parsedCfg = parseConfig(cfgSource)

  if (parsedCfg.checkDeadlock !== entry.checkDeadlock) {
    fail(
      `model ${entry.id}: config checkDeadlock=${String(parsedCfg.checkDeadlock)} disagrees with manifest checkDeadlock=${String(entry.checkDeadlock)}`,
    )
    return
  }

  const seenActions = new Set()
  const t0 = performance.now()
  let result
  try {
    result = await check({
      source,
      config: parsedCfg,
      loadModule: makeModuleLoader(dirname(modPath)),
      seed: 1n,
      workers: 1,
      maxStoredValues: entry.maxDistinctStates * 100,
      stateGraph: {
        addInitialState: () => {},
        addStep: (_from, _to, action) => {
          if (action?.name) seenActions.add(action.name)
        },
      },
      // Isolated scratch directory per run so no stale cache carries over.
      readFile: () => undefined,
      writeFile: () => {},
      makeDirectory: () => {},
    })
  } catch (error) {
    fail(`model ${entry.id}: unexpected error (${error instanceof Error ? error.message : String(error)}) [scratch=${scratchDir}]`)
    return
  }
  const elapsed = Math.round(performance.now() - t0)

  if (result.status !== 'success') {
    fail(
      `model ${entry.id}: status="${result.status}" (violation=${result.violation?.name ?? 'none'}, failure=${result.failure?.message ?? 'none'})`,
    )
    return
  }
  if (elapsed > entry.maxWallMs) {
    fail(`model ${entry.id}: wall time ${elapsed}ms exceeded budget ${entry.maxWallMs}ms`)
    return
  }
  if (result.distinctStates < entry.minDistinctStates) {
    fail(
      `model ${entry.id}: distinctStates=${result.distinctStates} below minDistinctStates=${entry.minDistinctStates} (possible vacuous model)`,
    )
    return
  }
  if (result.distinctStates > entry.maxDistinctStates) {
    fail(
      `model ${entry.id}: distinctStates=${result.distinctStates} exceeded budget maxDistinctStates=${entry.maxDistinctStates}`,
    )
    return
  }
  const missingActions = (entry.requiredActions ?? []).filter(name => !seenActions.has(name))
  if (missingActions.length > 0) {
    fail(
      `model ${entry.id}: required actions never fired: ${missingActions.join(', ')} (seen: ${[...seenActions].sort().join(', ')})`,
    )
    return
  }

  ok(
    `model ${entry.id}: ${result.generatedStates} generated, ${result.distinctStates} distinct, depth ${result.depth}, actions=[${[...seenActions].sort().join(',')}] (${elapsed}ms)`,
  )

  for (const mutant of entry.mutants ?? []) {
    await runModelMutant(entry, mutant)
  }
}

const runModelMutant = async (parent, mutant) => {
  const modPath = join(tlaDir, mutant.module)
  const cfgPath = join(tlaDir, mutant.config)
  const source = readText(modPath)
  const parsedCfg = parseConfig(readText(cfgPath))
  const t0 = performance.now()
  let result
  try {
    result = await check({
      source,
      config: parsedCfg,
      loadModule: makeModuleLoader(dirname(modPath)),
      seed: 1n,
      workers: 1,
      maxStoredValues: parent.maxDistinctStates * 100,
      readFile: () => undefined,
      writeFile: () => {},
      makeDirectory: () => {},
    })
  } catch (error) {
    fail(
      `mutant ${mutant.id}: INVALID MUTANT (threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)})`,
    )
    return
  }
  const elapsed = Math.round(performance.now() - t0)
  if (elapsed > mutant.maxWallMs) {
    fail(`mutant ${mutant.id}: wall time ${elapsed}ms exceeded budget ${mutant.maxWallMs}ms`)
    return
  }
  if (result.status !== mutant.expectedStatus) {
    fail(
      `mutant ${mutant.id}: expected status="${mutant.expectedStatus}", got "${result.status}" (violation=${result.violation?.name ?? 'none'})`,
    )
    return
  }
  if (mutant.expectedViolation !== undefined && result.violation?.name !== mutant.expectedViolation) {
    fail(
      `mutant ${mutant.id}: expected violation="${mutant.expectedViolation}", got "${result.violation?.name ?? 'none'}"`,
    )
    return
  }
  ok(
    `mutant ${mutant.id}: killed on ${result.status} (${result.violation?.name ?? 'n/a'}, trace len ${result.violation?.trace.length ?? 0}, ${elapsed}ms)`,
  )
}

const runProof = async entry => {
  const modPath = join(tlaDir, entry.module)
  const source = readText(modPath)
  const t0 = performance.now()
  let result
  try {
    result = await prove({
      source,
      loadModule: makeModuleLoader(dirname(modPath)),
      workers: 1,
    })
  } catch (error) {
    fail(`proof ${entry.id}: unexpected error (${error instanceof Error ? error.message : String(error)})`)
    return
  }
  const elapsed = Math.round(performance.now() - t0)
  if (elapsed > entry.maxWallMs) {
    fail(`proof ${entry.id}: wall time ${elapsed}ms exceeded budget ${entry.maxWallMs}ms`)
    return
  }
  if (result.missingProofCount > 0 || result.omittedProofCount > 0) {
    fail(
      `proof ${entry.id}: missingProofCount=${result.missingProofCount}, omittedProofCount=${result.omittedProofCount}`,
    )
    return
  }
  if (result.obligations.length < entry.minObligations) {
    fail(
      `proof ${entry.id}: ${result.obligations.length} obligations below minObligations=${entry.minObligations}`,
    )
    return
  }
  const allowed = new Set(entry.allowTrivial ? ['proved', 'trivial'] : ['proved'])
  const bad = result.obligations.filter(o => !allowed.has(o.status))
  if (bad.length > 0) {
    fail(
      `proof ${entry.id}: ${bad.length} unaccepted obligations: ${bad.map(o => `${o.status}@L${o.location?.line ?? '?'}`).join(', ')}`,
    )
    return
  }
  const provedCount = result.obligations.filter(o => o.status === 'proved').length
  const trivialCount = result.obligations.filter(o => o.status === 'trivial').length
  ok(
    `proof ${entry.id}: ${result.obligations.length} obligations (${provedCount} proved, ${trivialCount} trivial, ${elapsed}ms)`,
  )

  for (const mutant of entry.mutants ?? []) {
    await runProofMutant(mutant)
  }
}

const runProofMutant = async mutant => {
  const modPath = join(tlaDir, mutant.module)
  const source = readText(modPath)
  const t0 = performance.now()
  let result
  try {
    result = await prove({
      source,
      loadModule: makeModuleLoader(dirname(modPath)),
      workers: 1,
    })
  } catch (error) {
    fail(
      `proof mutant ${mutant.id}: INVALID MUTANT (threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)})`,
    )
    return
  }
  const elapsed = Math.round(performance.now() - t0)
  if (elapsed > mutant.maxWallMs) {
    fail(`proof mutant ${mutant.id}: wall time ${elapsed}ms exceeded budget ${mutant.maxWallMs}ms`)
    return
  }
  if (result.obligations.length === 0) {
    fail(`proof mutant ${mutant.id}: INVALID MUTANT (0 obligations)`)
    return
  }
  const unproved = result.obligations.filter(o => o.status === 'failed' || o.status === 'unsupported')
  if (unproved.length < mutant.minUnproved) {
    fail(
      `proof mutant ${mutant.id}: expected >= ${mutant.minUnproved} unproved obligations, got ${unproved.length} (statuses: ${result.obligations.map(o => o.status).join(',')})`,
    )
    return
  }
  ok(
    `proof mutant ${mutant.id}: killed (${unproved.length}/${result.obligations.length} unproved, ${elapsed}ms)`,
  )
}

const main = async () => {
  const manifest = readJson(manifestPath)
  if (manifest.version !== 1) {
    fail(`manifest: unsupported version ${String(manifest.version)}`)
    process.exit(1)
  }
  checkToolchainPin(manifest)

  const scratchDir = mkdtempSync(join(tmpdir(), 'metakit-tla-'))
  try {
    for (const model of manifest.models ?? []) {
      await runModel(model, scratchDir)
    }
    for (const proof of manifest.proofs ?? []) {
      await runProof(proof)
    }
  } finally {
    rmSync(scratchDir, { recursive: true, force: true })
  }

  if (failures.length > 0) {
    console.error(`\ntla:check failed with ${failures.length} failure(s).`)
    process.exit(1)
  }
  console.log('\ntla:check passed.')
}

main()
