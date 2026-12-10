import { execFile } from "node:child_process";
import { openAsBlob } from "node:fs";
import { lstat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";
import ffprobe from "ffprobe-static";
import { parseMetadata } from "@uswriting/exiftool";
import { cleanLabels, contextFields, sampleRatios, unknown } from "./public/categories.mjs";

const run = promisify(execFile);
const commandOptions = { windowsHide: true, timeout: 45000, maxBuffer: 2 * 1024 * 1024 };
const model = process.env.VIDEO_COPILOT_MODEL || "gemma3:4b";
const ollama = "http://127.0.0.1:11434";

function tag(...values) {
  return values.find(value => typeof value === "string" && value.trim() &&
    !/^(?:unknown\b|none$|n\/a$|[-.\d\s]+$)/i.test(value.trim()))?.trim();
}

const requestedTags = ["LensModel", "CameraLensModel", "LensID", "LensType", "Lens",
  "CameraModelName", "CameraModel", "Model", "FocalLength", "CameraFocalLength",
  "DateTimeOriginal", "CreationDate", "CreateDate"].map(name => "-" + name);
let metadataQueue = Promise.resolve();

function readTags(file) {
  // The WASM wrapper reuses a Perl interpreter and output buffers across calls.
  const read = metadataQueue.then(async () => {
    const data = await openAsBlob(file);
    const result = await parseMetadata({ name: "clip" + extname(file), data }, {
      args: ["-json", "-q", "-q", ...requestedTags],
      transform: JSON.parse,
    });
    if (!result.success) throw new Error("ExifTool could not read the metadata.");
    return result.data[0] || {};
  });
  metadataQueue = read.catch(() => {});
  return read;
}

async function readMetadata(file) {
  const metadata = await readTags(file).catch(() => null);
  const suffix = extname(file);
  const sidecars = [file + ".xmp", join(dirname(file), basename(file, suffix) + ".xmp")];
  for (const sidecar of sidecars) {
    const entry = await lstat(sidecar).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!entry?.isFile()) continue;
    const tags = await readTags(sidecar).catch(() => null);
    if (tags) return { metadata: metadata || {}, sidecar: tags };
  }
  if (!metadata) throw new Error("No metadata could be read.");
  return { metadata, sidecar: {} };
}

export function gearLabels(metadata, sidecar) {
  const sources = [metadata, sidecar];
  const lensTags = tags => tag(tags.LensModel, tags.CameraLensModel, tags.LensID, tags.LensType, tags.Lens);
  const embedded = lensTags(metadata);
  const lens = embedded || lensTags(sidecar);
  const focalLength = sources.map(tags => tags.FocalLength ?? tags.CameraFocalLength).find(value =>
    (typeof value === "number" && value > 0) ||
    (typeof value === "string" && /^\d+(\.\d+)?\s*mm$/i.test(value.trim()) && parseFloat(value) > 0));
  const range = lens?.match(/(\d+(?:\.\d+)?)\s*(?:mm\s*)?[-–]\s*(\d+(?:\.\d+)?)\s*mm\b/i);
  const single = lens?.match(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*mm\b/i);
  const lensType = range ? (Number(range[1]) === Number(range[2]) ? "Prime" : "Zoom") :
    single ? "Prime" : unknown;

  return {
    camera: tag(metadata.CameraModelName, metadata.CameraModel, metadata.Model,
      sidecar.CameraModelName, sidecar.CameraModel, sidecar.Model) || unknown,
    lens: lens || unknown,
    lensSource: embedded ? "Embedded metadata" : lens ? "XMP sidecar" : unknown,
    lensType,
    focalLength: focalLength != null ? Number.parseFloat(focalLength) + " mm" :
      unknown,
    captured: [metadata.DateTimeOriginal, metadata.CreationDate, metadata.CreateDate]
      .find(value => typeof value === "string" && /^(?!0000)\d{4}:\d{2}:\d{2}/.test(value)) || "",
  };
}

