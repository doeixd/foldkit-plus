/**
 * A PGlite for a file's tests, ready before the first of them, under a limit of
 * its own. Call it at the top level of the file or of a `describe`.
 */
export declare const startPglite: <
  Options,
  Client extends { readonly waitReady: Promise<unknown> },
>(
  PGlite: new (options?: Options) => Client,
  options?: Options,
) => Client

/**
 * For a file that starts one Postgres per case, inside its tests and hooks:
 * the starter, taken at the top of the file before any of them is declared,
 * which gives every test and hook declared after it a limit that covers a start.
 */
export declare const pgliteOnDemand: <Options, Client>(
  PGlite: new (options?: Options) => Client,
) => (options?: Options) => Client
