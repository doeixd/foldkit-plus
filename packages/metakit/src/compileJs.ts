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
