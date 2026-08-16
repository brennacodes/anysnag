import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_BASE_URL,
  MAX_EXTRA_PROPERTIES,
  buildBody,
  buildCapture,
  buildExtraEntry,
  buildObjectPayload,
  buildObjectsEntry,
  buildTagEntry,
  classifyStatus,
  createdObjectId,
  extractErrorDetail,
  extractPageItems,
  findExtraProperties,
  findObjectRelations,
  findTagProperty,
  matchLinkedType,
  mergeObjectLinks,
  normalizeNewNames,
  parseOrigin,
  shouldStopObjectSearch,
  summarizeMetadata,
  summarizeObjects
} from "../lib.js";

// ---------- findTagProperty ----------

test("findTagProperty prefers a select-like property whose name contains 'tag'", () => {
  const type = {
    properties: [
      { id: "a", format: "select", name: "Status" },
      { id: "b", format: "multi_select", name: "Tags" }
    ]
  };
  assert.equal(findTagProperty(type).id, "b");
});

test("findTagProperty falls back to the first select-like property", () => {
  const type = {
    properties: [
      { id: "a", format: "text", name: "Notes" },
      { id: "b", format: "select", name: "Status" },
      { id: "c", format: "multi_select", name: "Categories" }
    ]
  };
  assert.equal(findTagProperty(type).id, "b");
});

test("findTagProperty returns null when there is no select-like property", () => {
  const type = { properties: [{ id: "a", format: "text", name: "Notes" }] };
  assert.equal(findTagProperty(type), null);
});

test("findTagProperty tolerates a missing properties array", () => {
  assert.equal(findTagProperty({}), null);
});

// ---------- findExtraProperties ----------

test("findExtraProperties excludes the tag property and skipped formats", () => {
  const tag = { id: "tag", format: "multi_select", name: "Tags" };
  const type = {
    properties: [
      tag,
      { id: "text", key: "notes", format: "text", name: "Notes" },
      { id: "obj", key: "assignee", format: "objects", name: "Assignee" },
      { id: "file", key: "attachment", format: "files", name: "Attachment" },
      { id: "url", key: "url", format: "url", name: "Source" }
    ]
  };
  const extras = findExtraProperties(type, tag).map((p) => p.id);
  assert.deepEqual(extras, ["text", "url"]);
});

test("findExtraProperties excludes read-only system property keys", () => {
  const type = {
    properties: [
      { id: "created", key: "created_date", format: "date", name: "Creation date" },
      { id: "modified", key: "last_modified_date", format: "date", name: "Last modified" },
      { id: "due", key: "due_date", format: "date", name: "Due date" }
    ]
  };
  const extras = findExtraProperties(type, null).map((p) => p.id);
  assert.deepEqual(extras, ["due"]);
});

test("findExtraProperties excludes the bookmark source relation", () => {
  const type = {
    properties: [
      { id: "src", key: "source", format: "url", name: "Source" },
      { id: "note", key: "note", format: "text", name: "Note" }
    ]
  };
  const extras = findExtraProperties(type, null).map((p) => p.id);
  assert.deepEqual(extras, ["note"]);
});

test("findExtraProperties caps the result at MAX_EXTRA_PROPERTIES", () => {
  const properties = Array.from({ length: MAX_EXTRA_PROPERTIES + 3 }, (_, i) => ({
    id: `p${i}`,
    format: "text",
    name: `P${i}`
  }));
  const extras = findExtraProperties({ properties }, null);
  assert.equal(extras.length, MAX_EXTRA_PROPERTIES);
});

// ---------- findObjectRelations ----------

test("findObjectRelations returns object-format relations excluding system keys", () => {
  const type = {
    properties: [
      { id: "cat", key: "category", format: "objects", name: "Category" },
      { id: "assignee", key: "assignee", format: "objects", name: "Assignee" },
      { id: "backlinks", key: "backlinks", format: "objects", name: "Backlinks" },
      { id: "notes", key: "notes", format: "text", name: "Notes" }
    ]
  };
  const relations = findObjectRelations(type).map((p) => p.key);
  assert.deepEqual(relations, ["category", "assignee"]);
});

test("findObjectRelations tolerates a missing properties array", () => {
  assert.deepEqual(findObjectRelations({}), []);
});

// ---------- matchLinkedType ----------

test("matchLinkedType matches by key even when the type name is pluralized", () => {
  // Real Anytype shape: the relation is named "Category" but the type is "Categories";
  // both share the key "category".
  const types = [
    { id: "t1", key: "page", name: "Page" },
    { id: "t2", key: "category", name: "Categories", plural_name: "Categories" }
  ];
  assert.equal(matchLinkedType({ key: "category", name: "Category" }, types).id, "t2");
});

