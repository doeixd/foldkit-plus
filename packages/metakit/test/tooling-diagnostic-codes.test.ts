/// <reference types="vite/client" />
/**
 * Pins the stable list of `@doeixd/metakit/tooling` diagnostic codes and their
 * severities, and verifies that every code is documented in
 * `packages/metakit/docs/diagnostic-codes.md` without internal references.
 */
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import docsMarkdown from '../docs/diagnostic-codes.md?raw'
import { Expr } from '../src/index.js'
import * as Kit from '../src/kit.js'
import * as Tooling from '../src/tooling.js'
import toolingSource from '../src/tooling.ts?raw'
import type { ToolingDiagnostic } from '../src/toolingDefinitions.js'
import definitionsSource from '../src/toolingDefinitions.ts?raw'
import * as Transition from '../src/transition.js'

/**
 * Deliberate stability table: once a release carries a diagnostic code, its
 * number and meaning stay fixed, a retired code is never reused, and a new
 * diagnostic takes the next number. Changing this table requires an intentional
 * edit and a matching changelog entry.
 */
const PINNED_DIAGNOSTICS: Readonly<
  Record<
    ToolingDiagnostic['code'],
    { readonly severity: ToolingDiagnostic['severity']; readonly retired?: boolean }
  >
> = {
  MK001: { severity: 'error', retired: true },
  MK002: { severity: 'warning' },
  MK003: { severity: 'warning' },
  MK004: { severity: 'error' },
  MK005: { severity: 'warning' },
}

const parseDeclaredCodes = (source: string): ReadonlyArray<string> => {
  const iface = source.match(/export interface ToolingDiagnostic\s*\{([\s\S]*?)\n\}/)
  if (!iface) throw new Error('ToolingDiagnostic interface not found in toolingDefinitions.ts')
  const codeLine = iface[1]!.match(/readonly code:\s*([^\n]+)/)
  if (!codeLine) throw new Error('ToolingDiagnostic.code property not found')
  return [...codeLine[1]!.matchAll(/'(MK\d+)'/g)].map(m => m[1]!)
}

const parseEmittedSeverities = (
  source: string,
): ReadonlyMap<string, ToolingDiagnostic['severity']> => {
  const map = new Map<string, ToolingDiagnostic['severity']>()
  const pattern = /code:\s*'(MK\d+)'\s*,\s*severity:\s*'(error|warning)'/g
  for (const match of source.matchAll(pattern)) {
    const code = match[1]!
    const severity = match[2] as ToolingDiagnostic['severity']
    const existing = map.get(code)
    if (existing !== undefined && existing !== severity) {
      throw new Error(`Inconsistent severities emitted for ${code}: ${existing} vs ${severity}`)
    }
    map.set(code, severity)
  }
  return map
}

const parseDocumentedSections = (markdown: string): ReadonlyMap<string, string> => {
  const sections = new Map<string, string>()
  const headingPattern = /^###\s+(MK\d+)\s*$/gm
  const matches = [...markdown.matchAll(headingPattern)]
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i]!
    const code = current[1]!
    const start = current.index! + current[0].length
    const nextHeading = markdown.slice(start).search(/^#{1,3}\s+/m)
    const end = nextHeading === -1 ? markdown.length : start + nextHeading
    const body = markdown.slice(start, end).trim()
    sections.set(code, body)
  }
  return sections
}

describe('Tooling diagnostic-code stability and documentation', () => {
  const declaredCodes = parseDeclaredCodes(definitionsSource)

  it('pins the exact list of declared diagnostic codes in toolingDefinitions.ts', () => {
    expect(declaredCodes).toEqual(Object.keys(PINNED_DIAGNOSTICS))
  })

  it('pins the emitted severity of every active diagnostic code in tooling.ts', () => {
    const emitted = parseEmittedSeverities(toolingSource)
    for (const [code, spec] of Object.entries(PINNED_DIAGNOSTICS)) {
      if (spec.retired) {
        expect(emitted.has(code)).toBe(false)
      } else {
        expect(emitted.get(code)).toBe(spec.severity)
      }
    }
    for (const code of emitted.keys()) {
      expect(Object.hasOwn(PINNED_DIAGNOSTICS, code)).toBe(true)
    }
  })

  it('emits pinned codes and severities at runtime for MK003, MK004, and MK005', async () => {
    const Account = Schema.Struct({ balance: Schema.Int })
    const Amount = Schema.Struct({ amount: Schema.Int })
    const opaqueCheck = Expr.opaque({ name: 'customCheck' }, () => true)
    const openContract = Transition.contract({ state: Account, input: Amount })
    const Defs = Kit.refs('Account', { opaqueCheck, openContract })
    const index = await Effect.runPromise(
      Tooling.makeIndex([
        Tooling.Definition.expr(Defs.opaqueCheck),
        Tooling.Definition.transitionContract(Defs.openContract),
      ]),
    )
    const diags = await Effect.runPromise(index.diagnostics({ _tag: 'sql', dialect: 'postgres' }))
    const byCode = new Map(diags.map(d => [d.code, d.severity]))
    expect(byCode.get('MK003')).toBe(PINNED_DIAGNOSTICS.MK003.severity)
    expect(byCode.get('MK004')).toBe(PINNED_DIAGNOSTICS.MK004.severity)
    expect(byCode.get('MK005')).toBe(PINNED_DIAGNOSTICS.MK005.severity)
  })

  it('documents every declared diagnostic code with a ### MKxxx heading and non-empty paragraph', () => {
    const sections = parseDocumentedSections(docsMarkdown)
    for (const code of declaredCodes) {
      const body = sections.get(code)
      expect(body, `missing ### ${code} section in docs/diagnostic-codes.md`).toBeDefined()
      expect(body!.length, `empty paragraph under ### ${code}`).toBeGreaterThan(20)
      const expectedSeverity = PINNED_DIAGNOSTICS[code as ToolingDiagnostic['code']]?.severity
      if (expectedSeverity !== undefined) {
        expect(body).toContain(`\`${expectedSeverity}\``)
      }
    }
    expect([...sections.keys()]).toEqual(declaredCodes)
  })

  it('keeps docs/diagnostic-codes.md free of GitHub issue numbers and plan labels', () => {
    const forbidden: ReadonlyArray<{ readonly label: string; readonly pattern: RegExp }> = [
      { label: 'GitHub issue number', pattern: /#\d+/ },
      { label: 'workstream label', pattern: /\bW\d+\b/ },
      { label: 'decision row label', pattern: /\bRow\s+\d+\b/i },
      { label: 'section marker', pattern: /§\d+/ },
    ]
    for (const { label, pattern } of forbidden) {
      expect(docsMarkdown, `docs/diagnostic-codes.md must not contain ${label}`).not.toMatch(
        pattern,
      )
    }
  })
})
