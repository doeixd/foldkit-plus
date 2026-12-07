/**
 * The plain JavaScript a lowering writes, as data, and its printer. A lowered
 * step is built as a tree of these and printed once, at the end: every name
 * in it is one the lowering made, and every value of a definition (a
 * literal, a field name, a tag) is printed by `literal` or `JSON.stringify`,
 * never pasted into the text.
 */
import { Match } from 'effect'
import { literal } from './loadableWrite.js'

/** An expression of the printed module. */
export type Js =
  | { readonly _tag: 'Value'; readonly value: unknown }
  | { readonly _tag: 'Name'; readonly name: string }
  | { readonly _tag: 'Member'; readonly of: Js; readonly key: string }
  | { readonly _tag: 'Index'; readonly of: Js; readonly key: Js }
  | { readonly _tag: 'Invoke'; readonly fn: Js; readonly args: ReadonlyArray<Js> }
  | {
      readonly _tag: 'Binary'
      readonly op: '===' | '!==' | '&&' | '||' | '<' | '<=' | '>' | '>=' | 'in'
      readonly left: Js
      readonly right: Js
    }
  | { readonly _tag: 'Not'; readonly of: Js }
  | { readonly _tag: 'TypeOf'; readonly of: Js }
  | { readonly _tag: 'Choose'; readonly test: Js; readonly then: Js; readonly otherwise: Js }
  | { readonly _tag: 'Assign'; readonly name: string; readonly value: Js }
  | { readonly _tag: 'Sequence'; readonly items: ReadonlyArray<Js> }
  | {
      readonly _tag: 'Arrow'
      readonly params: ReadonlyArray<string>
      readonly body: ReadonlyArray<Statement>
    }
  | { readonly _tag: 'Record'; readonly entries: ReadonlyArray<readonly [string, Js]> }
  | { readonly _tag: 'List'; readonly items: ReadonlyArray<Js> }
  | { readonly _tag: 'Pattern'; readonly source: string; readonly flags: string }

/** A statement of the printed module. */
export type Statement =
  | { readonly _tag: 'Const'; readonly name: string; readonly value: Js }
  | { readonly _tag: 'Let'; readonly names: ReadonlyArray<string> }
  | { readonly _tag: 'Return'; readonly value: Js }
  | { readonly _tag: 'Do'; readonly value: Js }
  | {
      readonly _tag: 'When'
      readonly test: Js
      readonly then: ReadonlyArray<Statement>
    }
  | {
      readonly _tag: 'Try'
      readonly body: ReadonlyArray<Statement>
      readonly error: string
      readonly handler: ReadonlyArray<Statement>
    }

/** A module: the names it imports from the runtime, its constants, and its default export. */
export interface Module {
  readonly runtime: string
  readonly imports: ReadonlyArray<string>
  readonly structured?: { readonly runtime: string; readonly imports: ReadonlyArray<string> }
  readonly constants: ReadonlyArray<readonly [string, Js]>
  readonly exported: Js
}

export const value = (v: unknown): Js => ({ _tag: 'Value', value: v })
export const name = (n: string): Js => ({ _tag: 'Name', name: n })
export const member = (of: Js, key: string): Js => ({ _tag: 'Member', of, key })
export const index = (of: Js, key: Js): Js => ({ _tag: 'Index', of, key })
export const invoke = (fn: Js, args: ReadonlyArray<Js>): Js => ({ _tag: 'Invoke', fn, args })
export const binary = (
  op: Extract<Js, { readonly _tag: 'Binary' }>['op'],
  left: Js,
  right: Js,
): Js => ({ _tag: 'Binary', op, left, right })
export const not = (of: Js): Js => ({ _tag: 'Not', of })
export const typeOf = (of: Js): Js => ({ _tag: 'TypeOf', of })
export const choose = (test: Js, then: Js, otherwise: Js): Js => ({
  _tag: 'Choose',
  test,
  then,
  otherwise,
})
export const assign = (n: string, v: Js): Js => ({ _tag: 'Assign', name: n, value: v })
export const sequence = (items: ReadonlyArray<Js>): Js => ({ _tag: 'Sequence', items })
export const arrow = (params: ReadonlyArray<string>, body: ReadonlyArray<Statement>): Js => ({
  _tag: 'Arrow',
  params,
  body,
})
export const record = (entries: ReadonlyArray<readonly [string, Js]>): Js => ({
  _tag: 'Record',
  entries,
})
export const list = (items: ReadonlyArray<Js>): Js => ({ _tag: 'List', items })
export const pattern = (source: string, flags: string): Js => ({ _tag: 'Pattern', source, flags })

export const constant = (n: string, v: Js): Statement => ({ _tag: 'Const', name: n, value: v })
export const lets = (names: ReadonlyArray<string>): Statement => ({ _tag: 'Let', names })
export const returns = (v: Js): Statement => ({ _tag: 'Return', value: v })
export const run = (v: Js): Statement => ({ _tag: 'Do', value: v })
export const when = (test: Js, then: ReadonlyArray<Statement>): Statement => ({
  _tag: 'When',
  test,
  then,
})
export const attempt = (
  body: ReadonlyArray<Statement>,
  error: string,
  handler: ReadonlyArray<Statement>,
): Statement => ({ _tag: 'Try', body, error, handler })

