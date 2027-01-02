/**
 * What TypeScript can see of a key Schema: its value is text, a number, a
 * boolean, or a fixed tuple or a struct of these, each part present. The
 * rest of admission (a number that admits NaN, text that admits a NUL) is a
 * fact of the Schema's checks, read when a key's functions are derived
 * (`@doeixd/metakit/key`).
 */

/** Why a key's type is refused, or `never` where TypeScript sees nothing wrong with it. */
export type KeyTypeRefusal<T> = [T] extends [never]
  ? 'a key part with no value'
  : unknown extends T
    ? // A type that says nothing (`Schema.Unknown`, a Schema typed `Schema.Top`): its checks decide.
      never
    : null extends T
      ? 'a key part that may be absent (null)'
      : undefined extends T
        ? 'a key part that may be absent (undefined)'
        : [T] extends [string | number | boolean]
          ? never
          : [T] extends [bigint]
            ? 'a bigint'
            : // A branded struct (`Id.make` of a struct): its fields are the key; the brand is a type only.
              [T] extends [{ readonly '~effect/Brand': unknown }]
              ? KeyTypeRefusal<Omit<T, '~effect/Brand'>>
              : [T] extends [ReadonlyArray<unknown>]
                ? number extends T['length']
                  ? 'a list of any length'
                  : { readonly [I in keyof T]: KeyTypeRefusal<T[I]> }[number]
                : [T] extends [{ readonly [field: string]: unknown }]
                  ? {
                      readonly [F in keyof T]-?: {} extends Pick<T, F>
                        ? 'a key part that may be absent (an optional field)'
                        : KeyTypeRefusal<T[F]>
                    }[keyof T]
                  : 'not text, a number, a boolean, a tuple or a struct (an Option, Redacted, a Date or a class)'

/**
 * `unknown` where `T` may be a key's type, and otherwise an object naming
 * why, which the Schema passed cannot be: the error lands on the argument.
 */
export type KeyTypeCheck<T> = [KeyTypeRefusal<T>] extends [never]
  ? unknown
  : { readonly '~not a key': KeyTypeRefusal<T> }
