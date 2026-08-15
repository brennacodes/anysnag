// Pure, side-effect-free helpers shared by the background service worker and the
// popup/options UI. Everything here is free of DOM, chrome, and network access so it
// can be unit tested with the Node built-in test runner.

export const ANYTYPE_VERSION = "2025-11-08";
export const DEFAULT_BASE_URL = "http://127.0.0.1:31009";
export const PAGE_LIMIT = 100;
export const MAX_EXTRA_PROPERTIES = 4;
export const SKIPPED_FORMATS = new Set(["object", "files"]);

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
    .slice(0, MAX_EXTRA_PROPERTIES);
}

// ---------- payload assembly ----------

export function buildBody({ includeUrl, title, url }) {
  if (!includeUrl || !url) return "";
  return `[${title}](${url})`;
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

export function buildObjectPayload({ name, typeKey, body, properties }) {
  const payload = { name, type_key: typeKey };
  if (body) payload.body = body;
  if (properties && properties.length > 0) payload.properties = properties;
  return payload;
}

// ---------- response handling ----------

// Maps an HTTP status to an Anytype API error descriptor, or null when the response is
// OK. `detail` is an optional message parsed from a 400 response body.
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
  if (status >= 500) {
    return { kind: "server", message: "Anytype's local API returned a server error." };
  }
  if (status >= 200 && status < 300) {
    return null;
  }
  return {
    kind: "unknown",
    message: `Unexpected response (${status}) from Anytype.`
  };
}

export function extractPageItems(page, resultKey = "data") {
  if (Array.isArray(page)) return page;
  if (!page) return [];
  return page[resultKey] || page.data || [];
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
