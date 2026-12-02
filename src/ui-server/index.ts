import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { PlaywrightToolExecutor } from '../mcp/executor.js';
import { auditContent, auditTarget } from '../security/index.js';
import type {
  SkillGuardReport,
  ToolExecutionResult,
  WebMcpManifest,
  WebMcpTool,
} from '../types.js';

export interface InspectorServerOptions {
  packDir: string;
  port?: number;
  host?: string;
}

export interface InspectorServerHandle {
  url: string;
  port: number;
  close: () => Promise<void>;
}

const ARTIFACT_FILES = [
  'webmcp.json',
  'mcp-server.ts',
  'llms.txt',
  'llms-full.txt',
  'SKILL.md',
] as const;

function resolveUiDistDir(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, './ui'),
    path.resolve(currentDir, '../ui'),
    path.resolve(currentDir, '../dist/ui'),
    path.resolve(currentDir, '../../dist/ui'),
    path.resolve(process.cwd(), 'dist/ui'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

async function readPackArtifacts(packDir: string): Promise<{
  manifest: WebMcpManifest;
  artifacts: Record<string, string>;
  artifactMeta: Record<string, { bytes: number; sha256: string }>;
}> {
  const artifacts: Record<string, string> = {};
  const artifactMeta: Record<string, { bytes: number; sha256: string }> = {};

  for (const filename of ARTIFACT_FILES) {
    const filePath = path.join(packDir, filename);
    try {
      const content = await fsp.readFile(filePath, 'utf8');
      artifacts[filename] = content;
      artifactMeta[filename] = {
        bytes: Buffer.byteLength(content, 'utf8'),
        sha256: sha256Hex(content),
      };
    } catch {
      artifacts[filename] = '';
      artifactMeta[filename] = {
        bytes: 0,
        sha256: sha256Hex(''),
      };
    }
  }

  const rawManifest = artifacts['webmcp.json'];
  if (!rawManifest) {
    throw new Error(`Missing or empty webmcp.json in pack directory: ${packDir}`);
  }

  const manifest = JSON.parse(rawManifest) as WebMcpManifest;
  return { manifest, artifacts, artifactMeta };
}

function buildErrorExecutionResult(
  toolName: string,
  baseUrl: string,
  message: string,
  tool?: WebMcpTool,
  durationMs = 0,
): ToolExecutionResult {
  return {
    ok: false,
    toolName,
    category: tool?.category ?? 'action',
    url: tool?.pageUrl ?? baseUrl,
    durationMs,
    executedAt: new Date().toISOString(),
    data: null,
    error: message,
  };
}

export async function startInspectorServer(
  options: InspectorServerOptions,
): Promise<InspectorServerHandle> {
  const resolvedPackDir = path.resolve(options.packDir);
  const { manifest, artifacts, artifactMeta } = await readPackArtifacts(resolvedPackDir);
  const auditReport: SkillGuardReport = await auditTarget(resolvedPackDir);
  const uiDistDir = resolveUiDistDir();

  let executor: PlaywrightToolExecutor | null = null;
  const getExecutor = (): PlaywrightToolExecutor => {
    if (!executor) {
      executor = new PlaywrightToolExecutor();
    }
    return executor;
  };

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      targetUrl: manifest.site.baseUrl,
      toolsCount: manifest.tools.length,
    });
  });

  app.get('/api/pack', (_req, res) => {
    res.json({
      manifest,
      auditReport,
      artifacts,
      artifactMeta,
    });
  });

  app.post('/api/test-tool', async (req, res) => {
    const startedAt = Date.now();
    const body = (req.body ?? {}) as {
      toolName?: unknown;
      args?: unknown;
    };

    const toolName = typeof body.toolName === 'string' ? body.toolName : '';
    const args =
      body.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? (body.args as Record<string, unknown>)
        : {};

    const tool = manifest.tools.find((candidate) => candidate.name === toolName);
    if (!tool) {
      res
        .status(404)
        .json(
          buildErrorExecutionResult(
            toolName,
            manifest.site.baseUrl,
            `Tool "${toolName}" was not found in webmcp.json`,
          ),
        );
      return;
    }

    try {
      const result = await getExecutor().executeTool(tool, args);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res
        .status(500)
        .json(
          buildErrorExecutionResult(
            tool.name,
            manifest.site.baseUrl,
            message,
            tool,
            Date.now() - startedAt,
          ),
        );
    }
  });

  app.post('/api/audit', async (req, res) => {
    const body = (req.body ?? {}) as {
      content?: unknown;
      filename?: unknown;
    };

    try {
      if (typeof body.content === 'string') {
        const virtualPath =
          typeof body.filename === 'string' && body.filename.trim().length > 0
            ? body.filename.trim()
            : 'custom-SKILL.md';
        const report = auditContent(body.content, virtualPath);
        res.json(report);
        return;
      }

      const skillPath = path.join(resolvedPackDir, 'SKILL.md');
      const target = fs.existsSync(skillPath) ? skillPath : resolvedPackDir;
      const report = await auditTarget(target);
      res.json(report);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });

  if (uiDistDir) {
    app.use(express.static(uiDistDir));
  }

  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      if (uiDistDir) {
        const indexPath = path.join(uiDistDir, 'index.html');
        if (fs.existsSync(indexPath)) {
          return res.sendFile(indexPath);
        }
      }
    }
    next();
  });

  const requestedPort = options.port ?? 4173;
  const host = options.host ?? '127.0.0.1';

  const server = await new Promise<http.Server>((resolve, reject) => {
    const instance = app.listen(requestedPort, host, () => resolve(instance));
    instance.once('error', reject);
  });

  const address = server.address();
  const actualPort =
    address && typeof address === 'object' ? address.port : requestedPort;
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  const url = `http://${displayHost}:${actualPort}`;

  const close = async (): Promise<void> => {
    if (executor) {
      try {
        await executor.close();
      } catch {
        // Ignore teardown errors when shutting down browser resources.
      }
      executor = null;
    }

    await new Promise<void>((resolve, reject) => {
      server.closeAllConnections?.();
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  };

  return {
    url,
    port: actualPort,
    close,
  };
}
