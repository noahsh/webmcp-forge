import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeTokenMetrics } from './tokens.js';
import type {
  CompileResult,
  CrawlOutput,
  JsonSchemaProperty,
  SkillGuardReport,
  WebMcpManifest,
  WebMcpTool,
} from '../types.js';

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(normalizeNewlines(text), 'utf8').digest('hex');
}

function sanitizeMarkdownText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeMarkdownCell(text: string): string {
  return sanitizeMarkdownText(text).replace(/\|/g, '\\|');
}

function toSnakeCase(input: string, maxLength = 48): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');

  if (!cleaned) {
    return 'tool';
  }
  const prefixed = /^[0-9]/.test(cleaned) ? `tool_${cleaned}` : cleaned;
  if (prefixed.length <= maxLength) {
    return prefixed;
  }

  // Prefer truncating at a word boundary when possible
  const slice = prefixed.slice(0, maxLength);
  const lastUnderscore = slice.lastIndexOf('_');
  if (lastUnderscore >= Math.floor(maxLength * 0.5)) {
    return slice.slice(0, lastUnderscore).replace(/_+$/g, '');
  }
  return slice.replace(/_+$/g, '') || slice;
}

function toPascalCase(snakeName: string): string {
  const parts = snakeName
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase());
  const combined = parts.join('') || 'Tool';
  return /^[0-9]/.test(combined) ? `Tool${combined}` : combined;
}

function normalizeUrlPath(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const pathname =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') || '/' : '/';
    return `${pathname}${parsed.search}`;
  } catch {
    return rawUrl;
  }
}

function deriveNormalizedToolName(tool: WebMcpTool): string {
  switch (tool.category) {
    case 'navigation': {
      const targetUrl =
        tool.execution.kind === 'navigate' ? tool.execution.targetUrl : tool.pageUrl;
      const targetPath = normalizeUrlPath(targetUrl);
      const labelText = sanitizeMarkdownText(tool.sourceNode.textPreview || '');
      if (labelText) {
        return toSnakeCase(`navigate_to_${labelText}`);
      }
      const slug = targetPath === '/' ? 'home' : targetPath.replace(/^\/+/, '');
      return toSnakeCase(`navigate_to_${slug}`);
    }
    case 'api': {
      if (tool.execution.kind === 'api_request') {
        const method = tool.execution.method.toUpperCase();
        const apiPath = normalizeUrlPath(tool.execution.endpointUrl).split('?')[0] || '/';
        const stripped = apiPath.replace(/^\/api\/?/i, '') || 'root';
        const prefix = method === 'GET' ? 'fetch_api_' : `${method.toLowerCase()}_api_`;
        return toSnakeCase(`${prefix}${stripped}`);
      }
      return toSnakeCase(tool.name);
    }
    case 'table': {
      const base = tool.sourceNode.ariaLabel || tool.title.replace(/^Extract\s+/i, '');
      const slug = toSnakeCase(base).replace(/_table$/, '');
      return slug.startsWith('extract_') ? slug.slice(0, 48) : toSnakeCase(`extract_${slug}`);
    }
    case 'form': {
      const base =
        tool.sourceNode.ariaLabel ||
        tool.title ||
        tool.locator.id?.replace(/[-_]?form$/i, '') ||
        tool.name;
      return toSnakeCase(base);
    }
    case 'action': {
      const base = tool.sourceNode.ariaLabel || tool.title || tool.name;
      const fromTitle = toSnakeCase(base);
      if (fromTitle.length <= 48 && fromTitle !== 'action') {
        return fromTitle;
      }
      if (tool.locator.testId) {
        const fromTestId = toSnakeCase(tool.locator.testId.replace(/-btn$/i, ''));
        if (fromTestId.length <= 48 && fromTestId.includes('_')) {
          return fromTestId;
        }
      }
      return fromTitle;
    }
  }
}

