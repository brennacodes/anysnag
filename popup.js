import {
  buildCapture,
  buildExtraEntry,
  buildTagEntry,
  findExtraProperties,
  findObjectRelations,
  findTagProperty,
  matchLinkedType
} from "./lib.js";

let metadata = null;
let activeTab = null;
// Incremented on every object-relation render so late candidate searches from a previous
// render can detect that they are stale and skip populating the UI.
let objectRenderToken = 0;

const els = {
  notSyncedState: document.getElementById("notSyncedState"),
  captureForm: document.getElementById("captureForm"),
  spaceSelect: document.getElementById("spaceSelect"),
  typeSelect: document.getElementById("typeSelect"),
  tagField: document.getElementById("tagField"),
  objectRelationFields: document.getElementById("objectRelationFields"),
  titleInput: document.getElementById("titleInput"),
  includeUrlCheckbox: document.getElementById("includeUrlCheckbox"),
  propertyFields: document.getElementById("propertyFields"),
  errorBox: document.getElementById("errorBox"),
  successBox: document.getElementById("successBox"),
  submitBtn: document.getElementById("submitBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  openOptionsBtn: document.getElementById("openOptionsBtn")
};

function sendMessage(message) {
  return chrome.runtime.sendMessage(message);
}

function showError(message) {
  els.errorBox.textContent = message;
  els.errorBox.classList.remove("hidden");
  els.successBox.classList.add("hidden");
}

function clearMessages() {
  els.errorBox.classList.add("hidden");
  els.successBox.classList.add("hidden");
}

function showSuccess(message) {
  els.successBox.textContent = message;
  els.successBox.classList.remove("hidden");
  els.errorBox.classList.add("hidden");
}

// ---------- rendering ----------

function populateSpaces() {
  els.spaceSelect.innerHTML = "";
  for (const space of metadata.spaces) {
    const opt = document.createElement("option");
    opt.value = space.id;
    opt.textContent = space.name;
    els.spaceSelect.appendChild(opt);
  }
}

function populateTypes(spaceId) {
  const types = metadata.typesBySpace[spaceId] || [];
  els.typeSelect.innerHTML = "";
  for (const type of types) {
    const opt = document.createElement("option");
    opt.value = type.id;
    opt.textContent = type.name;
    els.typeSelect.appendChild(opt);
  }
}

function currentType() {
  const spaceId = els.spaceSelect.value;
  const types = metadata.typesBySpace[spaceId] || [];
  return types.find((t) => t.id === els.typeSelect.value) || null;
}

function renderTagField(type) {
  els.tagField.innerHTML = "";
  const tagProperty = findTagProperty(type);
  if (!tagProperty) return;

  const tags = metadata.tagsByProperty[tagProperty.id] || [];
  // Nothing to pick from, so skip the field entirely rather than showing an empty
  // heading. Selectable tags are defined in Anytype.
  if (tags.length === 0) return;

  const label = document.createElement("label");
  label.textContent = tagProperty.name;
  els.tagField.appendChild(label);

  const container = document.createElement("div");
  container.className = "tag-options";
  container.dataset.propertyId = tagProperty.id;
  container.dataset.propertyKey = tagProperty.key;
  container.dataset.format = tagProperty.format;

  for (const tag of tags) {
    const wrapper = document.createElement("label");
    wrapper.className = "tag-option";
    const input = document.createElement("input");
    input.type = tagProperty.format === "select" ? "radio" : "checkbox";
    input.name = "tagOption";
    input.value = tag.id;
    wrapper.appendChild(input);
    wrapper.appendChild(document.createTextNode(tag.name));
    container.appendChild(wrapper);
  }

  els.tagField.appendChild(container);
}

function renderPropertyFields(type) {
  els.propertyFields.innerHTML = "";
  const tagProperty = findTagProperty(type);
  const extras = findExtraProperties(type, tagProperty);

  for (const prop of extras) {
    const label = document.createElement("label");
    label.textContent = prop.name;
    label.setAttribute("for", `prop_${prop.id}`);
    els.propertyFields.appendChild(label);

    let input;
    if (prop.format === "checkbox") {
      input = document.createElement("input");
      input.type = "checkbox";
    } else if (prop.format === "date") {
      input = document.createElement("input");
      input.type = "date";
    } else if (prop.format === "url") {
      input = document.createElement("input");
      input.type = "url";
    } else if (prop.format === "select" || prop.format === "multi_select") {
      input = document.createElement("select");
      if (prop.format === "multi_select") input.multiple = true;
      const tags = metadata.tagsByProperty[prop.id] || [];
      for (const tag of tags) {
        const opt = document.createElement("option");
        opt.value = tag.id;
        opt.textContent = tag.name;
        input.appendChild(opt);
      }
    } else {
      // text, number, email, phone, and any unrecognized format fall back to text
      input = document.createElement("input");
      input.type = "text";
    }
    input.id = `prop_${prop.id}`;
    input.dataset.propertyKey = prop.key;
    input.dataset.format = prop.format;
    els.propertyFields.appendChild(input);
  }
}

// ---------- object-relation (category-style) fields ----------

function closeObjectDropdowns() {
  for (const panel of els.objectRelationFields.querySelectorAll(".ms-panel")) {
    panel.classList.add("hidden");
  }
  for (const trigger of els.objectRelationFields.querySelectorAll(".ms-trigger")) {
    trigger.setAttribute("aria-expanded", "false");
  }
}

function updateMsSummary(section) {
  const summary = section.querySelector(".ms-trigger-label");
  const selected = section.querySelectorAll(".ms-options input:checked").length;
  const added = Array.from(section.querySelectorAll(".object-new")).filter(
    (i) => i.value.trim()
  ).length;
  const total = selected + added;
  summary.textContent = total > 0 ? `${total} selected` : `Select ${section.dataset.relationName}`;
}

function addNewObjectRow(section) {
  const news = section.querySelector(".ms-news");
  const row = document.createElement("div");
  row.className = "ms-option ms-new-row";

  const input = document.createElement("input");
  input.type = "text";
  input.className = "object-new";
  input.placeholder = `New ${section.dataset.relationName}`;
  input.addEventListener("input", () => updateMsSummary(section));

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "ms-remove";
  remove.textContent = "×";
  remove.setAttribute("aria-label", "Remove");
  remove.addEventListener("click", () => {
    row.remove();
    updateMsSummary(section);
  });

  row.appendChild(input);
  row.appendChild(remove);
  news.appendChild(row);
  input.focus();
  updateMsSummary(section);
}

async function loadObjectCandidates(spaceId, typeKey, container, token, section) {
  const response = await sendMessage({ type: "SEARCH_OBJECTS", spaceId, typeKey });
  if (token !== objectRenderToken || !container.isConnected) return;
  container.innerHTML = "";

  if (!response.ok) {
    const hint = document.createElement("p");
    hint.className = "field-hint";
    hint.textContent = `Couldn't load existing ${section.dataset.relationName} options.`;
    container.appendChild(hint);
    return;
  }

  const objects = response.data || [];
  if (objects.length === 0) {
    const hint = document.createElement("p");
    hint.className = "field-hint";
    hint.textContent = "None yet. Use the button below to add one.";
    container.appendChild(hint);
    return;
  }

  for (const obj of objects) {
    const wrapper = document.createElement("label");
    wrapper.className = "ms-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = obj.id;
    input.addEventListener("change", () => updateMsSummary(section));
    wrapper.appendChild(input);
    wrapper.appendChild(document.createTextNode(obj.name || "Untitled"));
    container.appendChild(wrapper);
  }
}

function renderObjectRelationFields(type) {
  els.objectRelationFields.innerHTML = "";
  const token = ++objectRenderToken;
  const spaceId = els.spaceSelect.value;
  const types = metadata.typesBySpace[spaceId] || [];

  for (const relation of findObjectRelations(type)) {
    const linkedType = matchLinkedType(relation, types);
    if (!linkedType) continue;

    const section = document.createElement("div");
    section.className = "object-relation";
    section.dataset.propertyKey = relation.key;
    section.dataset.linkedTypeKey = linkedType.key;
    section.dataset.relationName = relation.name;

    const label = document.createElement("label");
    label.textContent = relation.name;
    section.appendChild(label);

    const ms = document.createElement("div");
    ms.className = "ms";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "ms-trigger";
    trigger.setAttribute("aria-expanded", "false");
    const triggerLabel = document.createElement("span");
    triggerLabel.className = "ms-trigger-label";
    triggerLabel.textContent = `Select ${relation.name}`;
    const caret = document.createElement("span");
    caret.className = "ms-caret";
    caret.textContent = "▾";
    trigger.appendChild(triggerLabel);
    trigger.appendChild(caret);

    const panel = document.createElement("div");
    panel.className = "ms-panel hidden";
    panel.addEventListener("click", (event) => event.stopPropagation());

    const options = document.createElement("div");
    options.className = "ms-options";
    const loading = document.createElement("p");
    loading.className = "field-hint";
    loading.textContent = "Loading...";
    options.appendChild(loading);

    const news = document.createElement("div");
    news.className = "ms-news";

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "ms-add";
    addBtn.textContent = `+ Add new ${relation.name}`;
    addBtn.addEventListener("click", () => addNewObjectRow(section));

    panel.appendChild(options);
    panel.appendChild(news);
    panel.appendChild(addBtn);

    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      const wasOpen = !panel.classList.contains("hidden");
      closeObjectDropdowns();
      if (!wasOpen) {
        panel.classList.remove("hidden");
        trigger.setAttribute("aria-expanded", "true");
      }
    });

    ms.appendChild(trigger);
    ms.appendChild(panel);
    section.appendChild(ms);
    els.objectRelationFields.appendChild(section);

    loadObjectCandidates(spaceId, linkedType.key, options, token, section);
  }
}

