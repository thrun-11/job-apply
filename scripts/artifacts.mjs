// scripts/artifacts.mjs — per-application artifact store: run directory,
// JSON step snapshots and artifact paths.
//
// Everything lives under <repo>/artifacts (gitignored), NOT under ~/.jobapply,
// because the Chrome upload tool only accepts paths inside the project.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Default root for all run artifacts: <repo>/artifacts. */
export const ARTIFACTS_ROOT = path.join(HERE, '..', 'artifacts');

/** Replace anything unsafe for a filename component with an underscore. */
function slug(value) {
  return String(value ?? '').replace(/[^\w.-]+/g, '_');
}

/**
 * Resolve and create the artifact directory for one application:
 * `<root>/<appId>`, where `root` defaults to `<repo>/artifacts`.
 */
export function runDir(appId, { root } = {}) {
  const dir = path.join(root ?? ARTIFACTS_ROOT, slug(appId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Write a pretty JSON snapshot of one application step to the run directory.
 *
 * The file is `<root>/<appId>/<step>.json` and holds `{step, at, ...data}`,
 * where `at` is the ISO timestamp of the write. Returns the file path.
 */
export function writeSnapshot(appId, step, data = {}, { root } = {}) {
  const file = path.join(runDir(appId, { root }), `${slug(step)}.json`);
  const snapshot = { step, at: new Date().toISOString(), ...data };
  fs.writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  return file;
}

/** Path for a named artifact (PDF, screenshot, ...) in an application's run directory. */
export function artifactPath(appId, filename) {
  return path.join(ARTIFACTS_ROOT, slug(appId), String(filename));
}