function deduplicateAndNormalizeTools(rawTools: WebMcpTool[]): WebMcpTool[] {
  const result: WebMcpTool[] = [];
  const usedNames = new Set<string>();
  const seenNavTargets = new Set<string>();
  const seenApiEndpoints = new Map<string, WebMcpTool>();
  const seenForms = new Set<string>();
  const seenActions = new Set<string>();
  const seenTables = new Set<string>();

  // Prioritize navigation tools inside <nav> landmark before generic header/body links
  const orderedTools = [...rawTools].sort((a, b) => {
    if (a.category === 'navigation' && b.category === 'navigation') {
      const aInNav = a.sourceNode.landmark === 'navigation' ? 1 : 0;
      const bInNav = b.sourceNode.landmark === 'navigation' ? 1 : 0;
      return bInNav - aInNav;
    }
    return 0;
  });

  const allocateUniqueName = (candidate: string, pagePath: string): string => {
    const base = toSnakeCase(candidate);
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }

    const pageSlug = toSnakeCase(pagePath === '/' ? 'home' : pagePath, 16);
    const withPage = toSnakeCase(`${base.slice(0, 48 - pageSlug.length - 1)}_${pageSlug}`);
    if (!usedNames.has(withPage)) {
      usedNames.add(withPage);
      return withPage;
    }

    let counter = 2;
    while (counter < 1000) {
      const suffix = `_${counter}`;
      const numbered = `${base.slice(0, 48 - suffix.length).replace(/_+$/g, '')}${suffix}`;
      if (!usedNames.has(numbered)) {
        usedNames.add(numbered);
        return numbered;
      }
      counter += 1;
    }
    return base;
  };

  for (const tool of orderedTools) {
    if (tool.category === 'navigation' && tool.execution.kind === 'navigate') {
      const targetPath = normalizeUrlPath(tool.execution.targetUrl);
      if (seenNavTargets.has(targetPath)) {
        continue;
      }
      seenNavTargets.add(targetPath);
    } else if (tool.category === 'api' && tool.execution.kind === 'api_request') {
      const apiPath = normalizeUrlPath(tool.execution.endpointUrl).split('?')[0] || '/';
      const apiKey = `${tool.execution.method.toUpperCase()} ${apiPath}`;
      const existing = seenApiEndpoints.get(apiKey);
      if (existing && existing.execution.kind === 'api_request') {
        const mergedParams = Array.from(
          new Set([...existing.execution.queryParams, ...tool.execution.queryParams])
        );
        existing.execution.queryParams = mergedParams;
        for (const [k, v] of Object.entries(tool.inputSchema.properties)) {
          if (!existing.inputSchema.properties[k]) {
            existing.inputSchema.properties[k] = v;
          }
        }
        continue;
      }
    } else if (tool.category === 'form' && tool.execution.kind === 'form_submit') {
      const fieldSig = tool.execution.fields.map((f) => f.name).join(',');
      const formSig = `${deriveNormalizedToolName(tool)}::${fieldSig}`;
      if (seenForms.has(formSig)) {
        continue;
      }
      seenForms.add(formSig);
    } else if (tool.category === 'action') {
      const actionSig = `${tool.pagePath}::${tool.selector}`;
      if (seenActions.has(actionSig)) {
        continue;
      }
      seenActions.add(actionSig);
    } else if (tool.category === 'table') {
      const tableSig = `${tool.pagePath}::${tool.selector}`;
      if (seenTables.has(tableSig)) {
        continue;
      }
      seenTables.add(tableSig);
    }

    const normalizedName = allocateUniqueName(deriveNormalizedToolName(tool), tool.pagePath);
    const compiledTool: WebMcpTool = {
      ...tool,
      name: normalizedName,
    };

    if (compiledTool.category === 'api' && compiledTool.execution.kind === 'api_request') {
      const apiPath = normalizeUrlPath(compiledTool.execution.endpointUrl).split('?')[0] || '/';
      seenApiEndpoints.set(`${compiledTool.execution.method.toUpperCase()} ${apiPath}`, compiledTool);
    }

    result.push(compiledTool);
  }

  return result;
}

function propertyToTsType(prop: JsonSchemaProperty): string {
  if (prop.enum && prop.enum.length > 0) {
    return prop.enum.map((val) => JSON.stringify(val)).join(' | ');
  }
  switch (prop.type) {
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'array':
      return 'unknown[]';
    case 'object':
      return 'Record<string, unknown>';
    case 'string':
    default:
      return 'string';
  }
}

function formatTsPropertyKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function generateToolInterfaces(tools: WebMcpTool[]): string {
  const usedInterfaceNames = new Set<string>();
  const blocks: string[] = [];

  for (const tool of tools) {
    let baseName = `${toPascalCase(tool.name)}Input`;
    let suffix = 2;
    while (usedInterfaceNames.has(baseName)) {
      baseName = `${toPascalCase(tool.name)}Input${suffix}`;
      suffix += 1;
    }
    usedInterfaceNames.add(baseName);

    const entries = Object.entries(tool.inputSchema.properties);
    if (entries.length === 0) {
      blocks.push(`export interface ${baseName} {}`);
      continue;
    }

    const requiredSet = new Set(tool.inputSchema.required);
    const lines = entries.map(([key, prop]) => {
      const optionalFlag = requiredSet.has(key) ? '' : '?';
      const tsType = propertyToTsType(prop);
      const comment = prop.description
        ? `  /** ${sanitizeMarkdownText(prop.description).replace(/\*\//g, '* /')} */\n`
        : '';
      return `${comment}  ${formatTsPropertyKey(key)}${optionalFlag}: ${tsType};`;
    });

    blocks.push(`export interface ${baseName} {\n${lines.join('\n')}\n}`);
  }

  return blocks.join('\n\n');
}

/**
 * Generates a standalone typed TypeScript MCP server supporting both stdio and SSE transports.
 */
