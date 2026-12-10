import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { analyzeClip, visionStatus } from "./media.mjs";
import { groupFields, unknown } from "./public/categories.mjs";

const host = "127.0.0.1";
const port = Number(process.env.PORT || 3480);
const extensions = new Set([".mp4", ".mov", ".m4v", ".mxf", ".mts", ".m2ts", ".avi", ".mkv", ".webm", ".crm"]);
const exportPrefix = "Video Copilot Export-";
const publicFiles = new Map([
  ["/", ["index.html", "text/html"]],
  ["/styles.css", ["styles.css", "text/css"]],
  ["/app.mjs", ["app.mjs", "text/javascript"]],
  ["/categories.mjs", ["categories.mjs", "text/javascript"]],
]);
const projects = new Map();

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

async function directory(path) {
  if (typeof path !== "string" || !isAbsolute(path)) fail("Enter a full folder path.");
  const resolved = await realpath(path).catch(() => fail("The folder could not be opened."));
  if (!(await stat(resolved)).isDirectory()) fail("The path must point to a folder.");
  return resolved;
}

async function shotList(root, folder = root) {
  const entries = await readdir(folder, { withFileTypes: true });
  const clips = [];
  for (const entry of entries) {
    const file = join(folder, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith(exportPrefix)) clips.push(...await shotList(root, file));
    if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) {
      const path = relative(root, file);
      const sourceFolder = dirname(path) === "." ? "Root folder" : dirname(path);
      clips.push({ id: randomUUID(), name: entry.name, path, sourceFolder });
    }
  }
  return clips;
}

function projectFor(id) {
  const project = projects.get(id);
  if (!project) fail("Import the source folder again to continue.", 404);
  return project;
}

async function sourceFile(project, id) {
  const clip = project.clips.get(id);
  if (!clip) fail("That clip does not belong to this project.", 404);
  const file = await realpath(join(project.root, clip.path));
  const fromRoot = relative(project.root, file);
  if (isAbsolute(fromRoot) || fromRoot === ".." || fromRoot.startsWith(".." + sep) ||
      !(await stat(file)).isFile()) fail("The source clip is no longer available.", 404);
  return file;
}

function binName(value) {
  const name = value.replace(/[\u0000-\u001f<>:"/\\|?*]/g, "-").trim().slice(0, 70).replace(/[. ]+$/, "");
  if (!name || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name)) {
    return "Bin " + (name || unknown);
  }
  return name;
}

function binPath(root, values, bins) {
  let parent = root;
  for (const value of values) {
    if (!bins.has(parent)) bins.set(parent, { names: new Map(), used: new Set() });
    const { names, used } = bins.get(parent);
    if (!names.has(value)) {
      const base = binName(value);
      let name = base;
      for (let index = 2; used.has(name.toLowerCase()); index++) name = base + " (" + index + ")";
      names.set(value, name);
      used.add(name.toLowerCase());
    }
    parent = join(parent, names.get(value));
  }
  return parent;
}

async function exportClips(data) {
  const project = projectFor(data.project);
  const fields = data.fields;
  if (!Array.isArray(fields) || fields.length < 1 || fields.length > 2 ||
      fields.some(field => !Object.hasOwn(groupFields, field)) || new Set(fields).size !== fields.length) {
    fail("Choose one or two different grouping fields.");
  }
  if (!Array.isArray(data.clips) || !data.clips.length || data.clips.length > project.clips.size ||
      data.clips.some(clip => !project.clips.has(clip?.id)) ||
      new Set(data.clips.map(clip => clip.id)).size !== data.clips.length) fail("Select clips to export.");

  const parent = await directory(data.destination);
  const root = await mkdtemp(join(parent, exportPrefix));
  const bins = new Map();
  const errors = [];
  for (const row of data.clips) {
    const clip = project.clips.get(row.id);
    const values = fields.map(field => String(row[field] || unknown).trim() || unknown);
    const folder = binPath(root, values, bins);
    const target = join(folder, clip.path);
    try {
      const source = await sourceFile(project, row.id);
      await mkdir(join(target, ".."), { recursive: true });
      await copyFile(source, target, constants.COPYFILE_EXCL);
    } catch (error) {
      errors.push({ path: clip.path, reason: error.code || "Source unavailable" });
    }
  }
  return { folder: root, copied: data.clips.length - errors.length, errors };
}

async function readBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
    fail("Send JSON for this request.", 415);
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 8 * 1024 * 1024) fail("This request is too large.", 413);
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected object");
    return value;
  } catch {
    fail("The request could not be read.");
  }
}

const actions = {
  async "/api/import"(data) {
    const root = await directory(data.folder);
    const clips = await shotList(root);
    clips.sort((first, second) => first.path.localeCompare(second.path, undefined, { numeric: true }));
    const project = randomUUID();
    projects.set(project, { root, clips: new Map(clips.map(clip => [clip.id, clip])) });
    if (projects.size > 8) projects.delete(projects.keys().next().value);
    return { root, project, clips };
  },
  async "/api/analyze"(data) {
    const project = projectFor(data.project);
    const file = await sourceFile(project, data.id);
    return await analyzeClip(file, data.vision === true);
  },
  "/api/export": exportClips,
};

function sendJson(response, value, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

const server = createServer(async (request, response) => {
  try {
    if (request.headers.host !== host + ":" + server.address().port ||
        (request.headers.origin && request.headers.origin !== "http://" + request.headers.host)) {
      fail("Open Video Copilot at its local address.", 403);
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; form-action 'self'");
    const path = new URL(request.url, "http://" + host).pathname;
    if (request.method === "GET" && path === "/favicon.ico") {
      response.writeHead(204);
      return response.end();
    }
    const asset = publicFiles.get(path);
    if (request.method === "GET" && asset) {
      const [name, type] = asset;
      const content = await readFile(new URL("./public/" + name, import.meta.url));
      response.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
      return response.end(content);
    }
    if (request.method === "GET" && path === "/api/vision") return sendJson(response, await visionStatus());
    if (request.method === "POST" && Object.hasOwn(actions, path)) {
      return sendJson(response, await actions[path](await readBody(request)));
    }
    fail("This route does not exist.", 404);
  } catch (error) {
    if (!error.status) console.error(error);
    sendJson(response, { error: error.status ? error.message : "The operation failed (" + (error.code || "internal error") + ")." }, error.status || 500);
  }
});

server.listen(port, host, () => console.log("Video Copilot is running at http://" + host + ":" + server.address().port));
