/**
 * What `check-builtins.test.ts` refuses in the modules a step runs (rows 243
 * and 244, kept as hygiene by row 246): any call looked up on its receiver
 * when it runs, a prototype's method or a class's static, which a value a
 * caller handed can answer with its own. A line run
 * only at load, or where a Schema is bound, says so in a comment holding `at
 * load` or `at definition` (on it or the line above); a call of a method of
 * a MetaKit class whose prototype is frozen says `frozen method`; a call of a
 * method of a value that only claims to be a held list (its public
 * `HeldListId`), a `Keyed`'s frozen one or a caller's, says `held list's method`
 * (a caller's runs before the copy, which rebuilds only a `Keyed`); and an
 * `in` meant to read
 * the prototype chain as Effect's parse reads it says `reads the chain`. A
 * module's own constant outside every function is read at load too, unless
 * it holds a collection whose methods a step then calls. Strings and
 * comments are read as blanks, so their text never matches.
 */

import { posix } from 'node:path'

/** What a module may call that a rule would otherwise refuse. */
export interface Allowed {
  /**
   * Receivers whose methods no caller can replace: a binding imported from
   * `platform.ts`, from Effect or as a namespace (an ES module namespace is
   * frozen), and a `Data.taggedEnum` value, whose proxy answers every read
   * from its own trap.
   */
  readonly receivers: ReadonlySet<string>
  /** Names a platform record (`seen`, `table`, `marks`, `facts`) is bound to, whose own methods are frozen. */
  readonly records: ReadonlySet<string>
}

const NOTHING: Allowed = { receivers: new Set(), records: new Set() }

interface Rule {
  readonly why: string
  readonly offends: (code: string, allowed: Allowed) => boolean
  /** Whether it holds of a module's own constant too, which is read at load. */
  readonly atLoad?: boolean
}

/** Array, String, Date, RegExp and iterator methods, and a function's own and an object's: each looked up on its prototype when called. */
const METHODS =
  /^(?:find|findIndex|findLast|findLastIndex|some|every|map|filter|flatMap|flat|forEach|reduce|reduceRight|includes|indexOf|lastIndexOf|push|pop|shift|unshift|splice|toSpliced|slice|concat|join|sort|toSorted|reverse|toReversed|with|fill|entries|keys|values|at|replace|replaceAll|split|startsWith|endsWith|trim|charCodeAt|codePointAt|localeCompare|normalize|toLowerCase|toUpperCase|padStart|padEnd|repeat|match|matchAll|search|substring|test|exec|getTime|next|toString|valueOf|call|apply|bind)$/

/** A collection's methods, safe only on a platform record. */
const RECORD_METHODS = /^(?:has|get|set|add|delete)$/

/**
 * Each method call of `code`: its receiver (a name; `)`, `]`, a non-null
 * assertion's operand or a literal's quote for a value computed there; empty
 * where the line goes on from the line above) and its method.
 */