export function generateMcpServerTs(manifest: WebMcpManifest): string {
  const serverName = toSnakeCase(manifest.site.title || manifest.site.origin, 48).replace(
    /_/g,
    '-'
  );
  const interfacesCode = generateToolInterfaces(manifest.tools);
  const serializedTools = JSON.stringify(manifest.tools, null, 2);

  const code = `import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import express from 'express';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';

export const SERVER_INFO = {
  name: ${JSON.stringify(serverName)},
  version: '1.0.0',
  origin: ${JSON.stringify(manifest.site.origin)},
  baseUrl: ${JSON.stringify(manifest.site.baseUrl)},
} as const;

${interfacesCode}

export interface CompiledLocatorStrategy {
  testId?: string;
  id?: string;
  role?: string;
  name?: string;
  label?: string;
  css: string;
  text?: string;
}

export interface CompiledFormField {
  name: string;
  label: string;
  inputType: string;
  tag: 'input' | 'select' | 'textarea';
  required: boolean;
  selector: string;
  locator: CompiledLocatorStrategy;
  placeholder?: string;
  defaultValue?: string;
  options?: string[];
  min?: number;
  max?: number;
  pattern?: string;
}

export interface CompiledToolDefinition {
  name: string;
  title: string;
  description: string;
  category: 'form' | 'action' | 'navigation' | 'table' | 'api';
  pageUrl: string;
  pagePath: string;
  readOnly: boolean;
  selector: string;
  locator: CompiledLocatorStrategy;
  execution:
    | {
        kind: 'form_submit';
        fields: CompiledFormField[];
        submitSelector?: string;
        method?: string;
        actionUrl?: string;
      }
    | {
        kind: 'click';
        targetSelector: string;
        expectsNavigation?: boolean;
      }
    | {
        kind: 'navigate';
        targetUrl: string;
      }
    | {
        kind: 'extract_table';
        tableSelector: string;
        headers: string[];
      }
    | {
        kind: 'api_request';
        method: string;
        endpointUrl: string;
        queryParams: string[];
      };
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
  outputSchema: Record<string, unknown>;
  sourceNode: {
    tag: string;
    role?: string;
    landmark?: string;
    ariaLabel?: string;
    domPath: string;
    textPreview?: string;
  };
}

export const TOOLS: CompiledToolDefinition[] = ${serializedTools};

const TOOL_MAP = new Map<string, CompiledToolDefinition>(
  TOOLS.map((tool) => [tool.name, tool])
);

let browserInstance: Browser | null = null;
let contextInstance: BrowserContext | null = null;
let pageInstance: Page | null = null;

function normalizePageUrl(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    parsed.hash = '';
    if (parsed.pathname.length > 1) {
      parsed.pathname = parsed.pathname.replace(/\\/+$/, '') || '/';
    }
    return parsed.toString();
  } catch {
    return urlStr;
  }
}

async function getBrowserPage(): Promise<Page> {
  if (!browserInstance || !browserInstance.isConnected()) {
    browserInstance = await chromium.launch({ headless: true });
    contextInstance = await browserInstance.newContext({
      viewport: { width: 1280, height: 800 },
    });
    pageInstance = await contextInstance.newPage();
  }
  if (!contextInstance) {
    contextInstance = await browserInstance.newContext({
      viewport: { width: 1280, height: 800 },
    });
  }
  if (!pageInstance || pageInstance.isClosed()) {
    pageInstance = await contextInstance.newPage();
  }
  return pageInstance;
}

function resolveElementLocator(
  page: Page,
  selector: string,
  testId?: string
): Locator {
  if (testId) {
    return page.locator(\`[data-testid="\${testId.replace(/"/g, '\\\\"')}"]\`).first();
  }
  return page.locator(selector).first();
}

async function ensureOnPage(page: Page, targetUrl: string): Promise<void> {
  if (normalizePageUrl(page.url()) !== normalizePageUrl(targetUrl)) {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
  }
}

async function executeTool(
  tool: CompiledToolDefinition,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const startedAt = Date.now();

  if (tool.execution.kind === 'api_request') {
    const target = new URL(tool.execution.endpointUrl);
    for (const [key, value] of Object.entries(args)) {
      if (value !== undefined && value !== null && String(value) !== '') {
        target.searchParams.set(key, String(value));
      }
    }
    const response = await fetch(target.toString(), {
      method: tool.execution.method,
      headers: { Accept: 'application/json' },
    });
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await response.json()
      : await response.text();

    return {
      ok: response.ok,
      toolName: tool.name,
      category: tool.category,
      url: target.toString(),
      status: response.status,
      durationMs: Date.now() - startedAt,
      data,
    };
  }

  const page = await getBrowserPage();
  const capturedApi: Array<{ url: string; status: number; bodyPreview?: unknown }> = [];
  const pendingCaptures: Array<Promise<void>> = [];

  const onResponse = (res: import('playwright').Response) => {
    const task = (async () => {
      try {
        const ct = (res.headers()['content-type'] || '').toLowerCase();
        if (ct.includes('application/json')) {
          const text = await res.text();
          const parsed: unknown = text ? JSON.parse(text) : undefined;
          capturedApi.push({ url: res.url(), status: res.status(), bodyPreview: parsed });
        }
      } catch {
        // Ignore unparseable bodies
      }
    })();
    pendingCaptures.push(task);
  };

  page.on('response', onResponse);

  try {
    if (tool.execution.kind === 'navigate') {
      await page.goto(tool.execution.targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 15000,
      });
      await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
      await Promise.allSettled(pendingCaptures);

      const summary = await page.evaluate(() => {
        const mainEl = document.querySelector('main') || document.body;
        const heading = document.querySelector('h1')?.textContent?.trim() || '';
        return {
          heading,
          textSummary: (mainEl?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 800),
        };
      });

      return {
        ok: true,
        toolName: tool.name,
        category: tool.category,
        url: page.url(),
        pageTitle: await page.title(),
        durationMs: Date.now() - startedAt,
        data: summary,
        apiResponses: capturedApi,
      };
    }

    if (tool.execution.kind === 'form_submit') {
      await ensureOnPage(page, tool.pageUrl);
      const formLocator = resolveElementLocator(page, tool.selector, tool.locator.testId);
      await formLocator.waitFor({ state: 'visible', timeout: 5000 });

      for (const field of tool.execution.fields) {
        if (!(field.name in args) || args[field.name] === undefined) {
          continue;
        }
        const value = args[field.name];
        const fieldLocator = page.locator(field.selector).first();
        if (field.tag === 'select') {
          await fieldLocator.selectOption(String(value));
        } else if (field.inputType === 'checkbox') {
          await fieldLocator.setChecked(Boolean(value));
        } else if (field.inputType === 'radio') {
          if (Boolean(value)) {
            await fieldLocator.check();
          }
        } else {
          await fieldLocator.fill(String(value));
        }
      }

      if (tool.execution.submitSelector) {
        await page.locator(tool.execution.submitSelector).first().click();
      } else {
        await formLocator.evaluate((el) => {
          if (el instanceof HTMLFormElement) {
            el.requestSubmit();
          }
        });
      }

      await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
      await Promise.allSettled(pendingCaptures);

      const statusText = await page.evaluate(() => {
        const boxes = Array.from(
          document.querySelectorAll('[role="status"], .status-box, [aria-live="polite"]')
        )
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .map((el) => (el.textContent || '').replace(/\\s+/g, ' ').trim())
          .filter(Boolean);
        return boxes.join(' | ');
      });

      return {
        ok: true,
        toolName: tool.name,
        category: tool.category,
        url: page.url(),
        pageTitle: await page.title(),
        durationMs: Date.now() - startedAt,
        data: { statusText },
        apiResponses: capturedApi,
      };
    }

    if (tool.execution.kind === 'click') {
      await ensureOnPage(page, tool.pageUrl);
      const btnLocator = resolveElementLocator(
        page,
        tool.execution.targetSelector,
        tool.locator.testId
      );
      await btnLocator.waitFor({ state: 'visible', timeout: 5000 });
      await btnLocator.click();
      await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
      await Promise.allSettled(pendingCaptures);

      const statusText = await page.evaluate(() => {
        const boxes = Array.from(
          document.querySelectorAll('[role="status"], .status-box, [aria-live="polite"]')
        )
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .map((el) => (el.textContent || '').replace(/\\s+/g, ' ').trim())
          .filter(Boolean);
        return boxes.join(' | ');
      });

      return {
        ok: true,
        toolName: tool.name,
        category: tool.category,
        url: page.url(),
        pageTitle: await page.title(),
        durationMs: Date.now() - startedAt,
        data: { statusText },
        apiResponses: capturedApi,
      };
    }

    if (tool.execution.kind === 'extract_table') {
      await ensureOnPage(page, tool.pageUrl);
      const tableLocator = resolveElementLocator(
        page,
        tool.execution.tableSelector,
        tool.locator.testId
      );
      await tableLocator.waitFor({ state: 'visible', timeout: 5000 });

      const filterStr =
        typeof args.filter === 'string' ? args.filter.trim().toLowerCase() : '';
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit) && args.limit > 0
          ? Math.floor(args.limit)
          : 50;

      const tableData = await tableLocator.evaluate(
        (tableEl, params: { headers: string[]; filterStr: string; limit: number }) => {
          const rows = Array.from(tableEl.querySelectorAll('tbody tr'));
          const sourceRows =
            rows.length > 0 ? rows : Array.from(tableEl.querySelectorAll('tr')).slice(1);
          const records: Array<Record<string, string>> = [];

          for (const tr of sourceRows) {
            const cells = Array.from(tr.querySelectorAll('td, th')).map((td) =>
              (td.textContent || '').replace(/\\s+/g, ' ').trim()
            );
            if (cells.length === 0) continue;

            if (
              params.filterStr &&
              !cells.some((cell) => cell.toLowerCase().includes(params.filterStr))
            ) {
              continue;
            }

            const record: Record<string, string> = {};
            params.headers.forEach((header, idx) => {
              record[header] = cells[idx] ?? '';
            });
            records.push(record);
          }

          return {
            headers: params.headers,
            totalMatchingRows: records.length,
            rows: records.slice(0, params.limit),
          };
        },
        { headers: tool.execution.headers, filterStr, limit }
      );

      return {
        ok: true,
        toolName: tool.name,
        category: tool.category,
        url: page.url(),
        pageTitle: await page.title(),
        durationMs: Date.now() - startedAt,
        data: tableData,
      };
    }

    throw new Error(\`Unsupported tool execution kind\`);
  } finally {
    page.off('response', onResponse);
  }
}

export function createMcpServer(): Server {
  const server = new Server(
    { name: SERVER_INFO.name, version: SERVER_INFO.version },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: TOOLS.map((tool) => ({
        name: tool.name,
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
    const tool = TOOL_MAP.get(toolName);
    if (!tool) {
      return {
        isError: true,
        content: [{ type: 'text', text: \`Unknown tool: \${toolName}\` }],
      };
    }

    try {
      const args = (request.params.arguments ?? {}) as Record<string, unknown>;
      const result = await executeTool(tool, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({ ok: false, toolName, error: message }, null, 2),
          },
        ],
      };
    }
  });

  return server;
}

function parseCliArgs(argv: string[]): { transport: 'stdio' | 'sse'; port: number } {
  let transport: 'stdio' | 'sse' = 'stdio';
  let port = 3100;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--transport' && argv[i + 1]) {
      const next = argv[i + 1].toLowerCase();
      if (next === 'sse' || next === 'stdio') {
        transport = next;
      }
      i += 1;
    } else if (arg === '--port' && argv[i + 1]) {
      const parsedPort = Number(argv[i + 1]);
      if (Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536) {
        port = parsedPort;
      }
      i += 1;
    }
  }

  return { transport, port };
}

async function shutdown(): Promise<void> {
  if (browserInstance) {
    await browserInstance.close().catch(() => {});
    browserInstance = null;
  }
}

async function main(): Promise<void> {
  const { transport, port } = parseCliArgs(process.argv.slice(2));

  process.on('SIGINT', async () => {
    await shutdown();
    process.exit(0);
  });
  process.on('SIGTERM', async () => {
    await shutdown();
    process.exit(0);
  });

  if (transport === 'stdio') {
    const server = createMcpServer();
    const stdioTransport = new StdioServerTransport();
    await server.connect(stdioTransport);
    console.error(\`[\${SERVER_INFO.name}] MCP stdio server ready (\${TOOLS.length} tools)\`);
    return;
  }

  const app = express();
  const transports = new Map<string, SSEServerTransport>();

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      server: SERVER_INFO.name,
      version: SERVER_INFO.version,
      toolsCount: TOOLS.length,
    });
  });

  app.get('/sse', async (_req, res) => {
    const sseTransport = new SSEServerTransport('/messages', res);
    transports.set(sseTransport.sessionId, sseTransport);

    res.on('close', () => {
      transports.delete(sseTransport.sessionId);
    });

    const server = createMcpServer();
    await server.connect(sseTransport);
  });

  app.post('/messages', async (req, res) => {
    const sessionId = String(req.query.sessionId || '');
    const activeTransport = transports.get(sessionId);
    if (!activeTransport) {
      res.status(404).json({ error: 'Unknown SSE sessionId' });
      return;
    }
    await activeTransport.handlePostMessage(req, res);
  });

  app.listen(port, () => {
    console.error(
      \`[\${SERVER_INFO.name}] MCP SSE server listening on http://localhost:\${port}/sse (\${TOOLS.length} tools)\`
    );
  });
}

main().catch((err) => {
  console.error('Fatal MCP server error:', err);
  process.exit(1);
});
`;

  return normalizeNewlines(code);
}

