// Pure, side-effect-free helpers shared by the background service worker and the
// popup/options UI. Everything here is free of DOM, chrome, and network access so it
// can be unit tested with the Node built-in test runner.

export const ANYTYPE_VERSION = "2025-11-08";
export const DEFAULT_BASE_URL = "http://127.0.0.1:31009";
export const PAGE_LIMIT = 100;
export const MAX_EXTRA_PROPERTIES = 4;
// Upper bound on rows scanned across all spaces while searching for object-relation
// candidates, so a large vault cannot make the picker page forever.
export const OBJECT_SEARCH_SCAN_LIMIT = 1000;
// Relation and file formats are not editable through this simple form. The API reports
// these formats in their plural form ("objects", "files").
export const SKIPPED_FORMATS = new Set(["objects", "files"]);
// Read-only, system-managed relations that should never be presented as editable fields,
// even when their format would otherwise be shown (for example the date formats).
export const SKIPPED_PROPERTY_KEYS = new Set([
  "created_date",
  "last_modified_date",
  "last_opened_date",
  "added_date",
  "creator",
  "last_modified_by",
  "backlinks",
  "links",
  // The bookmark URL is filled into the `source` property automatically, so it should
  // not also appear as a manual field.
  "source"
]);

// ---------- property identification ----------

export function findTagProperty(type) {
  const selectLike = (type.properties || []).filter(
    (p) => p.format === "select" || p.format === "multi_select"
  );
  if (selectLike.length === 0) return null;

  const byName = selectLike.find((p) => (p.name || "").toLowerCase().includes("tag"));
  return byName || selectLike[0];
}

export function findExtraProperties(type, tagProperty) {
  return (type.properties || [])
    .filter((p) => p.id !== (tagProperty && tagProperty.id))
    .filter((p) => !SKIPPED_FORMATS.has(p.format))
    .filter((p) => !SKIPPED_PROPERTY_KEYS.has(p.key))
    .slice(0, MAX_EXTRA_PROPERTIES);
}

// ---------- object-relation (category-style) identification ----------

// Relations that link to other objects (format "objects"), excluding the read-only
// system relations. These are candidates for the pick-or-create picker.
export function findObjectRelations(type) {
  return (type.properties || []).filter(
    (p) => p.format === "objects" && !SKIPPED_PROPERTY_KEYS.has(p.key)
  );
}

// The API does not expose a relation's target type, but a type added as a relation is
// given the type's own key (for example the "category" relation and the Category type
// both use the key "category"). Resolve the linked type by key, falling back to a
// case-insensitive name or plural-name match. Returns the matching type or null.
export function matchLinkedType(relation, types) {
  const key = relation.key;
  const name = (relation.name || "").trim().toLowerCase();
  return (
    (types || []).find((t) => {
      if (key && t.key === key) return true;
      if (!name) return false;
      const singular = (t.name || "").trim().toLowerCase();
      const plural = (t.plural_name || "").trim().toLowerCase();
      return name === singular || name === plural;
    }) || null
  );
}

// ---------- payload assembly ----------

export function buildBody({ includeUrl, title, url }) {
  if (!includeUrl || !url) return "";
  return `[${title}](${url})`;
}

// Decides where the captured page URL goes. Bookmark objects store the URL in their
// dedicated `source` property (which drives the bookmark preview), returned as a property
// entry to add to the create payload; every other type gets a markdown link in the body.
export function buildCapture({ typeKey, title, url, includeUrl }) {
  if (!includeUrl || !url) return { body: "", sourceEntry: null };
  if (typeKey === "bookmark") {
    return { body: "", sourceEntry: { key: "source", url } };
  }
  return { body: buildBody({ includeUrl, title, url }), sourceEntry: null };
}

export function buildTagEntry({ key, format }, checkedValues) {
  if (!checkedValues || checkedValues.length === 0) return null;
  if (format === "select") {
    return { key, select: checkedValues[0] };
  }
  return { key, multi_select: checkedValues };
}

