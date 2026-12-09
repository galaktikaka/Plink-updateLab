const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = fs.existsSync(path.join(__dirname, "update-core.js")) ? __dirname : path.join(__dirname, "../source");
const Core = require(path.join(ROOT, "update-core.js"));
const { reduce, INITIAL_STATE, ERROR_COPY, isBusy, PHASES } = Core;
const DATA_ROOT = ROOT === __dirname ? ROOT : path.join(__dirname, "..");
const fixtures = require(path.join(DATA_ROOT, "fixtures/update-scenarios.json"));
const contract = require(path.join(DATA_ROOT, "expected/state-contract.json"));
const apply = (state, type, generation, eventSequence, extra = {}) => reduce(state, { type, generation, eventSequence, ...extra });
const start = (state, scenario = "success") => reduce(state, { type: "START", scenario });
const identity = (packageId = "package-one", version = "2.0.0", shaChar = "a") => ({ packageId, version, sha256: shaChar.repeat(64) });

let state = start({ ...INITIAL_STATE });
assert.equal(state.phase, "checking");
assert.equal(state.generation, 1);
const generation = state.generation;
state = apply(state, "CHECK_OK", generation, 1, { totalBytes: 8192, packageIdentity: identity("package-one", "variant-a") });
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
const onedriveStagingRoute = Core.resolveInstallRoute({ downloadLocation: "onedrive", installLocation: "local" });
assert.equal(onedriveStagingRoute.allowed, true);
assert.equal(onedriveStagingRoute.stagingLocation, "local private staging (mock)");
assert.equal(onedriveStagingRoute.stagedFromSyncedDir, true);
assert.equal(onedriveStagingRoute.syncPathRecorded, false);
const onedriveInstallRoute = Core.resolveInstallRoute({ downloadLocation: "local", installLocation: "onedrive" });
assert.equal(onedriveInstallRoute.allowed, false);
assert.equal(onedriveInstallRoute.code, "UPDATE-SYNCED-DIR");

let interrupted = start({ ...INITIAL_STATE }, "interrupted");
const interruptedGeneration = interrupted.generation;
const firstPackage = identity("package-one", "2.0.0", "b");
interrupted = apply(interrupted, "CHECK_OK", interruptedGeneration, 1, { totalBytes: 10000, packageIdentity: firstPackage });
interrupted = apply(interrupted, "DOWNLOAD_PROGRESS", interruptedGeneration, 2, { receivedBytes: 4000 });
interrupted = apply(interrupted, "DOWNLOAD_FAILED", interruptedGeneration, 3, { code: "UPDATE-NETWORK" });
assert.equal(interrupted.phase, "error");
assert.equal(interrupted.errorAtPhase, "downloading", "the failed journey step must be recorded for the UI");
assert.equal(interrupted.receivedBytes, 4000);
const duplicateStart = start(interrupted);
assert.equal(duplicateStart.generation, interruptedGeneration + 1);
assert.equal(duplicateStart.receivedBytes, 0, "resume bytes stay detached until the new manifest is checked");
assert.equal(duplicateStart.resumeCandidate.receivedBytes, 4000);
assert.equal(isBusy(duplicateStart), true);
assert.equal(start(duplicateStart), duplicateStart, "duplicate click must not start another task");
const resumeMatched = apply(duplicateStart, "CHECK_OK", duplicateStart.generation, 1, { totalBytes: 10000, packageIdentity: firstPackage });
assert.equal(resumeMatched.receivedBytes, 4000, "retry resumes only after package identity matches");
const stale = apply(resumeMatched, "DOWNLOAD_PROGRESS", interruptedGeneration, 99, { receivedBytes: 10000 });
assert.equal(stale, resumeMatched, "late response from an old generation must be ignored");

for (const changedIdentity of [
  identity("package-two", "2.0.0", "b"),
  identity("package-one", "2.1.0", "b"),
  identity("package-one", "2.0.0", "c")
]) {
  const pending = start(interrupted);
  const reset = apply(pending, "CHECK_OK", pending.generation, 1, { totalBytes: 10000, packageIdentity: changedIdentity });
  assert.equal(reset.receivedBytes, 0, "changed package ID, version, or SHA must restart from zero");
  assert.equal(reset.details.resumeResetReason, "package_identity_changed");
  assert.equal(reset.packageIdentity.packageId, changedIdentity.packageId);
}