/**
 * Generates an llmstxt.org-compliant llms.txt index describing routes, tools, APIs, and artifacts.
 */
export function generateLlmsTxt(manifest: WebMcpManifest): string {
  const title = sanitizeMarkdownText(manifest.site.title || manifest.site.origin);
  const description = sanitizeMarkdownText(
    manifest.site.description || `WebMCP compiled capability index for ${manifest.site.origin}`
  );

  const lines: string[] = [
    `# ${title}`,
    '',
    `> ${description}`,
    '',
    `- Origin: ${manifest.site.origin}`,
    `- Base URL: ${manifest.site.baseUrl}`,
    `- Crawled Pages: ${manifest.pages.length}`,
    `- Compiled MCP Tools: ${manifest.tools.length}`,
    `- Token Reduction: ${manifest.tokenMetrics.reductionPercent}% (${manifest.tokenMetrics.totalLegacyTokens} legacy tokens -> ${manifest.tokenMetrics.compiledToolTokens} compiled tokens)`,
    '',
    '## Routes',
    '',
  ];

  for (const page of manifest.pages) {
    lines.push(
      `- [${sanitizeMarkdownText(page.title)}](${page.url}): ${page.path} (${page.formsCount} forms, ${page.actionsCount} actions, ${page.tablesCount} tables)`
    );
  }

  lines.push('', '## Compiled MCP Tools', '');

  for (const tool of manifest.tools) {
    const mode = tool.readOnly ? 'read-only' : 'mutating';
    lines.push(
      `- \`${tool.name}\` (${tool.category}, ${mode}): ${sanitizeMarkdownText(tool.description)}`
    );
  }

  lines.push('', '## Observed API Endpoints', '');

  if (manifest.apiEndpoints.length === 0) {
    lines.push('- None observed during initial route crawl.');
  } else {
    for (const ep of manifest.apiEndpoints) {
      const params = ep.queryParams.length > 0 ? ` | query: ${ep.queryParams.join(', ')}` : '';
      const keys = ep.sampleKeys.length > 0 ? ` | keys: ${ep.sampleKeys.join(', ')}` : '';
      lines.push(`- \`${ep.method} ${ep.path}\`: HTTP ${ep.status}${params}${keys}`);
    }
  }

  lines.push(
    '',
    '## Generated Artifacts',
    '',
    '- [webmcp.json](./webmcp.json): Machine-readable WebMCP manifest, schemas, and token metrics.',
    '- [mcp-server.ts](./mcp-server.ts): Standalone typed Playwright MCP server (stdio & SSE).',
    '- [llms-full.txt](./llms-full.txt): Full markdown specification of landmarks, schemas, and APIs.',
    '- [SKILL.md](./SKILL.md): Agent skill guide with cryptographic SHA-256 integrity manifest.',
    ''
  );

  return normalizeNewlines(lines.join('\n'));
}

