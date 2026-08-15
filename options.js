import { DEFAULT_BASE_URL, summarizeMetadata } from "./lib.js";

const els = {
  form: document.getElementById("settingsForm"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  toggleKeyBtn: document.getElementById("toggleKeyBtn"),
  baseUrlInput: document.getElementById("baseUrlInput"),
  saveBtn: document.getElementById("saveBtn"),
  syncBtn: document.getElementById("syncBtn"),
  statusBox: document.getElementById("statusBox")
};

function sendMessage(message) {
  return chrome.runtime.sendMessage(message);
}

function showStatus(text, kind) {
  els.statusBox.textContent = text;
  els.statusBox.className = `status ${kind}`;
}

async function loadSettings() {
  const response = await sendMessage({ type: "GET_SETTINGS" });
  if (response.ok) {
    els.apiKeyInput.value = response.data.apiKey;
    els.baseUrlInput.value = response.data.baseUrl;
  }

  const metaResponse = await sendMessage({ type: "GET_METADATA" });
  if (metaResponse.ok && metaResponse.data) {
    const { spaceCount, typeCount } = summarizeMetadata(metaResponse.data);
    showStatus(
      `Last synced ${new Date(metaResponse.data.fetchedAt).toLocaleString()} - ${spaceCount} space(s), ${typeCount} type(s).`,
      "ok"
    );
  }
}

els.toggleKeyBtn.addEventListener("click", () => {
  const isPassword = els.apiKeyInput.type === "password";
  els.apiKeyInput.type = isPassword ? "text" : "password";
  els.toggleKeyBtn.textContent = isPassword ? "Hide" : "Show";
});

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  els.saveBtn.disabled = true;

  await sendMessage({ type: "SET_API_KEY", apiKey: els.apiKeyInput.value });

  const baseUrl = els.baseUrlInput.value.trim() || DEFAULT_BASE_URL;
  const baseUrlResponse = await sendMessage({ type: "SET_BASE_URL", baseUrl });

  els.saveBtn.disabled = false;

  if (!baseUrlResponse.ok) {
    showStatus(baseUrlResponse.message || "Failed to save base URL.", "error");
    return;
  }

  showStatus("Saved.", "ok");
});

els.syncBtn.addEventListener("click", async () => {
  els.syncBtn.disabled = true;
  els.syncBtn.textContent = "Syncing...";
  showStatus("Syncing...", "ok");

  const response = await sendMessage({ type: "SYNC_METADATA" });

  els.syncBtn.disabled = false;
  els.syncBtn.textContent = "Sync Now";

  if (!response.ok) {
    showStatus(response.message || "Sync failed.", "error");
    return;
  }

  const { spaceCount, typeCount } = summarizeMetadata(response.data);
  showStatus(
    `Synced - ${spaceCount} space(s), ${typeCount} type(s).`,
    "ok"
  );
});

loadSettings();
