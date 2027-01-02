/**
 * The JSON form of a Message, judged one variant at a time: only the variants a
 * document writes are kept or sent, so only they have to have one.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { NoJsonFormError, jsonForm } from 'foldkit-surface/json-form'

type Codec = Schema.Codec<unknown, unknown, never, never>

/** The `_tag` a union member is written with, where it has one. */
const tagOf = (ast: SchemaAST.AST): Option.Option<string> => {
  if (!SchemaAST.isObjects(ast)) return Option.none()
  const tag = ast.propertySignatures.find(({ name }) => name === '_tag')?.type
  return tag !== undefined && SchemaAST.isLiteral(tag) && typeof tag.literal === 'string'
    ? Option.some(tag.literal)
    : Option.none()
}

/**
 * `schema` with each variant in its JSON form. A variant with none is refused,
 * by its name, where `written` holds its tag (or nothing says which are
 * written); any other is never encoded, and stays as it is.
 */
export const writtenForm = (
  where: string,
  schema: Codec,
  written: Option.Option<ReadonlySet<string>>,
): Codec => {
  const ast = schema.ast
  if (!SchemaAST.isUnion(ast) || ast.encoding !== undefined || ast.checks !== undefined)
    return jsonForm(where, schema)
  const members = ast.types.map(member => Schema.make<Codec>(member))
  const forms = members.map(member => {
    const tag = tagOf(member.ast)
    const named = Option.match(tag, {
      onNone: () => where,
      onSome: name => `${where}, variant "${name}",`,
    })
    try {
      return jsonForm(named, member)
    } catch (error) {
      const unwritten =
        error instanceof NoJsonFormError &&
        Option.exists(written, tags => Option.exists(tag, name => !tags.has(name)))
      if (unwritten) return member
      throw error
    }
  })
  // All as they were: the Schema itself, so its bytes cannot differ.
  return forms.every((form, index) => form === members[index])
    ? schema
    : (Schema.Union(forms) as unknown as Codec)
}
