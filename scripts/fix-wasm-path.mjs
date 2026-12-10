import { readFile, writeFile } from "node:fs/promises";

// zeroperl-ts 1.0.10 passes a file URL pathname to readFile on Windows.
// Pass the URL itself so Node correctly decodes the drive letter and escaped spaces.
if (process.platform === "win32") {
  const moduleUrl = new URL(import.meta.resolve("@6over3/zeroperl-ts"));
  const source = await readFile(moduleUrl, "utf8");
  const original = "n(t)).buffer";
  const fixed = "n(new URL(q,import.meta.url))).buffer";
  if (!source.includes(fixed)) {
    if (source.split(original).length !== 2) {
      throw new Error("Check the zeroperl-ts Windows path fix after updating dependencies.");
    }
    await writeFile(moduleUrl, source.replace(original, fixed));
  }
}