test("matchLinkedType falls back to a name or plural-name match", () => {
  const types = [{ id: "t1", key: "cat-xyz", name: "Category", plural_name: "Categories" }];
  assert.equal(matchLinkedType({ key: "unmatched", name: "Category" }, types).id, "t1");
  assert.equal(matchLinkedType({ key: "unmatched", name: "Categories" }, types).id, "t1");
});

test("matchLinkedType returns null when nothing matches", () => {
  const types = [{ id: "t1", key: "page", name: "Page" }];
  assert.equal(matchLinkedType({ key: "category", name: "Category" }, types), null);
  assert.equal(matchLinkedType({ key: "", name: "" }, types), null);
});

// ---------- buildObjectsEntry ----------

test("buildObjectsEntry builds an objects entry and skips empty id lists", () => {
  assert.deepEqual(buildObjectsEntry("category", ["a", "b"]), {
    key: "category",
    objects: ["a", "b"]
  });
  assert.equal(buildObjectsEntry("category", []), null);
  assert.equal(buildObjectsEntry("category", null), null);
});

// ---------- normalizeNewNames ----------

test("normalizeNewNames trims entries and drops blanks", () => {
  assert.deepEqual(normalizeNewNames(["  Work ", "", "  ", "Home"]), ["Work", "Home"]);
});

test("normalizeNewNames tolerates a missing list", () => {
  assert.deepEqual(normalizeNewNames(null), []);
  assert.deepEqual(normalizeNewNames(undefined), []);
});

// ---------- mergeObjectLinks ----------

test("mergeObjectLinks de-duplicates while preserving order", () => {
  assert.deepEqual(mergeObjectLinks(["a", "b"], ["b", "c"]), ["a", "b", "c"]);
  assert.deepEqual(mergeObjectLinks([], ["x"]), ["x"]);
  assert.deepEqual(mergeObjectLinks(["a"], []), ["a"]);
  assert.deepEqual(mergeObjectLinks(null, null), []);
});

// ---------- buildBody ----------

test("buildBody returns a markdown link when a URL is included", () => {
  assert.equal(
    buildBody({ includeUrl: true, title: "Example", url: "https://example.com" }),
    "[Example](https://example.com)"
  );
});

test("buildBody returns an empty string when the URL is not included", () => {
  assert.equal(buildBody({ includeUrl: false, title: "x", url: "https://x" }), "");
});

test("buildBody returns an empty string when there is no URL", () => {
  assert.equal(buildBody({ includeUrl: true, title: "x", url: undefined }), "");
});

// ---------- buildCapture ----------

test("buildCapture puts the URL in a source property entry for bookmark types", () => {
  assert.deepEqual(
    buildCapture({ typeKey: "bookmark", title: "Ex", url: "https://ex.com", includeUrl: true }),
    { body: "", sourceEntry: { key: "source", url: "https://ex.com" } }
  );
});

test("buildCapture puts a markdown link in the body for non-bookmark types", () => {
  assert.deepEqual(
    buildCapture({ typeKey: "page", title: "Ex", url: "https://ex.com", includeUrl: true }),
    { body: "[Ex](https://ex.com)", sourceEntry: null }
  );
});

test("buildCapture returns empty body and no source entry when the URL is excluded", () => {
  assert.deepEqual(
    buildCapture({ typeKey: "bookmark", title: "Ex", url: "https://ex.com", includeUrl: false }),
    { body: "", sourceEntry: null }
  );
  assert.deepEqual(
    buildCapture({ typeKey: "page", title: "Ex", url: undefined, includeUrl: true }),
    { body: "", sourceEntry: null }
  );
});

// ---------- buildTagEntry ----------

test("buildTagEntry returns null with no checked values", () => {
  assert.equal(buildTagEntry({ key: "tag", format: "multi_select" }, []), null);
});

test("buildTagEntry uses select with the first value", () => {
  assert.deepEqual(buildTagEntry({ key: "status", format: "select" }, ["a", "b"]), {
    key: "status",
    select: "a"
  });
});

test("buildTagEntry uses multi_select with all values", () => {
  assert.deepEqual(buildTagEntry({ key: "tag", format: "multi_select" }, ["a", "b"]), {
    key: "tag",
    multi_select: ["a", "b"]
  });
});

// ---------- buildExtraEntry ----------