async function sampleFrames(file) {
  const { stdout } = await run(ffprobe.path, [
    "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "V:0", "-show_entries", "stream=duration:format=duration", "-of", "json", file,
  ], commandOptions);
  const { streams, format } = JSON.parse(stdout);
  if (!streams?.length) throw new Error("No decodable video stream was found.");
  const duration = [streams[0].duration, format?.duration].map(Number).find(value => value > 0 && Number.isFinite(value));
  if (!duration) throw new Error("Could not determine the clip duration.");

  const frames = [];
  for (const ratio of sampleRatios) {
    const time = duration * ratio;
    try {
      const { stdout: image } = await run(ffmpeg, [
        "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file,pipe", "-ss", time.toFixed(6), "-i", file,
        "-map", "0:V:0", "-an", "-sn", "-dn", "-frames:v", "1", "-vf",
        "scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-q:v", "4", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1",
      ], { ...commandOptions, encoding: "buffer" });

      if (image.length) frames.push({ ratio, time, image: image.toString("base64") });
    } catch {
      // Keep any other available previews for manual review.
    }
  }
  return { duration, frames };
}

const schema = {
  type: "object",
  properties: {
    ...Object.fromEntries(Object.entries(contextFields).map(([key, { options }]) =>
      [key, { type: "string", enum: options }])),
    notes: { type: "string" },
  },
  required: [...Object.keys(contextFields), "notes"],
  additionalProperties: false,
};

const prompt = [
  "Label this clip using these three frames from 25%, 50%, and 75% of its duration, in order.",
  "Give one vlog segment, visible location type, and shot size. Use Mixed for visible changes across frames.",
  "Use Unknown when the frames do not provide enough evidence. Use Other for recognizable footage outside the options. Use Talking head for someone visibly addressing camera and B-roll / cutaway for illustrative scenery or details. Do not assume a clip is an intro or outro without visible evidence.",
  "Distinguish framing (e.g. Medium means roughly waist-up) from the actual focal length or lens.",
  "Write one short observation about visible subjects or activity. Do not identify people, infer an address, or infer speech from audio.",
].join(" ");

export async function visionStatus() {
  try {
    const response = await fetch(ollama + "/api/tags", { signal: AbortSignal.timeout(2500), redirect: "error" });
    if (!response.ok) throw new Error("Ollama is unavailable.");
    const { models } = await response.json();
    const ready = models.some(entry => entry.name === model || entry.model === model);
    return { ready, model, detail: ready ? "Local AI ready" : "Download the vision model to enable auto-labeling." };
  } catch {
    return { ready: false, model, detail: "Start Ollama to enable auto-labeling." };
  }
}

async function classify(frames) {
  const response = await fetch(ollama + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(180000),
    redirect: "error",
    body: JSON.stringify({
      model,
      stream: false,
      format: schema,
      options: { temperature: 0 },
      messages: [{ role: "user", content: prompt, images: frames.map(frame => frame.image) }],
    }),
  });
  if (!response.ok) throw new Error("Ollama returned HTTP " + response.status + ".");
  const data = await response.json();
  return cleanLabels(JSON.parse(data.message.content));
}

export async function analyzeClip(file, useVision) {
  const [gear, samples] = await Promise.allSettled([readMetadata(file), sampleFrames(file)]);
  const issues = [];
  const metadata = gear.status === "fulfilled" ? gear.value : { metadata: {}, sidecar: {} };
  if (gear.status === "rejected") issues.push("Could not read camera metadata.");
  const { duration, frames } = samples.status === "fulfilled" ? samples.value : { duration: null, frames: [] };
  if (frames.length !== sampleRatios.length) issues.push("Some or all sample frames are unavailable.");
  let labels = cleanLabels();
  if (useVision && frames.length === sampleRatios.length) {
    try {
      labels = await classify(frames);
    } catch {
      issues.push("Auto-labeling failed. Check that Ollama is running with the configured vision model.");
    }
  }
  const review = !useVision || issues.length > 0 ||
    Object.keys(contextFields).some(key => [unknown, "Mixed"].includes(labels[key]));
  return { ...gearLabels(metadata.metadata, metadata.sidecar), ...labels, duration, frames, issues, review };
}
