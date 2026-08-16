import {
  ANYTYPE_VERSION,
  DEFAULT_BASE_URL,
  PAGE_LIMIT,
  buildObjectPayload,
  buildObjectsEntry,
  classifyStatus,
  createdObjectId,
  extractErrorDetail,
  extractPageItems,
  mergeObjectLinks,
  normalizeNewNames,
  parseOrigin,
  shouldStopObjectSearch,
  summarizeObjects
} from "./lib.js";

// ---------- origin header stripping ----------
//
// Anytype's local API rejects requests whose Origin is a browser-extension origin
// (only its own official web clipper IDs are allowlisted), but it allows requests that
// carry no Origin header at all. Chrome attaches `Origin: chrome-extension://<id>` to the
// extension's POST requests, so those are refused with 403 "request origin is not
// allowed". This rule removes the Origin header from this extension's own mutating
// requests to the local Anytype host so they are accepted. GET requests already carry no
// Origin and are unaffected.

const ORIGIN_STRIP_RULE_ID = 1;

async function installOriginStripRule() {
  if (!chrome.declarativeNetRequest) return;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [ORIGIN_STRIP_RULE_ID],
      addRules: [
        {
          id: ORIGIN_STRIP_RULE_ID,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [{ header: "origin", operation: "remove" }]
          },
          condition: {
            // Scope to this extension's own requests. The extension only ever calls the
            // local Anytype host, so matching by initiator (rather than an IP-based
            // requestDomains, which does not match raw IPs reliably) is both safe and
            // robust across custom loopback ports.
            initiatorDomains: [chrome.runtime.id],
            requestMethods: ["post", "put", "patch", "delete"]
          }
        }
      ]
    });
  } catch (err) {
    console.error("Failed to install the Origin-stripping rule.", err);
  }
}

installOriginStripRule();

// ---------- storage helpers ----------

async function storageGet(keys) {
  return chrome.storage.local.get(keys);
}

async function storageSet(items) {
  return chrome.storage.local.set(items);
}

async function getBaseUrl() {
  const { anytypeBaseUrl } = await storageGet("anytypeBaseUrl");
  return anytypeBaseUrl || DEFAULT_BASE_URL;
}

async function getApiKey() {
  const { anytypeApiKey } = await storageGet("anytypeApiKey");
  return anytypeApiKey || null;
}

// ---------- typed fetch error ----------

class AnytypeApiError extends Error {
  constructor(kind, status, message) {
    super(message);
    this.kind = kind; // "auth" | "network" | "rate_limit" | "bad_request" | "forbidden" | "server" | "unknown"
    this.status = status || null;
  }
}

// ---------- core fetch helper ----------

async function anytypeFetch(path, options = {}) {
  const baseUrl = await getBaseUrl();
  const apiKey = await getApiKey();

  if (!apiKey) {
    throw new AnytypeApiError("auth", null, "No API key configured.");
  }

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Anytype-Version": ANYTYPE_VERSION,
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {})
  };

  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
  } catch (err) {
    throw new AnytypeApiError(
      "network",
      null,
      `Can't reach Anytype at ${baseUrl}. Make sure the Anytype desktop app is running.`
    );
  }

  let detail = null;
  if (!response.ok) {
    try {
      detail = extractErrorDetail(await response.json());
    } catch (_) {
      // response body wasn't JSON; classifyStatus supplies a default message
    }
  }

  const error = classifyStatus(response.status, detail);
  if (error) {
    throw new AnytypeApiError(error.kind, response.status, error.message);
  }

  if (response.status === 204) return null;
  return response.json();
}

// ---------- pagination helper ----------

async function fetchAllPages(path, resultKey = "data") {
  const results = [];
  let offset = 0;
  while (true) {
    const sep = path.includes("?") ? "&" : "?";
    const page = await anytypeFetch(
      `${path}${sep}offset=${offset}&limit=${PAGE_LIMIT}`
    );
    const items = extractPageItems(page, resultKey);
    results.push(...items);
    if (items.length < PAGE_LIMIT) break;
    offset += PAGE_LIMIT;
  }
  return results;
}

// ---------- metadata sync ----------

async function syncMetadata() {
  const spacesRaw = await fetchAllPages("/v1/spaces");
  const spaces = spacesRaw.map((s) => ({ id: s.id, name: s.name }));

  const typesBySpace = {};
  const tagsByProperty = {};
  const selectPropertyIds = new Set();

  for (const space of spaces) {
    const typesRaw = await fetchAllPages(`/v1/spaces/${space.id}/types`);
    const types = typesRaw.map((t) => ({
      id: t.id,
      key: t.key,
      name: t.name,
      plural_name: t.plural_name,
      properties: (t.properties || []).map((p) => ({
        id: p.id,
        key: p.key,
        name: p.name,
        format: p.format
      }))
    }));
    typesBySpace[space.id] = types;

    for (const type of types) {
      for (const prop of type.properties) {
        if (prop.format === "select" || prop.format === "multi_select") {
          selectPropertyIds.add(JSON.stringify({ spaceId: space.id, propertyId: prop.id }));
        }
      }
    }
  }

  for (const entry of selectPropertyIds) {
    const { spaceId, propertyId } = JSON.parse(entry);
    const tagsRaw = await fetchAllPages(
      `/v1/spaces/${spaceId}/properties/${propertyId}/tags`
    );
    tagsByProperty[propertyId] = tagsRaw.map((t) => ({
      id: t.id,
      key: t.key,
      name: t.name,
      color: t.color
    }));
  }

  const metadata = {
    fetchedAt: new Date().toISOString(),
    spaces,
    typesBySpace,
    tagsByProperty
  };

  await storageSet({ anytypeMetadata: metadata });
  return metadata;
}