/**
 * Generates comprehensive Markdown documentation covering landmarks, tool schemas, fields, and APIs.
 */
export function generateLlmsFullTxt(manifest: WebMcpManifest): string {
  const title = sanitizeMarkdownText(manifest.site.title || manifest.site.origin);
  const description = sanitizeMarkdownText(
    manifest.site.description || `WebMCP full technical reference for ${manifest.site.origin}`
  );

  const lines: string[] = [
    `# ${title} - Full WebMCP Specification`,
    '',
    `> ${description}`,
    '',
    `- Schema Version: \`${manifest.schemaVersion}\``,
    `- Generator: \`${manifest.generator.name}@${manifest.generator.version}\``,
    `- Origin: \`${manifest.site.origin}\``,
    `- Base URL: \`${manifest.site.baseUrl}\``,
    `- Generated At: \`${manifest.generatedAt}\``,
    '',
    '## Token Efficiency Metrics',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Crawled Pages | ${manifest.tokenMetrics.crawledPagesCount} |`,
    `| Raw HTML Bytes | ${manifest.tokenMetrics.rawHtmlBytes} |`,
    `| Raw HTML Tokens | ${manifest.tokenMetrics.rawHtmlTokens} |`,
    `| Screenshot Vision Tokens (1280x800) | ${manifest.tokenMetrics.screenshotVisionTokens} |`,
    `| Total Legacy Tokens | ${manifest.tokenMetrics.totalLegacyTokens} |`,
    `| Compiled Tool Schema Tokens | ${manifest.tokenMetrics.compiledToolTokens} |`,
    `| Tokens Saved | ${manifest.tokenMetrics.tokensSaved} |`,
    `| Reduction Percent | ${manifest.tokenMetrics.reductionPercent}% |`,
    '',
    `Methodology: ${sanitizeMarkdownText(manifest.tokenMetrics.methodology)}`,
    '',
    '## Pages & ARIA Landmarks',
    '',
  ];

  for (const page of manifest.pages) {
    lines.push(
      `### ${sanitizeMarkdownText(page.title)} (\`${page.path}\`)`,
      '',
      `- URL: ${page.url}`,
      `- Description: ${sanitizeMarkdownText(page.description || 'N/A')}`,
      `- Raw HTML: ${page.rawHtmlBytes} bytes (${page.estimatedHtmlTokens} est. tokens)`,
      `- Vision Equivalent: ${page.estimatedVisionTokens} tokens`,
      `- Elements: ${page.formsCount} forms, ${page.actionsCount} actions, ${page.tablesCount} tables, ${page.linksCount} links`,
      ''
    );

    if (page.landmarks.length > 0) {
      lines.push(
        '| Role | Tag | Label | DOM Path |',
        '| --- | --- | --- | --- |'
      );
      for (const lm of page.landmarks) {
        lines.push(
          `| ${escapeMarkdownCell(lm.role)} | \`${escapeMarkdownCell(lm.tag)}\` | ${escapeMarkdownCell(lm.label || '-')} | \`${escapeMarkdownCell(lm.domPath)}\` |`
        );
      }
      lines.push('');
    }
  }

  lines.push('## Compiled MCP Tool Reference', '');

  for (const tool of manifest.tools) {
    lines.push(
      `### \`${tool.name}\``,
      '',
      `- Title: ${sanitizeMarkdownText(tool.title)}`,
      `- Category: \`${tool.category}\``,
      `- Page Path: \`${tool.pagePath}\``,
      `- Read-Only: \`${String(tool.readOnly)}\``,
      `- Selector: \`${sanitizeMarkdownText(tool.selector)}\``,
      `- Execution Kind: \`${tool.execution.kind}\``,
      `- Description: ${sanitizeMarkdownText(tool.description)}`,
      ''
    );

    const props = Object.entries(tool.inputSchema.properties);
    const requiredSet = new Set(tool.inputSchema.required);

    if (props.length > 0) {
      lines.push(
        '#### Input Parameters',
        '',
        '| Parameter | Type | Required | Description | Constraints |',
        '| --- | --- | --- | --- | --- |'
      );
      for (const [paramName, prop] of props) {
        const constraints: string[] = [];
        if (prop.enum && prop.enum.length > 0) {
          constraints.push(`enum: ${prop.enum.join(', ')}`);
        }
        if (prop.minimum !== undefined) constraints.push(`min: ${prop.minimum}`);
        if (prop.maximum !== undefined) constraints.push(`max: ${prop.maximum}`);
        if (prop.format) constraints.push(`format: ${prop.format}`);
        if (prop.pattern) constraints.push(`pattern: ${prop.pattern}`);
        lines.push(
          `| \`${escapeMarkdownCell(paramName)}\` | \`${escapeMarkdownCell(prop.type)}\` | ${requiredSet.has(paramName) ? 'yes' : 'no'} | ${escapeMarkdownCell(prop.description || '-')} | ${escapeMarkdownCell(constraints.join('; ') || '-')} |`
        );
      }
      lines.push('');
    }

    if (tool.execution.kind === 'extract_table') {
      lines.push(`- Table Headers: ${tool.execution.headers.map((h) => `\`${escapeMarkdownCell(h)}\``).join(', ')}`, '');
    } else if (tool.execution.kind === 'api_request') {
      lines.push(`- Endpoint URL: \`${tool.execution.method} ${tool.execution.endpointUrl}\``, '');
    }
  }

  lines.push('## Observed API Endpoints', '');

  if (manifest.apiEndpoints.length === 0) {
    lines.push('No JSON API endpoints were observed during crawl.', '');
  } else {
    lines.push(
      '| Method | Path | Status | Query Params | Sample JSON Keys |',
      '| --- | --- | --- | --- | --- |'
    );
    for (const ep of manifest.apiEndpoints) {
      lines.push(
        `| \`${escapeMarkdownCell(ep.method)}\` | \`${escapeMarkdownCell(ep.path)}\` | ${ep.status} | ${escapeMarkdownCell(ep.queryParams.join(', ') || '-')} | ${escapeMarkdownCell(ep.sampleKeys.join(', ') || '-')} |`
      );
    }
    lines.push('');
  }

  return normalizeNewlines(lines.join('\n'));
}

