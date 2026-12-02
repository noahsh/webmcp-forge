# Contributing to WebMCP Forge

Thank you for helping improve **WebMCP Forge**. This guide covers local setup, architecture boundaries, verification commands, and pull request expectations.

## Prerequisites

- **Node.js `>=22.0.0`** (verified with Node 22 LTS)
- **npm**
- **Playwright Chromium browser binary**
- **FFmpeg** (optional, required only when running `npm run capture:demo`)

## Local Setup

```bash
git clone https://github.com/noahsh/webmcp-forge.git
cd webmcp-forge
npm install
npx playwright install chromium
```

## Development Workflow

### 1. Build CLI, Library, and Visual Inspector UI

`npm run build` compiles both the TypeScript CLI/library bundle (`tsup`) and the Swiss light-mode React inspector (`vite`):

```bash
npm run build
```

Individual build targets:

- `npm run build:cli` — bundles `src/cli/index.ts` and `src/index.ts` into `dist/` with `.d.ts` declarations.
- `npm run build:ui` — builds `ui/` into `dist/ui/`.
- `npm run dev:ui` — runs the Vite dev server for `ui/` during UI iteration.

### 2. Typecheck & Test

Run strict TypeScript checks and Vitest before opening a pull request:

```bash
npm run typecheck
npm test
```

### 3. Manual Smoke Test Against the Demo Store

Start the included Atelier Hardware store (`http://127.0.0.1:3456`) in one terminal:

```bash
npm run demo:server
```

In a second terminal, scan it, inspect the compiled pack, and test live MCP execution:

```bash
node bin/webmcp-forge.js scan http://127.0.0.1:3456 --ui
node bin/webmcp-forge.js audit ./agent-pack/SKILL.md --strict
node bin/webmcp-forge.js serve ./agent-pack/webmcp.json --transport stdio
```

### 4. Regenerating Visual Demo Assets

When updating CLI output formatting or Visual Inspector UI components, regenerate `assets/inspector.png`, `assets/demo.gif`, and `assets/demo.webp` using the real-execution capture script:

```bash
npm run build
npm run capture:demo
```

## Repository Structure

```text
bin/                  CLI entrypoint wrapper (dist/cli.js)
src/
  cli/                Commander CLI & ANSI receipt formatters
  compiler/           Tool normalization, codegen, token metrics, SKILL.md signing
  crawler/            Playwright DOM, form, table, and XHR/fetch discovery
  mcp/                Live MCP server (stdio/sse) and Playwright tool executor
  security/           SkillGuard rules, entropy Base64 decoder, SHA-256 manifest verifier
  ui-server/          Express backend for the Visual Inspector (/api/*)
ui/                   React + Tailwind CSS v4 Swiss light-mode Visual Inspector
examples/demo-store/  Self-contained Atelier Hardware demo web application
scripts/              Real-execution demo capture automation
```

## Coding Standards

- **Strict TypeScript:** Keep `npm run typecheck` passing with zero errors and avoid `any`.
- **Deterministic Outputs:** Generated artifacts (`webmcp.json`, `mcp-server.ts`, `llms.txt`, `llms-full.txt`, `SKILL.md`) must remain deterministic so SHA-256 manifest signatures are reproducible.
- **No Unnecessary Dependencies:** Prefer Node 22 built-ins (`node:crypto`, `node:fs/promises`, `node:http`, `node:path`) where practical.
- **Security Rules:** Any new SkillGuard rule added to `src/security/rules.ts` must include an explicit `ruleId` (`SG-<CATEGORY>-<NNN>`), remediation message, and test coverage against both true positives and benign inputs.

## Pull Request Checklist

1. `npm run typecheck` passes cleanly.
2. `npm run build` succeeds without warnings or broken `dist/ui` assets.
3. `npm test` passes with zero skipped tests.
4. CLI flags, API routes, or SkillGuard rule changes are reflected in `README.md` and `CHANGELOG.md`.

## Security Disclosures

If you discover a SkillGuard bypass, SSRF issue, or code-execution vulnerability in generated artifacts, please open a private security advisory on GitHub rather than a public issue with exploit payloads.
