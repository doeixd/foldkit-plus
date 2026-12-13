/**
 * Row 243 (H-4): the copy a check makes and the checks that read it call no
 * platform function a caller can replace while a step runs. A proxy's trap
 * runs while a state is read; whatever built-in it swaps (an array method,
 * an iterator, `Object.getPrototypeOf`) must not be one these modules call
 * afterwards. They read arrays by index and call built-ins only through the
 * functions `platform.ts` captured when MetaKit loaded. A line run only at
 * load, or where a Schema is bound, says so in a comment holding `at load` or
 * `at definition` (on it or the line above).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

export const guarded = [
  'stateCopy.ts',
  'stateCopyForms.ts',
  'stateCopyDecimal.ts',
  'stateCopyNodes.ts',
  'stepCheck.ts',
  'writtenStage.ts',
  'wholeCheck.ts',
  'wholeCheckForms.ts',
  'wholeCheckPath.ts',
  'loweredWritten.ts',
  'loweredWrittenTable.ts',
  'loweredCopy.ts',
  'loweredRules.ts',
  'loweredTable.ts',
  'loweredPlaces.ts',
  'keyedCopy.ts',
  'platform.ts',
]

/** What a step must not call, each with why. */
export const forbidden: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /(?<![A-Z][A-Za-z]*)\.(find|findIndex|some|every|map|filter|flatMap|forEach|reduce|includes|indexOf|push|pop|shift|unshift|splice|slice|concat|join|sort|entries|keys|values)\(/,
    'an Array or String method, looked up on its prototype when called',
  ],
  [/\bfor \((const|let|var) [^;]* of /, 'for…of, which runs the iterator its prototype holds'],
  [/\.\.\.[A-Za-z_$([]/, 'a spread, which runs the iterator its prototype holds'],
  [/\b(const|let|var) \[/, 'array destructuring, which runs the iterator its prototype holds'],
  [
    /\(\[[^\]]*\][^)]*\)\s*=>/,
    "a parameter's array destructuring, which runs the iterator its prototype holds",
  ],
  [/\b(Object|Reflect|Array|Number|Math|JSON|Symbol)\./, 'a global namespace read when called'],
  [/\b(String|Number|Boolean|BigInt)\(/, 'a global constructor read when called'],
  [/\bnew (Set|Map|WeakMap|WeakSet)\b/, 'a collection whose methods are read off its prototype'],
  [
    /\binstanceof (Set|Map|Array|Date|RegExp|Error|Promise|Object)\b/,
    'instanceof a global, which reads its Symbol.hasInstance',
  ],
]

const source = (file: string): ReadonlyArray<string> =>
  readFileSync(fileURLToPath(new URL(`../src/${file}`, import.meta.url)), 'utf8').split('\n')

/** The code of a line: past a block comment's lines, before a line comment. */
const codeOf = (line: string): string => {
  const trimmed = line.trimStart()
  if (trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('//')) return ''
  const comment = line.indexOf(' // ')
  return comment === -1 ? line : line.slice(0, comment)
}

/** Whether a line's comment says it runs only at load or where a Schema is bound. */
const marked = (line: string): boolean => /\/\/.*\bat (load|definition)\b/.test(line)

/** A module's own constant, outside every function, so read once at load: `const x = Object.freeze`. */
const loadTime = (line: string): boolean => /^(export )?const [^=]+= (?!.*=>)/.test(line)

/** Each line of `lines` that calls what a step must not, with why; none past a line marked `at load` or `at definition`. */
export const offences = (lines: ReadonlyArray<string>): ReadonlyArray<string> =>
  lines.flatMap((line, at) => {
    const code = codeOf(line)
    if (code === '' || loadTime(code)) return []
    if (marked(line) || (at > 0 && marked(lines[at - 1]!))) return []
    return forbidden.flatMap(([pattern, why]) =>
      pattern.test(code) ? [`${at + 1}: ${line.trim()}  (${why})`] : [],
    )
  })

describe('the copy and the checks call only built-ins captured at load', () => {
  it.each(guarded)('%s', file => {
    expect(offences(source(file))).toEqual([])
  })

  it('the guard finds each forbidden form', () => {
    expect(
      offences([
        'const a = keys.find(x => x)',
        'for (const key of keys) {}',
        'f(...rest)',
        '  const [a, b] = pair',
        'Object.getPrototypeOf(x)',
        'String(x)',
        'new Map()',
        'x instanceof Set',
        'Option.map(x, f)',
        '// at load: a table',
        'for (const name of names) {}',
        'const next = Object.getPrototypeOf(new Set().values()).next',
        '  const inner = Object.getPrototypeOf(x)',
        'const each = (x: object) => Object.getPrototypeOf(x)',
        'xs.forEach(([a, b]) => a)',
      ]).length,
    ).toBe(12)
  })
})
