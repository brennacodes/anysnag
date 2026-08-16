# Anysnag

Snag any page into [Anytype](https://anytype.io).

Anysnag is a Chrome extension (Manifest V3) that creates an Anytype object from the web
page you are currently viewing, in one click. Open the popup, pick a space and type,
optionally add tags, categories, and a few properties, and the current page's title (and
optionally its URL) is saved into Anytype.

## What it does

- Reads the active tab's title and URL.
- Lets you choose an Anytype space and object type.
- Lets you set tags and up to four additional properties on the new object.
- Optionally stores the page URL. For bookmark objects the URL goes into the dedicated
  Source field (driving the bookmark preview); for other types it is added to the object
  body as a markdown link.
- Talks directly to the Anytype desktop app's local API. No data leaves your machine.

## How it works

The extension has three parts:

- **Popup** (`popup.html` / `popup.js`): the capture form. It reads the active tab, shows
  the spaces, types, tags, and properties that were synced from Anytype, assembles the
  request, and sends it to the background worker. It remembers the last space and type
  you used.
- **Options page** (`options.html` / `options.js`): where you paste your Anytype API key,
  optionally change the API base URL, and trigger a metadata sync.
- **Background service worker** (`background.js`): the only part that talks to Anytype. It
  handles authentication, fetches metadata (spaces, types, and the tags for select
  properties), creates objects, and maps HTTP errors to readable messages.

Shared, side-effect-free logic (property selection, payload assembly, error
classification, pagination, and metadata summaries) lives in `lib.js` so it can be unit
tested and reused by both the UI and the background worker.

### Metadata sync

Anytype's spaces, types, and tags are fetched once and cached in `chrome.storage.local`.
The popup renders from this cached metadata, so it opens instantly. Use **Sync Now** on
the options page (or the refresh button in the popup) whenever you add spaces, types, or
tags in Anytype and want the extension to see them.

### Linked objects (categories)

When you add one of your types as a relation on another type (for example a "Category"
type added to your other types), the popup shows a picker for that relation. You can
select existing linked objects or type a name to create a new one, which is created and
linked as part of the same capture. Because the API does not expose a relation's target
type, the extension resolves it by matching the relation's name to a type's name, which
is how Anytype names a type that has been added as a relation. Candidate objects are
searched fresh each time the popup opens, so newly created ones appear right away.

A newly named linked object is created before the main object. The API has no
transaction, so if the main object then fails to create, the new linked object has
already been saved in Anytype and remains there; the error message notes when this
happens.

### Permissions

- `storage`: caches your settings and the synced metadata.
- `activeTab`: reads the current tab's title and URL when you open the popup.
- Host access to `http://127.0.0.1/*` and `http://localhost/*` (loopback only). The
  Anytype local API listens on a loopback address (port 31009 by default).
- `declarativeNetRequest`: used for a single rule that strips the `Origin` header from
  this extension's own mutating requests to the local Anytype host. Anytype's API only
  allowlists its own official web clipper extension IDs and otherwise rejects requests
  that carry a browser-extension origin, but it accepts requests with no `Origin` header.
  Read requests already carry no `Origin`; write requests do, so the header is removed for
  them. The rule is scoped to this extension's requests to `127.0.0.1`/`localhost` only.

## Requirements

- The Anytype desktop app, running, with its local API enabled.
- An Anytype API key (created in the desktop app).
- Google Chrome or another Chromium-based browser that supports Manifest V3.

## Installation

This extension is loaded unpacked from source.

1. Clone or download this repository.
2. Open `chrome://extensions` in your browser.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this repository's root folder (the one containing
   `manifest.json`).
5. In the Anytype desktop app, go to **Settings -> API Keys -> Create new** and copy the
   key.
6. Open the extension's **Options** page, paste the API key, click **Save**, then click
   **Sync Now**.
7. Open any web page, click the extension icon, choose a space and type, and click
   **Create in Anytype**.

If the popup says no data is loaded, open the options page and run **Sync Now**. If the
extension cannot reach Anytype, make sure the desktop app is running and the base URL
matches its local API port.

## Building a distributable zip

To produce a zip you can share or upload:

```
npm run package
```

This writes `anysnag.zip` containing the extension files. The zip is not checked into the
repository.

## Development

The extension has no runtime dependencies. Shared logic in `lib.js` is covered by unit
tests that run on Node's built-in test runner:

```
npm test
```

or

```
node --test
```

## License

MIT
