import { createHash } from 'node:crypto'
import * as nodeFs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect, FileSystem, Layer, Option, Path, PlatformError, Result, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { afterAll, describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { EVALUATION_VERSION } from '../src/evaluationVersion.js'
import { outputDigestWithBytes } from '../src/evidenceStore.js'
import * as Front from '../src/passes/front.js'
import * as Pass from '../src/passes/pass.js'
import * as Pipeline from '../src/passes/pipeline.js'
import * as Target from '../src/passes/target.js'
import * as Node from '../src/node.js'

const { Hash } = Artifact
const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> => run(Effect.flip(effect))

const recompute = (tag: string, canonicalPayload: string): string =>
  `sha256:${createHash('sha256')
    .update(`[${JSON.stringify(tag)},${canonicalPayload}]`, 'utf8')
    .digest('hex')}`

const makeKey = (hexChar: string): Artifact.EvidenceKey =>
  `ev:sha256:${hexChar.repeat(64)}` as Artifact.EvidenceKey

/** Real Node-backed `FileSystem.FileSystem` layer for cross-platform `layerFileSystem` tests. */
const makeNodeFsLayer = (hooks?: { readonly onWriteTmp?: (path: string) => void }) =>
  FileSystem.layerNoop({
    makeDirectory: (dir, options) =>
      Effect.try({
        try: () => {
          nodeFs.mkdirSync(dir, { recursive: options?.recursive ?? false })
        },
        catch: cause =>
          PlatformError.systemError({
            _tag: 'Unknown',
            module: 'FileSystem',
            method: 'makeDirectory',
            pathOrDescriptor: dir,
            cause,
          }),
      }),
    readDirectory: dir =>
      Effect.try({
        try: () => nodeFs.readdirSync(dir),
        catch: cause =>
          PlatformError.systemError({
            _tag: 'Unknown',
            module: 'FileSystem',
            method: 'readDirectory',
            pathOrDescriptor: dir,
            cause,
          }),
      }),
    lstat: filePath =>
      Effect.try({
        try: () => {
          const stat = nodeFs.lstatSync(filePath)
          const type: FileSystem.File.Type = stat.isSymbolicLink()
            ? 'SymbolicLink'
            : stat.isFile()
              ? 'File'
              : stat.isDirectory()
                ? 'Directory'
                : 'Unknown'
          return {
            type,
            mtime: Option.some(stat.mtime),
            atime: Option.some(stat.atime),
            birthtime: Option.some(stat.birthtime),
            dev: BigInt(stat.dev),
            ino: Option.some(BigInt(stat.ino)),
            mode: stat.mode,
            nlink: Option.some(BigInt(stat.nlink)),
            uid: Option.some(stat.uid),
            gid: Option.some(stat.gid),
            rdev: Option.some(BigInt(stat.rdev)),
            size: BigInt(stat.size) as FileSystem.File.Info['size'],
            blksize: Option.none(),
            blocks: Option.none(),
          }
        },
        catch: cause => {
          const code = (cause as NodeJS.ErrnoException).code
          return PlatformError.systemError({
            _tag: code === 'ENOENT' ? 'NotFound' : 'Unknown',
            module: 'FileSystem',
            method: 'lstat',
            pathOrDescriptor: filePath,
            cause,
          })
        },
      }),
    readFileString: filePath =>
      Effect.try({
        try: () => nodeFs.readFileSync(filePath, 'utf8'),
        catch: cause => {
          const code = (cause as NodeJS.ErrnoException).code
          return PlatformError.systemError({
            _tag: code === 'ENOENT' ? 'NotFound' : 'Unknown',
            module: 'FileSystem',
            method: 'readFileString',
            pathOrDescriptor: filePath,
            cause,
          })
        },
      }),
    writeFileString: (filePath, data, options) =>
      Effect.try({
        try: () => {
          if (filePath.endsWith('.tmp')) hooks?.onWriteTmp?.(filePath)
          nodeFs.writeFileSync(filePath, data, { encoding: 'utf8', flag: options?.flag ?? 'w' })
        },
        catch: cause =>
          PlatformError.systemError({
            _tag: 'Unknown',
            module: 'FileSystem',
            method: 'writeFileString',
            pathOrDescriptor: filePath,
            cause,
          }),
      }),
    rename: (oldPath, newPath) =>
      Effect.try({
        try: () => {
          nodeFs.renameSync(oldPath, newPath)
        },
        catch: cause =>
          PlatformError.systemError({
            _tag: 'Unknown',
            module: 'FileSystem',
            method: 'rename',
            pathOrDescriptor: oldPath,
            cause,
          }),
      }),
    remove: filePath =>
      Effect.try({
        try: () => {
          nodeFs.rmSync(filePath, { force: false })
        },
        catch: cause => {
          const code = (cause as NodeJS.ErrnoException).code
          return PlatformError.systemError({
            _tag: code === 'ENOENT' ? 'NotFound' : 'Unknown',
            module: 'FileSystem',
            method: 'remove',
            pathOrDescriptor: filePath,
            cause,
          })
        },
      }),
  })

describe('Target.identity and Target.capability (metakit/target@1)', () => {
  const makePass = (
    id: string,
    version: number,
    facts?: ReadonlyArray<{ readonly id: string; readonly version: number }>,
  ) =>
    Pass.sync<Node.Node, Node.Node>({
      id,
      version,
      kind: 'lower',
      ...(facts !== undefined ? { facts } : {}),
      run: node => Result.succeed(node),
    })

  const makeEnding = (
    id: string,
    version: number,
    facts?: ReadonlyArray<{ readonly id: string; readonly version: number }>,
  ) =>
    Pass.sync<Node.Node, string>({
      id,
      version,
      kind: 'emit',
      ...(facts !== undefined ? { facts } : {}),
      run: () => Result.succeed('out'),
    })

  const customRewrite = Pass.rewrite<Node.Node>({
    id: 'test.rewrite',
    version: 1,
    rewrite: node => node,
  })
  const customFront = Front.standard.pipe(Pipeline.andThen(customRewrite))

  it('produces a deterministic metakit/target@1 digest matching the documented canonical payload', () => {
    const lower = makePass('t.lower', 1, [
      { id: 'fact.b', version: 2 },
      { id: 'fact.a', version: 1 },
      { id: 'fact.b', version: 2 },
    ])
    const emit = makeEnding('t.emit', 3, [{ id: 'fact.c', version: 1 }])
    const target = Target.make({
      id: 'demo',
      capabilities: {
        lowerExpr: (front = Front.standard) => front.pipe(Pipeline.andThen(lower)),
      },
      endings: { print: emit },
      runtime: [
        { entry: '@doeixd/metakit/lowered/structured', contract: 'metakit/lowered-structured@1' },
        { entry: '@doeixd/metakit/lowered', contract: 'metakit/lowered@1' },
      ],
    })

    const idA = Artifact.targetIdentity({
      target,
      capability: 'lowerExpr',
      ending: 'print',
      backend: { name: 'z3', encoding: 'smt2', version: '4.15' },
    })
    const idB = Artifact.targetIdentity({
      target,
      capability: 'lowerExpr',
      front: Front.standard,
      ending: 'print',
      backend: { name: 'z3', encoding: 'smt2', version: '4.15' },
    })

    expect(idA).toEqual(idB)
    expect(idA.digest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(idA.facts).toEqual([
      { id: 'fact.a', version: 1 },
      { id: 'fact.b', version: 2 },
      { id: 'fact.c', version: 1 },
    ])
    expect(idA.runtime).toEqual([
      { entry: '@doeixd/metakit/lowered', contract: 'metakit/lowered@1' },
      { entry: '@doeixd/metakit/lowered/structured', contract: 'metakit/lowered-structured@1' },
    ])

    const expectedPayload = Result.getOrThrow(
      Hash.canonical({
        backend: { encoding: 'smt2', name: 'z3', version: '4.15' },
        capability: 'lowerExpr',
        ending: { id: 't.emit', version: 3 },
        evaluationVersion: EVALUATION_VERSION,
        facts: [
          { id: 'fact.a', version: 1 },
          { id: 'fact.b', version: 2 },
          { id: 'fact.c', version: 1 },
        ],
        passes: [
          ...Front.standard.passes.map(p => ({ id: p.meta.id, version: p.meta.version })),
          { id: 't.lower', version: 1 },
        ],
        runtime: [
          { contract: 'metakit/lowered@1', entry: '@doeixd/metakit/lowered' },
          {
            contract: 'metakit/lowered-structured@1',
            entry: '@doeixd/metakit/lowered/structured',
          },
        ],
        target: 'demo',
      }),
    )
    expect(idA.digest).toBe(recompute('metakit/target@1', expectedPayload))
  })

  it('resolves front-parameterized and fixed capabilities via Target.capability', () => {
    const lower = makePass('t.lower', 1)
    const fixed = Pipeline.start(lower)
    const target = Target.make({
      id: 'cap-test',
      capabilities: {
        lowerExpr: (front = Front.standard) => front.pipe(Pipeline.andThen(lower)),
        prove: fixed,
      },
      endings: {},
      runtime: [],
    })

    expect(Target.capability(target, 'lowerExpr').passes).toHaveLength(
      Front.standard.passes.length + 1,
    )
    expect(Target.capability(target, 'lowerExpr', customFront).passes).toHaveLength(
      customFront.passes.length + 1,
    )
    expect(Target.capability(target, 'prove')).toBe(fixed)
  })

  it('changes digest when target id, capability, front, pass version, fact version, ending, runtime contract, or backend changes', () => {
    const build = (
      overrides: {
        readonly targetId?: string
        readonly passVersion?: number
        readonly factVersion?: number
        readonly endingVersion?: number
        readonly runtimeContract?: string
      } = {},
    ) => {
      const lower = makePass('t.lower', overrides.passVersion ?? 1, [
        { id: 'fact.held', version: overrides.factVersion ?? 1 },
      ])
      const emit = makeEnding('t.emit', overrides.endingVersion ?? 1)
      return Target.make({
        id: overrides.targetId ?? 'demo',
        capabilities: {
          lowerExpr: (front = Front.standard) => front.pipe(Pipeline.andThen(lower)),
          lowerMachine: (front = Front.standard) => front.pipe(Pipeline.andThen(lower)),
          prove: Pipeline.start(lower),
        },
        endings: { print: emit },
        runtime: [
          { entry: '@doeixd/metakit/lowered', contract: overrides.runtimeContract ?? 'v1' },
        ],
      })
    }

    const baseTarget = build()
    const base = Artifact.targetIdentity({
      target: baseTarget,
      capability: 'lowerExpr',
      ending: 'print',
      backend: { name: 'z3', encoding: 'smt2', version: '1' },
    })

    // Each individual input must move the digest.
    expect(
      Artifact.targetIdentity({
        target: build({ targetId: 'other' }),
        capability: 'lowerExpr',
        ending: 'print',
        backend: { name: 'z3', encoding: 'smt2', version: '1' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: baseTarget,
        capability: 'lowerMachine',
        ending: 'print',
        backend: { name: 'z3', encoding: 'smt2', version: '1' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: baseTarget,
        capability: 'lowerExpr',
        front: customFront,
        ending: 'print',
        backend: { name: 'z3', encoding: 'smt2', version: '1' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: build({ passVersion: 2 }),
        capability: 'lowerExpr',
        ending: 'print',
        backend: { name: 'z3', encoding: 'smt2', version: '1' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: build({ factVersion: 2 }),
        capability: 'lowerExpr',
        ending: 'print',
        backend: { name: 'z3', encoding: 'smt2', version: '1' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: build({ endingVersion: 2 }),
        capability: 'lowerExpr',
        ending: 'print',
        backend: { name: 'z3', encoding: 'smt2', version: '1' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: baseTarget,
        capability: 'lowerExpr',
        backend: { name: 'z3', encoding: 'smt2', version: '1' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: build({ runtimeContract: 'v2' }),
        capability: 'lowerExpr',
        ending: 'print',
        backend: { name: 'z3', encoding: 'smt2', version: '1' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: baseTarget,
        capability: 'lowerExpr',
        ending: 'print',
        backend: { name: 'z3', encoding: 'smt2', version: '2' },
      }).digest,
    ).not.toBe(base.digest)

    expect(
      Artifact.targetIdentity({
        target: baseTarget,
        capability: 'lowerExpr',
        ending: 'print',
      }).digest,
    ).not.toBe(base.digest)

    // Fixed-pipeline capability still reflects an explicit front.
    const proveNoFront = Artifact.targetIdentity({ target: baseTarget, capability: 'prove' })
    const proveStdFront = Artifact.targetIdentity({
      target: baseTarget,
      capability: 'prove',
      front: Front.standard,
    })
    const proveCustomFront = Artifact.targetIdentity({
      target: baseTarget,
      capability: 'prove',
      front: customFront,
    })
    expect(proveNoFront.digest).not.toBe(proveStdFront.digest)
    expect(proveStdFront.digest).not.toBe(proveCustomFront.digest)
  })

  it('avoids delimiter collisions in backend and pass ids', () => {
    const p1 = Target.make({
      id: 't',
      capabilities: { prove: Pipeline.start(makePass('a+b', 1)) },
      endings: {},
      runtime: [],
    })
    const p2 = Target.make({
      id: 't',
      capabilities: {
        prove: Pipeline.start(makePass('a', 1)).pipe(Pipeline.andThen(makePass('b', 1))),
      },
      endings: {},
      runtime: [],
    })
    expect(Artifact.targetIdentity({ target: p1, capability: 'prove' }).digest).not.toBe(
      Artifact.targetIdentity({ target: p2, capability: 'prove' }).digest,
    )

    const b1 = Artifact.targetIdentity({
      target: p1,
      capability: 'prove',
      backend: { name: 'a/b', encoding: 'c', version: '1' },
    })
    const b2 = Artifact.targetIdentity({
      target: p1,
      capability: 'prove',
      backend: { name: 'a', encoding: 'b/c', version: '1' },
    })
    expect(b1.digest).not.toBe(b2.digest)
  })

  it('normalizes string runtime entries and sorts runtime/facts independently of declaration order', () => {
    const a = Target.make({
      id: 't',
      capabilities: {
        prove: Pipeline.start(
          makePass('p', 1, [
            { id: 'f.2', version: 1 },
            { id: 'f.1', version: 1 },
          ]),
        ),
      },
      endings: {},
      runtime: ['mod-b', 'mod-a'],
    })
    const b = Target.make({
      id: 't',
      capabilities: {
        prove: Pipeline.start(
          makePass('p', 1, [
            { id: 'f.1', version: 1 },
            { id: 'f.2', version: 1 },
          ]),
        ),
      },
      endings: {},
      runtime: ['mod-a', 'mod-b'],
    })
    expect(Artifact.targetIdentity({ target: a, capability: 'prove' }).digest).toBe(
      Artifact.targetIdentity({ target: b, capability: 'prove' }).digest,
    )
  })
})

describe('outputDigest, outputDigestWithBytes, and resolveKept (metakit/output@1)', () => {
  const Payload = Schema.Struct({ code: Schema.String, count: Schema.Number })

  it('computes deterministic metakit/output@1 digests and rejects unhashable leaves', async () => {
    const [d1, d2, withBytes] = await run(
      Effect.all([
        Artifact.outputDigest(Payload, { code: 'export const x = 1', count: 2 }),
        Artifact.outputDigest(Payload, { count: 2, code: 'export const x = 1' }),
        outputDigestWithBytes(Payload, { code: 'export const x = 1', count: 2 }),
      ]),
    )
    expect(d1).toBe(d2)
    expect(d1).toBe(withBytes.hash)
    expect(d1).toBe(recompute('metakit/output@1', '{"code":"export const x = 1","count":2}'))

    const bad = await failureOf(Artifact.outputDigest(Payload, { code: 'x', count: -0 }))
    expect(bad).toBeInstanceOf(Hash.Unhashable)
  })

  it('caches hits in trust mode, respects shouldKeep, and supports early cutoff across keys', async () => {
    const key1 = makeKey('1')
    const key2 = makeKey('2')
    let runs = 0

    const program = Effect.gen(function* () {
      const compute = Effect.sync(() => {
        runs++
        return { code: 'export const v = 1', count: 1 }
      })
      const cold = yield* Artifact.resolveKept({ key: key1, schema: Payload, compute })
      const warm = yield* Artifact.resolveKept({ key: key1, schema: Payload, compute })
      // New key (e.g. after pass version bump) misses store, but byte-equal output keeps outputHash (early cutoff).
      const cutoff = yield* Artifact.resolveKept({ key: key2, schema: Payload, compute })

      // shouldKeep returning false does not persist.
      let ephemeralRuns = 0
      const ephKey = makeKey('3')
      const ephCompute = Effect.sync(() => {
        ephemeralRuns++
        return { code: 'ephemeral', count: 0 }
      })
      const e1 = yield* Artifact.resolveKept({
        key: ephKey,
        schema: Payload,
        compute: ephCompute,
        shouldKeep: () => false,
      })
      const e2 = yield* Artifact.resolveKept({
        key: ephKey,
        schema: Payload,
        compute: ephCompute,
        shouldKeep: () => false,
      })
      return { cold, warm, cutoff, ephemeralRuns, e1, e2 }
    }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory))

    const res = await run(program)
    expect(runs).toBe(2)
    expect(res.cold).toMatchObject({ reused: false, verified: false, key: key1 })
    expect(res.warm).toMatchObject({
      reused: true,
      verified: false,
      key: key1,
      outputHash: res.cold.outputHash,
    })
    expect(res.cutoff).toMatchObject({ reused: false, verified: false, key: key2 })
    expect(res.cutoff.outputHash).toBe(res.cold.outputHash)
    expect(res.ephemeralRuns).toBe(2)
    expect(res.e1.reused).toBe(false)
    expect(res.e2.reused).toBe(false)
  })

  it('catches key-mismatch, self-hash-mismatch, corrupt-entry in verify mode, and forged relower-mismatch', async () => {
    const key1 = makeKey('a')
    const key2 = makeKey('b')
    const key3 = makeKey('c')
    const key4 = makeKey('d')

    const res = await run(
      Effect.gen(function* () {
        const store = yield* Artifact.EvidenceStore
        // Seed valid entry at key1
        yield* Artifact.resolveKept({
          key: key1,
          schema: Payload,
          compute: Effect.succeed({ code: 'ok', count: 1 }),
        })
        const raw1 = (yield* store.get(key1))!

        // 1. Key-swap attack: copy valid entry from key1 to key2
        yield* store.set(key2, raw1)
        const keyMismatch = yield* Effect.flip(
          Artifact.resolveKept({
            key: key2,
            schema: Payload,
            compute: Effect.succeed({ code: 'ok', count: 1 }),
          }),
        )

        // 2. In-place tamper: mutate value without updating outputHash
        const parsed = JSON.parse(raw1) as {
          key: string
          outputHash: string
          value: { code: string; count: number }
        }
        yield* store.set(key1, JSON.stringify({ ...parsed, value: { code: 'tampered', count: 1 } }))
        const selfHashMismatch = yield* Effect.flip(
          Artifact.resolveKept({
            key: key1,
            schema: Payload,
            compute: Effect.succeed({ code: 'ok', count: 1 }),
          }),
        )

        // 3. Corrupt JSON: miss in 'trust' mode, 'corrupt-entry' in 'verify' mode
        yield* store.set(key3, '{not valid json')
        const corruptVerify = yield* Effect.flip(
          Artifact.resolveKept({
            key: key3,
            schema: Payload,
            trust: 'verify',
            compute: Effect.succeed({ code: 'fresh', count: 2 }),
          }),
        )
        const corruptTrust = yield* Artifact.resolveKept({
          key: key3,
          schema: Payload,
          trust: 'trust',
          compute: Effect.succeed({ code: 'fresh', count: 2 }),
        })

        // 4. Full forgery (both value and outputHash forged to match) caught in 'verify' mode
        const forgedValue = { code: 'forged', count: 99 }
        const forgedHash = yield* Artifact.outputDigest(Payload, forgedValue)
        yield* store.set(
          key4,
          JSON.stringify({ key: key4, outputHash: forgedHash, value: forgedValue }),
        )
        const relowerMismatch = yield* Effect.flip(
          Artifact.resolveKept({
            key: key4,
            schema: Payload,
            trust: 'verify',
            compute: Effect.succeed({ code: 'honest', count: 1 }),
          }),
        )

        // 5. Honest verify hit succeeds with reused: true, verified: true
        const honestVerify = yield* Artifact.resolveKept({
          key: key3,
          schema: Payload,
          trust: 'verify',
          compute: Effect.succeed({ code: 'fresh', count: 2 }),
        })

        return {
          keyMismatch,
          selfHashMismatch,
          corruptVerify,
          corruptTrust,
          relowerMismatch,
          honestVerify,
        }
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )

    expect(res.keyMismatch).toBeInstanceOf(Artifact.EvidenceMismatchError)
    expect(res.keyMismatch.reason).toBe('key-mismatch')

    expect(res.selfHashMismatch).toBeInstanceOf(Artifact.EvidenceMismatchError)
    expect(res.selfHashMismatch.reason).toBe('self-hash-mismatch')

    expect(res.corruptVerify).toBeInstanceOf(Artifact.EvidenceMismatchError)
    expect(res.corruptVerify.reason).toBe('corrupt-entry')

    expect(res.corruptTrust).toMatchObject({
      reused: false,
      verified: false,
      value: { code: 'fresh', count: 2 },
    })

    expect(res.relowerMismatch).toBeInstanceOf(Artifact.EvidenceMismatchError)
    expect(res.relowerMismatch.reason).toBe('relower-mismatch')

    expect(res.honestVerify).toMatchObject({
      reused: true,
      verified: true,
      value: { code: 'fresh', count: 2 },
    })
  })
})

describe('hardened EvidenceStore.layerFileSystem', () => {
  const root = nodeFs.mkdtempSync(join(tmpdir(), 'metakit-fs-store-'))
  afterAll(() => nodeFs.rmSync(root, { recursive: true, force: true }))

  const fsLayerFor = (dir: string, hooks?: { readonly onWriteTmp?: (path: string) => void }) =>
    Artifact.EvidenceStore.layerFileSystem(dir).pipe(
      Layer.provide(Layer.merge(makeNodeFsLayer(hooks), Path.layer)),
    )

  it('maps ev:sha256:<hex> to Windows-safe filenames, writes atomically via .tmp + rename, and supports full CRUD', async () => {
    const dir = join(root, 'crud')
    const tmpPaths: Array<string> = []
    const key = makeKey('e')

    await run(
      Effect.gen(function* () {
        const store = yield* Artifact.EvidenceStore
        expect(yield* store.has(key)).toBe(false)
        expect(yield* store.get(key)).toBeUndefined()

        yield* store.set(key, '{"hello":"world"}')
        expect(yield* store.has(key)).toBe(true)
        expect(yield* store.get(key)).toBe('{"hello":"world"}')
        expect(yield* store.size).toBe(1)
        expect(yield* store.keys).toEqual([key])

        yield* store.remove(key)
        expect(yield* store.has(key)).toBe(false)
        expect(yield* store.size).toBe(0)
      }).pipe(Effect.provide(fsLayerFor(dir, { onWriteTmp: p => tmpPaths.push(p) }))),
    )

    expect(tmpPaths.length).toBe(1)
    expect(tmpPaths[0]).toMatch(/ev-sha256-e{64}\.json\.\d+\.[0-9a-z-]+\.tmp$/)
    expect(nodeFs.readdirSync(dir)).toEqual([])

    // Concurrent writes to the same key leave one clean file and no leftover .tmp files.
    await run(
      Effect.gen(function* () {
        const store = yield* Artifact.EvidenceStore
        yield* Effect.all(
          Array.from({ length: 8 }, (_, i) => store.set(key, JSON.stringify({ i }))),
          { concurrency: 'unbounded' },
        )
        const stored = yield* store.get(key)
        expect(stored).toBeDefined()
        expect(typeof (JSON.parse(stored!) as { i: number }).i).toBe('number')
      }).pipe(Effect.provide(fsLayerFor(dir))),
    )
    expect(nodeFs.readdirSync(dir)).toEqual([`ev-sha256-${'e'.repeat(64)}.json`])
  })

  it('rejects invalid keys and path traversal on get, set, remove, and has', async () => {
    const dir = join(root, 'traversal')
    const badKeys = [
      '../etc/passwd',
      '..\\windows\\win.ini',
      'ev:sha256:short',
      `ev:sha256:${'A'.repeat(64)}`,
      `ev:sha256:${'a'.repeat(64)}/../evil`,
      'arbitrary-key',
    ]

    await run(
      Effect.gen(function* () {
        const store = yield* Artifact.EvidenceStore
        for (const bad of badKeys) {
          for (const op of [
            store.get(bad),
            store.set(bad, 'x'),
            store.remove(bad),
            store.has(bad),
          ]) {
            const err = yield* Effect.flip(op)
            expect(err).toBeInstanceOf(KeyValueStore.KeyValueStoreError)
            expect(err.message).toContain('invalid evidence key')
          }
        }
      }).pipe(Effect.provide(fsLayerFor(dir))),
    )
  })

  it('enforces the 16 MiB entry cap on both set and get', async () => {
    const dir = join(root, 'size-cap')
    const key = makeKey('f')
    const overLimit = 'a'.repeat(16 * 1024 * 1024 + 1)

    await run(
      Effect.gen(function* () {
        const store = yield* Artifact.EvidenceStore
        const setErr = yield* Effect.flip(store.set(key, overLimit))
        expect(setErr).toBeInstanceOf(KeyValueStore.KeyValueStoreError)
        expect(setErr.message).toContain('byte limit')

        // Place an oversized file directly on disk and ensure get refuses before reading.
        nodeFs.writeFileSync(join(dir, `ev-sha256-${'f'.repeat(64)}.json`), overLimit, 'utf8')
        const getErr = yield* Effect.flip(store.get(key))
        expect(getErr).toBeInstanceOf(KeyValueStore.KeyValueStoreError)
        expect(getErr.message).toContain('byte limit')
      }).pipe(Effect.provide(fsLayerFor(dir))),
    )
  })

  it('refuses symbolic links via lstat on get, set, remove, and has without reading or writing', async () => {
    const key = makeKey('9')
    let readCalled = false
    let writeCalled = false
    let removeCalled = false

    const symlinkFs = FileSystem.layerNoop({
      makeDirectory: () => Effect.void,
      lstat: () =>
        Effect.succeed({
          type: 'SymbolicLink',
          mtime: Option.none(),
          atime: Option.none(),
          birthtime: Option.none(),
          dev: 0n,
          ino: Option.none(),
          mode: 0,
          nlink: Option.none(),
          uid: Option.none(),
          gid: Option.none(),
          rdev: Option.none(),
          size: 12n as FileSystem.File.Info['size'],
          blksize: Option.none(),
          blocks: Option.none(),
        }),
      readFileString: () =>
        Effect.sync(() => {
          readCalled = true
          return 'secret'
        }),
      writeFileString: () =>
        Effect.sync(() => {
          writeCalled = true
        }),
      remove: () =>
        Effect.sync(() => {
          removeCalled = true
        }),
    })

    const layer = Artifact.EvidenceStore.layerFileSystem('/virtual-store').pipe(
      Layer.provide(Layer.merge(symlinkFs, Path.layer)),
    )

    await run(
      Effect.gen(function* () {
        const store = yield* Artifact.EvidenceStore
        for (const op of [store.get(key), store.set(key, 'x'), store.remove(key), store.has(key)]) {
          const err = yield* Effect.flip(op)
          expect(err).toBeInstanceOf(KeyValueStore.KeyValueStoreError)
          expect(err.message).toContain('symbolic link')
        }
      }).pipe(Effect.provide(layer)),
    )

    expect(readCalled).toBe(false)
    expect(writeCalled).toBe(false)
    expect(removeCalled).toBe(false)
  })
})
