import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped ESM demo server fixture
import { startDemoStore } from '../examples/demo-store/server.mjs';
import { scanAndCompile } from '../src/compiler/index.js';
import { auditTarget } from '../src/security/index.js';
import type { CompileResult } from '../src/types.js';

interface DemoStoreHandle {
  server: { closeAllConnections?: () => void };
  port: number;
  url: string;
  resetState: () => void;
  close: () => Promise<void>;
}

describe('Crawler and WebMCP compiler integration', () => {
  let store: DemoStoreHandle;
  let tempDir: string;
  let compileResult: CompileResult;

  beforeAll(async () => {
    store = (await startDemoStore(0)) as DemoStoreHandle;
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'webmcp-compile-'));
    compileResult = await scanAndCompile(store.url, { outDir: tempDir });
  });

  afterAll(async () => {
    if (store) {
      store.server?.closeAllConnections?.();
      await store.close().catch(() => undefined);
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('crawls all 4 demo-store routes and discovers forms, tables, actions, navigation, and JSON APIs', () => {
    const crawledPaths = compileResult.manifest.pages.map((p) => p.path).sort();
    expect(crawledPaths).toEqual(['/', '/compare', '/orders', '/support']);

    const categories = new Set(compileResult.manifest.tools.map((t) => t.category));
    expect(categories.has('form')).toBe(true);
    expect(categories.has('table')).toBe(true);
    expect(categories.has('action')).toBe(true);
    expect(categories.has('navigation')).toBe(true);
    expect(categories.has('api')).toBe(true);

    const apiPaths = compileResult.manifest.apiEndpoints.map((ep) => ep.path);
    expect(apiPaths).toContain('/api/products');
    expect(apiPaths).toContain('/api/cart');
    expect(apiPaths).toContain('/api/orders');
  });

  it('writes all 5 pack artifacts on disk', async () => {
    const expectedFiles = [
      compileResult.files.webmcpJson,
      compileResult.files.mcpServerTs,
      compileResult.files.llmsTxt,
      compileResult.files.llmsFullTxt,
      compileResult.files.skillMd,
    ];

    for (const filePath of expectedFiles) {
      const stat = await fs.stat(filePath);
      expect(stat.isFile()).toBe(true);
      expect(stat.size).toBeGreaterThan(0);
    }
  });

  it('achieves >= 80% token reduction with positive legacy and compiled token counts', () => {
    const { tokenMetrics } = compileResult.manifest;
    expect(tokenMetrics.compiledToolTokens).toBeGreaterThan(0);
    expect(tokenMetrics.totalLegacyTokens).toBeGreaterThan(tokenMetrics.compiledToolTokens);
    expect(tokenMetrics.reductionPercent).toBeGreaterThanOrEqual(80);
  });

  it('produces a cryptographically verified CLEAN SKILL.md pack via SkillGuard', async () => {
    const auditReport = await auditTarget(compileResult.files.skillMd);

    expect(auditReport.status).toBe('CLEAN');
    expect(auditReport.score).toBe(100);
    expect(auditReport.promptInjectionsCount).toBe(0);
    expect(auditReport.findings).toHaveLength(0);
    expect(auditReport.manifest.present).toBe(true);
    expect(auditReport.manifest.verified).toBe(true);
  });

  it('generates mcp-server.ts with zero TypeScript syntax or semantic errors', () => {
    const compilerOptions: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'],
      strict: true,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
      skipLibCheck: true,
      noEmit: true,
      types: ['node'],
      typeRoots: [path.resolve(process.cwd(), 'node_modules/@types')],
    };

    const host = ts.createCompilerHost(compilerOptions);
    const virtualProjectAnchor = path.resolve(process.cwd(), '__generated_mcp_server__.ts');
    const generatedFilePath = path.resolve(compileResult.files.mcpServerTs);
    const origResolveModuleNames = host.resolveModuleNames?.bind(host);

    host.resolveModuleNames = (
      moduleNames,
      containingFile,
      reusedNames,
      redirectedReference,
      options,
      containingSourceFile
    ) => {
      const anchor =
        path.resolve(containingFile) === generatedFilePath
          ? virtualProjectAnchor
          : containingFile;
      if (origResolveModuleNames) {
        return origResolveModuleNames(
          moduleNames,
          anchor,
          reusedNames,
          redirectedReference,
          options,
          containingSourceFile
        );
      }
      return moduleNames.map(
        (name) => ts.resolveModuleName(name, anchor, options, host).resolvedModule
      );
    };

    const program = ts.createProgram([generatedFilePath], compilerOptions, host);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    const formatted = diagnostics.map((d) =>
      ts.flattenDiagnosticMessageText(d.messageText, '\n')
    );

    expect(formatted).toEqual([]);
  });
});