document.addEventListener("click", closeObjectDropdowns);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeObjectDropdowns();
});

function renderForTypeChange() {
  const type = currentType();
  if (!type) return;
  renderTagField(type);
  renderObjectRelationFields(type);
  renderPropertyFields(type);
}

// ---------- last-used defaults ----------

async function getLastUsed() {
  const { lastUsedSpaceId, lastUsedTypeBySpace } = await chrome.storage.local.get([
    "lastUsedSpaceId",
    "lastUsedTypeBySpace"
  ]);
  return { lastUsedSpaceId, lastUsedTypeBySpace: lastUsedTypeBySpace || {} };
}

async function setLastUsed(spaceId, typeId) {
  const { lastUsedTypeBySpace } = await getLastUsed();
  lastUsedTypeBySpace[spaceId] = typeId;
  await chrome.storage.local.set({
    lastUsedSpaceId: spaceId,
    lastUsedTypeBySpace
  });
}

// ---------- payload assembly ----------

function collectTagPropertyEntry() {
  const container = els.tagField.querySelector(".tag-options");
  if (!container) return null;

  const checked = Array.from(
    container.querySelectorAll("input:checked")
  ).map((i) => i.value);

  return buildTagEntry(
    { key: container.dataset.propertyKey, format: container.dataset.format },
    checked
  );
}