let integrity = start({ ...INITIAL_STATE });
integrity = apply(integrity, "CHECK_OK", integrity.generation, 1, { totalBytes: 1000, packageIdentity: identity("integrity", "3.0.0") });
integrity = apply(integrity, "DOWNLOAD_PROGRESS", integrity.generation, 2, { receivedBytes: 1000 });
integrity = apply(integrity, "VERIFY_START", integrity.generation, 3);
integrity = apply(integrity, "VERIFY_RESULT", integrity.generation, 4, { matches: false, details: { expectedSha256: "x", actualSha256: "y" } });
assert.equal(integrity.errorCode, "UPDATE-INTEGRITY");
assert.equal(integrity.errorAtPhase, "verifying", "an integrity error must point to file verification");
const freshIntegrityAttempt = start(integrity);
assert.equal(freshIntegrityAttempt.receivedBytes, 0, "integrity failure must not resume untrusted bytes");

let paused = start({ ...INITIAL_STATE });
paused = apply(paused, "CHECK_OK", paused.generation, 1, { totalBytes: 2000, packageIdentity: identity("pause", "2.0.0") });
paused = apply(paused, "DOWNLOAD_PROGRESS", paused.generation, 2, { receivedBytes: 700 });
paused = apply(paused, "PAUSE", paused.generation, 3);
assert.equal(paused.phase, "paused");
assert.equal(paused.receivedBytes, 700);
assert.equal(isBusy(paused), true, "paused download remains a single active operation");
paused = apply(paused, "RESUME", paused.generation, 4);
assert.equal(paused.phase, "downloading");
assert.equal(paused.receivedBytes, 700, "resume keeps the byte offset");

let rollback = start({ ...INITIAL_STATE });
rollback = apply(rollback, "CHECK_OK", rollback.generation, 1, { totalBytes: 100, packageIdentity: identity("rollback", "2.0.0") });
rollback = apply(rollback, "DOWNLOAD_PROGRESS", rollback.generation, 2, { receivedBytes: 100 });
rollback = apply(rollback, "VERIFY_START", rollback.generation, 3);
rollback = apply(rollback, "VERIFY_RESULT", rollback.generation, 4, { matches: true });
rollback = apply(rollback, "INSTALL_FAILED", rollback.generation, 5, { details: { reason: "synthetic" } });
assert.equal(rollback.phase, "rollback");
rollback = apply(rollback, "ROLLBACK_DONE", rollback.generation, 6);
assert.equal(rollback.phase, "done");
assert.equal(rollback.outcome, "rolled_back");
assert.equal(rollback.installedVersion, INITIAL_STATE.installedVersion);

let rollbackFailed = start({ ...INITIAL_STATE }, "rollback-failure");
rollbackFailed = apply(rollbackFailed, "CHECK_OK", rollbackFailed.generation, 1, { totalBytes: 100, packageIdentity: identity("rollback-fail", "2.0.0") });
rollbackFailed = apply(rollbackFailed, "DOWNLOAD_PROGRESS", rollbackFailed.generation, 2, { receivedBytes: 100 });
rollbackFailed = apply(rollbackFailed, "VERIFY_START", rollbackFailed.generation, 3);
rollbackFailed = apply(rollbackFailed, "VERIFY_RESULT", rollbackFailed.generation, 4, { matches: true });
rollbackFailed = apply(rollbackFailed, "INSTALL_FAILED", rollbackFailed.generation, 5, { details: { reason: "synthetic install failure" } });
rollbackFailed = apply(rollbackFailed, "ROLLBACK_FAILED", rollbackFailed.generation, 6, { details: { reason: "synthetic rollback failure" } });
assert.equal(rollbackFailed.phase, "rollback_error");
assert.equal(rollbackFailed.errorCode, "UPDATE-ROLLBACK");
assert.equal(rollbackFailed.outcome, "rollback_failed");
assert.equal(rollbackFailed.installedVersion, "unknown (mock)");
assert.equal(isBusy(rollbackFailed), true, "do not start another update while rollback state is unknown");
assert.equal(start(rollbackFailed).resumeCandidate, null, "rollback failure must not retain resume bytes");