export function buildExtraEntry({ key, format }, rawValue) {
  if (format === "checkbox") {
    return { key, checkbox: Boolean(rawValue) };
  }
  if (format === "date") {
    if (!rawValue) return null;
    return { key, date: new Date(rawValue).toISOString() };
  }
  if (format === "url") {
    if (!rawValue) return null;
    return { key, url: rawValue };
  }
  if (format === "select") {
    if (!rawValue) return null;
    return { key, select: rawValue };
  }
  if (format === "multi_select") {
    if (!rawValue || rawValue.length === 0) return null;
    return { key, multi_select: rawValue };
  }
  // text and unrecognized formats fall back to a text control
  if (!rawValue) return null;
  return { key, text: rawValue };
}

export function buildObjectsEntry(key, ids) {
  if (!ids || ids.length === 0) return null;
  return { key, objects: ids };
}

// Trims a list of typed-in names and drops the blank ones, so only real new objects are
// created.
export function normalizeNewNames(newNames) {
  return (newNames || []).map((n) => (n || "").trim()).filter(Boolean);
}

// Combines already-linked object ids with newly created ones, removing duplicates and
// preserving order (existing first).
export function mergeObjectLinks(existingIds, createdIds) {
  const seen = new Set();
  const result = [];
  for (const id of [...(existingIds || []), ...(createdIds || [])]) {
    if (id && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function buildObjectPayload({ name, typeKey, body, properties }) {
  const payload = { name, type_key: typeKey };
  if (body) payload.body = body;
  if (properties && properties.length > 0) payload.properties = properties;
  return payload;
}

// ---------- response handling ----------

// Pulls a human-readable message out of an Anytype error response body, which looks like
// { object: "error", status, code, message }. Older or proxied errors may nest the
// message under `error.message`. Returns null when nothing usable is present.
export function extractErrorDetail(body) {
  if (!body) return null;
  if (body.message) return body.message;
  if (body.error && body.error.message) return body.error.message;
  return null;
}

// Maps an HTTP status to an Anytype API error descriptor, or null when the response is
// OK. `detail` is an optional message parsed from the error response body; it is used for
// the bad_request, forbidden, and unknown cases.
export function classifyStatus(status, detail) {
  if (status === 401) {
    return {
      kind: "auth",
      message: "API key is invalid or missing. Set it in the extension's Options page."
    };
  }
  if (status === 429) {
    return {
      kind: "rate_limit",
      message: "Anytype API rate limit hit, try again in a moment."
    };
  }
  if (status === 400) {
    return {
      kind: "bad_request",
      message: detail || "The request was rejected as invalid."
    };
  }
  if (status === 403) {
    return {
      kind: "forbidden",
      message: detail || "Anytype refused the request."
    };
  }
  if (status >= 500) {
    return { kind: "server", message: "Anytype's local API returned a server error." };
  }
  if (status >= 200 && status < 300) {
    return null;
  }
  return {
    kind: "unknown",
    message: detail || `Unexpected response (${status}) from Anytype.`
  };
}

export function extractPageItems(page, resultKey = "data") {
  if (Array.isArray(page)) return page;
  if (!page) return [];
  return page[resultKey] || page.data || [];
}

// The create-object response nests the new object under `object`, though some responses
// return it at the top level. Returns the id, or null when neither is present.
export function createdObjectId(created) {
  if (created && created.object && created.object.id) return created.object.id;
  if (created && created.id) return created.id;
  return null;
}

// Reduces raw search results to the objects in a given space, projected to { id, name }.
export function summarizeObjects(items, spaceId) {
  return (items || [])
    .filter((o) => o.space_id === spaceId)
    .map((o) => ({ id: o.id, name: o.name }));
}

// Decides when the paginated object search can stop: the last page was short (results
// exhausted), enough in-space matches were collected, or the scan limit was reached.
export function shouldStopObjectSearch({ pageCount, inSpaceCount, scanned, limit }) {
  return (
    pageCount < PAGE_LIMIT ||
    inSpaceCount >= limit ||
    scanned >= OBJECT_SEARCH_SCAN_LIMIT
  );
}

export function parseOrigin(baseUrl) {
  try {
    const url = new URL(baseUrl);
    return `${url.protocol}//${url.host}/*`;
  } catch (_) {
    return null;
  }
}

// ---------- metadata summary ----------

export function summarizeMetadata(metadata) {
  const spaceCount = metadata.spaces.length;
  const typeCount = Object.values(metadata.typesBySpace).reduce(
    (sum, types) => sum + types.length,
    0
  );
  return { spaceCount, typeCount };
}