test("buildExtraEntry maps a checkbox to a boolean", () => {
  assert.deepEqual(buildExtraEntry({ key: "done", format: "checkbox" }, true), {
    key: "done",
    checkbox: true
  });
  assert.deepEqual(buildExtraEntry({ key: "done", format: "checkbox" }, false), {
    key: "done",
    checkbox: false
  });
});

test("buildExtraEntry converts a date value to ISO and skips empty", () => {
  assert.deepEqual(buildExtraEntry({ key: "when", format: "date" }, "2026-08-15"), {
    key: "when",
    date: new Date("2026-08-15").toISOString()
  });
  assert.equal(buildExtraEntry({ key: "when", format: "date" }, ""), null);
});

test("buildExtraEntry handles url, select, and text with empty skipping", () => {
  assert.deepEqual(buildExtraEntry({ key: "src", format: "url" }, "https://x"), {
    key: "src",
    url: "https://x"
  });
  assert.equal(buildExtraEntry({ key: "src", format: "url" }, ""), null);
  assert.deepEqual(buildExtraEntry({ key: "pick", format: "select" }, "v"), {
    key: "pick",
    select: "v"
  });
  assert.equal(buildExtraEntry({ key: "pick", format: "select" }, ""), null);
  assert.deepEqual(buildExtraEntry({ key: "notes", format: "text" }, "hi"), {
    key: "notes",
    text: "hi"
  });
  assert.equal(buildExtraEntry({ key: "notes", format: "text" }, ""), null);
});

test("buildExtraEntry maps multi_select and skips empty selections", () => {
  assert.deepEqual(
    buildExtraEntry({ key: "cats", format: "multi_select" }, ["a", "b"]),
    { key: "cats", multi_select: ["a", "b"] }
  );
  assert.equal(buildExtraEntry({ key: "cats", format: "multi_select" }, []), null);
});

test("buildExtraEntry treats an unrecognized format as text", () => {
  assert.deepEqual(buildExtraEntry({ key: "num", format: "number" }, "42"), {
    key: "num",
    text: "42"
  });
});

// ---------- buildObjectPayload ----------

test("buildObjectPayload omits body and properties when empty", () => {
  assert.deepEqual(buildObjectPayload({ name: "n", typeKey: "t" }), {
    name: "n",
    type_key: "t"
  });
  assert.deepEqual(
    buildObjectPayload({ name: "n", typeKey: "t", body: "", properties: [] }),
    { name: "n", type_key: "t" }
  );
});

test("buildObjectPayload includes body and properties when present", () => {
  assert.deepEqual(
    buildObjectPayload({
      name: "n",
      typeKey: "t",
      body: "b",
      properties: [{ key: "k", text: "v" }]
    }),
    { name: "n", type_key: "t", body: "b", properties: [{ key: "k", text: "v" }] }
  );
});

test("buildObjectPayload carries a source property entry through properties", () => {
  assert.deepEqual(
    buildObjectPayload({
      name: "n",
      typeKey: "bookmark",
      properties: [{ key: "source", url: "https://ex.com" }]
    }),
    {
      name: "n",
      type_key: "bookmark",
      properties: [{ key: "source", url: "https://ex.com" }]
    }
  );
});

// ---------- classifyStatus ----------

test("classifyStatus returns null for 2xx", () => {
  assert.equal(classifyStatus(200), null);
  assert.equal(classifyStatus(204), null);
  assert.equal(classifyStatus(299), null);
});

test("classifyStatus maps known error statuses", () => {
  assert.equal(classifyStatus(401).kind, "auth");
  assert.equal(classifyStatus(429).kind, "rate_limit");
  assert.equal(classifyStatus(500).kind, "server");
  assert.equal(classifyStatus(503).kind, "server");
});

test("classifyStatus uses the provided detail for 400, with a fallback", () => {
  assert.deepEqual(classifyStatus(400, "Missing name"), {
    kind: "bad_request",
    message: "Missing name"
  });
  assert.equal(classifyStatus(400).message, "The request was rejected as invalid.");
});

test("classifyStatus maps 403 to forbidden and surfaces the API detail", () => {
  assert.deepEqual(classifyStatus(403, "request origin is not allowed"), {
    kind: "forbidden",
    message: "request origin is not allowed"
  });
  assert.equal(classifyStatus(403).kind, "forbidden");
  assert.equal(classifyStatus(403).message, "Anytype refused the request.");
});

test("classifyStatus surfaces detail for otherwise-unknown statuses", () => {
  assert.equal(classifyStatus(418, "I am a teapot").message, "I am a teapot");
});

// ---------- extractErrorDetail ----------

