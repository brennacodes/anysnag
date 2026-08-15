import {
  ANYTYPE_VERSION,
  DEFAULT_BASE_URL,
  PAGE_LIMIT,
  buildObjectPayload,
  classifyStatus,
  extractErrorDetail,
  extractPageItems,
  parseOrigin
} from "./lib.js";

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

async function createObject({ spaceId, typeKey, name, body, source, properties }) {
  const payload = buildObjectPayload({ name, typeKey, body, source, properties });

  const created = await anytypeFetch(`/v1/spaces/${spaceId}/objects`, {
    method: "POST",
    body: payload
  });
  return created;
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
