# Changelog

All notable changes to **WebMCP Forge** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-02

### Added

- **Zero-Config Web-to-MCP Compiler (`scanAndCompile`, `compileSite`)**
  - Headless Playwright crawler (`crawlSite`) that discovers same-origin routes, ARIA landmarks, HTML forms, interactive controls, structured tables, and observed JSON API endpoints.
  - Emits typed, deduplicated WebMCP tool definitions with multi-strategy locators (`testId`, `id`, `role`, `name`, `label`, `css`, `text`) and strict JSON Schemas (`additionalProperties: false`).
  - Generates five deterministic pack artifacts per scan:
    - `webmcp.json` — full typed WebMCP manifest, crawled page metadata, API endpoints, token metrics, and security summary.
    - `mcp-server.ts` — standalone, zero-placeholder TypeScript MCP server wired to `@modelcontextprotocol/sdk` and Playwright.
    - `llms.txt` — concise agent-discoverable index of site routes, tools, and pack endpoints.
    - `llms-full.txt` — complete Markdown reference with tool schemas, execution specs, and API details.
    - `SKILL.md` — agent skill guide signed with an inline `<!-- WEBMCP-MANIFEST-START -->` / `<!-- WEBMCP-MANIFEST-END -->` SHA-256 integrity block and `integrity_sha256` frontmatter digest.
- **CLI (`webmcp-forge`)**
  - Shorthand URL invocation (`npx webmcp-forge <url>`) automatically routes to `scan`.
  - `scan <url>` with `--out`, `--ui`, `--port`, `--max-pages`, `--max-depth`, `--timeout`, `--json`, and `--no-open`.
  - `audit <targetPath>` with `--json` and `--strict` for CI/CD supply-chain verification.
  - `serve <manifestPath>` with `--transport <stdio|sse>` and `--port` for live MCP execution over `stdio` or `sse`.
- **Token Savings Engine (`computeTokenMetrics`, `estimateTokens`)**
  - Deterministic HTML/JSON/code tokenizer and `1280x800` vision screenshot tiling baseline (`1,366` tokens/page) comparing legacy browser-agent context cost against compiled MCP tool schemas.
- **SkillGuard Security Scanner (`auditContent`, `auditTarget`, `scanContentRules`, `verifySkillManifest`)**
  - 12 deterministic rule checks across 6 security categories: Unicode smuggling (`SG-UNI-001`, `SG-UNI-002`), prompt injection (`SG-INJ-001`..`SG-INJ-003`), obfuscation & Shannon-entropy Base64 decoding (`SG-OBF-001`, `SG-OBF-002`), network exfiltration (`SG-EXF-001`, `SG-EXF-002`), dangerous shell / credential harvesting (`SG-SHL-001`, `SG-SHL-002`), and cryptographic SHA-256 manifest verification (`SG-MAN-001`).
- **Swiss Light-Mode Visual Inspector (`startInspectorServer`)**
  - Express + React UI serving `/api/health`, `/api/pack`, `/api/test-tool`, and `/api/audit`.
  - Interactive DOM-to-Tool Graph, live Playwright **Test Tool Live** runner, **Token Calculator**, **SkillGuard Audit** playground, and **Artifacts** viewer.
- **Demo Store & Automated Capture**
  - Included `examples/demo-store` (Atelier Hardware) fixture server (`npm run demo:server`).
  - Included `scripts/capture-demo.mjs` (`npm run capture:demo`) for real-execution screenshot and video/GIF/WebP generation.
