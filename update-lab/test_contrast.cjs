const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = fs.existsSync(path.join(__dirname, "styles.css")) ? __dirname : path.join(__dirname, "../source");
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
const lightBlock = css.match(/:root\s*\{([^}]+)\}/);
const darkBlock = css.match(/:root\[data-theme="dark"\]\s*\{([^}]+)\}/);
assert.ok(lightBlock && darkBlock, "both theme token blocks must exist");

function value(block, name) {
  const match = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `missing CSS token --${name}`);
  return match[1];
}
function luminance(hex) {
  const channels = hex.slice(1).match(/.{2}/g).map((part) => parseInt(part, 16) / 255).map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((left, right) => right - left);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
function verifyTheme(label, block) {
  const surface = value(block, "surface");
  const text = value(block, "text");
  const muted = value(block, "muted");
  const accent = value(block, "accent");
  const soft = value(block, "accent-soft");
  const success = value(block, "success");
  const error = value(block, "error");
  const focus = value(block, "focus");
  assert.ok(contrast(text, surface) >= 4.5, `${label}: body text contrast`);
  assert.ok(contrast(muted, surface) >= 4.5, `${label}: secondary text contrast`);
  assert.ok(contrast(muted, soft) >= 4.5, `${label}: status panel text contrast`);
  assert.ok(contrast(surface, accent) >= 4.5, `${label}: primary button contrast`);
  assert.ok(contrast(surface, success) >= 4.5, `${label}: completed step contrast`);
  assert.ok(contrast(surface, error) >= 4.5, `${label}: failed step contrast`);
  assert.ok(contrast(focus, surface) >= 3, `${label}: focus ring contrast`);
}
verifyTheme("light", lightBlock[1]);
verifyTheme("dark", darkBlock[1]);
console.log("PASS: light/dark text, buttons, completed and failed steps, and focus colors meet contrast thresholds");
