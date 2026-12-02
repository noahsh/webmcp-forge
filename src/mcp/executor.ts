import { chromium, type Browser, type BrowserContext, type Locator, type Page, type Response } from 'playwright';
import type { LocatorStrategy, ToolExecutionResult, WebMcpTool } from '../types.js';

type ApiResponseCapture = NonNullable<ToolExecutionResult['apiResponses']>[number];

const MAX_CAPTURED_API_RESPONSES = 25;
const NETWORK_IDLE_TIMEOUT_MS = 2500;
const DOM_SETTLE_DELAY_MS = 150;
const NAVIGATION_TIMEOUT_MS = 15000;

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function resolveLocator(
  page: Page,
  strategy: LocatorStrategy,
  fallbackSelector?: string
): Locator {
  if (strategy.testId) {
    return page.getByTestId(strategy.testId).first();
  }
  if (strategy.id) {
    return page.locator(`[id="${escapeAttrValue(strategy.id)}"]`).first();
  }
  if (strategy.css) {
    return page.locator(strategy.css).first();
  }
  if (strategy.label) {
    return page.getByLabel(strategy.label).first();
  }
  if (fallbackSelector) {
    return page.locator(fallbackSelector).first();
  }
  throw new Error('Tool does not define a valid locator strategy or selector.');
}

async function waitForSettle(page: Page): Promise<void> {
  await page
    .waitForLoadState('networkidle', { timeout: NETWORK_IDLE_TIMEOUT_MS })
    .catch(() => undefined);
  await page.waitForTimeout(DOM_SETTLE_DELAY_MS);
}

async function ensureOnPage(page: Page, targetUrl: string): Promise<void> {
  const desired = new URL(targetUrl);
  const currentHref = page.url();

  if (!currentHref || currentHref === 'about:blank') {
    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    await waitForSettle(page);
    return;
  }

  let current: URL;
  try {
    current = new URL(currentHref);
  } catch {
    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    await waitForSettle(page);
    return;
  }

  if (current.origin !== desired.origin || current.pathname !== desired.pathname) {
    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    await waitForSettle(page);
  }
}

async function extractBodyPreview(page: Page): Promise<string> {
  try {
    const text = await page.evaluate(() => {
      const raw = document.body?.innerText ?? '';
      return raw.replace(/\s+/g, ' ').trim();
    });
    return text.slice(0, 600);
  } catch {
    return '';
  }
}

/**
 * Executes compiled WebMCP tools against live web pages using a shared
 * headless Playwright Chromium BrowserContext to preserve cookies and session state.
 */
export class PlaywrightToolExecutor {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private initPromise: Promise<BrowserContext> | null = null;

