import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_BASE_URL,
  MAX_EXTRA_PROPERTIES,
  buildBody,
  buildExtraEntry,
  buildObjectPayload,
  buildTagEntry,
  classifyStatus,
  extractPageItems,
  findExtraProperties,
  findTagProperty,
  parseOrigin,
  summarizeMetadata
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
      { id: "text", format: "text", name: "Notes" },
      { id: "obj", format: "object", name: "Linked" },
      { id: "file", format: "files", name: "Attachment" },
      { id: "url", format: "url", name: "Source" }
    ]
  };
  const extras = findExtraProperties(type, tag).map((p) => p.id);
  assert.deepEqual(extras, ["text", "url"]);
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
