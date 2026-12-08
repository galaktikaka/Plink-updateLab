const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = fs.existsSync(path.join(__dirname, "update-core.js")) ? __dirname : path.join(__dirname, "../source");
const Core = require(path.join(ROOT, "update-core.js"));
const { reduce, INITIAL_STATE, ERROR_COPY, isBusy, PHASES } = Core;
const fixtures = require(path.join(ROOT, "fixtures/update-scenarios.json"));
const contract = require(path.join(ROOT, "expected/state-contract.json"));
const apply = (state, type, generation, eventSequence, extra = {}) => reduce(state, { type, generation, eventSequence, ...extra });
const start = (state, scenario = "success") => reduce(state, { type: "START", scenario });

let state = start({ ...INITIAL_STATE });
assert.equal(state.phase, "checking");
assert.equal(state.generation, 1);
const generation = state.generation;
state = apply(state, "CHECK_OK", generation, 1, { totalBytes: 8192, targetVersion: "variant-a" });
assert.equal(state.phase, "downloading");
state = apply(state, "DOWNLOAD_PROGRESS", generation, 2, { receivedBytes: 2048 });
assert.equal(state.receivedBytes, 2048);
state = apply(state, "DOWNLOAD_PROGRESS", generation, 3, { receivedBytes: 1024 });
assert.equal(state.receivedBytes, 2048, "progress must not go backwards");
state = apply(state, "DOWNLOAD_PROGRESS", generation, 4, { receivedBytes: 90000 });
assert.equal(state.receivedBytes, 8192, "progress must be bounded by total bytes");
state = apply(state, "VERIFY_START", generation, 5);
assert.equal(state.phase, "verifying");
state = apply(state, "VERIFY_RESULT", generation, 6, { matches: true });
assert.equal(state.phase, "installing");
state = apply(state, "INSTALL_OK", generation, 7);
assert.equal(state.phase, "done");
assert.equal(state.outcome, "installed");
assert.equal(state.installedVersion, "variant-a");

for (const code of fixtures.requiredErrorCodes) {
  assert.ok(ERROR_COPY[code], `missing user copy for ${code}`);
  assert.ok(ERROR_COPY[code].title && ERROR_COPY[code].message && ERROR_COPY[code].action);
}
assert.deepEqual(PHASES, contract.phases);
assert.doesNotMatch(JSON.stringify(ERROR_COPY), /HTTP 400/i);
assert.doesNotMatch(JSON.stringify(ERROR_COPY["UPDATE-INTEGRITY"]), /disable|отключите|отключить/i);

let interrupted = start({ ...INITIAL_STATE }, "interrupted");
const interruptedGeneration = interrupted.generation;
interrupted = apply(interrupted, "CHECK_OK", interruptedGeneration, 1, { totalBytes: 10000 });
interrupted = apply(interrupted, "DOWNLOAD_PROGRESS", interruptedGeneration, 2, { receivedBytes: 4000 });
interrupted = apply(interrupted, "DOWNLOAD_FAILED", interruptedGeneration, 3, { code: "UPDATE-NETWORK" });
assert.equal(interrupted.phase, "error");
assert.equal(interrupted.receivedBytes, 4000);
const duplicateStart = start(interrupted);
assert.equal(duplicateStart.generation, interruptedGeneration + 1);
assert.equal(duplicateStart.receivedBytes, 4000, "network retry must resume received bytes");
assert.equal(isBusy(duplicateStart), true);
assert.equal(start(duplicateStart), duplicateStart, "duplicate click must not start another task");
const stale = apply(duplicateStart, "CHECK_OK", interruptedGeneration, 99, { totalBytes: 10000 });
assert.equal(stale, duplicateStart, "late response from an old generation must be ignored");

