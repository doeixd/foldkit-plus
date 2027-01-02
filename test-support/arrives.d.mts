/** `promise`, or a failure naming what did not arrive within `within` ms. */
export declare const arrives: <A>(what: string, promise: Promise<A>, within?: number) => Promise<A>
