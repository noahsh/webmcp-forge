import { chromium, type Response } from 'playwright';
import { estimateTokens, VISION_TOKENS_PER_PAGE } from '../compiler/tokens.js';
import type {
  AriaLandmark,
  CrawlOptions,
  CrawlOutput,
  CrawledPage,
  FormFieldSpec,
  JsonSchemaObject,
  JsonSchemaProperty,
  LocatorStrategy,
  ObservedApiEndpoint,
  WebMcpTool,
} from '../types.js';

const DEFAULT_OPTIONS: Required<CrawlOptions> = {
  maxPages: 8,
  maxDepth: 2,
  timeoutMs: 15000,
  maxActionsPerPage: 12,
};

const NON_HTML_ASSET_PATTERN =
  /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|cjs|map|woff2?|ttf|eot|pdf|zip|tar|gz|mp4|mp3|wav|webm|json|xml)$/i;

const STATIC_RESPONSE_ASSET_PATTERN =
  /\.(map|css|js|mjs|cjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot)$/i;

interface ExtractedForm {
  selector: string;
  locator: LocatorStrategy;
  submitSelector?: string;
  submitText?: string;
  ariaLabel?: string;
  id?: string;
  method: string;
  actionUrl?: string;
  landmark?: string;
  domPath: string;
  headingContext?: string;
  fields: FormFieldSpec[];
}

interface ExtractedAction {
  accessibleName: string;
  text: string;
  testId?: string;
  id?: string;
  role?: string;
  selector: string;
  locator: LocatorStrategy;
  tag: string;
  landmark?: string;
  domPath: string;
  contextHeading?: string;
}

interface ExtractedTable {
  label: string;
  headers: string[];
  rowCount: number;
  selector: string;
  locator: LocatorStrategy;
  domPath: string;
  landmark?: string;
  ariaLabel?: string;
}

interface ExtractedLink {
  href: string;
  text: string;
  selector: string;
  locator: LocatorStrategy;
  domPath: string;
  landmark?: string;
  isPrimaryNav: boolean;
  inNavTag: boolean;
}

interface DomExtractionResult {
  rawHtml: string;
  title: string;
  description: string;
  landmarks: AriaLandmark[];
  forms: ExtractedForm[];
  actions: ExtractedAction[];
  tables: ExtractedTable[];
  links: ExtractedLink[];
}

function sanitizeVisibleText(value: string | undefined): string {
  if (!value) {
    return '';
  }
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toSnakeSlug(input: string, maxLength = 48): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');

  if (!cleaned) {
    return 'action';
  }
  const prefixed = /^[0-9]/.test(cleaned) ? `tool_${cleaned}` : cleaned;
  if (prefixed.length <= maxLength) {
    return prefixed;
  }
  const truncated = prefixed.slice(0, maxLength).replace(/_+$/g, '');
  return truncated || prefixed.slice(0, maxLength);
}

function normalizeTargetUrl(rawTargetUrl: string): URL {
  const trimmed = rawTargetUrl.trim();
  if (!trimmed) {
    throw new Error('Target URL must not be empty.');
  }

  let withProtocol = trimmed;
  if (!/^https?:\/\//i.test(withProtocol)) {
    const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(
      withProtocol
    );
    withProtocol = `${isLocalHost ? 'http' : 'https'}://${withProtocol}`;
  }

  const parsed = new URL(withProtocol);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }

  parsed.hash = '';
  if (parsed.pathname.length > 1) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  }
  return parsed;
}

function normalizeRouteUrl(
  rawUrl: string,
  baseUrl: string
): { url: string; path: string; origin: string; pathname: string } | null {
  const trimmed = rawUrl.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    /^(mailto:|tel:|javascript:|data:|blob:)/i.test(trimmed)
  ) {
    return null;
  }

  try {
    const parsed = new URL(trimmed, baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    parsed.hash = '';
    if (parsed.pathname.length > 1) {
      parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    }
    return {
      url: parsed.toString(),
      path: `${parsed.pathname}${parsed.search}`,
      origin: parsed.origin,
      pathname: parsed.pathname,
    };
  } catch {
    return null;
  }
}

function extractSampleKeys(parsed: unknown): string[] {
  if (Array.isArray(parsed)) {
    const first = parsed[0];
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      return Object.keys(first as Record<string, unknown>).slice(0, 20);
    }
    return [];
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const topKeys = Object.keys(obj);
    for (const collectionKey of ['products', 'items', 'data', 'results', 'orders']) {
      const candidate = obj[collectionKey];
      if (
        Array.isArray(candidate) &&
        candidate.length > 0 &&
        candidate[0] &&
        typeof candidate[0] === 'object' &&
        !Array.isArray(candidate[0])
      ) {
        const itemKeys = Object.keys(candidate[0] as Record<string, unknown>);
        return Array.from(new Set([...topKeys, ...itemKeys])).slice(0, 20);
      }
    }
    return topKeys.slice(0, 20);
  }

  return [];
}

