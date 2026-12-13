/**
 * What `check-builtins.test.ts` refuses in the modules a step's copy and
 * checks run (row 243): any call a caller, or a proxy's trap mid-step, can
 * redirect by replacing a built-in. A line run only at load, or where a
 * Schema is bound, says so in a comment holding `at load` or `at definition`
 * (on it or the line above); a module's own constant outside every function
 * is read at load too, unless it holds a collection whose methods a step
 * then calls.
 */

interface Rule {
  readonly pattern: RegExp
  readonly why: string
  /** Whether it holds of a module's own constant too, which is read at load. */
  readonly atLoad?: boolean
}

export const forbidden: ReadonlyArray<Rule> = [
  {
    pattern:
      /(?<![A-Z][A-Za-z]*)\.(find|findIndex|some|every|map|filter|flatMap|forEach|reduce|includes|indexOf|push|pop|shift|unshift|splice|slice|concat|join|sort|entries|keys|values)\(/,
    why: 'an Array or String method, looked up on its prototype when called',
  },
  {
    pattern: /\bfor \((const|let|var) [^;]* of /,
    why: 'for…of, which runs the iterator its prototype holds',
  },
  { pattern: /\.\.\.[A-Za-z_$([]/, why: 'a spread, which runs the iterator its prototype holds' },
  {
    pattern: /\b(const|let|var) \[/,
    why: 'array destructuring, which runs the iterator its prototype holds',
  },
  {
    pattern: /\(\[[^\]]*\][^)]*\)\s*=>/,
    why: "a parameter's array destructuring, which runs the iterator its prototype holds",
  },
  {
    pattern: /\b(Object|Reflect|Array|Number|Math|JSON|Symbol)\./,
    why: 'a global namespace read when called',
  },
  { pattern: /\b(String|Number|Boolean|BigInt)\(/, why: 'a global constructor read when called' },
  {
    pattern: /\bnew (Set|Map|WeakMap|WeakSet)\b(?!\(\)\.)/,
    why: 'a collection whose methods a step reads off its prototype when it calls them',
    atLoad: true,
  },
  {
    pattern: /\binstanceof (Set|Map|Array|Date|RegExp|Error|Promise|Object)\b/,
    why: 'instanceof a global, which reads its Symbol.hasInstance',
  },
]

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
const loadTime = (code: string): boolean => /^(export )?const [^=]+= (?!.*=>)/.test(code)

/** Each line of `lines` that calls what a step must not, with why. */
export const offences = (lines: ReadonlyArray<string>): ReadonlyArray<string> =>
  lines.flatMap((line, at) => {
    const code = codeOf(line)
    if (code === '' || marked(line) || (at > 0 && marked(lines[at - 1]!))) return []
    const atLoad = loadTime(code)
    return forbidden.flatMap(({ pattern, why, atLoad: always }) =>
      (always === true || !atLoad) && pattern.test(code)
        ? [`${at + 1}: ${line.trim()}  (${why})`]
        : [],
    )
  })