/** A key as a property of an object literal: quoted, and `__proto__` computed so it is a field. */
const keyOf = (key: string): string => (key === '__proto__' ? '["__proto__"]' : JSON.stringify(key))

const print = (js: Js): string =>
  Match.valueTags(js, {
    Value: ({ value: v }) => literal(v),
    Name: ({ name: n }) => n,
    Member: ({ of, key }) => `${print(of)}[${JSON.stringify(key)}]`,
    Index: ({ of, key }) => `${print(of)}[${print(key)}]`,
    Invoke: ({ fn, args }) => `${print(fn)}(${args.map(print).join(',')})`,
    Binary: ({ op, left, right }) => `(${print(left)}${op === 'in' ? ' in ' : op}${print(right)})`,
    Not: ({ of }) => `!${print(of)}`,
    TypeOf: ({ of }) => `typeof ${print(of)}`,
    Choose: ({ test, then, otherwise }) => `(${print(test)}?${print(then)}:${print(otherwise)})`,
    Assign: ({ name: n, value: v }) => `(${n}=${print(v)})`,
    Sequence: ({ items }) => `(${items.map(print).join(',')})`,
    Arrow: ({ params, body }) => `((${params.join(',')})=>{${body.map(printStatement).join('')}})`,
    Record: ({ entries }) =>
      `{${entries.map(([key, entry]) => `${keyOf(key)}:${print(entry)}`).join(',')}}`,
    List: ({ items }) => `[${items.map(print).join(',')}]`,
    Pattern: ({ source, flags }) =>
      `new RegExp(${JSON.stringify(source)},${JSON.stringify(flags)})`,
  })

const printStatement = (statement: Statement): string =>
  Match.valueTags(statement, {
    Const: ({ name: n, value: v }) => `const ${n}=${print(v)};`,
    Let: ({ names }) => (names.length === 0 ? '' : `let ${names.join(',')};`),
    Return: ({ value: v }) => `return ${print(v)};`,
    Do: ({ value: v }) => `${print(v)};`,
    When: ({ test, then }) => `if(${print(test)}){${then.map(printStatement).join('')}}`,
    Try: ({ body, error, handler }) =>
      `try{${body.map(printStatement).join('')}}catch(${error}){${handler.map(printStatement).join('')}}`,
  })

/** The module's source text: an ES module importing only the runtime names it calls. */
export const printModule = (module: Module): string =>
  [
    ...(module.imports.length === 0
      ? []
      : [
          `import {${[...module.imports].sort().join(',')}} from ${JSON.stringify(module.runtime)}`,
        ]),
    ...(module.structured === undefined || module.structured.imports.length === 0
      ? []
      : [
          `import {${[...module.structured.imports]
            .sort()
            .map(name => `${name} as ks_${name}`)
            .join(',')}} from ${JSON.stringify(module.structured.runtime)}`,
        ]),
    ...module.constants.map(([n, v]) => `const ${n}=${print(v)}`),
    `export default ${print(module.exported)}`,
    '',
  ].join('\n')

// Executing the lowered module directly in-process -----------------------------

interface Frame {
  readonly values: Record<string, unknown>
  readonly parent: Frame | undefined
}

const NO_RETURN: unique symbol = Symbol('no-return')
type ReturnSignal = { readonly value: unknown } | typeof NO_RETURN

const childFrame = (parent: Frame | undefined): Frame => ({
  values: Object.create(null) as Record<string, unknown>,
  parent,
})

const readVar = (frame: Frame | undefined, id: string): unknown => {
  for (let current = frame; current !== undefined; current = current.parent) {
    if (Object.hasOwn(current.values, id)) return current.values[id]
  }
  throw new ReferenceError(`[metakit] executeModule: unbound identifier "${id}"`)
}

const writeVar = (frame: Frame | undefined, id: string, val: unknown): unknown => {
  for (let current = frame; current !== undefined; current = current.parent) {
    if (Object.hasOwn(current.values, id)) {
      current.values[id] = val
      return val
    }
  }
  throw new ReferenceError(`[metakit] executeModule: unbound assignment target "${id}"`)
}

const setOwn = (target: Record<string, unknown>, key: string, val: unknown): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value: val,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  } else {
    target[key] = val
  }
}