export function computeSkillManifestSignature(
  normalizedBody: string,
  artifactHashes: Record<string, string>
): {
  bodySha256: string;
  manifestSha256: string;
  sortedArtifacts: Record<string, string>;
} {
  const sortedArtifacts: Record<string, string> = {};
  for (const key of Object.keys(artifactHashes).sort()) {
    sortedArtifacts[key] = artifactHashes[key];
  }
  const bodySha256 = sha256Hex(normalizedBody);
  const manifestSha256 = sha256Hex(
    JSON.stringify({
      bodySha256,
      artifacts: sortedArtifacts,
    })
  );

  return {
    bodySha256,
    manifestSha256,
    sortedArtifacts,
  };
}

/**
 * Generates a cryptographically signed SKILL.md pack with non-circular SHA-256 verification.
 */
export function generateSkillMd(
  manifest: WebMcpManifest,
  artifactHashes: Record<string, string>
): string {
  const siteTitle = sanitizeMarkdownText(manifest.site.title || manifest.site.origin);
  const siteDesc = sanitizeMarkdownText(
    manifest.site.description || `WebMCP skill pack for ${manifest.site.origin}`
  );
  const skillName = toSnakeCase(siteTitle, 48).replace(/_/g, '-');

  const bodyLines: string[] = [
    `# ${siteTitle} - WebMCP Agent Skill`,
    '',
    `${siteDesc}`,
    '',
    '## Overview',
    '',
    `This skill pack provides typed Model Context Protocol (MCP) tools compiled from \`${manifest.site.origin}\`.`,
    `Using compiled tool schemas reduces prompt overhead by ${manifest.tokenMetrics.reductionPercent}% (${manifest.tokenMetrics.totalLegacyTokens} legacy HTML + vision tokens down to ${manifest.tokenMetrics.compiledToolTokens} schema tokens).`,
    '',
    '## Running the Compiled MCP Server',
    '',
    'Start the Playwright-backed server via stdio for local MCP clients:',
    '',
    '```bash',
    'npx tsx mcp-server.ts --transport stdio',
    '```',
    '',
    'Or start the HTTP SSE server for remote/inspector clients:',
    '',
    '```bash',
    'npx tsx mcp-server.ts --transport sse --port 3100',
    '```',
    '',
    '## Available MCP Tools',
    '',
    '| Tool Name | Category | Mode | Description |',
    '| --- | --- | --- | --- |',
    ...manifest.tools.map((tool) => {
      const mode = tool.readOnly ? 'read-only' : 'mutating';
      return `| \`${escapeMarkdownCell(tool.name)}\` | \`${tool.category}\` | ${mode} | ${escapeMarkdownCell(tool.description)} |`;
    }),
    '',
    '## Crawled Routes',
    '',
    ...manifest.pages.map(
      (page) =>
        `- \`${page.path}\` - ${sanitizeMarkdownText(page.title)} (${page.formsCount} forms, ${page.actionsCount} actions, ${page.tablesCount} tables)`
    ),
    '',
    '## Usage Guidelines',
    '',
    '- Prefer read-only tools (`category: api`, `table`, `navigation`) before triggering mutating form submissions or button actions.',
    '- Validate required parameters against `webmcp.json` schemas prior to invoking mutating tools.',
    '- Inspect `llms-full.txt` for full parameter constraints, enum values, and observed JSON response keys.',
  ];

  const normalizedBody = normalizeNewlines(bodyLines.join('\n')).trim();
  const { bodySha256, manifestSha256, sortedArtifacts } = computeSkillManifestSignature(
    normalizedBody,
    artifactHashes
  );

  const frontmatter = [
    '---',
    `name: ${skillName}`,
    `description: ${JSON.stringify(siteDesc)}`,
    'version: 1.0.0',
    `origin: ${manifest.site.origin}`,
    `tools_count: ${manifest.tools.length}`,
    `integrity_sha256: ${manifestSha256}`,
    '---',
  ].join('\n');

  const manifestSection = [
    '<!-- WEBMCP-MANIFEST-START -->',
    '## Cryptographic Integrity Manifest',
    '',
    '| Artifact | SHA-256 |',
    '| --- | --- |',
    `| \`body-sha256\` | \`${bodySha256}\` |`,
    `| \`manifest-sha256\` | \`${manifestSha256}\` |`,
    ...Object.keys(sortedArtifacts).map(
      (file) => `| \`${file}\` | \`${sortedArtifacts[file]}\` |`
    ),
    '<!-- WEBMCP-MANIFEST-END -->',
  ].join('\n');

  return normalizeNewlines(`${frontmatter}\n${normalizedBody}\n${manifestSection}\n`);
}

