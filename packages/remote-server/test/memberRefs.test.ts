/** The members a Source or a writer of your own names, and what is refused of a name no Entity has. */
import { Effect, Schema } from 'effect'
import { Entity, Relation } from 'foldkit-entity'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { RemoteServer, type EntityWriter } from '../src/index.js'

const base = {
  User: Entity.define('User', Schema.Struct({ id: Schema.String })),
  Task: Entity.define(
    'Task',
    Schema.Struct({ id: Schema.String, title: Schema.String, authorId: Schema.String }),
  ),
}
const { User, Task } = Entity.relate(base, {
  User: { tasks: Relation.many(base.Task) },
  Task: { author: Relation.one(base.User) },
})
const read = () => Effect.succeed([])
const { authorId } = Task.fields
const { author } = Task.relations

describe('a Source of your own', () => {
  it('names its members by the members themselves', () => {
    expect(RemoteServer.entity(Task, { read, sharedMembers: [[authorId, author]] })).toMatchObject({
      sharedMembers: [['authorId', 'author']],
    })
    const { through } = RemoteServer.entity(User, {
      read,
      through: [{ member: User.relations.tasks, from: [author, authorId] }],
    })
    expect(through).toEqual(
      new Map([
        [
          'tasks',
          [
            { entity: 'Task', key: 'author' },
            { entity: 'Task', key: 'authorId' },
          ],
        ],
      ]),
    )
  })

  it('refuses a misspelt member where it is written, and where it is not compiled', () => {
    expect(() =>
      // @ts-expect-error Task has no `autohr`
      RemoteServer.entity(Task, { read, sharedMembers: [[authorId, Task.relations.autohr]] }),
    ).toThrow("Task's sharedMembers names a member that does not exist")
    expect(() =>
      RemoteServer.entity(User, {
        read,
        // @ts-expect-error Task has no `autohr`
        through: [{ member: User.relations.tasks, from: [Task.relations.autohr] }],
      }),
    ).toThrow("User's through says tasks is answered from a member that does not exist")
    expect(() =>
      // @ts-expect-error User has no `taks`
      RemoteServer.entity(User, { read, through: [{ member: User.relations.taks, from: [] }] }),
    ).toThrow("User's through names a member that does not exist")
    // @ts-expect-error a name is no member
    expect(() => RemoteServer.entity(Task, { read, sharedMembers: [['authorId']] })).toThrow()
  })

  it('refuses to say twice what one member is answered from', () => {
    const { tasks } = User.relations
    expect(() =>
      RemoteServer.entity(User, {
        read,
        through: [
          { member: tasks, from: [author] },
          { member: tasks, from: [] },
        ],
      }),
    ).toThrow("User's through names tasks twice: give all it is answered from in one entry")
  })

  it('refuses a member of another Entity as its own', () => {
    expect(() => RemoteServer.entity(User, { read, sharedMembers: [[author]] })).toThrow(
      "User's sharedMembers names Task's author, not a member of User",
    )
    expect(() =>
      RemoteServer.entity(User, { read, through: [{ member: author, from: [] }] }),
    ).toThrow("User's through names Task's author, not a member of User")
  })

  it('refuses a member the descriptor it serves does not declare', () => {
    expect(() =>
      RemoteServer.entity({ name: 'Task', fields: { id: 1 } }, { read, sharedMembers: [[author]] }),
    ).toThrow("Task's sharedMembers names author, which Task does not declare")
  })
})

describe('a writer of your own', () => {
  it('says them of each Entity by the members themselves', () => {
    const shared = RemoteServer.sharedMembers([[authorId, author], [User.fields.id], []])
    expect(shared('Task')).toEqual([['authorId', 'author']])
    expect(shared('User')).toEqual([['id']])
    expect(shared('Tag')).toEqual([])
    expectTypeOf(shared).toEqualTypeOf<NonNullable<EntityWriter<unknown>['sharedMembers']>>()
    expect(() => RemoteServer.sharedMembers([[authorId, User.fields.id]])).toThrow(
      "Task's sharedMembers names User's id, not a member of Task",
    )
    // @ts-expect-error Task has no `autohrId`
    expect(() => RemoteServer.sharedMembers([[authorId, Task.fields.autohrId]])).toThrow(
      "Task's sharedMembers names a member that does not exist",
    )
  })
})
