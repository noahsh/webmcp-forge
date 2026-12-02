import fs from 'node:fs/promises';
import type { Server as HttpServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { WebMcpManifest, WebMcpTool } from '../types.js';
import { PlaywrightToolExecutor } from './executor.js';

export interface StartMcpServerOptions {
  transport: 'stdio' | 'sse';
  port?: number;
}

export interface StartedMcpServer {
  transport: 'stdio' | 'sse';
  port?: number;
  close: () => Promise<void>;
}

/**
 * Create a configured MCP Server instance wired to the tools in a WebMcpManifest.
 */
export function createWebMcpServer(
  manifest: WebMcpManifest,
  executor?: PlaywrightToolExecutor
): Server {
  const ownsExecutor = !executor;
  const toolExecutor = executor ?? new PlaywrightToolExecutor();
  const toolByName = new Map<string, WebMcpTool>(
    manifest.tools.map((tool) => [tool.name, tool])
  );

  const server = new Server(
    {
      name: manifest.site.title || manifest.generator.name || 'webmcp-forge',
      version: manifest.generator.version || '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: manifest.tools.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: {
          title: tool.title,
          readOnlyHint: tool.readOnly,
        },
      })),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const tool = toolByName.get(toolName);

    if (!tool) {
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(
              {
                ok: false,
                toolName,
                error: `Unknown tool: ${toolName}`,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    const result = await toolExecutor.executeTool(tool, args);

    return {
      isError: !result.ok,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(result, null, 2),
        },
      ],
    };
  });

  if (ownsExecutor) {
    server.onclose = () => {
      void toolExecutor.close();
    };
  }

  return server;
}

/**
 * Load a compiled webmcp.json manifest and start an MCP server over stdio or SSE.
 */
export async function startMcpServer(
  manifestPath: string,
  options: StartMcpServerOptions
): Promise<StartedMcpServer> {
  const resolvedPath = path.resolve(manifestPath);
  const raw = await fs.readFile(resolvedPath, 'utf8');
  const manifest = JSON.parse(raw) as WebMcpManifest;
  const executor = new PlaywrightToolExecutor();

  let closed = false;

  if (options.transport === 'stdio') {
    const server = createWebMcpServer(manifest, executor);
    const transport = new StdioServerTransport();

    const cleanup = async (): Promise<void> => {
      if (closed) return;
      closed = true;
      await server.close().catch(() => undefined);
      await executor.close().catch(() => undefined);
    };

    const onSignal = (): void => {
      void cleanup().finally(() => {
        process.exit(0);
      });
    };

    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    await server.connect(transport);
    console.error(
      `[webmcp-forge] MCP stdio server ready (${manifest.tools.length} tools from ${resolvedPath})`
    );

    return {
      transport: 'stdio',
      close: async () => {
        process.off('SIGINT', onSignal);
        process.off('SIGTERM', onSignal);
        await cleanup();
      },
    };
  }

  const port = options.port ?? 4174;
  const app = express();
  const sessions = new Map<
    string,
    { transport: SSEServerTransport; server: Server }
  >();

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      name: manifest.site.title || manifest.generator.name || 'webmcp-forge',
      version: manifest.generator.version || '1.0.0',
      origin: manifest.site.origin,
      tools: manifest.tools.length,
      transport: 'sse',
      activeSessions: sessions.size,
    });
  });

  app.get('/sse', async (_req, res) => {
    const transport = new SSEServerTransport('/messages', res);
    const server = createWebMcpServer(manifest, executor);
    const sessionId = transport.sessionId;

    sessions.set(sessionId, { transport, server });

    const cleanupSession = (): void => {
      if (sessions.delete(sessionId)) {
        void server.close().catch(() => undefined);
      }
    };

    transport.onclose = cleanupSession;
    res.on('close', cleanupSession);

    try {
      await server.connect(transport);
    } catch (err) {
      cleanupSession();
      console.error('[webmcp-forge] SSE connection failed:', err);
      if (!res.headersSent) {
        res.status(500).end('Failed to establish SSE session');
      }
    }
  });

  app.post('/messages', async (req, res) => {
    const sessionId =
      typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
    const session = sessions.get(sessionId);

    if (!session) {
      res.status(404).json({ error: 'Unknown or expired SSE session' });
      return;
    }

    try {
      await session.transport.handlePostMessage(req, res);
    } catch (err) {
      console.error('[webmcp-forge] Error handling SSE POST message:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to handle MCP message' });
      }
    }
  });

  const httpServer = await new Promise<HttpServer>((resolve, reject) => {
    const srv = app.listen(port, () => resolve(srv));
    srv.once('error', reject);
  });

  const address = httpServer.address();
  const boundPort =
    typeof address === 'object' && address !== null ? address.port : port;

  console.error(
    `[webmcp-forge] MCP SSE server listening on http://127.0.0.1:${boundPort}/sse (${manifest.tools.length} tools)`
  );

  const cleanup = async (): Promise<void> => {
    if (closed) return;
    closed = true;

    const active = Array.from(sessions.values());
    sessions.clear();
    await Promise.allSettled(
      active.map(async ({ server, transport }) => {
        await transport.close().catch(() => undefined);
        await server.close().catch(() => undefined);
      })
    );

    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    await executor.close().catch(() => undefined);
  };

  const onSignal = (): void => {
    void cleanup().finally(() => {
      process.exit(0);
    });
  };

  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  return {
    transport: 'sse',
    port: boundPort,
    close: async () => {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      await cleanup();
    },
  };
}