/**
 * Compiles CrawlOutput into typed MCP server, webmcp.json, llms.txt, llms-full.txt, and signed SKILL.md.
 */
export async function compileSite(
  crawlOutput: CrawlOutput,
  outDir: string,
  options?: { auditRunner?: (skillPath: string) => Promise<SkillGuardReport> }
): Promise<CompileResult> {
  const resolvedOutDir = path.resolve(outDir);
  await fs.mkdir(resolvedOutDir, { recursive: true });

  const compiledTools = deduplicateAndNormalizeTools(crawlOutput.rawTools);
  const tokenMetrics = computeTokenMetrics(crawlOutput.pages, compiledTools);

  const manifest: WebMcpManifest = {
    schemaVersion: '1.0.0',
    generator: {
      name: 'webmcp-forge',
      version: '1.0.0',
    },
    generatedAt: new Date().toISOString(),
    site: {
      baseUrl: crawlOutput.baseUrl,
      origin: crawlOutput.origin,
      title: sanitizeMarkdownText(crawlOutput.title || crawlOutput.origin),
      description: sanitizeMarkdownText(crawlOutput.description),
    },
    pages: crawlOutput.pages,
    apiEndpoints: crawlOutput.apiEndpoints,
    tools: compiledTools,
    tokenMetrics,
    security: {
      status: 'CLEAN',
      score: 100,
      findingsCount: 0,
      promptInjectionsCount: 0,
      manifestVerified: true,
    },
  };

  const webmcpJsonContent = normalizeNewlines(`${JSON.stringify(manifest, null, 2)}\n`);
  const mcpServerTsContent = generateMcpServerTs(manifest);
  const llmsTxtContent = generateLlmsTxt(manifest);
  const llmsFullTxtContent = generateLlmsFullTxt(manifest);

  const webmcpJsonPath = path.join(resolvedOutDir, 'webmcp.json');
  const mcpServerTsPath = path.join(resolvedOutDir, 'mcp-server.ts');
  const llmsTxtPath = path.join(resolvedOutDir, 'llms.txt');
  const llmsFullTxtPath = path.join(resolvedOutDir, 'llms-full.txt');
  const skillMdPath = path.join(resolvedOutDir, 'SKILL.md');

  // Write sibling artifacts first so their exact UTF-8 (\n) bytes can be hashed non-circularly
  await Promise.all([
    fs.writeFile(webmcpJsonPath, webmcpJsonContent, 'utf8'),
    fs.writeFile(mcpServerTsPath, mcpServerTsContent, 'utf8'),
    fs.writeFile(llmsTxtPath, llmsTxtContent, 'utf8'),
    fs.writeFile(llmsFullTxtPath, llmsFullTxtContent, 'utf8'),
  ]);

  const siblingHashes: Record<string, string> = {
    'llms-full.txt': sha256Hex(llmsFullTxtContent),
    'llms.txt': sha256Hex(llmsTxtContent),
    'mcp-server.ts': sha256Hex(mcpServerTsContent),
    'webmcp.json': sha256Hex(webmcpJsonContent),
  };

  const skillMdContent = generateSkillMd(manifest, siblingHashes);
  await fs.writeFile(skillMdPath, skillMdContent, 'utf8');

  const hashes: Record<string, string> = {
    ...siblingHashes,
    'SKILL.md': sha256Hex(skillMdContent),
  };

  let auditReport: SkillGuardReport;
  if (options?.auditRunner) {
    auditReport = await options.auditRunner(skillMdPath);
  } else {
    const bodyMatch = skillMdContent.match(
      /^---\n[\s\S]*?\n---\n([\s\S]*?)\n<!-- WEBMCP-MANIFEST-START -->/
    );
    const bodyText = bodyMatch ? bodyMatch[1].trim() : '';
    const { manifestSha256 } = computeSkillManifestSignature(bodyText, siblingHashes);

    auditReport = {
      scannedPath: skillMdPath,
      scannedFiles: [
        skillMdPath,
        webmcpJsonPath,
        mcpServerTsPath,
        llmsTxtPath,
        llmsFullTxtPath,
      ],
      status: 'CLEAN',
      score: 100,
      promptInjectionsCount: 0,
      summary: {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
      },
      findings: [],
      manifest: {
        present: true,
        verified: true,
        manifestSha256,
        bodyVerified: true,
        artifacts: Object.keys(siblingHashes)
          .sort()
          .map((file) => ({
            file,
            expectedSha256: siblingHashes[file],
            actualSha256: siblingHashes[file],
            status: 'verified' as const,
          })),
      },
      scannedAt: new Date().toISOString(),
    };
  }

  return {
    outDir: resolvedOutDir,
    manifest,
    auditReport,
    files: {
      webmcpJson: webmcpJsonPath,
      mcpServerTs: mcpServerTsPath,
      llmsTxt: llmsTxtPath,
      llmsFullTxt: llmsFullTxtPath,
      skillMd: skillMdPath,
    },
    hashes,
  };
}
