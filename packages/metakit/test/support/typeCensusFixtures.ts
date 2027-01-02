/**
 * The self-test's fixture for the type census: one in-memory package whose
 * entry exports one consumer per kind of signature the census is built to
 * catch, and a control for each thing it must leave alone. `Box` is a consumed
 * generic with no variance record and a default; `Rec` declares a record and
 * annotates its parameters; `BoxTop` and `InputOf` are the shapes the design
 * lets a published signature use.
 */
export const fixtureSrc = '/fixture/src/'

export const fixtureConsumed = ['Box'] as const

/** The consumer named by each case, as the census names it (`/#<export>`). */
export const fixtureFiles: Readonly<Record<string, string>> = {
  '/fixture/src/box.ts': `
    export declare const RecTypeId: unique symbol
    export interface Box<in out A, B = string> {
      readonly set: (a: A) => A
      readonly b: B
    }
    export interface Rec<in A, out B> {
      readonly [RecTypeId]: { readonly a: (a: A) => void; readonly b: () => B }
    }
    export interface BoxTop {
      readonly set: (a: never) => unknown
      readonly b: unknown
    }
    export type InputOf<X> = [X] extends [Box<infer A, unknown>] ? A : never
    export interface Options {
      readonly box: Box<number>
    }
    export interface Builder {
      send(box: Box<number>): void
    }
    export const toUpdate = (box: Box<number>, input: number): void => {}
    export const makeFn = <F>(f: F): F => f
  `,
  '/fixture/src/index.ts': `
    import { makeFn, type Box, type BoxTop, type Builder, type InputOf, type Options, type Rec } from './box.js'
    import * as stored from './box.js'

    export type { Builder }

    // each kind of signature the census must catch
    export const defaulted = (box: Box<number>): void => {}
    export const spelledAny = (box: Box<any, any>): void => {}
    export const extreme = (box: Box<never, unknown>): void => {}
    export const plainAny = (items: ReadonlyArray<any>): void => {}
    export type WideAlias = ReadonlyArray<any>
    export const constrained = <X extends Box<number>>(box: X): void => {}
    export const viaOptions = (options: Options): void => {}
    export const unannotatedTop = (rec: Rec<unknown, never>): void => {}

    // the three callable exports a declaration walk misses
    export const viaProperty = stored.toUpdate
    export const viaCall = makeFn((box: Box<number>): void => {})
    export const { viaDestructuring } = { viaDestructuring: (box: Box<number>): void => {} }

    // what the census must leave alone
    export const controlTop = <X extends BoxTop>(box: X, input: NoInfer<InputOf<X>>): void => {}
    export const controlAnnotated = (rec: Rec<never, unknown>): void => {}
    export const controlPlain = (n: number): void => {}
  `,
}
