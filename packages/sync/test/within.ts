/** `promise`, or a failure that says so: a wait that never ends says nothing of why. */
export const within = <A>(promise: Promise<A>): Promise<A> => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('still waiting after 2 seconds')), 2000)
    }),
  ]).finally(() => clearTimeout(timer))
}