  private async ensureContext(): Promise<BrowserContext> {
    if (this.context) {
      return this.context;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      const browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
      });
      this.browser = browser;
      this.context = context;
      return context;
    })();

    try {
      return await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async ensurePage(): Promise<Page> {
    const context = await this.ensureContext();
    if (this.page && !this.page.isClosed()) {
      return this.page;
    }
    this.page = await context.newPage();
    return this.page;
  }

  /**
   * Execute a single WebMCP tool with the provided arguments.
   */
  async executeTool(
    tool: WebMcpTool,
    args: Record<string, unknown> = {}
  ): Promise<ToolExecutionResult> {
    const startMs = Date.now();
    const executedAt = new Date().toISOString();
    const apiResponses: ApiResponseCapture[] = [];
    const pendingParses: Promise<void>[] = [];

    let page: Page;
    try {
      page = await this.ensurePage();
    } catch (err) {
      return {
        ok: false,
        toolName: tool.name,
        category: tool.category,
        url: tool.pageUrl,
        durationMs: Date.now() - startMs,
        executedAt,
        data: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const onResponse = (response: Response): void => {
      if (apiResponses.length >= MAX_CAPTURED_API_RESPONSES) {
        return;
      }
      const headers = response.headers();
      const contentType = headers['content-type'] ?? '';
      if (!/application\/(?:[a-z0-9.+-]+\+)?json/i.test(contentType)) {
        return;
      }
      const parseTask = response
        .json()
        .then((bodyPreview) => {
          if (apiResponses.length < MAX_CAPTURED_API_RESPONSES) {
            apiResponses.push({
              url: response.url(),
              status: response.status(),
              bodyPreview,
            });
          }
        })
        .catch(() => {
          if (apiResponses.length < MAX_CAPTURED_API_RESPONSES) {
            apiResponses.push({
              url: response.url(),
              status: response.status(),
            });
          }
        });
      pendingParses.push(parseTask);
    };

    page.on('response', onResponse);

    try {
      const data = await this.runExecutionSpec(page, tool, args);
      await Promise.allSettled(pendingParses);
      const pageTitle = await page.title().catch(() => undefined);

      return {
        ok: true,
        toolName: tool.name,
        category: tool.category,
        url: page.url() || tool.pageUrl,
        durationMs: Date.now() - startMs,
        executedAt,
        pageTitle,
        data,
        ...(apiResponses.length > 0 ? { apiResponses } : {}),
      };
    } catch (err) {
      await Promise.allSettled(pendingParses);
      return {
        ok: false,
        toolName: tool.name,
        category: tool.category,
        url: page.url() || tool.pageUrl,
        durationMs: Date.now() - startMs,
        executedAt,
        data: null,
        ...(apiResponses.length > 0 ? { apiResponses } : {}),
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      page.off('response', onResponse);
    }
  }

  private async runExecutionSpec(
    page: Page,
    tool: WebMcpTool,
    args: Record<string, unknown>
  ): Promise<unknown> {
    const exec = tool.execution;

    switch (exec.kind) {
      case 'form_submit': {
        await ensureOnPage(page, tool.pageUrl);

        for (const field of exec.fields) {
          const val = args[field.name];
          if (val === undefined) {
            continue;
          }

          if (field.inputType === 'radio') {
            const radioByValue = page
              .locator(
                `input[type="radio"][name="${escapeAttrValue(field.name)}"][value="${escapeAttrValue(String(val))}"]`
              )
              .first();
            if ((await radioByValue.count()) > 0) {
              await radioByValue.check();
            } else {
              await resolveLocator(page, field.locator, field.selector).check();
            }
            continue;
          }

          const fieldLoc = resolveLocator(page, field.locator, field.selector);

          if (field.tag === 'select') {
            await fieldLoc.selectOption(String(val));
          } else if (field.inputType === 'checkbox') {
            if (Boolean(val)) {
              await fieldLoc.check();
            } else {
              await fieldLoc.uncheck();
            }
          } else {
            await fieldLoc.fill(String(val));
          }
        }

        if (exec.submitSelector) {
          await page.locator(exec.submitSelector).first().click();
        } else {
          const formLoc = resolveLocator(page, tool.locator, tool.selector);
          const handledForm = await formLoc
            .evaluate((el) => {
              if (el instanceof HTMLFormElement) {
                const submitBtn = el.querySelector(
                  'button[type="submit"], input[type="submit"], button:not([type])'
                );
                if (submitBtn instanceof HTMLElement) {
                  submitBtn.click();
                  return true;
                }
                el.requestSubmit();
                return true;
              }
              return false;
            })
            .catch(() => false);

          if (!handledForm) {
            await formLoc.click();
          }
        }

        await waitForSettle(page);
        return {
          submitted: true,
          url: page.url(),
          title: await page.title().catch(() => ''),
          textPreview: await extractBodyPreview(page),
          formValues: args,
        };
      }

      case 'click': {
        await ensureOnPage(page, tool.pageUrl);
        const targetLoc = resolveLocator(
          page,
          tool.locator,
          exec.targetSelector || tool.selector
        );

        if (exec.expectsNavigation) {
          await Promise.all([
            page
              .waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 5000 })
              .catch(() => undefined),
            targetLoc.click(),
          ]);
        } else {
          await targetLoc.click();
        }

        await waitForSettle(page);
        return {
          clicked: true,
          url: page.url(),
          title: await page.title().catch(() => ''),
          textPreview: await extractBodyPreview(page),
        };
      }

      case 'navigate': {
        const targetUrl =
          typeof args.url === 'string' && args.url.trim().length > 0
            ? args.url
            : exec.targetUrl;
        await page.goto(targetUrl, {
          waitUntil: 'domcontentloaded',
          timeout: NAVIGATION_TIMEOUT_MS,
        });
        await waitForSettle(page);
        return {
          navigated: true,
          url: page.url(),
          title: await page.title().catch(() => ''),
          textPreview: await extractBodyPreview(page),
        };
      }

      case 'extract_table': {
        await ensureOnPage(page, tool.pageUrl);
        const tableLoc = resolveLocator(
          page,
          tool.locator,
          exec.tableSelector || tool.selector
        );
        await tableLoc.waitFor({ state: 'attached', timeout: 5000 });

        const extracted = await tableLoc.evaluate((tableEl, fallbackHeaders) => {
          const theadCells = Array.from(tableEl.querySelectorAll('thead tr th, thead tr td'));
          let headerRowEl: Element | null = null;

          let headers = theadCells
            .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
            .filter((text) => text.length > 0);

          if (headers.length === 0) {
            const firstRow = tableEl.querySelector('tr');
            if (firstRow) {
              const firstCells = Array.from(firstRow.querySelectorAll('th, td'));
              const hasTh = firstRow.querySelectorAll('th').length > 0;
              if (hasTh && firstCells.length > 0) {
                headerRowEl = firstRow;
                headers = firstCells.map((cell, idx) => {
                  const txt = (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
                  return txt || fallbackHeaders[idx] || `column_${idx + 1}`;
                });
              }
            }
          }

          if (headers.length === 0) {
            headers = [...fallbackHeaders];
          }

          const tbodyRows = Array.from(tableEl.querySelectorAll('tbody tr'));
          const candidateRows =
            tbodyRows.length > 0
              ? tbodyRows
              : Array.from(tableEl.querySelectorAll('tr')).filter(
                  (tr) => tr !== headerRowEl && tr.closest('thead') === null
                );

          const rows: Array<Record<string, string>> = [];
          for (const tr of candidateRows) {
            const cells = Array.from(tr.querySelectorAll('td, th'));
            if (cells.length === 0) continue;

            const record: Record<string, string> = {};
            cells.forEach((cell, idx) => {
              const key = headers[idx] || `column_${idx + 1}`;
              record[key] = (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
            });
            rows.push(record);
          }

          return { headers, rows };
        }, exec.headers);

        let rows = extracted.rows;
        const totalRows = rows.length;

        if (typeof args.filter === 'string' && args.filter.trim().length > 0) {
          const needle = args.filter.trim().toLowerCase();
          rows = rows.filter((row) =>
            Object.values(row).some((value) => value.toLowerCase().includes(needle))
          );
        }

        if (typeof args.limit === 'number' && Number.isFinite(args.limit) && args.limit >= 0) {
          rows = rows.slice(0, Math.floor(args.limit));
        }

        return {
          headers: extracted.headers,
          totalRows,
          returnedRows: rows.length,
          rows,
        };
      }

      case 'api_request': {
        const originUrl = new URL(tool.pageUrl);
        const currentHref = page.url();
        let currentOrigin = '';
        try {
          if (currentHref && currentHref !== 'about:blank') {
            currentOrigin = new URL(currentHref).origin;
          }
        } catch {
          currentOrigin = '';
        }

        if (currentOrigin !== originUrl.origin) {
          await page.goto(tool.pageUrl, {
            waitUntil: 'domcontentloaded',
            timeout: NAVIGATION_TIMEOUT_MS,
          });
          await waitForSettle(page);
        }

        const requestUrl = new URL(exec.endpointUrl, tool.pageUrl);
        const method = exec.method.toUpperCase();
        const isBodylessMethod = method === 'GET' || method === 'HEAD';
        const allowedQuerySet = new Set(exec.queryParams);

        for (const [key, value] of Object.entries(args)) {
          if (value === undefined || value === null) continue;
          if (key === 'body' && !isBodylessMethod) continue;
          if (allowedQuerySet.has(key) || isBodylessMethod) {
            requestUrl.searchParams.set(key, String(value));
          }
        }

        const requestBody =
          !isBodylessMethod && args.body !== undefined
            ? JSON.stringify(args.body)
            : undefined;

        const apiResult = await page.evaluate(
          async ({ url, reqMethod, reqBody }) => {
            const init: RequestInit = {
              method: reqMethod,
              credentials: 'include',
            };
            if (reqBody !== undefined) {
              init.headers = { 'Content-Type': 'application/json' };
              init.body = reqBody;
            }
            const res = await fetch(url, init);
            const ct = res.headers.get('content-type') ?? '';
            const rawText = await res.text();
            let body: unknown = rawText;
            if (/json/i.test(ct)) {
              try {
                body = JSON.parse(rawText);
              } catch {
                body = rawText;
              }
            } else {
              try {
                body = JSON.parse(rawText);
              } catch {
                body = rawText;
              }
            }
            return {
              status: res.status,
              ok: res.ok,
              url: res.url || url,
              body,
            };
          },
          {
            url: requestUrl.toString(),
            reqMethod: method,
            reqBody: requestBody,
          }
        );

        return apiResult;
      }
    }
  }

  /**
   * Cleanly close active page, browser context, and Chromium process.
   */
  async close(): Promise<void> {
    if (this.page && !this.page.isClosed()) {
      await this.page.close().catch(() => undefined);
    }
    this.page = null;

    if (this.context) {
      await this.context.close().catch(() => undefined);
    }
    this.context = null;

    if (this.browser) {
      await this.browser.close().catch(() => undefined);
    }
    this.browser = null;
  }
}