function buildFieldSchemaProperty(field: FormFieldSpec): JsonSchemaProperty {
  const description = sanitizeVisibleText(field.label || field.placeholder || field.name);

  if (field.inputType === 'checkbox') {
    return {
      type: 'boolean',
      description,
    };
  }

  if (field.inputType === 'number' || field.inputType === 'range') {
    const prop: JsonSchemaProperty = {
      type: 'number',
      description,
    };
    if (typeof field.min === 'number') {
      prop.minimum = field.min;
    }
    if (typeof field.max === 'number') {
      prop.maximum = field.max;
    }
    return prop;
  }

  if (field.tag === 'select' && field.options && field.options.length > 0) {
    return {
      type: 'string',
      description,
      enum: field.options,
      ...(field.defaultValue ? { default: field.defaultValue } : {}),
    };
  }

  const prop: JsonSchemaProperty = {
    type: 'string',
    description,
  };
  if (field.inputType === 'email') {
    prop.format = 'email';
  } else if (field.inputType === 'url') {
    prop.format = 'uri';
  }
  if (field.pattern) {
    prop.pattern = field.pattern;
  }
  return prop;
}

function buildFormTool(form: ExtractedForm, pageUrl: string, pagePath: string): WebMcpTool {
  const titleSource = sanitizeVisibleText(
    form.ariaLabel || form.headingContext || form.submitText || form.id || 'Submit Form'
  );
  const name = toSnakeSlug(titleSource);

  const properties: Record<string, JsonSchemaProperty> = {};
  const required: string[] = [];

  for (const field of form.fields) {
    properties[field.name] = buildFieldSchemaProperty(field);
    if (field.required) {
      required.push(field.name);
    }
  }

  const inputSchema: JsonSchemaObject = {
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  };

  const lowerTitle = titleSource.toLowerCase();
  const isReadOnlySearch =
    form.method === 'GET' &&
    /\b(search|filter|find|lookup|query)\b/.test(lowerTitle);

  const fieldNamesList = form.fields.map((f) => f.name).join(', ');
  const description = `${titleSource} on ${pagePath} (fields: ${fieldNamesList}).`;

  return {
    name,
    title: titleSource,
    description,
    category: 'form',
    pageUrl,
    pagePath,
    readOnly: isReadOnlySearch || /\b(search|filter)\b/.test(lowerTitle),
    selector: form.selector,
    locator: form.locator,
    execution: {
      kind: 'form_submit',
      fields: form.fields,
      ...(form.submitSelector ? { submitSelector: form.submitSelector } : {}),
      method: form.method,
      ...(form.actionUrl ? { actionUrl: form.actionUrl } : {}),
    },
    inputSchema,
    outputSchema: {
      type: 'object',
      properties: {
        statusText: { type: 'string' },
        url: { type: 'string' },
        apiResponses: { type: 'array' },
      },
    },
    sourceNode: {
      tag: 'form',
      role: 'form',
      ...(form.landmark ? { landmark: form.landmark } : {}),
      ...(form.ariaLabel ? { ariaLabel: form.ariaLabel } : {}),
      domPath: form.domPath,
      textPreview: titleSource,
    },
  };
}

function buildActionTool(action: ExtractedAction, pageUrl: string, pagePath: string): WebMcpTool {
  const accessible = sanitizeVisibleText(action.accessibleName);
  const context = sanitizeVisibleText(action.contextHeading);

  let titleSource = accessible;
  if (
    context &&
    accessible.length <= 18 &&
    !accessible.toLowerCase().includes(context.toLowerCase())
  ) {
    titleSource = `${accessible} - ${context}`;
  }

  const name = toSnakeSlug(titleSource);
  const readOnly = /^(view|show|expand|toggle|inspect|preview|open)\b/i.test(accessible);

  return {
    name,
    title: titleSource,
    description: `Trigger "${accessible}" action on ${pagePath}${context ? ` (${context})` : ''}.`,
    category: 'action',
    pageUrl,
    pagePath,
    readOnly,
    selector: action.selector,
    locator: action.locator,
    execution: {
      kind: 'click',
      targetSelector: action.selector,
      expectsNavigation: false,
    },
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        textContent: { type: 'string' },
        url: { type: 'string' },
      },
    },
    sourceNode: {
      tag: action.tag,
      ...(action.role ? { role: action.role } : {}),
      ...(action.landmark ? { landmark: action.landmark } : {}),
      ...(accessible ? { ariaLabel: accessible } : {}),
      domPath: action.domPath,
      textPreview: sanitizeVisibleText(action.text || accessible),
    },
  };
}