let integrity = start({ ...INITIAL_STATE });
integrity = apply(integrity, "CHECK_OK", integrity.generation, 1, { totalBytes: 1000 });
integrity = apply(integrity, "DOWNLOAD_PROGRESS", integrity.generation, 2, { receivedBytes: 1000 });
integrity = apply(integrity, "VERIFY_START", integrity.generation, 3);
integrity = apply(integrity, "VERIFY_RESULT", integrity.generation, 4, { matches: false, details: { expectedSha256: "x", actualSha256: "y" } });
assert.equal(integrity.errorCode, "UPDATE-INTEGRITY");
const freshIntegrityAttempt = start(integrity);
assert.equal(freshIntegrityAttempt.receivedBytes, 0, "integrity failure must not resume untrusted bytes");

let paused = start({ ...INITIAL_STATE });
paused = apply(paused, "CHECK_OK", paused.generation, 1, { totalBytes: 2000 });
paused = apply(paused, "DOWNLOAD_PROGRESS", paused.generation, 2, { receivedBytes: 700 });
paused = apply(paused, "PAUSE", paused.generation, 3);
assert.equal(paused.phase, "paused");
assert.equal(paused.receivedBytes, 700);
assert.equal(isBusy(paused), true, "paused download remains a single active operation");
paused = apply(paused, "RESUME", paused.generation, 4);
assert.equal(paused.phase, "downloading");
assert.equal(paused.receivedBytes, 700, "resume keeps the byte offset");

let rollback = start({ ...INITIAL_STATE });
rollback = apply(rollback, "CHECK_OK", rollback.generation, 1, { totalBytes: 100 });
rollback = apply(rollback, "DOWNLOAD_PROGRESS", rollback.generation, 2, { receivedBytes: 100 });
rollback = apply(rollback, "VERIFY_START", rollback.generation, 3);
rollback = apply(rollback, "VERIFY_RESULT", rollback.generation, 4, { matches: true });
rollback = apply(rollback, "INSTALL_FAILED", rollback.generation, 5, { details: { reason: "synthetic" } });
assert.equal(rollback.phase, "rollback");
rollback = apply(rollback, "ROLLBACK_DONE", rollback.generation, 6);
assert.equal(rollback.phase, "done");
assert.equal(rollback.outcome, "rolled_back");
assert.equal(rollback.installedVersion, INITIAL_STATE.installedVersion);

const invalid = apply(start({ ...INITIAL_STATE }), "INSTALL_OK", 1, 1);
assert.equal(invalid.phase, "checking", "out-of-order event must not skip stages");
let invalidMetadata = start({ ...INITIAL_STATE });
invalidMetadata = apply(invalidMetadata, "CHECK_OK", invalidMetadata.generation, 1, { totalBytes: 0 });
assert.equal(invalidMetadata.phase, "error", "invalid metadata must fail closed");
assert.equal(invalidMetadata.errorCode, "UPDATE-METADATA");

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const ui = fs.readFileSync(path.join(ROOT, "update.js"), "utf8");
const scenarioValues = Array.from(html.matchAll(/<option value="([^"]+)"/g), (match) => match[1]);
for (const fixture of fixtures.scenarios) assert.ok(scenarioValues.includes(fixture.scenario), `missing scenario ${fixture.scenario}`);
for (const id of ["theme-toggle", "zoom-toggle", "scenario", "install-location", "start-button", "retry-button", "pause-toggle", "copy-details", "details-output", "progress"]) assert.ok(html.includes(`id="${id}"`), `missing UI control ${id}`);
assert.match(html, /aria-live="polite"/);
assert.match(html, /<details/);
assert.match(fs.readFileSync(path.join(ROOT, "styles.css"), "utf8"), /data-theme="dark"/);
assert.match(fs.readFileSync(path.join(ROOT, "styles.css"), "utf8"), /is-zoomed/);
assert.match(ui, /document\.documentElement\.classList\.toggle\("is-zoomed"\)/);
assert.doesNotMatch(`${html}\n${ui}`, /https?:\/\/|\bfetch\s*\(|XMLHttpRequest|innerHTML|eval\s*\(/i);
console.log("PASS: journey, copy, progress bounds, resume, duplicate start, stale generation, integrity fail-closed, and rollback");