const evalJs = (js: Js, frame: Frame): unknown =>
  Match.valueTags(js, {
    Value: ({ value: v }) => v,
    Name: ({ name: id }) => readVar(frame, id),
    Member: ({ of, key }) => (evalJs(of, frame) as Record<string, unknown>)[key],
    Index: ({ of, key }) =>
      (evalJs(of, frame) as Record<string, unknown>)[evalJs(key, frame) as string],
    Invoke: ({ fn, args }) =>
      Match.value(fn).pipe(
        Match.tags({
          Member: ({ of, key }) => {
            const receiver = evalJs(of, frame)
            const callee = (receiver as Record<string, unknown>)[key] as (
              ...a: Array<unknown>
            ) => unknown
            return callee.apply(
              receiver,
              args.map(arg => evalJs(arg, frame)),
            )
          },
          Index: ({ of, key }) => {
            const receiver = evalJs(of, frame)
            const resolvedKey = evalJs(key, frame) as string
            const callee = (receiver as Record<string, unknown>)[resolvedKey] as (
              ...a: Array<unknown>
            ) => unknown
            return callee.apply(
              receiver,
              args.map(arg => evalJs(arg, frame)),
            )
          },
        }),
        Match.orElse(() => {
          const callee = evalJs(fn, frame) as (...a: Array<unknown>) => unknown
          return callee(...args.map(arg => evalJs(arg, frame)))
        }),
      ),
    Binary: ({ op, left, right }) => {
      if (op === '&&') {
        const l = evalJs(left, frame)
        return l ? evalJs(right, frame) : l
      }
      if (op === '||') {
        const l = evalJs(left, frame)
        return l ? l : evalJs(right, frame)
      }
      const l = evalJs(left, frame)
      const r = evalJs(right, frame)
      switch (op) {
        case '===':
          return l === r
        case '!==':
          return l !== r
        case '<':
          return (l as number) < (r as number)
        case '<=':
          return (l as number) <= (r as number)
        case '>':
          return (l as number) > (r as number)
        case '>=':
          return (l as number) >= (r as number)
        case 'in':
          return (l as PropertyKey) in (r as object)
      }
    },
    Not: ({ of }) => !evalJs(of, frame),
    TypeOf: ({ of }) => typeof evalJs(of, frame),
    Choose: ({ test, then, otherwise }) =>
      evalJs(test, frame) ? evalJs(then, frame) : evalJs(otherwise, frame),
    Assign: ({ name: id, value: v }) => writeVar(frame, id, evalJs(v, frame)),
    Sequence: ({ items }) => {
      let last: unknown
      for (const item of items) last = evalJs(item, frame)
      return last
    },
    Arrow:
      ({ params, body }) =>
      (...args: Array<unknown>): unknown => {
        const inner = childFrame(frame)
        for (let i = 0; i < params.length; i++) inner.values[params[i]!] = args[i]
        const signal = execBlock(body, inner)
        return signal === NO_RETURN ? undefined : signal.value
      },
    Record: ({ entries }) => {
      const out: Record<string, unknown> = {}
      for (const [key, entry] of entries) setOwn(out, key, evalJs(entry, frame))
      return out
    },
    List: ({ items }) => items.map(item => evalJs(item, frame)),
    Pattern: ({ source, flags }) => new RegExp(source, flags),
  })

const execBlock = (statements: ReadonlyArray<Statement>, frame: Frame): ReturnSignal => {
  for (const statement of statements) {
    const signal = Match.valueTags(statement, {
      Const: ({ name: id, value: v }): ReturnSignal => {
        frame.values[id] = evalJs(v, frame)
        return NO_RETURN
      },
      Let: ({ names }): ReturnSignal => {
        for (const id of names) frame.values[id] = undefined
        return NO_RETURN
      },
      Return: ({ value: v }): ReturnSignal => ({ value: evalJs(v, frame) }),
      Do: ({ value: v }): ReturnSignal => {
        evalJs(v, frame)
        return NO_RETURN
      },
      When: ({ test, then }): ReturnSignal =>
        evalJs(test, frame) ? execBlock(then, frame) : NO_RETURN,
      Try: ({ body, error, handler }): ReturnSignal => {
        try {
          return execBlock(body, frame)
        } catch (caught) {
          const catchFrame = childFrame(frame)
          catchFrame.values[error] = caught
          return execBlock(handler, catchFrame)
        }
      },
    })
    if (signal !== NO_RETURN) return signal
  }
  return NO_RETURN
}

/**
 * Execute `module` directly in-process against `runtimeBindings` (`@doeixd/metakit/lowered`)
 * and `structuredBindings` (`@doeixd/metakit/lowered/structured`), evaluating the exact same
 * lowered AST that `printModule` emits as JavaScript source.
 */
export const executeModule = (
  module: Module,
  runtimeBindings: Readonly<Record<string, unknown>>,
  structuredBindings: Readonly<Record<string, unknown>>,
): unknown => {
  const root = childFrame(undefined)
  root.values['Object'] = Object
  root.values['Array'] = Array
  root.values['Number'] = Number
  for (const imp of module.imports) root.values[imp] = runtimeBindings[imp]
  if (module.structured !== undefined) {
    for (const imp of module.structured.imports) {
      root.values[`ks_${imp}`] = structuredBindings[imp]
    }
  }
  for (const [id, expr] of module.constants) root.values[id] = evalJs(expr, root)
  return evalJs(module.exported, root)
}