test("extractErrorDetail reads the top-level message", () => {
  assert.equal(
    extractErrorDetail({ object: "error", status: 403, code: "forbidden", message: "request origin is not allowed" }),
    "request origin is not allowed"
  );
});

test("extractErrorDetail falls back to a nested error.message", () => {
  assert.equal(extractErrorDetail({ error: { message: "boom" } }), "boom");
});

test("extractErrorDetail returns null when nothing usable is present", () => {
  assert.equal(extractErrorDetail(null), null);
  assert.equal(extractErrorDetail({}), null);
  assert.equal(extractErrorDetail({ code: "forbidden" }), null);
});

test("classifyStatus reports other non-OK statuses as unknown", () => {
  const result = classifyStatus(418);
  assert.equal(result.kind, "unknown");
  assert.match(result.message, /418/);
});

// ---------- extractPageItems ----------

test("extractPageItems returns an array response unchanged", () => {
  assert.deepEqual(extractPageItems([1, 2, 3]), [1, 2, 3]);
});

test("extractPageItems reads the default data key", () => {
  assert.deepEqual(extractPageItems({ data: [1] }), [1]);
});

test("extractPageItems reads a custom result key", () => {
  assert.deepEqual(extractPageItems({ items: [1] }, "items"), [1]);
});

test("extractPageItems returns an empty array when nothing matches", () => {
  assert.deepEqual(extractPageItems({}), []);
  assert.deepEqual(extractPageItems(null), []);
});

// ---------- createdObjectId ----------

test("createdObjectId reads the nested object id, then the top-level id", () => {
  assert.equal(createdObjectId({ object: { id: "a" } }), "a");
  assert.equal(createdObjectId({ id: "b" }), "b");
});

test("createdObjectId returns null when no id is present", () => {
  assert.equal(createdObjectId(null), null);
  assert.equal(createdObjectId({}), null);
  assert.equal(createdObjectId({ object: {} }), null);
});

// ---------- summarizeObjects ----------

test("summarizeObjects keeps only in-space objects, projected to id and name", () => {
  const items = [
    { id: "1", name: "Work", space_id: "s1" },
    { id: "2", name: "Other", space_id: "s2" },
    { id: "3", name: "Research", space_id: "s1" }
  ];
  assert.deepEqual(summarizeObjects(items, "s1"), [
    { id: "1", name: "Work" },
    { id: "3", name: "Research" }
  ]);
});

test("summarizeObjects tolerates a missing list", () => {
  assert.deepEqual(summarizeObjects(null, "s1"), []);
});

// ---------- shouldStopObjectSearch ----------

test("shouldStopObjectSearch stops on a short (final) page", () => {
  assert.equal(
    shouldStopObjectSearch({ pageCount: 40, inSpaceCount: 0, scanned: 40, limit: 100 }),
    true
  );
});

test("shouldStopObjectSearch stops once enough in-space matches are collected", () => {
  assert.equal(
    shouldStopObjectSearch({ pageCount: 100, inSpaceCount: 100, scanned: 100, limit: 100 }),
    true
  );
});

test("shouldStopObjectSearch stops at the scan limit", () => {
  assert.equal(
    shouldStopObjectSearch({ pageCount: 100, inSpaceCount: 3, scanned: 1000, limit: 100 }),
    true
  );
});

test("shouldStopObjectSearch continues on a full page with room left to scan", () => {
  assert.equal(
    shouldStopObjectSearch({ pageCount: 100, inSpaceCount: 5, scanned: 100, limit: 100 }),
    false
  );
});

// ---------- parseOrigin ----------

test("parseOrigin builds an origin pattern from a valid URL", () => {
  assert.equal(parseOrigin("http://127.0.0.1:31009"), "http://127.0.0.1:31009/*");
  assert.equal(parseOrigin(DEFAULT_BASE_URL), "http://127.0.0.1:31009/*");
});

test("parseOrigin strips any path from the base URL", () => {
  assert.equal(parseOrigin("http://localhost:31009/api/v1"), "http://localhost:31009/*");
});

test("parseOrigin returns null for an invalid URL", () => {
  assert.equal(parseOrigin("not a url"), null);
});

// ---------- summarizeMetadata ----------

test("summarizeMetadata counts spaces and types across spaces", () => {
  const metadata = {
    spaces: [{ id: "s1" }, { id: "s2" }],
    typesBySpace: {
      s1: [{ id: "t1" }, { id: "t2" }],
      s2: [{ id: "t3" }]
    }
  };
  assert.deepEqual(summarizeMetadata(metadata), { spaceCount: 2, typeCount: 3 });
});
