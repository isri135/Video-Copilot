import { createClient } from "@supabase/supabase-js";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { analyzeClip } from "./media.mjs";
import { cleanLabels, groupFields, unknown } from "./public/categories.mjs";

const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
const workspace = fileURLToPath(new URL("./.video-copilot/", import.meta.url));
const extensions = new Set([".mp4", ".mov", ".m4v", ".mxf", ".mts", ".m2ts", ".avi", ".mkv", ".webm", ".crm"]);

export function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function isPublicKey(value) {
  if (value?.startsWith("sb_publishable_")) return true;
  try {
    return JSON.parse(Buffer.from(value.split(".")[1], "base64url")).role === "anon";
  } catch {
    return false;
  }
}

export const config = url && isPublicKey(key) ? { url, key } : null;

export function clientFor(request) {
  if (!config) fail("Set up the Supabase connection to continue.", 503);
  const token = /^Bearer ([\w.-]+)$/.exec(request.headers.authorization || "")?.[1];
  if (!token) fail("Sign in to continue.", 401);
  return createClient(url, key, {
    accessToken: async () => token,
    realtime: { transport: WebSocket },
  });
}

function result(query) {
  if (query.error) {
    const { code } = query.error;
    if (["PGRST301", "PGRST303", "42501"].includes(code)) fail("Your session cannot access this project. Sign in again.", 403);
    if (["42P01", "PGRST205"].includes(code)) fail("Apply the project migration in Supabase before continuing.", 503);
    console.error("Supabase request failed", code);
    fail("Supabase could not save or load the project.", 502);
  }
  return query.data;
}

export function grouping(fields) {
  if (!Array.isArray(fields) || fields.length < 1 || fields.length > 2 ||
      fields.some(field => !Object.hasOwn(groupFields, field)) || new Set(fields).size !== fields.length) {
    fail("Choose one or two different grouping fields.");
  }
  return fields;
}

async function project(db, id) {
  const record = result(await db.from("vlog_projects").select("id,name,grouping,created_at").eq("id", id).maybeSingle());
  if (!record) fail("Project could not be found.", 404);
  return record;
}

function mediaPath(project, clip) {
  // Both identifiers come from UUID columns after an ownership-filtered query.
  const extension = extname(clip.name).toLowerCase();
  if (!extensions.has(extension)) fail("This clip has an unsupported file type.");
  return join(workspace, project, clip.id + extension);
}

function previewPath(project, clip) {
  return mediaPath(project, clip) + ".frames.json";
}

function present(clip) {
  return { ...clip.labels, id: clip.id, name: clip.name, path: clip.name };
}

export async function projectClips(db, id) {
  const record = await project(db, id);
  const clips = [];
  const pageSize = 500;
  for (let offset = 0;; offset += pageSize) {
    const page = result(await db.from("vlog_clips").select("id,name,labels")
      .eq("project_id", id).order("created_at").order("id").range(offset, offset + pageSize - 1));
    clips.push(...page);
    if (page.length < pageSize) break;
  }
  return { record, clips };
}

async function findClip(db, projectId, id) {
  if (typeof projectId !== "string" || !/^[a-f0-9-]{36}$/i.test(projectId)) fail("Invalid project.");
  const clip = result(await db.from("vlog_clips").select("id,name,labels")
    .eq("project_id", projectId).eq("id", id).maybeSingle());
  if (!clip) fail("Clip could not be found.", 404);
  return clip;
}

async function saveLabels(db, id, labels) {
  return present(result(await db.from("vlog_clips").update({ labels }).eq("id", id).select("id,name,labels").single()));
}

export async function upload(db, id, filename, request) {
  const record = await project(db, id);
  const name = basename(filename || "").trim();
  if (name !== filename || name.length > 240 || /[\u0000-\u001f<>:"/\\|?*]/.test(name) ||
      !extensions.has(extname(name).toLowerCase())) fail("Choose a supported video file with a valid filename.");
  const clip = { id: randomUUID(), name, project_id: record.id };
  const file = mediaPath(record.id, clip);
  await mkdir(join(workspace, record.id), { recursive: true });
  try {
    await pipeline(request, createWriteStream(file, { flags: "wx" }));
  } catch (error) {
    await rm(file, { force: true }).catch(() => {});
    throw error;
  }
  // Retain the file if the database response is lost after a successful insert.
  return present(result(await db.from("vlog_clips").insert(clip).select("id,name,labels").single()));
}

export async function getFrames(db, id, clipId) {
  const clip = await findClip(db, id, clipId);
  try {
    return JSON.parse(await readFile(previewPath(id, clip), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export const projectActions = {
  async "/api/projects"(db, data) {
    const offset = Number.isSafeInteger(data.offset) && data.offset >= 0 ? data.offset : 0;
    return result(await db.from("vlog_projects").select("id,name,grouping,created_at")
      .order("created_at", { ascending: false }).order("id").range(offset, offset + 29));
  },
  async "/api/create"(db, data) {
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name || name.length > 100) fail("Enter a project name of up to 100 characters.");
    return result(await db.from("vlog_projects").insert({ name }).select("id,name,grouping,created_at").single());
  },
  async "/api/open"(db, data) {
    const { record, clips } = await projectClips(db, data.project);
    return { ...record, clips: clips.map(present) };
  },
  async "/api/grouping"(db, data) {
    const record = await project(db, data.project);
    return result(await db.from("vlog_projects").update({ grouping: grouping(data.fields) })
      .eq("id", record.id).select("id").single());
  },
  async "/api/analyze"(db, data) {
    const clip = await findClip(db, data.project, data.id);
    const { frames, ...labels } = await analyzeClip(mediaPath(data.project, clip), data.vision === true);
    if (frames.length) await writeFile(previewPath(data.project, clip), JSON.stringify(frames));
    const saved = await saveLabels(db, clip.id, {
      ...labels, ready: true, withVision: data.vision === true, hasFrames: frames.length > 0,
    });
    return { ...saved, frames };
  },
  async "/api/labels"(db, data) {
    const clip = await findClip(db, data.project, data.id);
    const labels = { ...clip.labels, ...cleanLabels(data.labels) };
    for (const field of ["camera", "lens", "focalLength"]) {
      const value = data.labels?.[field];
      labels[field] = typeof value === "string" ? value.trim().slice(0, 200) || unknown : unknown;
    }
    labels.lensType = groupFields.lensType.options.includes(data.labels?.lensType) ? data.labels.lensType : unknown;
    if (labels.lens !== clip.labels.lens) labels.lensSource = "Manual";
    labels.review = data.reviewed !== true;
    labels.manual = true;
    return saveLabels(db, clip.id, labels);
  },
};

export function sourceFor(project, clip) {
  return mediaPath(project, clip);
}
