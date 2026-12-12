import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));

const required = ["AGENTS.md", "README.md", "profile/README.md"];
const profileCopy = [
  "Build Curious Things.",
  "Columbus, OH",
  "(https://ctrlshift.engineering)",
  "https://github.com/ctrl-shift-eng/ctrlshift-site",
  "https://github.com/ctrl-shift-eng/music-lab",
  "mailto:bryan@ctrlshift.engineering",
  "Nine Yards City",
];

const privateFile = /^(?:\.env(?:\..*)?|auth\.json|id_rsa|id_ed[0-9]+|.*\.(?:key|pem|p12))$/i;
const rules = {
  emoji: /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u20e3]/u,
  host: /\b(?:tail[\da-f]{6,}|forge\.|pages\.tail|[\w.-]+\.ts\.net\b|[mai]\d+[a-z]\b)/i,
  secret: /op:\/\/|[1]password|-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{16,}|\b(?:password|token|api[_-]?key|secret)["']?\s*[:=]\s*["']?[\w-]{6,}/i,
  email: /\b(?!bryan@ctrlshift\.engineering\b(?!\.\w))[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
  social: /\b(?:x\.com|twitter\.com|youtube\.com|youtu\.be|bsky\.(?:app|social))\b|@ctrlshift[_-]?eng\b/i,
  street: /\b\d{1,6}[a-z]?\s+(?:[\w'.-]+\s+){1,5}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|way|pl|place|cir|circle|pkwy|parkway|ter|terrace|trl|trail|hwy|highway)\b/i,
  zip: /\b\d{5}\b/,
};

function hasLfsRule(text) {
  return text.split(/\r?\n/).some(line =>
    !/^\s*#/.test(line) && /\s(?:filter|diff|merge)=lfs\b/i.test(line)
  );
}

function selfTest() {
  const cases = [
    ["street", ["123", "Main", "Street"].join(" ")],
    ["street", ["9", "w.", "3rd", "ave."].join(" ")],
    ["zip", "123" + "45"],
    ["zip", "Columbus, OH " + "123" + "45-6789"],
    ["emoji", "\u{1F680}"],
    ["emoji", "\u{1F1FA}\u{1F1F8}"],
    ["emoji", "1\uFE0F\u20E3"],
    ["host", "tail" + "abcdef.ts" + ".net"],
    ["host", "m" + "2x"],
    ["host", "forge" + ".example"],
    ["host", "pages" + ".tail"],
    ["secret", "op:" + "//example"],
    ["secret", "1" + "Password"],
    ["email", "private@" + "example.org"],
    ["social", "https://x" + ".com/example"],
    ["social", "@" + "ctrlshifteng"],
    ["social", "youtube" + ".com/example"],
    ["social", "bsky" + ".app"],
  ];
  for (const [name, sample] of cases) assert.match(sample, rules[name], name);
  for (const rule of Object.values(rules)) {
    assert.doesNotMatch("Build Curious Things. Columbus, OH. bryan@ctrlshift.engineering", rule);
  }
  assert.ok(hasLfsRule("*.png filter=lfs diff=lfs merge=lfs -text"));
  assert.ok(!hasLfsRule("*.md text\n# *.png filter=lfs"));
  console.log("PASS matcher self-test");
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);
}

function check() {
  const failures = [];
  function scan(source, text) {
    for (const [name, pattern] of Object.entries(rules)) {
      if (pattern.test(text)) failures.push(`${source}: ${name}`);
    }
  }

  const files = new Set(git("ls-files", "--cached", "--others", "-z"));
  for (const file of new Set([...files, ...required])) {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat && !required.includes(file)) continue;
    if (!stat?.isFile() || privateFile.test(basename(file))) {
      failures.push(`${file}: missing, non-regular or private file`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    if (required.includes(file) && !text.trim()) failures.push(`${file}: empty`);
    scan(file, file);
    scan(file, text);
    if (basename(file) === ".gitattributes" && hasLfsRule(text)) failures.push(`${file}: Git LFS`);
    if (file === "profile/README.md") {
      for (const value of profileCopy) {
        if (!text.includes(value)) failures.push(`${file}: missing ${value}`);
      }
    }
  }

  // Small public history. Include local branches and detached HEAD, even without a remote.
  const messages = git("log", "--all", "--format=%B", "-z");
  for (const message of messages) scan("commit message", message);

  if (failures.length) {
    for (const failure of failures) console.error("FAIL", failure);
    process.exitCode = 1;
  } else {
    console.log(`PASS profile, privacy and Git LFS checks (${files.size} files, ${messages.length} commit messages)`);
  }
}

selfTest();
if (!process.argv.includes("--self-test")) check();
