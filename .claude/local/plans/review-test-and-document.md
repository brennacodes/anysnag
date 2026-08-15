# Plan: Review, test, document, and initialize Anytype Quick Capture

## Goal

Review the "Anytype Quick Capture" Chrome extension, add automated tests, confirm it
works, initialize the directory as a git repository, and add a README covering what it
is, how it works, and how to install it.

## Decisions (confirmed)

- Repo layout: flatten the extension to the repo root. Move `icons/` to the root,
  delete the duplicate `anytype-quick-capture/` subdirectory.
- Test setup: Node's built-in `node:test` runner. No dependencies added. Pure logic is
  extracted into a shared `lib.js` module and covered by unit tests.
- Build artifact: delete the checked-in `anytype-quick-capture.zip` and ignore `*.zip`
  and `.DS_Store` via `.gitignore`.

## Current state (findings)

- The extension is a Manifest V3 Chrome extension that creates an Anytype object from
  the current tab via the local Anytype desktop API (`http://127.0.0.1:31009`).
- Files exist twice: an icon-less duplicate at the repo root and the real, loadable copy
  in `anytype-quick-capture/`. Only the subdirectory has `icons/`, so the root copy's
  manifest points at missing icons and is not loadable on its own.
- Syntax (`node --check`) and `manifest.json` are valid; icons are valid PNGs.
- No tests, no `package.json`, no README, no `.gitignore`.
- `popup.js` has a stale comment referencing a nonexistent `PLAN.md`.
- `.DS_Store` is present.

## Work items

### 1. Consolidate to a single source of truth at the repo root
- Ensure the root copy matches the subdirectory copy.
- Move `anytype-quick-capture/icons/` to `./icons/`.
- Delete the `anytype-quick-capture/` subdirectory and `anytype-quick-capture.zip`.

### 2. Extract pure logic into `lib.js` (ES module) for testability
Extract side-effect-free helpers and shared constants so they can be unit tested and
reused by the extension code:
- Constants: `DEFAULT_BASE_URL`, `ANYTYPE_VERSION`, `PAGE_LIMIT`, `MAX_EXTRA_PROPERTIES`,
  `SUPPORTED_CONTROL_FORMATS`, `SKIPPED_FORMATS`.
- `findTagProperty(type)` and `findExtraProperties(type, tagProperty)` (from `popup.js`).
- `buildBody({ includeUrl, title, url })` for the markdown link body.
- `buildTagEntry({ key, format }, checkedValues)` and
  `buildExtraEntry({ key, format }, rawValue)` for property payload assembly.
- `buildObjectPayload({ name, typeKey, body, properties })` (from `background.js`).
- `classifyStatus(status, detail)` returning `{ kind, message }` for error statuses or
  `null` when the response is OK (the status-to-error mapping from `anytypeFetch`).
- `extractPageItems(page, resultKey)` and `parseOrigin(baseUrl)`.
- `summarizeMetadata(metadata)` returning `{ spaceCount, typeCount }` (used by
  `options.js`).

Refactor `background.js`, `popup.js`, and `options.js` to import these from `lib.js`
without changing runtime behavior. Remove the stale `PLAN.md` comment.

### 3. Add tests (`node --test`)
Add `tests/lib.test.js` covering the extracted helpers, including:
- Tag property selection: name match, first-select fallback, none present.
- Extra property selection: skips `object`/`files`, respects the max, excludes the tag
  property.
- `buildBody`: with and without URL, empty when unchecked.
- `buildTagEntry`/`buildExtraEntry`: select vs multi_select vs text/date/url/checkbox,
  empty-value handling, date ISO conversion.
- `buildObjectPayload`: omits `body`/`properties` when empty, includes when present.
- `classifyStatus`: 401 auth, 429 rate_limit, 400 bad_request (with and without detail),
  500 server, other non-OK unknown, OK returns null.
- `extractPageItems`: array response, `data` key, custom result key, missing key.
- `parseOrigin`: valid URL to origin, invalid URL to null.
- `summarizeMetadata`: counts across spaces and types.

### 4. Project scaffolding
- Add `package.json` (no dependencies) with a `test` script (`node --test`) and a
  `package` script that builds a distributable zip using the system `zip` tool.
- Add `.gitignore` ignoring `*.zip`, `.DS_Store`, and `node_modules/`.

### 5. README
Add `README.md` covering:
- What it is and what it does.
- How it works (local Anytype API, background service worker, popup, options, metadata
  sync, permissions).
- Requirements (Anytype desktop with the local API and an API key).
- Installation as an unpacked extension and how to configure the API key.
- Development and testing (`npm test` / `node --test`).
Present the README text for approval before finalizing (user-facing text, rule 8).

### 6. Verify "working"
- `node --check` on all JS files.
- Validate `manifest.json` parses and references existing icon paths.
- Run `node --test` and confirm all tests pass.

### 7. Initialize git
- `git init`, add files, and make an initial commit (only after work is complete and
  verified).

### 8. Review and finalize
- Hand the change to a review agent, incorporate findings, repeat until clean (max 5).
- Ensure tests pass and syntax checks are clean before declaring complete.

## Out of scope
- Adding ESLint/Prettier or any runtime/dev dependencies (no-deps decision).
- Loading the extension in a real Chrome instance (cannot be automated here); manifest,
  syntax, and unit tests are used to establish correctness.
- UI/behavior changes beyond the refactor needed for testability.
