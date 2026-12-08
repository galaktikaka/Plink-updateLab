const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync("update.js", "utf8");
for (const state of ["checking", "downloading", "verifying", "installing", "rollback", "done", "error"])
  assert.ok(source.includes(`"${state}"`), state);
assert.doesNotMatch(source, /http:\/\/|https:\/\/|innerHTML|eval\s*\(/);
console.log("PASS: update fixture is offline and enumerates required states");

