# Plan: Category-style object-relation pickers

## Goal

Let the popup set object-relations (relations whose format is `objects`) on the object
being created, by picking existing linked objects or creating new ones inline. This
supports the user's "Category" type (added as a relation to other types) and any future
type added as a relation.

## Background / confirmed API facts

- Object-relation values are set in the create payload as
  `{ "key": "<relation key>", "objects": ["id1", "id2"] }` (from the 2025-11-08 OpenAPI
  spec).
- Objects are listed via `POST /v1/search` with a `types` filter (`{ types: ["<type
  key>"], query: "", limit }`), filtered client-side to the current `space_id`.
- Creating a linked object needs only `{ type_key, name }` via
  `POST /v1/spaces/{spaceId}/objects`.
- The `Property` schema does NOT expose an object-relation's target type. When a Type is
  added as a relation in Anytype, the relation takes the type's name, so the target type
  is resolved by matching the relation name to a type name in the same space.
- The generic "extra properties" renderer already skips `objects`-format properties, so
  object-relations will not double-render.

## Decisions (confirmed with user)

- Cardinality: multiple linked objects per relation, plus optional inline creation.
- Scope: any object-relation whose name matches a type in the same space gets a picker
  (generalizes beyond Category). Object-relations with no matching type stay hidden.

## Design

### Detection (pure, in lib.js)
- `findObjectRelations(type)`: properties with `format === "objects"` and `key` not in
  `SKIPPED_PROPERTY_KEYS`.
- `matchLinkedType(relation, types)`: returns the type whose `name` or `plural_name`
  matches `relation.name` (case-insensitive), else null.
- `buildObjectsEntry(key, ids)`: returns `{ key, objects: ids }` or null when `ids` is
  empty.
- `mergeObjectLinks(existingIds, createdIds)`: returns a de-duplicated array preserving
  order (existing first, then newly created).

### Popup UI
- After the tag field, render a "linked objects" section. For each object-relation on the
  selected type that resolves to a linked type:
  - A label with the relation name.
  - Checkboxes for existing objects of the linked type (multiple).
  - A single "New <type name>" text input to create and link a new object on submit.
- Candidates are fetched on demand when the field renders (fresh, reflects objects created
  since the last sync). Show a short "Loading..." state, then the checkboxes. If the
  search returns none, show only the "New ..." input with a brief hint.
- Re-render the section when the space or type changes.

### Messaging / background
- Add `SEARCH_OBJECTS` message: `{ spaceId, typeKey, limit }` -> background runs the search
  and returns objects (id, name) in that space.
- Extend the create flow so one submit is one user action:
  - Popup sends, per linkable relation, `{ propertyKey, linkedTypeKey, existingIds,
    newName }`.
  - Background, in the `CREATE_OBJECT` handler: for each relation with a non-empty
    `newName`, create the linked object (`{ type_key: linkedTypeKey, name: newName }`),
    collect its id, `mergeObjectLinks` with `existingIds`, and add a `buildObjectsEntry`
    to the payload properties. Then create the main object.
  - If any linked-object creation fails, abort and surface the error (no main object is
    created).

### Payload assembly
- `buildObjectPayload` already forwards `properties`; the object-relation entries are just
  additional `properties` items, so no change there.

## Tests
- `findObjectRelations`: includes `objects` non-system relations, excludes system keys and
  non-object formats.
- `matchLinkedType`: name match, plural_name match, case-insensitive, no match -> null.
- `buildObjectsEntry`: ids present vs empty.
- `mergeObjectLinks`: de-dup and order.
- Existing suites remain green.

## UI text (for approval before finalizing)
- Loading state: "Loading..." (or a relation-specific "Loading <name>...").
- Empty candidates hint: "No <type name> objects yet. Type a name to create one."
- New-object input placeholder: "New <type name>".

## Docs
- README: add a short "Linked objects (categories)" subsection under how it works,
  describing pick-or-create and the name-matching convention.

## Out of scope (future ideas)
- Creating a separate object of another type (for example, a task) that links back to the
  object just created, in the same interaction. This is a different, larger cross-object
  workflow and is not part of this task.
- Configurable relation-to-type mapping (beyond name matching).
- Caching linked-object candidates in synced metadata.

## Verification
- `node --check`, `node --test` green; review-agent pass.
- User reloads the extension, creates an object with an existing category and with a newly
  typed category, and confirms both link correctly in Anytype.
