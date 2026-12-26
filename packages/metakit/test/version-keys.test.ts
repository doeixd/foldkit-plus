/**
 * A version that keys stored answers moves when the code whose answers it
 * keys changes (decision row 295 E, #858). The table is
 * `version-keys.table.ts`; the mechanism is `support/versionKeys.ts`.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EVALUATION_VERSION } from '../src/evaluationVersion.js'
import { PACKAGE_VERSION } from '../src/packageVersion.js'
import { PROVER } from '../src/prove/evidence.js'
import { z3LowerPass } from '../src/prove/lowerTypes.js'
import { outside } from './version-keys.outside.js'
import { versionKeys, notKeys } from './version-keys.table.js'
import {
  codeHash,
  codeOf,
  indexSources,
  modulesOf,
  readSource,
  scanSites,
  siteValue,
  sourceFiles,
  staleness,
  uncommittedCode,
  unheldImports,
  type VersionKey,
} from './support/versionKeys.js'

describe('every version that keys a stored answer is held to its code', () => {
  for (const key of versionKeys) {
    it(key.id, () => {
      const stale = staleness(key, versionKeys)
      if (stale === undefined) return
      // The gate reads the files this lists, one per line of the received value, to tell a
      // drift in another session's uncommitted file (theirs) from one in a committed file (this commit's).
      const uncommitted = uncommittedCode(key, versionKeys)
      if (uncommitted.length === 0) {
        expect(
          stale,
          `No file of this code is staged, so the drift is at HEAD or in the record. ${stale}`,
        ).toBeUndefined()
      }
      expect(
        uncommitted,
        `The index (a commit's own files, every other file at HEAD) holds these files of this code differently from HEAD, so the drift is in this commit. ${stale}`,
      ).toEqual([])
    })
  }
})

describe('the table holds every version written in src', () => {
  it('names each, once, and names none that is gone', () => {
    const found = scanSites(sourceFiles())
    const named = versionKeys.flatMap(key => key.sites)
    expect(
      named.filter((site, at) => named.indexOf(site) !== at),
      'a site in two rows',
    ).toEqual([])
    const unlisted = [...found].filter(site => !named.includes(site) && !(site in notKeys)).sort()
    const gone = [...named, ...Object.keys(notKeys)].filter(site => !found.has(site)).sort()
    expect({ unlisted, gone }).toEqual({ unlisted: [], gone: [] })
  })

  it('names rows that exist as the ones a row rests on, and does not rest a row on itself', () => {
    const ids = versionKeys.map(key => key.id)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
    for (const key of versionKeys) {
      for (const lower of key.through ?? [])
        expect(ids, `${key.id} rests on ${lower}`).toContain(lower)
      expect(key.through ?? []).not.toContain(key.id)
      expect(
        key.files !== undefined || key.roots !== undefined || key.dirs !== undefined,
        `${key.id} has no code`,
      ).toBe(true)
    }
  })

  it('reads the prover`s version from the sites it is written in', () => {
    const prover = versionKeys.find(key => key.id === 'prover')!
    expect(PROVER.version.endsWith(siteValue('prove/evidence.ts#+prove@'))).toBe(true)
    expect(String(z3LowerPass.version)).toBe(siteValue('prove/lowerTypes.ts#version-literal'))
    expect(prover.sites).toHaveLength(2)
  })

  it('begins each reader version with the release, and the release is the package`s', () => {
    const readIn = (file: string, text: string) =>
      [...codeOf(text).matchAll(/(.{0,18})(\+[a-z0-9-]+@)\d+/g)].map(([, before, name]) => ({
        site: `${file}#${name}`,
        released: before!.endsWith('${PACKAGE_VERSION}'),
      }))
    const read = sourceFiles().flatMap(file => readIn(file, readSource(file)))
    expect(read.map(({ site }) => site)).toEqual(
      expect.arrayContaining(
        versionKeys.flatMap(key => key.sites.filter(site => site.includes('#+'))),
      ),
    )
    expect(read.filter(({ released }) => !released)).toEqual([])
    // A version written without the release is one this finds.
    expect(readIn('a.ts', "version: 'metakit+loadable@3'")).toEqual([
      { site: 'a.ts#+loadable@', released: false },
    ])
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    )
    expect(manifest).toMatchObject({ version: PACKAGE_VERSION })
  })

  it('reads the evaluator`s version from the one site it is written in', () => {
    const evaluation = versionKeys.find(key => key.id === 'evaluation')!
    expect(siteValue(evaluation.sites[0]!)).toBe(String(EVALUATION_VERSION))
  })
})

describe('every module a key`s files load is accounted for', () => {
  for (const key of versionKeys) {
    it(key.id, () => {
      expect(
        unheldImports(key, versionKeys, outside[key.id]),
        `A file of ${key.id} loads a module the key does not hold. Add it to the key (version-keys.table.ts) with a record, or say in version-keys.outside.ts why the key need not move with it.`,
      ).toEqual([])
    })
  }

  it('names no module outside a key that its files do not load, or that the key holds', () => {
    const idle = Object.entries(outside).flatMap(([id, modules]) => {
      const key = versionKeys.find(each => each.id === id)
      const loaded = key === undefined ? [] : unheldImports(key, versionKeys)
      return Object.keys(modules)
        .filter(file => !loaded.includes(file))
        .map(file => `${id}: ${file}`)
    })
    expect(idle).toEqual([])
  })

  it('names, where a reason is another key, one that holds the module', () => {
    const wrong = Object.entries(outside).flatMap(([id, modules]) =>
      Object.entries(modules).flatMap(([file, reason]) => {
        if (typeof reason === 'string') return []
        const other = versionKeys.find(key => key.id === reason.under)
        const holds = other !== undefined && modulesOf(other, versionKeys).includes(file)
        return holds ? [] : [`${id}: ${file} is not in ${reason.under}`]
      }),
    )
    expect(wrong).toEqual([])
  })

  it('finds a module taken out of a key', () => {
    for (const id of ['codec-history', 'codec-journal']) {
      const key = versionKeys.find(each => each.id === id)!
      const without: VersionKey = {
        ...key,
        files: key.files!.filter(file => file !== 'historyHidden.ts'),
      }
      expect(unheldImports(without, versionKeys, outside[id])).toContain('historyHidden.ts')
    }
  })
})

describe('the index', () => {
  const git = (cwd: string, ...args: string[]) => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
    )
    const done = spawnSync('git', args, { cwd, env, encoding: 'utf8' })
    expect(done.status, done.stderr).toBe(0)
  }

  it('holds what is staged, not what the working tree has since', () => {
    const repo = mkdtempSync(join(tmpdir(), 'version-keys-'))
    try {
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
      )
      git(repo, 'init', '-q')
      mkdirSync(join(repo, 'src'))
      writeFileSync(join(repo, 'src', 'a.ts'), 'export const A = 1')
      writeFileSync(join(repo, 'src', 'b.ts'), 'export const B = 1')
      git(repo, 'add', 'src')
      writeFileSync(join(repo, 'src', 'a.ts'), 'export const A = 2')
      writeFileSync(join(repo, 'src', 'c.ts'), 'export const C = 1')
      const unstaged = indexSources(repo, 'src/', env)
      expect([...unstaged.keys()].sort()).toEqual(['a.ts', 'b.ts'])
      expect(unstaged.get('a.ts')).toBe('export const A = 1')
      git(repo, 'add', 'src')
      const staged = indexSources(repo, 'src/', env)
      expect([...staged.keys()].sort()).toEqual(['a.ts', 'b.ts', 'c.ts'])
      expect(staged.get('a.ts')).toBe('export const A = 2')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('the mechanism', () => {
  const disk = readSource
  const edited = (target: string, edit: (text: string) => string) => (file: string) =>
    file === target ? edit(disk(file)) : disk(file)
  const sample = (id: string) => versionKeys.find(key => key.id === id)!

  it('reads code, not comments or layout', () => {
    expect(codeOf("a // b\nc /* d */ e  'f // g' `h /* i */`")).toBe("a c e 'f // g' `h /* i */`")
  })

  it('moves with an edit to any module of a closure, and not with a comment', () => {
    const key = sample('evaluation')
    const before = codeHash(key, versionKeys)
    const modules = modulesOf(key, versionKeys)
    expect(modules.length).toBeGreaterThan(5)
    for (const target of [modules[0]!, modules.at(-1)!, 'ops/eval.ts']) {
      const grown = edited(target, text => `${text}\nexport const x = 1\n`)
      expect(codeHash(key, versionKeys, grown)).not.toBe(before)
      const noted = edited(target, text => `// a note\n${text}\n\n`)
      expect(codeHash(key, versionKeys, noted)).toBe(before)
    }
  })

  it('leaves out the modules of a version the row rests on', () => {
    const rest = modulesOf(sample('passes-js'), versionKeys)
    const below = new Set(modulesOf(sample('evaluation'), versionKeys))
    expect(rest.filter(file => below.has(file))).toEqual([])
    expect(rest).toContain('compileJsPipeline.ts')
  })

  it('holds every module of a folder a row names, imported or not', () => {
    const modules = modulesOf(sample('prover'), versionKeys)
    const folder = sourceFiles().filter(
      file => file.startsWith('prove/') || file.startsWith('abstract/'),
    )
    expect(folder.filter(file => !modules.includes(file))).toEqual([])
    expect(modules).toContain('prove.ts')
  })

  it('refuses a code change with no new version, and a repeat without a reason', () => {
    const key = sample('evaluation')
    const grown = edited('ops/eval.ts', text => `${text}\nexport const x = 1\n`)
    expect(staleness(key, versionKeys, grown)).toContain('changed since')
    const last = key.history.at(-1)!
    const repeated: VersionKey = {
      ...key,
      history: [...key.history, { version: last.version, hash: codeHash(key, versionKeys, grown) }],
    }
    expect(staleness(repeated, versionKeys, grown)).toContain('twice without saying')
    const reasoned: VersionKey = {
      ...key,
      history: [
        ...key.history,
        { version: last.version, hash: codeHash(key, versionKeys, grown), unchanged: 'a note' },
      ],
    }
    expect(staleness(reasoned, versionKeys, grown)).toBeUndefined()
  })

  it('names the modules that differ from HEAD when only the code is wrong, and none otherwise', () => {
    const key = sample('evaluation')
    const wrong: VersionKey = { ...key, history: [{ version: '2', hash: 'stale' }] }
    const eval_ = 'packages/metakit/src/ops/eval.ts'
    const outside = 'packages/metakit/src/ops/zzNotInTheClosure.ts'
    expect(uncommittedCode(wrong, versionKeys, new Set([eval_, outside]))).toEqual([eval_])
    expect(uncommittedCode(wrong, versionKeys, new Set([outside]))).toEqual([])
    expect(uncommittedCode(key, versionKeys, new Set([eval_]))).toEqual([])
    const repeated: VersionKey = {
      ...wrong,
      history: [...wrong.history, { version: '2', hash: 'other' }],
    }
    expect(uncommittedCode(repeated, versionKeys, new Set([eval_]))).toEqual([])
  })

  it('refuses a version the table does not record', () => {
    const key = sample('evaluation')
    const bumped = edited('evaluationVersion.ts', text => text.replace(/= \d+/, '= 99'))
    expect(staleness(key, versionKeys, bumped)).toContain('is 99 in the code')
  })
})
