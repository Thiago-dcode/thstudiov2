/**
 * PreToolUse guard for Antigravity orchestration subagents (`.agents/agents/*.md`).
 *
 * Mirrors `.claude/hooks/guard.mjs` using Antigravity's camelCase hook protocol:
 *   - stdin:  { toolCall: { name, args }, cwd, workspacePaths, ... }
 *   - stdout: { decision: "deny", reason: "..." } (exit 0) to block, or {} to allow.
 *
 * Modes (passed as argv[2]):
 *   work  - may only write handoff files under `.claude/work/`           (planner, reviewer)
 *   tests - `.claude/work/` plus test files (*.spec.ts, *.test.ts, ...)  (test-writer)
 *   api   - everything except web-owned paths                            (api-builder)
 *   web   - everything except api-owned paths (incl. common-lib)         (web-builder)
 *   bash  - blocks git commands that rewrite history or discard changes  (all agents)
 */
import path from 'node:path';

const WORK = /^\.claude\/work\//;
const TESTS = /(\.spec\.tsx?|\.e2e-spec\.ts|\.test\.tsx?)$|\/__tests__\//;
const WEB_OWNED = /^(apps\/web|packages\/ui|packages\/frontend-lib)\//;
const API_OWNED = /^(apps\/api|apps\/worker|packages\/database|packages\/backend-lib|packages\/common-lib)\//;
const DESTRUCTIVE_GIT =
  /\bgit\s+(commit|push|reset|checkout|switch|restore|stash|clean|rebase|merge|cherry-pick|revert|branch\s+-[dD]|tag)\b/;

const mode = process.argv[2];
let raw = '';
for await (const chunk of process.stdin) raw += chunk;

let input = {};
try {
  input = JSON.parse(raw || '{}');
} catch {
  process.stdout.write('{}\n');
  process.exit(0);
}

const toolCall = input.toolCall ?? {};
const args = toolCall.args ?? {};

function deny(reason) {
  process.stdout.write(JSON.stringify({ decision: 'deny', reason: `[guard:${mode}] ${reason}` }) + '\n');
  process.exit(0);
}

function allow() {
  process.stdout.write('{}\n');
  process.exit(0);
}

if (mode === 'bash') {
  const command = String(args.CommandLine ?? args.command ?? '');
  if (DESTRUCTIVE_GIT.test(command)) {
    deny('Subagents must not commit, push, or move/discard working-tree changes. Report back to the orchestrator instead.');
  }
  allow();
}

const target = args.Path ?? args.path ?? args.file_path;
if (!target) allow();

const root =
  (Array.isArray(input.workspacePaths) && input.workspacePaths[0]) ||
  input.cwd ||
  process.cwd();

const rel = path
  .relative(root, path.resolve(input.cwd || root, String(target)))
  .split(path.sep)
  .join('/')
  .replace(/^\.claude\/worktrees\/[^/]+\//, '');

if (rel.startsWith('..')) deny(`${target} is outside the repository.`);

const allowed = {
  work: () => WORK.test(rel),
  tests: () => WORK.test(rel) || TESTS.test(rel),
  api: () => !WEB_OWNED.test(rel),
  web: () => !API_OWNED.test(rel),
}[mode];

if (!allowed) deny(`Unknown guard mode "${mode}".`);
if (!allowed()) {
  deny(`${rel} is outside this agent's lane. Note it in your report so the orchestrator can route it to the owning agent.`);
}

allow();
