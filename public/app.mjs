import { cleanLabels, groupFields, unknown } from "./categories.mjs";

const byId = id => document.getElementById(id);
const source = byId("source");
const vision = byId("vision");
const progress = byId("progress");
const status = byId("scan-status");
const group = byId("group");
const secondary = byId("secondary");
const clipDialog = byId("clip-dialog");
const exportDialog = byId("export-dialog");
const pageSize = 96;
let project = null;
let clips = [];
let visible = [];
let limit = pageSize;
let activeClip = null;
let busy = false;
let stopped = false;
let modelReady = false;
let checkingModel = false;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function options(select, choices) {
  select.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
}

const groupOptions = Object.entries(groupFields).map(([key, { label }]) => [key, label]);
options(group, groupOptions);

function updateSecondary() {
  const previous = secondary.value;
  options(secondary, [["", "None"], ...groupOptions.filter(([key]) => key !== group.value)]);
  secondary.value = group.value === previous ? "" : previous;
}

function activeFields() {
  return [group.value, secondary.value].filter(Boolean);
}

async function api(path, data) {
  const response = await fetch("/api/" + path, data && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function candidates() {
  return clips.filter(clip => !clip.ready || (vision.checked && !clip.manual && !clip.withVision));
}

function updateControls() {
  source.disabled = busy;
  vision.disabled = busy || !modelReady || checkingModel;
  byId("import").disabled = busy;
  byId("refresh-model").disabled = busy || checkingModel;
  const remaining = candidates();
  byId("scan-actions").hidden = !busy && !remaining.length;
  byId("stop").hidden = !busy;
  byId("stop").disabled = stopped;
  const resume = byId("resume");
  resume.hidden = busy || !remaining.length;
  resume.textContent = remaining.some(clip => !clip.ready) ? "Continue analysis" : "Run auto-labeling";
  byId("csv").disabled = busy || !visible.length;
  byId("export").disabled = busy || !visible.length;
}

async function checkModel() {
  byId("vision-status").textContent = "Checking for Ollama…";
  checkingModel = true;
  updateControls();
  try {
    const data = await api("vision");
    byId("vision-status").textContent = data.ready ? data.detail + " · " + data.model : data.detail;
    byId("model-command").textContent = "ollama pull " + data.model;
    if (!modelReady) vision.checked = data.ready;
    modelReady = data.ready;
  } catch {
    byId("vision-status").textContent = "Could not check the local vision model.";
    modelReady = false;
  } finally {
    if (!modelReady) vision.checked = false;
    checkingModel = false;
    updateControls();
  }
}

function disposeFrames(clip) {
  for (const frame of clip.frames || []) URL.revokeObjectURL(frame.url);
}

function withPreview(frame) {
  const bytes = Uint8Array.from(atob(frame.image), character => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
  return { ratio: frame.ratio, time: frame.time, url };
}

async function scan(queue) {
  if (!queue.length) return;
  busy = true;
  stopped = false;
  const useVision = vision.checked;
  updateControls();
  const mode = useVision ? "Auto-labeling" : "Reading metadata and frames";
  progress.hidden = false;
  progress.max = queue.length;
  progress.value = 0;
  for (const [index, clip] of queue.entries()) {
    if (stopped) break;
    if (clip.manual) continue;
    status.textContent = mode + " · " + (index + 1) + " of " + queue.length + " · " + clip.name;
    try {
      const result = await api("analyze", { project: project.id, id: clip.id, vision: useVision });
      if (clip.manual) continue;
      disposeFrames(clip);
      const { frames, ...labels } = result;
      Object.assign(clip, labels, { frames: frames.map(withPreview) });
    } catch (error) {
      clip.issues = [error.message];
      clip.review = true;
    }
    clip.ready = true;
    clip.withVision = useVision;
    progress.value = index + 1;
    if (index % 6 === 0) render();
  }
  busy = false;
  const finished = clips.filter(clip => clip.ready).length;
  status.textContent = stopped ? "Paused · " + finished + " clips analyzed." :
    finished + " of " + clips.length + " clips analyzed.";
  render();
}

function preview(frame, emptyText, lazy = true) {
  const container = node("span", null, "preview");
  if (!frame) {
    container.textContent = emptyText;
    return container;
  }
  const image = node("img");
  image.alt = "Frame at " + Math.round(frame.ratio * 100) + " percent";
  image.src = frame.url;
  if (lazy) image.loading = "lazy";
  container.append(image);
  return container;
}

function card(clip) {
  const button = node("button", null, "card");
  button.type = "button";
  button.title = clip.path;
  const image = clip.frames?.find(frame => frame.ratio === 0.5) || clip.frames?.[0];
  const content = node("span", null, "card-body");
  const badges = node("span", null, "badges");
  const labels = [clip.moment, clip.shot].filter(label => label && label !== unknown);
  for (const label of labels) badges.append(node("span", label, "badge"));
  if (clip.review) badges.append(node("span", "Review", "badge warn"));
  content.append(node("span", clip.name, "filename"), badges);
  button.append(preview(image, "No preview"), content);
  button.addEventListener("click", () => editClip(clip));
  return button;
}

function orderLabels(field) {
  return (first, second) => {
    const options = groupFields[field].options;
    if (options) return options.indexOf(first) - options.indexOf(second);
    if (first === unknown) return 1;
    if (second === unknown) return -1;
    return first.localeCompare(second, undefined, { numeric: true });
  };
}

function labelFor(clip, field) {
  return clip[field] || unknown;
}

function groupBy(list, field) {
  return Map.groupBy(list, clip => labelFor(clip, field));
}

function render() {
  const query = byId("search").value.trim().toLowerCase();
  const reviewOnly = byId("review").checked;
  const ready = clips.filter(clip => clip.ready);
  visible = ready.filter(clip => (!reviewOnly || clip.review) &&
    [clip.path, clip.notes, ...Object.keys(groupFields).map(field => clip[field])]
      .some(value => value?.toLowerCase().includes(query)));
  byId("counts").textContent = project ? visible.length + " shown · " + ready.length + " analyzed · " +
    ready.filter(clip => clip.review).length + " need review" : "No folder imported";
  updateControls();

  const results = byId("results");
  const output = document.createDocumentFragment();
  if (!visible.length) {
    const empty = node("div", null, "empty");
    const title = !project ? "Import a footage folder to get started" :
      !clips.length ? "No supported clips in this folder" :
      ready.length ? "No clips match these filters" : "Waiting for the first clip";
    empty.append(node("strong", title));
    output.append(empty);
    results.replaceChildren(output);
    return;
  }

  const primary = groupBy(visible, group.value);
  let slots = limit;
  for (const key of [...primary.keys()].sort(orderLabels(group.value))) {
    const children = primary.get(key);
    const bins = secondary.value ? groupBy(children, secondary.value) : new Map([["", children]]);
    for (const child of [...bins.keys()].sort(secondary.value ? orderLabels(secondary.value) : undefined)) {
      if (slots < 1) break;
      const members = bins.get(child);
      const section = node("section", null, "bin");
      const heading = node("h3", child ? key + " / " + child : key);
      heading.append(node("span", String(members.length), "bin-count"));
      const cards = node("div", null, "cards");
      for (const clip of members.slice(0, slots)) cards.append(card(clip));
      slots -= cards.childElementCount;
      section.append(heading, cards);
      output.append(section);
    }
    if (slots < 1) break;
  }
  if (limit < visible.length) {
    const more = node("button", "Show more clips");
    more.type = "button";
    more.addEventListener("click", () => {
      limit += pageSize;
      render();
    });
    const section = node("div", null, "bin");
    section.append(more);
    output.append(section);
  }
  results.replaceChildren(output);
}

function refreshResults() {
  limit = pageSize;
  render();
}

function editClip(clip) {
  activeClip = clip;
  byId("clip-title").textContent = clip.name;
  const parts = [clip.path];
  if (clip.duration != null) parts.push(clip.duration.toFixed(1) + " s");
  if (clip.lensSource && clip.lensSource !== unknown) parts.push("Lens: " + clip.lensSource);
  if (clip.captured) parts.push("Captured: " + clip.captured);
  byId("clip-path").textContent = parts.join(" · ");
  const frames = [0.25, 0.5, 0.75].map(ratio => {
    const frame = clip.frames?.find(item => item.ratio === ratio);
    const figure = node("figure");
    const caption = Math.round(ratio * 100) + "%" + (frame ? " · " + frame.time.toFixed(2) + " s" : "");
    figure.append(preview(frame, "Unavailable", false), node("figcaption", caption, "hint"));
    return figure;
  });
  byId("frames").replaceChildren(...frames);

  const controls = Object.entries(groupFields).map(([key, field]) => {
    const label = node("label");
    const title = node("span", field.label);
    const input = node(field.options ? "select" : "input");
    title.id = "field-label-" + key;
    input.name = key;
    input.setAttribute("aria-labelledby", title.id);
    if (field.readOnly) input.readOnly = true;
    if (field.options) options(input, field.options.map(option => [option, option]));
    else input.maxLength = 200;
    input.value = labelFor(clip, key);
    label.append(title, input);
    return label;
  });
  byId("clip-fields").replaceChildren(...controls);
  byId("notes").value = clip.notes || "";
  byId("reviewed").checked = Boolean(clip.manual && !clip.review);
  byId("clip-issues").textContent = (clip.issues || []).join(" ");
  clipDialog.showModal();
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[\s\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function downloadCsv() {
  const fields = Object.keys(groupFields);
  const [primary, other] = activeFields();
  const headers = ["Source path", "Primary bin", "Secondary bin",
    ...fields.map(field => groupFields[field].label), "Lens source", "Capture time", "Duration (seconds)", "Notes", "Needs review"];
  const rows = visible.map(clip => [clip.path, labelFor(clip, primary), other ? labelFor(clip, other) : "",
    ...fields.map(field => labelFor(clip, field)), clip.lensSource, clip.captured, clip.duration, clip.notes, clip.review ? "Yes" : "No"]);
  const csv = [headers, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = node("a");
  link.href = url;
  link.download = "video-copilot-clips.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function folderValue(input) {
  return input.value.trim().replace(/^"(.*)"$/, "$1");
}

byId("import-form").addEventListener("submit", async event => {
  event.preventDefault();
  busy = true;
  stopped = false;
  updateControls();
  byId("stop").hidden = true;
  status.textContent = "Finding clips…";
  try {
    const result = await api("import", { folder: folderValue(source) });
    for (const clip of clips) disposeFrames(clip);
    project = { id: result.project, root: result.root };
    clips = result.clips;
    byId("destination").value = project.root;
    progress.hidden = true;
    status.textContent = clips.length ? "" : "No supported video files found.";
  } catch (error) {
    status.textContent = error.message;
    busy = false;
    updateControls();
    return;
  }
  busy = false;
  refreshResults();
  await scan(candidates());
});
byId("refresh-model").addEventListener("click", checkModel);
byId("stop").addEventListener("click", () => {
  stopped = true;
  updateControls();
});
byId("resume").addEventListener("click", () => scan(candidates()));
vision.addEventListener("change", updateControls);
group.addEventListener("change", () => {
  updateSecondary();
  refreshResults();
});
secondary.addEventListener("change", refreshResults);
byId("search").addEventListener("input", refreshResults);
byId("review").addEventListener("change", refreshResults);
byId("close-clip").addEventListener("click", () => clipDialog.close());
byId("clip-form").addEventListener("submit", event => {
  event.preventDefault();
  const form = Object.fromEntries(new FormData(event.currentTarget));
  const context = cleanLabels({ ...form, notes: byId("notes").value });
  if (activeClip.lens !== form.lens.trim()) activeClip.lensSource = "Manual";
  for (const field of Object.keys(groupFields)) activeClip[field] = form[field].trim() || unknown;
  Object.assign(activeClip, context, { review: !byId("reviewed").checked, manual: true });
  clipDialog.close();
  render();
});
byId("csv").addEventListener("click", downloadCsv);
byId("export").addEventListener("click", () => {
  const grouping = activeFields().map(field => groupFields[field].label).join(" → ");
  byId("export-detail").textContent = visible.length + " visible clips · " + grouping;
  byId("export-status").textContent = "";
  byId("export-errors").replaceChildren();
  byId("destination").value ||= project.root;
  exportDialog.showModal();
});
byId("close-export").addEventListener("click", () => exportDialog.close());
byId("export-form").addEventListener("submit", async event => {
  event.preventDefault();
  const destination = byId("destination");
  const button = byId("start-export");
  const output = byId("export-status");
  const fields = activeFields();
  const rows = visible.map(clip => ({ id: clip.id, ...Object.fromEntries(fields.map(field => [field, labelFor(clip, field)])) }));
  const folder = folderValue(destination);
  destination.disabled = button.disabled = byId("close-export").disabled = true;
  output.textContent = "Copying clips…";
  byId("export-errors").replaceChildren();
  try {
    const data = await api("export", { project: project.id, destination: folder, fields, clips: rows });
    output.textContent = data.copied + " of " + rows.length + " copied to " + data.folder;
    byId("export-errors").replaceChildren(...data.errors.map(item => node("li", item.path + " · " + item.reason, "warn")));
  } catch (error) {
    output.textContent = error.message;
  } finally {
    destination.disabled = button.disabled = byId("close-export").disabled = false;
  }
});
exportDialog.addEventListener("cancel", event => {
  if (byId("start-export").disabled) event.preventDefault();
});

updateSecondary();
render();
checkModel();