// ---------- create object ----------

// Finds objects of a given type within a space to populate the object-relation pickers.
// The API only offers a global search, so results are paginated and filtered to the
// requested space until enough are found or the scan limit is reached.
async function searchObjects({ spaceId, typeKey, limit = PAGE_LIMIT }) {
  const items = [];
  let offset = 0;
  let scanned = 0;
  while (true) {
    const page = await anytypeFetch(`/v1/search?offset=${offset}&limit=${PAGE_LIMIT}`, {
      method: "POST",
      body: { query: "", types: [typeKey] }
    });
    const pageItems = extractPageItems(page, "data");
    items.push(...pageItems);
    scanned += pageItems.length;
    const inSpace = summarizeObjects(items, spaceId);
    if (
      shouldStopObjectSearch({
        pageCount: pageItems.length,
        inSpaceCount: inSpace.length,
        scanned,
        limit
      })
    ) {
      return inSpace.slice(0, limit);
    }
    offset += PAGE_LIMIT;
  }
}

// Resolves the object-relation links into property entries, creating any newly named
// objects first so they can be linked in the same submit. Returns the entries along with
// the count of objects created, so the caller can explain partial failures.
async function resolveObjectLinks(spaceId, links) {
  const entries = [];
  let createdCount = 0;
  for (const link of links || []) {
    const createdIds = [];
    for (const newName of normalizeNewNames(link.newNames)) {
      const created = await anytypeFetch(`/v1/spaces/${spaceId}/objects`, {
        method: "POST",
        body: buildObjectPayload({ name: newName, typeKey: link.linkedTypeKey })
      });
      const id = createdObjectId(created);
      if (id) {
        createdIds.push(id);
        createdCount += 1;
      }
    }
    const ids = mergeObjectLinks(link.existingIds, createdIds);
    const entry = buildObjectsEntry(link.propertyKey, ids);
    if (entry) entries.push(entry);
  }
  return { entries, createdCount };
}

async function createObject({ spaceId, typeKey, name, body, properties, links }) {
  const { entries, createdCount } = await resolveObjectLinks(spaceId, links);
  const allProperties = [...(properties || []), ...entries];
  const payload = buildObjectPayload({
    name,
    typeKey,
    body,
    properties: allProperties
  });

  try {
    return await anytypeFetch(`/v1/spaces/${spaceId}/objects`, {
      method: "POST",
      body: payload
    });
  } catch (err) {
    // New linked objects are created before the main object, so a later failure leaves
    // them behind. Make that explicit rather than silently orphaning them.
    if (createdCount > 0 && err instanceof AnytypeApiError) {
      err.message = `${err.message} (${createdCount} new linked object(s) were already created and remain in Anytype.)`;
    }
    throw err;
  }
}

// ---------- permission handling for custom base URL ----------

async function setBaseUrl(newBaseUrl) {
  const origin = parseOrigin(newBaseUrl);
  if (!origin) {
    return { ok: false, message: "That doesn't look like a valid URL." };
  }

  const alreadyGranted = await chrome.permissions.contains({ origins: [origin] });
  if (!alreadyGranted) {
    let granted = false;
    try {
      granted = await chrome.permissions.request({ origins: [origin] });
    } catch (_) {
      return {
        ok: false,
        message: "The extension can only reach local Anytype addresses (127.0.0.1 or localhost)."
      };
    }
    if (!granted) {
      return { ok: false, message: "Permission to access that address was not granted." };
    }
  }

  await storageSet({ anytypeBaseUrl: newBaseUrl });
  return { ok: true };
}

// ---------- message router ----------

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      switch (message.type) {
        case "GET_METADATA": {
          const { anytypeMetadata } = await storageGet("anytypeMetadata");
          sendResponse({ ok: true, data: anytypeMetadata || null });
          break;
        }
        case "SYNC_METADATA": {
          const data = await syncMetadata();
          sendResponse({ ok: true, data });
          break;
        }
        case "CREATE_OBJECT": {
          const data = await createObject(message);
          sendResponse({ ok: true, data });
          break;
        }
        case "SEARCH_OBJECTS": {
          const data = await searchObjects(message);
          sendResponse({ ok: true, data });
          break;
        }
        case "SET_API_KEY": {
          await storageSet({ anytypeApiKey: message.apiKey });
          sendResponse({ ok: true });
          break;
        }
        case "GET_SETTINGS": {
          const { anytypeApiKey, anytypeBaseUrl } = await storageGet([
            "anytypeApiKey",
            "anytypeBaseUrl"
          ]);
          sendResponse({
            ok: true,
            data: {
              apiKey: anytypeApiKey || "",
              baseUrl: anytypeBaseUrl || DEFAULT_BASE_URL
            }
          });
          break;
        }
        case "SET_BASE_URL": {
          const result = await setBaseUrl(message.baseUrl);
          sendResponse(result);
          break;
        }
        default:
          sendResponse({ ok: false, message: `Unknown message type: ${message.type}` });
      }
    } catch (err) {
      if (err instanceof AnytypeApiError) {
        sendResponse({ ok: false, status: err.status, kind: err.kind, message: err.message });
      } else {
        sendResponse({ ok: false, status: null, kind: "unknown", message: err.message || String(err) });
      }
    }
  })();
  return true; // keep the message channel open for the async response
});