function collectExtraPropertyEntries() {
  const entries = [];
  const inputs = els.propertyFields.querySelectorAll("[data-property-key]");
  for (const input of inputs) {
    const key = input.dataset.propertyKey;
    const format = input.dataset.format;

    let rawValue;
    if (format === "checkbox") {
      rawValue = input.checked;
    } else if (format === "multi_select") {
      rawValue = Array.from(input.selectedOptions).map((o) => o.value);
    } else {
      rawValue = input.value;
    }

    const entry = buildExtraEntry({ key, format }, rawValue);
    if (entry) entries.push(entry);
  }
  return entries;
}

function collectObjectLinks() {
  const links = [];
  const sections = els.objectRelationFields.querySelectorAll(".object-relation");
  for (const section of sections) {
    const existingIds = Array.from(
      section.querySelectorAll(".ms-options input:checked")
    ).map((i) => i.value);
    const newNames = Array.from(section.querySelectorAll(".object-new"))
      .map((i) => i.value.trim())
      .filter(Boolean);
    if (existingIds.length === 0 && newNames.length === 0) continue;
    links.push({
      propertyKey: section.dataset.propertyKey,
      linkedTypeKey: section.dataset.linkedTypeKey,
      existingIds,
      newNames
    });
  }
  return links;
}