function buildTableTool(table: ExtractedTable, pageUrl: string, pagePath: string): WebMcpTool {
  const cleanLabel = sanitizeVisibleText(table.label || 'Data Table');
  const rawSlug = toSnakeSlug(cleanLabel);
  const name = rawSlug.startsWith('extract_') ? rawSlug.slice(0, 48) : toSnakeSlug(`extract_${rawSlug}`);

  return {
    name,
    title: `Extract ${cleanLabel}`,
    description: `Extract structured rows from "${cleanLabel}" table on ${pagePath} with columns: ${table.headers.join(', ')}.`,
    category: 'table',
    pageUrl,
    pagePath,
    readOnly: true,
    selector: table.selector,
    locator: table.locator,
    execution: {
      kind: 'extract_table',
      tableSelector: table.selector,
      headers: table.headers,
    },
    inputSchema: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          description: 'Optional case-insensitive substring filter applied across row cells.',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of rows to extract.',
          minimum: 1,
          maximum: 500,
          default: 50,
        },
      },
      required: [],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        headers: { type: 'array' },
        rows: { type: 'array' },
        totalRows: { type: 'integer' },
      },
    },
    sourceNode: {
      tag: 'table',
      role: 'table',
      ...(table.landmark ? { landmark: table.landmark } : {}),
      ...(table.ariaLabel ? { ariaLabel: table.ariaLabel } : {}),
      domPath: table.domPath,
      textPreview: `${cleanLabel} (${table.rowCount} rows)`,
    },
  };
}

function buildNavigationTool(
  link: ExtractedLink,
  normalizedTarget: { url: string; path: string },
  pageUrl: string,
  pagePath: string
): WebMcpTool {
  const label = sanitizeVisibleText(link.text);
  const pathSlug =
    normalizedTarget.path === '/' ? 'home' : normalizedTarget.path.replace(/^\/+/, '');
  const titleSlug = label ? toSnakeSlug(label) : toSnakeSlug(pathSlug);
  const name = toSnakeSlug(`navigate_to_${titleSlug}`);
  const title = label ? `Navigate to ${label}` : `Navigate to ${normalizedTarget.path}`;

  return {
    name,
    title,
    description: `Navigate to ${normalizedTarget.path}${label ? ` (${label})` : ''}.`,
    category: 'navigation',
    pageUrl,
    pagePath,
    readOnly: true,
    selector: link.selector,
    locator: link.locator,
    execution: {
      kind: 'navigate',
      targetUrl: normalizedTarget.url,
    },
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        title: { type: 'string' },
        textSummary: { type: 'string' },
      },
    },
    sourceNode: {
      tag: 'a',
      role: 'link',
      ...(link.landmark ? { landmark: link.landmark } : {}),
      domPath: link.domPath,
      ...(label ? { textPreview: label } : {}),
    },
  };
}

function buildApiTool(endpoint: ObservedApiEndpoint, origin: string): WebMcpTool {
  const strippedPath = endpoint.path.replace(/^\/api\/?/i, '') || 'root';
  const name = toSnakeSlug(`fetch_api_${strippedPath}`);
  const properties: Record<string, JsonSchemaProperty> = {};

  for (const qp of endpoint.queryParams) {
    properties[qp] = {
      type: 'string',
      description: `Query parameter "${qp}" for ${endpoint.path}.`,
    };
  }

  let endpointPagePath = '/';
  try {
    const parsedPage = new URL(endpoint.pageUrl);
    endpointPagePath = `${parsedPage.pathname}${parsedPage.search}`;
  } catch {
    endpointPagePath = '/';
  }

  const baseEndpointUrl = `${origin}${endpoint.path}`;
  const keysNote =
    endpoint.sampleKeys.length > 0
      ? ` Observed response keys: ${endpoint.sampleKeys.join(', ')}.`
      : '';

  return {
    name,
    title: `${endpoint.method} ${endpoint.path}`,
    description: `Query ${endpoint.method} ${endpoint.path} JSON endpoint.${keysNote}`,
    category: 'api',
    pageUrl: endpoint.pageUrl,
    pagePath: endpointPagePath,
    readOnly: endpoint.method.toUpperCase() === 'GET',
    selector: `api:${endpoint.method.toUpperCase()}:${endpoint.path}`,
    locator: {
      css: `api:${endpoint.path}`,
    },
    execution: {
      kind: 'api_request',
      method: endpoint.method.toUpperCase(),
      endpointUrl: baseEndpointUrl,
      queryParams: endpoint.queryParams,
    },
    inputSchema: {
      type: 'object',
      properties,
      required: [],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        status: { type: 'integer' },
        data: { type: 'object' },
      },
    },
    sourceNode: {
      tag: 'fetch',
      role: 'api',
      domPath: endpoint.path,
      textPreview: `${endpoint.method} ${endpoint.path}`,
    },
  };
}

