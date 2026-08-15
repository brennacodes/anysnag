# Plan: Fix create 403, property rendering, and bookmark source

## Goal

Fix the reported bugs: the extension cannot create objects (403 from the Anytype API),
read-only system properties render as editable fields, and bookmark URLs are not stored
in the proper field. Add a clear empty-state for tags.

## Root cause (confirmed)

The Anytype local API enforces an Origin allowlist (anytype-heart `util/localorigin`):

- Requests with no `Origin` header are allowed (unless `Sec-Fetch-Site` is same-origin).
  This is why GET sync works (simple GETs carry no `Origin`).
- Requests with an `Origin` header must be a loopback origin (`http://127.0.0.1` /
  `http://localhost`) or one of three hard-coded official Web Clipper extension IDs.
  Any other `chrome-extension://` origin is rejected with 403 "request origin is not
  allowed".

The create call is a `POST` with `Content-Type: application/json`, so Chrome attaches
`Origin: chrome-extension://<id>`, which is rejected. Replaying the exact payload from an
allowed origin returns 201, so the payload is correct; only the origin is the problem.

Broadening `host_permissions` to the port-less loopback form lets Chrome treat the call
as a trusted extension request (no rejected `Origin`), matching the known-working
third-party clipper. `declarativeNetRequest` cannot fix this (`Origin` is a protected
header).

## Decisions (confirmed with user)

- Broaden `host_permissions` to `http://127.0.0.1/*` and `http://localhost/*`.
- For bookmark-type objects, store the page URL in the object `source` field. Keep the
  body markdown-link behavior for other types.
- Inline tag/category creation is out of scope for this pass (separate future feature).
  Add a clear empty-state for tag properties that have no options.

## Work items

### 1. Fix the create 403 (manifest)
- `manifest.json`: set `host_permissions` to `["http://127.0.0.1/*", "http://localhost/*"]`.
  Keep `optional_host_permissions` for arbitrary custom base URLs.

### 2. Surface real API errors
- `background.js` `anytypeFetch`: parse the JSON error body for all non-OK responses and
  pass its `message` (or `error.message`) as `detail`.
- `lib.js` `classifyStatus`: add a `403` -> `forbidden` case that uses `detail` (so
  "request origin is not allowed" and similar are shown), and use `detail` for the
  `unknown` case too.

### 3. Stop rendering read-only/system properties
- `lib.js`: fix `SKIPPED_FORMATS` to use the API's actual plural formats
  (`"objects"`, `"files"`).
- `lib.js`: add `SKIPPED_PROPERTY_KEYS` for common read-only system relations not caught
  by format (`created_date`, `last_modified_date`, `last_opened_date`, `last_modified_by`,
  `creator`, `backlinks`, `links`, `added_date`). `findExtraProperties` filters these out.

### 4. Bookmark source
- `lib.js`: add `buildCapture({ typeKey, title, url, includeUrl })` returning
  `{ body, source }` (source for `bookmark`, body link otherwise).
- `lib.js`: `buildObjectPayload` includes a top-level `source` when present.
- `popup.js`: use `buildCapture` in the submit handler and send `source` in the
  `CREATE_OBJECT` message.
- `background.js`: `createObject` accepts and forwards `source`; the message router
  passes `message.source`.

### 5. Tag empty-state
- `popup.js` `renderTagField`: when the tag property has no options, render a short hint
  instead of an empty heading.

### 6. Tests
- Update `SKIPPED_FORMATS` expectations and add coverage for `findExtraProperties`
  skipping `objects`/`files` and system keys.
- Add `buildObjectPayload` source coverage.
- Add `buildCapture` coverage (bookmark vs other type, include/exclude URL).
- Add `classifyStatus` 403 coverage (with and without detail).

### 7. Docs
- `README.md`: update the permissions section (loopback host access) and note the
  bookmark Source behavior.

### 8. Verify
- `node --check` all JS, `node --test` green, review agent pass.
- User reloads the unpacked extension and confirms create works and the stray fields are
  gone.

## Out of scope (future work)
- Inline creation of tags/categories and a dedicated "categories" type workflow. This
  needs its own design once the Anytype-side structure is decided.