const calls = (
  code: string,
): ReadonlyArray<{ readonly receiver: string; readonly method: string }> =>
  Array.from(
    code.matchAll(/(^\s*|[\w$]+|[)\]'"`])\s*!?\s*\??\.\s*([\w$]+)\s*\(/g),
    ([, receiver, method]) => ({ receiver: receiver!.trim(), method: method! }),
  )

const trusted = (receiver: string, allowed: Allowed): boolean => allowed.receivers.has(receiver)

export const forbidden: ReadonlyArray<Rule> = [
  {
    why: 'an Array, String or Function method, looked up on its prototype when called',
    offends: (code, allowed) =>
      calls(code).some(
        ({ receiver, method }) => !trusted(receiver, allowed) && METHODS.test(method),
      ),
  },
  {
    why: "a collection's method, looked up on its prototype when called (a platform record's are its own)",
    offends: (code, allowed) =>
      calls(code).some(
        ({ receiver, method }) =>
          !trusted(receiver, allowed) &&
          RECORD_METHODS.test(method) &&
          !allowed.records.has(receiver),
      ),
  },
  {
    why: "a class's or a global's static, which a caller can replace (only platform's captures, Effect's namespaces and tagged enums are fixed)",
    offends: (code, allowed) =>
      calls(code).some(({ receiver }) => /^[A-Z]/.test(receiver) && !trusted(receiver, allowed)),
  },
  {
    why: 'a computed call (`xs[name](`), whose method is looked up when called',
    offends: code => /[\w$)\]]\s*!?\s*\[[^\]]*\]\s*\(/.test(code),
  },
  {
    why: 'an optional call, of a value a caller may have handed',
    offends: code => /\?\.\(/.test(code),
  },
  {
    why: 'for…of, which runs the iterator its prototype holds',
    offends: code => /\bfor \((const|let|var) [^;]* of /.test(code),
  },
  {
    why: 'a spread into a list or a call, which runs the iterator its prototype holds',
    // `...name: T` declares a rest parameter: the engine gathers it, and no iterator runs.
    offends: code => /(?<!\{\s*)\.\.\.(?![\w$]+:)[A-Za-z_$([]/.test(code),
  },
  {
    why: 'array destructuring, which runs the iterator its prototype holds',
    offends: code => /\b(const|let|var) \[/.test(code),
  },
  {
    why: "a parameter's array destructuring, which runs the iterator its prototype holds",
    offends: code => /\(\[[^\]]*\][^)]*\)\s*=>/.test(code),
  },
  {
    why: 'a global namespace read when called',
    offends: code => /\b(Object|Reflect|Array|Number|Math|JSON|Symbol)\./.test(code),
  },
  {
    why: 'a global constructor read when called',
    offends: code => /\b(String|Number|Boolean|BigInt)\(/.test(code),
  },
  {
    why: 'a collection whose methods a step reads off its prototype when it calls them',
    offends: code => /\bnew (Set|Map|WeakMap|WeakSet)\b(?!\(\)\.)/.test(code),
    atLoad: true,
  },
  {
    why: "instanceof, which reads the class's Symbol.hasInstance (a brand is a private field or a mark)",
    offends: code => /\binstanceof\b/.test(code),
  },
  {
    why: '`in`, which reads the prototype chain a caller can add to (a private brand check `#x in` reads none)',
    offends: code => /(?<!\[\s*[\w$]+|#[\w$]+)\s+in\s+/.test(code),
  },
]

/**
 * `source` with every comment, and the text of every string and template
 * (not a template's `${…}`), turned to spaces; lines and columns kept.
 */
export const blanked = (source: string): string => {
  let out = ''
  // What encloses the reader: code, or a template's text, each `${` a code level of its own.
  const stack: Array<'code' | 'template'> = ['code']
  let braces: Array<number> = [0]
  for (let at = 0; at < source.length; at++) {
    const char = source[at]!
    const next = source[at + 1]
    const top = stack[stack.length - 1]
    if (top === 'template') {
      if (char === '\\') {
        out += next === '\n' ? ' \n' : '  '
        at++
      } else if (char === '`') {
        out += char
        stack.pop()
      } else if (char === '$' && next === '{') {
        out += '${'
        at++
        stack.push('code')
        braces.push(0)
      } else out += char === '\n' ? '\n' : ' '
      continue
    }
    if (char === '/' && next === '/') {
      while (at < source.length && source[at] !== '\n') {
        out += ' '
        at++
      }
      if (at < source.length) out += '\n'
      continue
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', at + 2)
      const stop = end === -1 ? source.length : end + 2
      for (; at < stop; at++) out += source[at] === '\n' ? '\n' : ' '
      at--
      continue
    }
    if (char === "'" || char === '"') {
      out += char
      for (at++; at < source.length && source[at] !== char && source[at] !== '\n'; at++) {
        if (source[at] === '\\') {
          out += ' '
          at++
        }
        out += ' '
      }
      if (at < source.length) out += source[at]
      continue
    }
    if (char === '`') {
      out += char
      stack.push('template')
      continue
    }
    if (char === '{') braces[braces.length - 1]!++
    if (char === '}') {
      if (braces[braces.length - 1] === 0 && stack.length > 1) {
        out += char
        stack.pop()
        braces = braces.slice(0, -1)
        continue
      }
      braces[braces.length - 1]!--
    }
    out += char
  }
  return out
}

/** Whether a line's comment says it runs only at load, where a Schema is bound, or calls a frozen class's method or a held list's. */
const marked = (line: string): boolean =>
  /\/\/.*\b(at (load|definition)|frozen method|held list's method|reads the chain)\b/.test(line)

/** A module's own constant, outside every function, so read once at load: `const x = Object.freeze`. */
const loadTime = (code: string): boolean => /^(export )?const [^=]+= (?!.*=>)/.test(code)

/** Each line of `source` that calls what a step must not, with why. */
export const offences = (source: string, allowed: Allowed = NOTHING): ReadonlyArray<string> => {
  const lines = source.split('\n')
  const code = blanked(source).split('\n')
  return lines.flatMap((line, at) => {
    const text = code[at]!
    if (text.trim() === '' || marked(line) || (at > 0 && marked(lines[at - 1]!))) return []
    const atLoad = loadTime(text)
    return forbidden.flatMap(({ offends, why, atLoad: always }) =>
      (always === true || !atLoad) && offends(text, allowed)
        ? [`${at + 1}: ${line.trim()}  (${why})`]
        : [],
    )
  })
}

/** A module's value imports: each source, with the names it binds (a namespace import as its one name). */
export const importsOf = (
  source: string,
): ReadonlyArray<{ readonly from: string; readonly names: ReadonlyArray<string> }> => {
  const code = blankedImports(source)
  // `import './x.js'` and `import('./x.js')` run the module too, binding no name.
  const bare = Array.from(
    code.matchAll(/^import\s+(['"])([^'"]+)\1|\bimport\(\s*(['"])([^'"]+)\3\s*\)/gm),
    ([, , plain, , dynamic]) => ({ from: (plain ?? dynamic)!, names: [] }),
  )
  return [...importsFrom(code), ...bare]
}

const importsFrom = (
  code: string,
): ReadonlyArray<{ readonly from: string; readonly names: ReadonlyArray<string> }> =>
  Array.from(
    code.matchAll(/^(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s+(['"])([^'"]+)\4/gm),
  ).flatMap(([, , type, clause, , from]) => {
    if (type !== undefined) return []
    const namespace = /\*\s+as\s+([\w$]+)/.exec(clause!)
    const braced = /\{([^}]*)\}/.exec(clause!)
    const named = (braced?.[1] ?? '')
      .split(',')
      .map(each => each.trim())
      .filter(each => each !== '' && !each.startsWith('type '))
      .map(each => each.split(/\s+as\s+/).pop()!)
    const bare = /^([\w$]+)\s*(,|$)/.exec(clause!.trim())
    const names = [...named, ...(namespace ? [namespace[1]!] : []), ...(bare ? [bare[1]!] : [])]
    // `export * from` and `export { … } from` re-export: a value import of the module either way.
    const value = names.length > 0 || /^\*/.test(clause!.trim()) || braced === null
    return value ? [{ from: from!, names }] : []
  })

/**
 * Every `src` module `entries` import for their values, transitively, but
 * past an exception; `read` gives a module's source by its path under `src`.
 */
export const closureOf = (
  entries: ReadonlyArray<string>,
  exceptions: ReadonlyArray<string>,
  read: (file: string) => string,
): ReadonlyArray<string> => {
  const found = new Set<string>()
  const visit = (file: string): void => {
    if (found.has(file) || exceptions.includes(file)) return
    found.add(file)
    for (const { from } of importsOf(read(file)))
      if (from.startsWith('.'))
        visit(posix.normalize(posix.join(posix.dirname(file), from)).replace(/\.js$/, '.ts'))
  }
  for (const entry of entries) visit(entry)
  return [...found].sort()
}

/**
 * What each module of `guarded` may call (`Allowed`): the receivers it
 * imports from Effect or `platform.ts` or as a namespace, the tagged enums,
 * and the platform records declared anywhere in `guarded`.
 */
export const allowance = (
  guarded: ReadonlyArray<string>,
  read: (file: string) => string,
): ((file: string) => Allowed) => {
  const declared = (pattern: RegExp): ReadonlyArray<string> =>
    guarded.flatMap(file => Array.from(read(file).matchAll(pattern), match => match[1]!))
  const pure = String.raw`(?:\/\*\s*@__PURE__\s*\*\/\s*)?`
  const taggedEnums = declared(
    new RegExp(String.raw`const ([\w$]+)\s*=\s*${pure}Data\.taggedEnum`, 'g'),
  )
  const records = new Set([
    ...declared(
      new RegExp(
        String.raw`([\w$]+)\s*(?::[^=\n]+)?=\s*${pure}(?:seen|table|marks|facts)\s*(?:<[\s\S]*?>)?\(\)`,
        'g',
      ),
    ),
    ...declared(/([\w$]+)\??\s*:\s*(?:Seen|Marks|Facts|Table)\b/g),
  ])
  return file => ({
    receivers: new Set([
      ...taggedEnums,
      ...importsOf(read(file)).flatMap(({ from, names }) =>
        from === 'effect' || /(^|\/)platform\.js$/.test(from) ? names : [],
      ),
      ...Array.from(read(file).matchAll(/import \* as ([\w$]+)/g), match => match[1]!),
    ]),
    records,
  })
}

/** `source` with comments blanked, strings kept: an import's source is a string. */
const blankedImports = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
    .replace(/\/\/.*$/gm, '')
