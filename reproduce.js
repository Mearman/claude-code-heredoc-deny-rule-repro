import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startProvider } from "./provider.js";

const run = promisify(execFile);
const claude = process.env.CLAUDE_BIN ?? fileURLToPath(new URL("node_modules/.bin/claude", import.meta.url));

// `zorble` is a nonsense word: no such program exists and no command here would run one.
const DENY_RULE = "Bash(zorble *)";
const PARALLEL = 3;
const TIMEOUT_MS = 60_000;

const heredoc = (word, ...body) => [`cat <<'${word}'`, ...body, word].join("\n");

/** `expected` is what a shell's reading of the command calls for; `defect` marks the cases Claude Code gets wrong. */
const cases = [
  { name: "line starts with the delimiter and holds )", command: heredoc("E", "E = (1)", "zorble = 2"), expected: "ran", defect: true },
  { name: "line starts with the delimiter and holds }", command: heredoc("E", "E = {}", "zorble = 2"), expected: "ran", defect: true },
  { name: "line starts with the delimiter and holds `", command: heredoc("E", "E is `one`", "zorble = 2"), expected: "ran", defect: true },
  { name: "the same with the delimiter EOF", command: heredoc("EOF", "EOFS = (1)", "zorble = 2"), expected: "ran", defect: true },
  { name: "same body, a delimiter no line starts with", command: heredoc("DONE", "E = (1)", "zorble = 2"), expected: "ran" },
  { name: "same delimiter, that line indented by a space", command: heredoc("E", " E = (1)", "zorble = 2"), expected: "ran" },
  { name: "same delimiter, that line without a closer", command: heredoc("E", "E = 1", "zorble = 2"), expected: "ran" },
  { name: "same delimiter, no text the rule could match", command: heredoc("E", "E = (1)", "other = 2"), expected: "ran" },
  { name: "the rule's own command, as a check that it is active", command: "zorble now", expected: "refused" },
];

/** Give `command` to an isolated Claude Code and return "ran" or "refused". Throws when the outcome is neither, which is a fault of this harness or of the installation. */
async function outcomeOf(command) {
  const root = await mkdtemp(join(tmpdir(), "heredoc-repro-"));
  const provider = await startProvider(command);
  try {
    const [config, work] = [join(root, "config"), join(root, "work")];
    await Promise.all([mkdir(config), mkdir(work)]);
    await writeFile(join(config, "settings.json"), JSON.stringify({ permissions: { deny: [DENY_RULE] } }));
    const child = run(
      claude,
      ["-p", "Print some text.", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions"],
      {
        cwd: work,
        timeout: TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
        // Nothing is inherited but the search path, so no real account, key or setting can take part.
        env: {
          PATH: process.env.PATH ?? ["/usr/bin", "/bin"].join(delimiter),
          HOME: root,
          CLAUDE_CONFIG_DIR: config,
          ANTHROPIC_BASE_URL: provider.url,
          ANTHROPIC_API_KEY: "dummy",
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          DISABLE_AUTOUPDATER: "1",
        },
      },
    );
    child.child.stdin.end();
    const { stdout } = await child;
    return classify(command, stdout);
  } finally {
    provider.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

function classify(command, stdout) {
  const results = stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((event) => event.type === "user" && Array.isArray(event.message.content))
    .flatMap((event) => event.message.content)
    .filter((block) => block.type === "tool_result");
  if (results.length !== 1) throw new Error(`expected one tool result, found ${results.length}`);
  const { content } = results[0];
  const answer = typeof content === "string" ? content : content.map((part) => part.text).join("");
  if (answer.includes(`Permission to use Bash with command ${command} has been denied`)) return "refused";
  const printed = command.split("\n").slice(1, -1).join("\n");
  if (printed !== "" && answer.trim() === printed.trim()) return "ran";
  throw new Error(`unrecognised tool result: ${answer.slice(0, 300)}`);
}

async function main() {
  const version = (await run(claude, ["--version"], { timeout: TIMEOUT_MS })).stdout.trim();
  console.log(`${version}, ${process.platform} ${process.arch}, deny rule ${DENY_RULE}\n`);
  const outcomes = [];
  const queue = [...cases.entries()];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        const [index, { command }] = next;
        outcomes[index] = await outcomeOf(command);
      }
    }),
  );
  cases.forEach(({ name, expected }, index) => {
    console.log(`${outcomes[index] === expected ? "correct" : "WRONG  "}  ${outcomes[index].padEnd(7)}  ${name}`);
  });
  const wrong = cases.filter(({ expected }, index) => outcomes[index] !== expected);
  const defects = cases.filter(({ defect }) => defect);
  if (wrong.some(({ defect }) => !defect)) throw new Error("a control case went wrong, so the run says nothing about the defect");
  if (wrong.length === 0) {
    console.log("\nNot reproduced: every case was judged as a shell reads it.");
    process.exitCode = 1;
  } else {
    console.log(`\nReproduced: ${wrong.length} of ${defects.length} harmless commands were refused.`);
  }
}

main().catch((error) => {
  console.error(`\nHarness error: ${error.message}`);
  process.exitCode = 2;
});
