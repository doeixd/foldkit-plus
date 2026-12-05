/**
 * The name of `member`, checked by identity against the record `members` of
 * the definition it should come from (a machine's transitions, a policy's
 * rules): a member of another definition, or a value no definition named,
 * throws at the call that passes it.
 */
export const memberName = (
  members: Readonly<Record<string, unknown>>,
  member: { readonly name: string },
  who: string,
  what: string,
): string => {
  if (!Object.hasOwn(members, member.name) || members[member.name] !== member) {
    throw new Error(
      `[metakit] ${who}: the ${what} named "${String(member.name)}" is not a member of this definition; take it from the one you pass`,
    )
  }
  return member.name
}