// Terminal failures must reject a new update, not merely report a busy flag.
assert.equal(start(rollbackFailed), rollbackFailed);
const noUpdate = start({ ...INITIAL_STATE });
assert.equal(apply(noUpdate, "CHECK_NO_UPDATE", noUpdate.generation, 1).outcome, "no_update");
for (const code of ["UPDATE-NETWORK", "UPDATE-APP-RUNNING", "UPDATE-UNSUPPORTED-BUILD", "UPDATE-SYNCED-DIR"]) {
  const checking = start({ ...INITIAL_STATE });
  const failed = apply(checking, "CHECK_FAILED", checking.generation, 1, { code });
  assert.equal(failed.errorCode, code);
  assert.equal(failed.errorAtPhase, "checking");
  assert.equal(failed.installedVersion, INITIAL_STATE.installedVersion);
}
for (const code of ["UPDATE-DISK", "UPDATE-PERMISSION"]) {
  let downloading = start({ ...INITIAL_STATE });
  downloading = apply(downloading, "CHECK_OK", downloading.generation, 1, { totalBytes: 73, packageIdentity: identity("other-package", "7.3") });
  const failed = apply(downloading, "DOWNLOAD_FAILED", downloading.generation, 2, { code });
  assert.equal(failed.errorCode, code);
  assert.equal(failed.errorAtPhase, "downloading");
  assert.equal(failed.resumeCandidate, null);
}

const invalid = apply(start({ ...INITIAL_STATE }), "INSTALL_OK", 1, 1);
assert.equal(invalid.phase, "checking", "out-of-order event must not skip stages");
let invalidMetadata = start({ ...INITIAL_STATE });
invalidMetadata = apply(invalidMetadata, "CHECK_OK", invalidMetadata.generation, 1, { totalBytes: 0, packageIdentity: identity("bad-size", "2.0.0") });
assert.equal(invalidMetadata.phase, "error", "invalid metadata must fail closed");
assert.equal(invalidMetadata.errorCode, "UPDATE-METADATA");
assert.equal(invalidMetadata.errorAtPhase, "checking", "metadata errors must point to the check step");
let invalidIdentity = start({ ...INITIAL_STATE });
invalidIdentity = apply(invalidIdentity, "CHECK_OK", invalidIdentity.generation, 1, { totalBytes: 20, packageIdentity: { packageId: "missing-sha", version: "2.0.0" } });
assert.equal(invalidIdentity.phase, "error");
assert.equal(invalidIdentity.errorCode, "UPDATE-METADATA", "manifest without a SHA identity must fail closed");

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const ui = fs.readFileSync(path.join(ROOT, "update.js"), "utf8");
const scenarioValues = Array.from(html.matchAll(/<option value="([^"]+)"/g), (match) => match[1]);
for (const fixture of fixtures.scenarios) assert.ok(scenarioValues.includes(fixture.scenario), `missing scenario ${fixture.scenario}`);
for (const id of ["theme-toggle", "zoom-toggle", "scenario", "install-location", "download-location", "start-button", "retry-button", "pause-toggle", "copy-details", "details-output", "progress"]) assert.ok(html.includes(`id="${id}"`), `missing UI control ${id}`);
assert.match(html, /aria-live="polite"/);
assert.match(html, /<details/);
assert.match(fs.readFileSync(path.join(ROOT, "styles.css"), "utf8"), /data-theme="dark"/);
assert.match(fs.readFileSync(path.join(ROOT, "styles.css"), "utf8"), /is-zoomed/);
assert.match(fs.readFileSync(path.join(ROOT, "styles.css"), "utf8"), /\.steps li\.is-error \.step-number/);
assert.match(ui, /document\.documentElement\.classList\.toggle\("is-zoomed"\)/);
assert.doesNotMatch(`${html}\n${ui}`, /https?:\/\/|\bfetch\s*\(|XMLHttpRequest|innerHTML|eval\s*\(/i);
console.log("PASS: journey, identity-bound resume, package/version/SHA mismatch reset, OneDrive local-staging/refusal policy, duplicate start, stale generation, integrity fail-closed, rollback success/failure");
