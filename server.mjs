import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, join } from "node:path";
import { visionStatus } from "./media.mjs";
import { unknown } from "./public/categories.mjs";
import { clientFor, config, fail, getFrames, grouping, projectActions, projectClips, sourceFor, upload } from "./projects.mjs";

const host = "127.0.0.1";
const port = Number(process.env.PORT || 3480);
const publicFiles = new Map([
  ["/", ["./public/index.html", "text/html"]],
  ["/styles.css", ["./public/styles.css", "text/css"]],
  ["/app.mjs", ["./public/app.mjs", "text/javascript"]],
  ["/categories.mjs", ["./public/categories.mjs", "text/javascript"]],
  ["/account.mjs", ["./public/account.mjs", "text/javascript"]],
  ["/supabase.js", ["./node_modules/@supabase/supabase-js/dist/umd/supabase.js", "text/javascript"]],
]);

async function directory(path) {
  if (typeof path !== "string" || !isAbsolute(path)) fail("Enter the full path to an existing destination folder.");
  const resolved = await realpath(path).catch(() => fail("The destination could not be opened."));
  if (!(await stat(resolved)).isDirectory()) fail("The destination must be a folder.");
  return resolved;
}

function safeName(value, fallback) {
  const name = String(value || "").replace(/[\u0000-\u001f<>:"/\\|?*]/g, "-").trim()
    .slice(0, 150).replace(/[. ]+$/, "");
  if (!name) return fallback;
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name)) return "_" + name;
  return name;
}

function binPath(root, values, bins) {
  let parent = root;
  for (const value of values) {
    if (!bins.has(parent)) bins.set(parent, { names: new Map(), used: new Set() });
    const { names, used } = bins.get(parent);
    if (!names.has(value)) {
      const base = safeName(value, unknown);
      let name = base;
      for (let index = 2; used.has(name.toLowerCase()); index++) name = base + " (" + index + ")";
      names.set(value, name);
      used.add(name.toLowerCase());
    }
    parent = join(parent, names.get(value));
  }
  return parent;
}

async function copyClip(source, folder, originalName) {
  const name = safeName(originalName, "Clip");
  const suffix = extname(name);
  const stem = suffix ? name.slice(0, -suffix.length) : name;
  await mkdir(folder, { recursive: true });
  for (let index = 1; ; index++) {
    const file = index === 1 ? name : stem + " (" + index + ")" + suffix;
    try {
      return await copyFile(source, join(folder, file), constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}

async function exportClips(db, data) {
  const { record, clips } = await projectClips(db, data.project);
  const fields = grouping(data.fields);
  const ready = clips.filter(clip => clip.labels.ready);
  if (!ready.length) fail("Analyze clips before exporting the project.");
  const parent = await directory(data.destination);
  const root = await mkdtemp(join(parent, safeName(record.name, "Vlog") + " - "));
  const bins = new Map();
  const errors = [];
  for (const clip of ready) {
    const values = fields.map(field => String(clip.labels[field] || unknown).trim() || unknown);
    const folder = binPath(root, values, bins);
    try {
      await copyClip(sourceFor(record.id, clip), folder, clip.name);
    } catch (error) {
      errors.push({ path: clip.name, reason: error.code === "ENOENT" ? "Upload is unavailable on this computer" : error.code || "Copy failed" });
    }
  }
  return { folder: root, total: ready.length, copied: ready.length - errors.length, errors };
}

async function readBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
    fail("Send JSON for this request.", 415);
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 64 * 1024) fail("This request is too large.", 413);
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

const actions = { ...projectActions, "/api/export": exportClips };
const connectionOrigin = config ? new URL(config.url).origin : "";

function sendJson(response, value, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

const server = createServer({ requestTimeout: 0 }, async (request, response) => {
  try {
    if (request.headers.host !== host + ":" + server.address().port ||
        (request.headers.origin && request.headers.origin !== "http://" + request.headers.host)) {
      fail("Open Video Copilot at its local address.", 403);
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy",
      "default-src 'self'; connect-src 'self' " + connectionOrigin + "; img-src 'self' blob:; frame-ancestors 'none'; form-action 'self'");
    const { pathname, searchParams } = new URL(request.url, "http://" + host);
    if (request.method === "GET") {
      if (pathname === "/favicon.ico") {
        response.writeHead(204);
        return response.end();
      }
      const asset = publicFiles.get(pathname);
      if (asset) {
        const [name, type] = asset;
        const content = await readFile(new URL(name, import.meta.url));
        response.writeHead(200, { "Content-Type": type + "; charset=utf-8", "Cache-Control": "no-cache" });
        return response.end(content);
      }
      if (pathname === "/api/config") return sendJson(response, config);
      if (pathname === "/api/vision") return sendJson(response, await visionStatus());
      if (pathname === "/api/frames") {
        return sendJson(response, await getFrames(clientFor(request), searchParams.get("project"), searchParams.get("id")));
      }
    }
    if (request.method === "POST" && pathname === "/api/upload") {
      if (request.headers["content-type"] !== "application/octet-stream") fail("Send a video file.", 415);
      return sendJson(response, await upload(clientFor(request), searchParams.get("project"), searchParams.get("name"), request));
    }
    if (request.method === "POST" && Object.hasOwn(actions, pathname)) {
      return sendJson(response, await actions[pathname](clientFor(request), await readBody(request)));
    }
    fail("This route does not exist.", 404);
  } catch (error) {
    if (!error.status) console.error(error);
    if (!response.destroyed) sendJson(response, { error: error.status ? error.message : "The operation failed (" + (error.code || "internal error") + ")." }, error.status || 500);
  }
});

server.listen(port, host, () => console.log("Video Copilot is running at http://" + host + ":" + server.address().port));