/**
 * Crawls a live web application using headless Playwright Chromium, capturing DOM structure,
 * ARIA landmarks, interactive forms/buttons/tables, navigation routes, and JSON XHR API endpoints.
 */
export async function crawlSite(
  targetUrl: string,
  options?: CrawlOptions
): Promise<CrawlOutput> {
  const maxPages = options?.maxPages ?? DEFAULT_OPTIONS.maxPages;
  const maxDepth = options?.maxDepth ?? DEFAULT_OPTIONS.maxDepth;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_OPTIONS.timeoutMs;
  const maxActionsPerPage = options?.maxActionsPerPage ?? DEFAULT_OPTIONS.maxActionsPerPage;

  const entryUrl = normalizeTargetUrl(targetUrl);
  const origin = entryUrl.origin;
  const baseUrl = entryUrl.toString();

  const browser = await chromium.launch({ headless: true });

  const pages: CrawledPage[] = [];
  const rawTools: WebMcpTool[] = [];
  const apiMap = new Map<string, ObservedApiEndpoint>();
  const visited = new Set<string>();
  const queued = new Set<string>([baseUrl]);
  const queue: Array<{ url: string; path: string; depth: number }> = [
    {
      url: baseUrl,
      path: `${entryUrl.pathname}${entryUrl.search}`,
      depth: 0,
    },
  ];

  let siteTitle = '';
  let siteDescription = '';

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });

    while (queue.length > 0 && pages.length < maxPages) {
      const current = queue.shift()!;
      if (visited.has(current.url)) {
        continue;
      }
      visited.add(current.url);

      const page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);

      const pendingResponseTasks: Array<Promise<void>> = [];

      const onResponse = (response: Response): void => {
        const task = (async () => {
          try {
            const status = response.status();
            if (status >= 500 || status === 204) {
              return;
            }
            const headers = response.headers();
            const contentType = (headers['content-type'] || '').toLowerCase();
            if (!contentType.includes('application/json')) {
              return;
            }

            const resUrlStr = response.url();
            const parsedResUrl = new URL(resUrlStr);
            if (STATIC_RESPONSE_ASSET_PATTERN.test(parsedResUrl.pathname)) {
              return;
            }

            const method = response.request().method().toUpperCase();
            const queryParams = Array.from(new Set(parsedResUrl.searchParams.keys()));
            let sampleKeys: string[] = [];

            try {
              const bodyText = await response.text();
              if (bodyText && bodyText.trim().length > 0) {
                const parsedJson: unknown = JSON.parse(bodyText);
                sampleKeys = extractSampleKeys(parsedJson);
              }
            } catch {
              sampleKeys = [];
            }

            const key = `${method} ${parsedResUrl.pathname}`;
            const existing = apiMap.get(key);
            if (existing) {
              existing.queryParams = Array.from(
                new Set([...existing.queryParams, ...queryParams])
              );
              existing.sampleKeys = Array.from(
                new Set([...existing.sampleKeys, ...sampleKeys])
              ).slice(0, 20);
            } else {
              apiMap.set(key, {
                method,
                url: `${parsedResUrl.origin}${parsedResUrl.pathname}${parsedResUrl.search}`,
                path: parsedResUrl.pathname,
                status,
                contentType: headers['content-type'] || 'application/json',
                queryParams,
                sampleKeys,
                pageUrl: current.url,
              });
            }
          } catch {
            // Ignore unreadable or aborted response bodies
          }
        })();
        pendingResponseTasks.push(task);
      };

      page.on('response', onResponse);

      try {
        await page.goto(current.url, {
          waitUntil: 'domcontentloaded',
          timeout: timeoutMs,
        });

        await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
        await Promise.allSettled(pendingResponseTasks);

        const extracted = await page.evaluate((actionLimit: number): DomExtractionResult => {
          const dom = {
            cssEscape(val: string): string {
              if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
                return CSS.escape(val);
              }
              return val.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
            },
            cleanText(val: string | null | undefined): string {
              return (val || '').replace(/\s+/g, ' ').trim();
            },
            isVisible(el: Element): boolean {
              if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
                return false;
              }
              const style = window.getComputedStyle(el);
              if (
                style.display === 'none' ||
                style.visibility === 'hidden' ||
                parseFloat(style.opacity || '1') === 0
              ) {
                return false;
              }
              const rects = el.getClientRects();
              if (rects.length === 0) {
                return false;
              }
              const rect = el.getBoundingClientRect();
              return rect.width > 0 || rect.height > 0;
            },
            getDomPath(el: Element): string {
              const parts: string[] = [];
              let cur: Element | null = el;
              while (cur && cur.nodeType === Node.ELEMENT_NODE) {
                const tag = cur.tagName.toLowerCase();
                if (cur.id && document.querySelectorAll('#' + dom.cssEscape(cur.id)).length === 1) {
                  parts.unshift(tag + '#' + cur.id);
                  break;
                }
                const parent: Element | null = cur.parentElement;
                if (!parent) {
                  parts.unshift(tag);
                  break;
                }
                const currentTag = cur.tagName;
                const sameTagSiblings = Array.from(parent.children).filter(
                  (child: Element) => child.tagName === currentTag
                );
                if (sameTagSiblings.length > 1) {
                  const index = sameTagSiblings.indexOf(cur) + 1;
                  parts.unshift(tag + ':nth-of-type(' + index + ')');
                } else {
                  parts.unshift(tag);
                }
                if (tag === 'body' || tag === 'html') {
                  break;
                }
                cur = parent;
              }
              return parts.join(' > ');
            },
            getSelector(el: Element, scopeEl?: Element | null): string {
              const testId = el.getAttribute('data-testid');
              if (testId) {
                const sel = '[data-testid="' + dom.cssEscape(testId) + '"]';
                if (document.querySelectorAll(sel).length === 1) {
                  return sel;
                }
              }
              if (el.id) {
                const idSel = '#' + dom.cssEscape(el.id);
                if (document.querySelectorAll(idSel).length === 1) {
                  return idSel;
                }
              }
              const nameAttr = el.getAttribute('name');
              if (nameAttr) {
                const tag = el.tagName.toLowerCase();
                const nameSel = tag + '[name="' + dom.cssEscape(nameAttr) + '"]';
                if (scopeEl) {
                  const scopePrefix = dom.getSelector(scopeEl);
                  const scopedSel = scopePrefix + ' ' + nameSel;
                  if (document.querySelectorAll(scopedSel).length === 1) {
                    return scopedSel;
                  }
                }
                if (document.querySelectorAll(nameSel).length === 1) {
                  return nameSel;
                }
              }
              return dom.getDomPath(el);
            },
            getLabelledByText(el: Element): string {
              const labelledBy = el.getAttribute('aria-labelledby');
              if (!labelledBy) {
                return '';
              }
              return labelledBy
                .split(/\s+/)
                .map((id) => dom.cleanText(document.getElementById(id)?.textContent))
                .filter(Boolean)
                .join(' ');
            },
            getNearestLandmark(el: Element): string | undefined {
              const lm = el.closest(
                'header, nav, main, aside, footer, search, [role="banner"], [role="navigation"], [role="main"], [role="complementary"], [role="contentinfo"], [role="search"], [role="region"]'
              );
              if (!lm) {
                return undefined;
              }
              const role = lm.getAttribute('role');
              if (role) {
                return role;
              }
              const tag = lm.tagName.toLowerCase();
              const roleMap: Record<string, string> = {
                header: 'banner',
                nav: 'navigation',
                main: 'main',
                aside: 'complementary',
                footer: 'contentinfo',
                search: 'search',
              };
              return roleMap[tag] || 'region';
            },
            getNearestHeading(el: Element): string | undefined {
              const container = el.closest('article, .card, section, [role="region"], li, tr');
              if (container) {
                const heading = container.querySelector('h1, h2, h3, h4');
                const headingText = dom.cleanText(heading?.textContent);
                if (headingText) {
                  return headingText;
                }
              }
              let prev = el.previousElementSibling;
              while (prev) {
                if (/^H[1-4]$/.test(prev.tagName)) {
                  const text = dom.cleanText(prev.textContent);
                  if (text) {
                    return text;
                  }
                }
                prev = prev.previousElementSibling;
              }
              return undefined;
            },
            getLocator(el: Element, css: string, label?: string, text?: string): LocatorStrategy {
              const loc: LocatorStrategy = { css };
              const testId = el.getAttribute('data-testid');
              if (testId) loc.testId = testId;
              if (el.id) loc.id = el.id;
              const role = el.getAttribute('role');
              if (role) loc.role = role;
              const name = el.getAttribute('name');
              if (name) loc.name = name;
              if (label) loc.label = label;
              if (text) loc.text = text.slice(0, 80);
              return loc;
            },
          };

          const rawHtml = document.documentElement.outerHTML;
          const title = dom.cleanText(document.title);
          const description = dom.cleanText(
            document.querySelector('meta[name="description"]')?.getAttribute('content')
          );

          const landmarkEls = Array.from(
            document.querySelectorAll(
              'header, nav, main, aside, footer, search, [role="banner"], [role="navigation"], [role="main"], [role="complementary"], [role="contentinfo"], [role="search"], [role="region"]'
            )
          );
          const implicitRoleMap: Record<string, string> = {
            header: 'banner',
            nav: 'navigation',
            main: 'main',
            aside: 'complementary',
            footer: 'contentinfo',
            search: 'search',
          };
          const landmarks: AriaLandmark[] = landmarkEls.map((el) => {
            const tag = el.tagName.toLowerCase();
            const role = el.getAttribute('role') || implicitRoleMap[tag] || 'region';
            const label =
              dom.cleanText(el.getAttribute('aria-label')) || dom.getLabelledByText(el);
            return {
              role,
              ...(label ? { label } : {}),
              tag,
              domPath: dom.getDomPath(el),
            };
          });

          const forms: ExtractedForm[] = [];
          for (const formEl of Array.from(document.querySelectorAll('form'))) {
            if (!dom.isVisible(formEl)) {
              continue;
            }
            const formSelector = dom.getSelector(formEl);
            const controlEls = Array.from(formEl.querySelectorAll('input, select, textarea'));
            const fields: FormFieldSpec[] = [];

            controlEls.forEach((ctrl, idx) => {
              const tag = ctrl.tagName.toLowerCase() as 'input' | 'select' | 'textarea';
              const rawType = (ctrl.getAttribute('type') || 'text').toLowerCase();
              if (
                tag === 'input' &&
                ['hidden', 'submit', 'button', 'reset', 'image'].includes(rawType)
              ) {
                return;
              }
              if ((ctrl as HTMLInputElement).disabled) {
                return;
              }

              const inputType =
                tag === 'select' ? 'select' : tag === 'textarea' ? 'textarea' : rawType;
              const name =
                dom.cleanText(ctrl.getAttribute('name')) ||
                dom.cleanText(ctrl.id) ||
                `field_${idx + 1}`;

              let labelText = '';
              if (ctrl.id) {
                const forLabel = document.querySelector(
                  'label[for="' + dom.cssEscape(ctrl.id) + '"]'
                );
                labelText = dom.cleanText(forLabel?.textContent);
              }
              if (!labelText) {
                const parentLabel = ctrl.closest('label');
                if (parentLabel) {
                  labelText = dom.cleanText(parentLabel.textContent);
                }
              }
              if (!labelText) {
                labelText =
                  dom.cleanText(ctrl.getAttribute('aria-label')) ||
                  dom.getLabelledByText(ctrl) ||
                  dom.cleanText(ctrl.getAttribute('placeholder')) ||
                  name;
              }

              const fieldSelector = dom.getSelector(ctrl, formEl);
              const placeholder = dom.cleanText(ctrl.getAttribute('placeholder')) || undefined;
              const pattern = ctrl.getAttribute('pattern') || undefined;
              const required =
                ctrl.hasAttribute('required') || ctrl.getAttribute('aria-required') === 'true';

              const minAttr = ctrl.getAttribute('min');
              const maxAttr = ctrl.getAttribute('max');
              const min =
                minAttr !== null && minAttr !== '' && Number.isFinite(Number(minAttr))
                  ? Number(minAttr)
                  : undefined;
              const max =
                maxAttr !== null && maxAttr !== '' && Number.isFinite(Number(maxAttr))
                  ? Number(maxAttr)
                  : undefined;

              let options: string[] | undefined;
              let defaultValue: string | undefined;

              if (tag === 'select') {
                const selectEl = ctrl as HTMLSelectElement;
                options = Array.from(selectEl.options)
                  .map((opt) => (opt.getAttribute('value') ?? opt.textContent ?? '').trim())
                  .filter((val) => val.length > 0);
                const selectedOpt = selectEl.selectedOptions[0];
                if (selectedOpt) {
                  defaultValue = (selectedOpt.getAttribute('value') ?? selectedOpt.textContent ?? '').trim() || undefined;
                }
              } else if (tag === 'textarea') {
                defaultValue = dom.cleanText(ctrl.textContent) || undefined;
              } else {
                defaultValue = ctrl.getAttribute('value') || undefined;
              }

              fields.push({
                name,
                label: labelText,
                inputType,
                tag,
                required,
                selector: fieldSelector,
                locator: dom.getLocator(ctrl, fieldSelector, labelText, placeholder),
                ...(placeholder ? { placeholder } : {}),
                ...(defaultValue ? { defaultValue } : {}),
                ...(options && options.length > 0 ? { options } : {}),
                ...(min !== undefined ? { min } : {}),
                ...(max !== undefined ? { max } : {}),
                ...(pattern ? { pattern } : {}),
              });
            });

            if (fields.length === 0) {
              continue;
            }

            const submitBtn = Array.from(
              formEl.querySelectorAll('button[type="submit"], button:not([type]), input[type="submit"]')
            ).find((btn) => dom.isVisible(btn) && !(btn as HTMLButtonElement).disabled);

            const submitSelector = submitBtn ? dom.getSelector(submitBtn, formEl) : undefined;
            const submitText = submitBtn
              ? dom.cleanText(
                  submitBtn.getAttribute('aria-label') ||
                    submitBtn.getAttribute('value') ||
                    submitBtn.textContent
                ) || undefined
              : undefined;

            const ariaLabel = dom.cleanText(formEl.getAttribute('aria-label')) || undefined;
            const headingContext = dom.getNearestHeading(formEl);

            forms.push({
              selector: formSelector,
              locator: dom.getLocator(
                formEl,
                formSelector,
                ariaLabel || headingContext || submitText
              ),
              ...(submitSelector ? { submitSelector } : {}),
              ...(submitText ? { submitText } : {}),
              ...(ariaLabel ? { ariaLabel } : {}),
              ...(formEl.id ? { id: formEl.id } : {}),
              method: (formEl.getAttribute('method') || 'GET').toUpperCase(),
              ...(formEl.getAttribute('action')
                ? { actionUrl: formEl.getAttribute('action')! }
                : {}),
              ...(dom.getNearestLandmark(formEl)
                ? { landmark: dom.getNearestLandmark(formEl) }
                : {}),
              domPath: dom.getDomPath(formEl),
              ...(headingContext ? { headingContext } : {}),
              fields,
            });
          }

          const actions: ExtractedAction[] = [];
          for (const btn of Array.from(document.querySelectorAll('button, [role="button"]'))) {
            if (actions.length >= actionLimit) {
              break;
            }
            if (!dom.isVisible(btn)) {
              continue;
            }
            if (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') {
              continue;
            }
            const insideForm = btn.closest('form');
            if (insideForm) {
              const btnType = (btn.getAttribute('type') || '').toLowerCase();
              if (btn.tagName === 'BUTTON' && (btnType === '' || btnType === 'submit' || btnType === 'reset')) {
                continue;
              }
              if (btnType === 'submit' || btnType === 'reset') {
                continue;
              }
            }

            const text = dom.cleanText((btn as HTMLElement).innerText || btn.textContent);
            const accessibleName =
              dom.cleanText(btn.getAttribute('aria-label')) ||
              dom.getLabelledByText(btn) ||
              text ||
              dom.cleanText(btn.getAttribute('title')) ||
              dom.cleanText(btn.getAttribute('data-testid'));

            if (!accessibleName) {
              continue;
            }

            const selector = dom.getSelector(btn);
            const contextHeading = dom.getNearestHeading(btn);
            const testId = btn.getAttribute('data-testid') || undefined;
            const role = btn.getAttribute('role') || 'button';

            actions.push({
              accessibleName,
              text: text || accessibleName,
              ...(testId ? { testId } : {}),
              ...(btn.id ? { id: btn.id } : {}),
              role,
              selector,
              locator: dom.getLocator(btn, selector, accessibleName, text),
              tag: btn.tagName.toLowerCase(),
              ...(dom.getNearestLandmark(btn)
                ? { landmark: dom.getNearestLandmark(btn) }
                : {}),
              domPath: dom.getDomPath(btn),
              ...(contextHeading ? { contextHeading } : {}),
            });
          }

          const tables: ExtractedTable[] = [];
          for (const table of Array.from(document.querySelectorAll('table'))) {
            if (!dom.isVisible(table)) {
              continue;
            }
            let headerCells = Array.from(table.querySelectorAll('thead th'));
            let usedFirstRowAsHeader = false;
            if (headerCells.length === 0) {
              const firstRowTh = table.querySelectorAll('tr:first-child th');
              if (firstRowTh.length > 0) {
                headerCells = Array.from(firstRowTh);
                usedFirstRowAsHeader = true;
              }
            }

            const headers = headerCells
              .map((cell) => dom.cleanText(cell.textContent))
              .filter(Boolean);
            if (headers.length === 0) {
              continue;
            }

            const tbodyRows = table.querySelectorAll('tbody tr');
            let rowCount = tbodyRows.length;
            if (usedFirstRowAsHeader && table.querySelectorAll('thead').length === 0) {
              rowCount = Math.max(0, table.querySelectorAll('tr').length - 1);
            }
            if (rowCount < 1) {
              continue;
            }

            const ariaLabel = dom.cleanText(table.getAttribute('aria-label')) || undefined;
            const caption = dom.cleanText(table.querySelector('caption')?.textContent) || undefined;
            const nearestHeading = dom.getNearestHeading(table);
            const label = ariaLabel || caption || nearestHeading || table.id || 'Data Table';
            const selector = dom.getSelector(table);

            tables.push({
              label,
              headers,
              rowCount,
              selector,
              locator: dom.getLocator(table, selector, label),
              domPath: dom.getDomPath(table),
              ...(dom.getNearestLandmark(table)
                ? { landmark: dom.getNearestLandmark(table) }
                : {}),
              ...(ariaLabel ? { ariaLabel } : {}),
            });
          }

          const links: ExtractedLink[] = [];
          for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
            const href = anchor.getAttribute('href') || '';
            const text =
              dom.cleanText(anchor.getAttribute('aria-label')) ||
              dom.cleanText((anchor as HTMLElement).innerText || anchor.textContent);
            const selector = dom.getSelector(anchor);
            links.push({
              href,
              text,
              selector,
              locator: dom.getLocator(anchor, selector, text, text),
              domPath: dom.getDomPath(anchor),
              ...(dom.getNearestLandmark(anchor)
                ? { landmark: dom.getNearestLandmark(anchor) }
                : {}),
              isPrimaryNav: Boolean(anchor.closest('header, nav')),
              inNavTag: Boolean(anchor.closest('nav')),
            });
          }

          return {
            rawHtml,
            title,
            description,
            landmarks,
            forms,
            actions,
            tables,
            links,
          };
        }, maxActionsPerPage);

        const cleanTitle = sanitizeVisibleText(extracted.title) || current.path;
        const cleanDescription = sanitizeVisibleText(extracted.description);

        if (pages.length === 0) {
          siteTitle = cleanTitle;
          siteDescription = cleanDescription;
        }

        const rawHtmlBytes = Buffer.byteLength(extracted.rawHtml, 'utf8');
        const rawHtmlChars = extracted.rawHtml.length;
        const estimatedHtmlTokens = estimateTokens(extracted.rawHtml);

        // Sort links so <nav> links take precedence over generic <header> or body links
        const sortedLinks = [...extracted.links].sort((a, b) => {
          const scoreA = (a.inNavTag ? 2 : 0) + (a.isPrimaryNav ? 1 : 0);
          const scoreB = (b.inNavTag ? 2 : 0) + (b.isPrimaryNav ? 1 : 0);
          return scoreB - scoreA;
        });

        const seenLinkTargetsOnPage = new Set<string>();
        const pageNavLinks: Array<{
          link: ExtractedLink;
          normalized: { url: string; path: string; origin: string; pathname: string };
        }> = [];

        for (const link of sortedLinks) {
          const normalized = normalizeRouteUrl(link.href, current.url);
          if (!normalized || normalized.origin !== origin) {
            continue;
          }
          if (NON_HTML_ASSET_PATTERN.test(normalized.pathname)) {
            continue;
          }

          if (!seenLinkTargetsOnPage.has(normalized.path)) {
            seenLinkTargetsOnPage.add(normalized.path);
            pageNavLinks.push({ link, normalized });
          }

          if (
            current.depth < maxDepth &&
            !visited.has(normalized.url) &&
            !queued.has(normalized.url) &&
            pages.length + queue.length < maxPages * 3
          ) {
            queued.add(normalized.url);
            queue.push({
              url: normalized.url,
              path: normalized.path,
              depth: current.depth + 1,
            });
          }
        }

        pages.push({
          url: current.url,
          path: current.path,
          title: cleanTitle,
          description: cleanDescription,
          rawHtmlBytes,
          rawHtmlChars,
          estimatedHtmlTokens,
          estimatedVisionTokens: VISION_TOKENS_PER_PAGE,
          landmarks: extracted.landmarks,
          formsCount: extracted.forms.length,
          actionsCount: extracted.actions.length,
          tablesCount: extracted.tables.length,
          linksCount: pageNavLinks.length,
        });

        for (const form of extracted.forms) {
          rawTools.push(buildFormTool(form, current.url, current.path));
        }

        for (const action of extracted.actions) {
          rawTools.push(buildActionTool(action, current.url, current.path));
        }

        for (const table of extracted.tables) {
          rawTools.push(buildTableTool(table, current.url, current.path));
        }

        for (const { link, normalized } of pageNavLinks) {
          rawTools.push(buildNavigationTool(link, normalized, current.url, current.path));
        }
      } finally {
        page.off('response', onResponse);
        await page.close().catch(() => {});
      }
    }

    await context.close().catch(() => {});
  } finally {
    await browser.close();
  }

  const apiEndpoints = Array.from(apiMap.values());
  for (const endpoint of apiEndpoints) {
    if (endpoint.method.toUpperCase() === 'GET') {
      rawTools.push(buildApiTool(endpoint, origin));
    }
  }

  return {
    baseUrl,
    origin,
    title: siteTitle || origin,
    description: siteDescription || `Compiled WebMCP capability pack for ${origin}`,
    pages,
    rawTools,
    apiEndpoints,
  };
}
