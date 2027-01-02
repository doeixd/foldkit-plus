/**
 * `promise`, or a failure naming what did not arrive. A test that only waits
 * ends by Vitest's time limit, which says nothing: a mutation run reads that as
 * a hang, not as a kill. Give the test a longer limit than `within`.
 */
export const arrives = (what, promise, within = 10_000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${what} did not arrive within ${within} ms`)),
      within,
    )
    promise.then(resolve, reject).finally(() => clearTimeout(timer))
  })
