import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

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
const commitEmail = /^(?:bryan@ctrlshift\.engineering|[\w.+-]+@users\.noreply\.github\.com)$/i;
const US_STATE_CODES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
const STATE_ZIP_RE = new RegExp(String.raw`\b(?:${US_STATE_CODES}),?[ \t]+\d{5}(?:-\d{4})?(?!\w|\.\d)`);
const rules = {
  emoji: /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u20e3]/u,
  host: /\b(?:tail[\da-f]{6,}|forge\.|pages\.tail|[\w.-]+\.ts\.net\b|[mai]\d+[a-z]\b)/i,
  secret: /op:\/\/|[1]password|-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{16,}|\b(?:password|token|api[_-]?key|secret)["']?\s*[:=]\s*["']?[\w-]{6,}/i,
  email: /\b(?!bryan@ctrlshift\.engineering\b(?!\.\w))[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
  social: /\b(?:x\.com|twitter\.com|youtube\.com|youtu\.be|bsky\.(?:app|social))\b|@ctrlshift[_-]?eng\b/i,
  street: /\b\d{1,6}[A-Za-z]?[ \t]+(?i:[NSEW]\.?[ \t]+)?(?:(?:[A-Z][A-Za-z0-9'.-]*|\d+(?i:st|nd|rd|th))[ \t]+){1,4}(?i:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Boulevard|Ct|Court|Way|Pl|Place|Cir|Circle|Pkwy|Parkway|Ter|Terrace|Trl|Trail|Hwy|Highway)\b\.?/,
  zip: /\b\d{5}\b/,
};

const messageRules = {
  ...rules,
  email: /\b(?!(?:bryan@ctrlshift\.engineering|noreply@anthropic\.com|[\w.+-]+@users\.noreply\.github\.com)\b(?!\.\w))[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
  zip: STATE_ZIP_RE,
};

function hasLfsRule(text) {
  return text.split(/\r?\n/).some(line =>
    !/^\s*#/.test(line) && /\s(?:filter|diff|merge)=lfs\b/i.test(line)
  );
}

function selfTest() {
  const cases = [
    ["street", ["123", "Main", "Street"].join(" ")],
    ["street", ["9", "W.", "3rd", "Ave."].join(" ")],
    ["street", ["123", "MAIN", "ST"].join(" ")],
    ["street", ["9", "w.", "3rd", "ave."].join(" ")],
    ["street", ["12B", "Example", "Road"].join(" ")],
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
    ["email", "noreply@" + "anthropic.com"],
    ["email", "private@" + "example.org"],
    ["email", "example@" + "users.noreply.github.com"],
    ["social", "https://x" + ".com/example"],
    ["social", "@" + "ctrlshifteng"],
    ["social", "youtube" + ".com/example"],
    ["social", "bsky" + ".app"],
  ];
  for (const [name, sample] of cases) assert.match(sample, rules[name], name);
  for (const prose of ["1 more way", "2 links in place", "3 lines drive the layout", "1\nway", "1 Main\nStreet"]) {
    assert.doesNotMatch(prose, rules.street);
  }
  for (const rule of Object.values(rules)) {
    assert.doesNotMatch("Build Curious Things. Columbus, OH. bryan@ctrlshift.engineering", rule);
  }
  assert.ok(hasLfsRule("*.png filter=lfs diff=lfs merge=lfs -text"));
  assert.ok(!hasLfsRule("*.md text\n# *.png filter=lfs"));
  console.log("PASS matcher self-test");
}

function gitAt(cwd, env = process.env) {
  return function git(...args) {
    return execFileSync("git", ["--no-replace-objects", ...args], {
      cwd, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    });
  };
}

function records(output) {
  return output.split("\0").filter(Boolean);
}

function scan(failures, source, text, patterns = rules) {
  for (const [name, pattern] of Object.entries(patterns)) {
    if (pattern.test(text)) failures.push(`${source}: ${name}`);
  }
}

function scanFile(failures, source, file, text) {
  scan(failures, source, file);
  scan(failures, source, text);
  if (basename(file) === ".gitattributes" && hasLfsRule(text)) failures.push(`${source}: Git LFS rule`);
  if (text.startsWith("version https://git-lfs.github.com/spec/")) failures.push(`${source}: Git LFS pointer`);
}

function scanGit(git, failures) {
  const seen = new Set();
  function inspect(source, entries) {
    for (const entry of records(entries)) {
      const tab = entry.indexOf("\t");
      const file = entry.slice(tab + 1);
      // Index records contain mode, object, stage. Tree records contain mode, type, object.
      const [mode, middle, last] = entry.slice(0, tab).split(" ");
      const oid = source === "index" ? middle : last;
      const key = `${mode} ${oid}\t${file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = `${source} ${file}`;
      if (!["100644", "100755"].includes(mode) || privateFile.test(basename(file))) {
        failures.push(`${label}: non-regular or private file`);
        continue;
      }
      scanFile(failures, label, file, git("cat-file", "blob", oid));
    }
  }

  inspect("index", git("ls-files", "--stage", "-z"));
  const commits = records(git("log", "--all", "-z", "--format=%H%n%an%n%ae%n%cn%n%ce%n%B"));
  for (const record of commits) {
    const [hash, author, authorEmail, committer, committerEmail, ...message] = record.split("\n");
    if (!commitEmail.test(authorEmail)) failures.push(`${hash}: author email`);
    if (!commitEmail.test(committerEmail)) failures.push(`${hash}: committer email`);
    scan(failures, hash, [author, committer].join("\n"));
    scan(failures, hash, message.join("\n"), messageRules);
    inspect(hash, git("ls-tree", "-rz", hash));
  }
  return commits.length;
}

function gitSelfTest() {
  const dir = mkdtempSync(join(tmpdir(), "profile-check-"));
  try {
    // Isolate the fixture from the caller's index, identities and hooks.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
    const fixtureEnv = {
      ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Example", GIT_COMMITTER_NAME: "Example",
      GIT_AUTHOR_EMAIL: "bryan@ctrlshift.engineering",
      GIT_COMMITTER_EMAIL: "123+example@" + "users.noreply.github.com",
    };
    const git = gitAt(dir, fixtureEnv);
    git("init", "-q");
    function findings() {
      const failures = [];
      scanGit(git, failures);
      return failures;
    }
    git("commit", "--allow-empty", "-qm", "Use " + "441" + "00 Hz for #" + "123" + "45",
      "-m", "Co-Authored-By: Example <noreply@" + "anthropic.com>\n" +
        "Co-Authored-By: Example <123+example@" + "users.noreply.github.com>");
    assert.deepEqual(findings(), []);

    const fixtures = [
      ["sample.md", "private@" + "example.org", "email"],
      [".gitattributes", "*.png filter=lfs", "Git LFS rule"],
      ["pointer", "version https://git-lfs.github.com/spec/v1\n", "Git LFS pointer"],
      ["m" + "2x.txt", "Clean text", "host"],
    ];
    for (const [file, text] of fixtures) writeFileSync(join(dir, file), text);
    git("add", ".");
    for (const [file] of fixtures) writeFileSync(join(dir, file), "Clean text");
    const staged = findings();
    for (const [file, , rule] of fixtures) assert.ok(staged.includes(`index ${file}: ${rule}`));

    git("commit", "-qm", "First version", "--author=Example <private@" + "example.org>");
    const first = git("rev-parse", "HEAD").trim();
    git("rm", "-qf", "--", ...fixtures.map(([file]) => file));
    fixtureEnv.GIT_COMMITTER_EMAIL = "private@" + "gmail.com";
    git("commit", "-qm", "Remove example", "-m", "ssh m" + "2x",
      "-m", "OH " + "123" + "45.\nCo-Authored-By: Example <private@" + "example.org>");
    const last = git("rev-parse", "HEAD").trim();
    const history = findings();
    for (const [file, , rule] of fixtures) assert.ok(history.includes(`${first} ${file}: ${rule}`));
    assert.ok(history.includes(`${first}: author email`));
    assert.ok(history.includes(`${last}: committer email`));
    assert.ok(history.includes(`${last}: host`));
    assert.ok(history.includes(`${last}: zip`));
    assert.ok(history.includes(`${last}: email`));
    console.log("PASS staged blobs, deleted history and commit email self-test");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function check() {
  const git = gitAt(root);
  const failures = [];
  const files = new Set(records(git("ls-files", "--cached", "--others", "-z")));
  for (const file of new Set([...files, ...required])) {
    const path = join(root, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat && !required.includes(file)) continue;
    if (!stat?.isFile() || privateFile.test(basename(file))) {
      failures.push(`${file}: missing, non-regular or private file`);
      continue;
    }
    const text = readFileSync(path, "utf8");
    if (required.includes(file) && !text.trim()) failures.push(`${file}: empty`);
    scanFile(failures, file, file, text);
    if (file === "profile/README.md") {
      for (const value of profileCopy) {
        if (!text.includes(value)) failures.push(`${file}: missing ${value}`);
      }
    }
  }

  const commits = scanGit(git, failures);
  if (failures.length) {
    for (const failure of failures) console.error("FAIL", failure);
    process.exitCode = 1;
  } else {
    console.log(`PASS profile, privacy and Git LFS checks (${files.size} files, index, ${commits} commit${commits === 1 ? "" : "s"})`);
  }
}

selfTest();
if (process.argv.includes("--self-test")) gitSelfTest();
else check();