// ---------- init ----------

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab;
  els.titleInput.value = (tab && tab.title) || "";

  const metaResponse = await sendMessage({ type: "GET_METADATA" });
  if (!metaResponse.ok || !metaResponse.data) {
    els.notSyncedState.classList.remove("hidden");
    els.captureForm.classList.add("hidden");
    return;
  }

  metadata = metaResponse.data;
  els.notSyncedState.classList.add("hidden");
  els.captureForm.classList.remove("hidden");

  populateSpaces();

  const { lastUsedSpaceId, lastUsedTypeBySpace } = await getLastUsed();
  if (lastUsedSpaceId && metadata.spaces.some((s) => s.id === lastUsedSpaceId)) {
    els.spaceSelect.value = lastUsedSpaceId;
  }

  populateTypes(els.spaceSelect.value);

  const lastType = lastUsedTypeBySpace[els.spaceSelect.value];
  if (lastType && Array.from(els.typeSelect.options).some((o) => o.value === lastType)) {
    els.typeSelect.value = lastType;
  }

  renderForTypeChange();
}

els.spaceSelect.addEventListener("change", () => {
  populateTypes(els.spaceSelect.value);
  renderForTypeChange();
});

els.typeSelect.addEventListener("change", renderForTypeChange);

els.refreshBtn.addEventListener("click", async () => {
  els.refreshBtn.disabled = true;
  clearMessages();
  const response = await sendMessage({ type: "SYNC_METADATA" });
  els.refreshBtn.disabled = false;
  if (!response.ok) {
    showError(response.message || "Refresh failed.");
    return;
  }
  metadata = response.data;
  populateSpaces();
  populateTypes(els.spaceSelect.value);
  renderForTypeChange();
  showSuccess("Refreshed.");
});

els.openOptionsBtn.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

els.captureForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessages();

  const spaceId = els.spaceSelect.value;
  const type = currentType();
  if (!spaceId || !type) {
    showError("Select a space and type first.");
    return;
  }

  const { body, sourceEntry } = buildCapture({
    typeKey: type.key,
    includeUrl: els.includeUrlCheckbox.checked,
    title: els.titleInput.value,
    url: activeTab && activeTab.url
  });

  const properties = [];
  if (sourceEntry) properties.push(sourceEntry);
  const tagEntry = collectTagPropertyEntry();
  if (tagEntry) properties.push(tagEntry);
  properties.push(...collectExtraPropertyEntries());

  els.submitBtn.disabled = true;
  els.submitBtn.textContent = "Creating...";

  // Await the full round trip before doing anything else; do not close the
  // popup here, since Chrome tears down the popup document on blur and
  // that would abort an in-flight sendMessage response.
  const response = await sendMessage({
    type: "CREATE_OBJECT",
    spaceId,
    typeKey: type.key,
    name: els.titleInput.value,
    body,
    properties,
    links: collectObjectLinks()
  });

  els.submitBtn.disabled = false;
  els.submitBtn.textContent = "Create in Anytype";

  if (!response.ok) {
    showError(response.message || "Failed to create the object.");
    return;
  }

  await setLastUsed(spaceId, type.id);
  showSuccess("Created in Anytype.");
});

init();
