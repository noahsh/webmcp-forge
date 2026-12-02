import type { CrawledPage, TokenMetrics, WebMcpTool } from '../types.js';

/**
 * Vision token cost per 1280x800 viewport screenshot using standard 750 px/token tiling.
 */
export const VISION_TOKENS_PER_PAGE = Math.ceil((1280 * 800) / 750);

const TOKEN_PATTERN =
  / ?[A-Za-z_][A-Za-z0-9_-]{0,11}| ?[0-9]{1,4}|<\/?[A-Za-z0-9-]+|\/?>|[{}[\](),.:;="'`!?@#$%^&*+~|\\/-]{1,3}|\n+| +|\s+|./g;

/**
 * Deterministically estimates LLM token counts calibrated for HTML, code, and JSON.
 */
export function estimateTokens(text: string): number {
  if (!text) {
    return 0;
  }

  const normalized = text.replace(/\r\n/g, '\n');
  const matches = normalized.match(TOKEN_PATTERN);
  if (!matches) {
    return 0;
  }

  let count = 0;
  for (const token of matches) {
    if (token.startsWith(' ') && token.trim().length === 0) {
      count += Math.max(1, Math.ceil(token.length / 4));
    } else if (token.startsWith('\n')) {
      count += Math.max(1, Math.ceil(token.length / 2));
    } else {
      count += 1;
    }
  }
  return count;
}

/**
 * Computes legacy HTML + screenshot vision token cost versus compiled MCP tool schemas.
 */
export function computeTokenMetrics(
  pages: CrawledPage[],
  tools: WebMcpTool[]
): TokenMetrics {
  const crawledPagesCount = pages.length;
  let rawHtmlBytes = 0;
  let rawHtmlTokens = 0;
  let screenshotVisionTokens = 0;

  const perPage = pages.map((page) => {
    const htmlTokens = page.estimatedHtmlTokens;
    const visionTokens = page.estimatedVisionTokens || VISION_TOKENS_PER_PAGE;
    const legacyTotal = htmlTokens + visionTokens;

    rawHtmlBytes += page.rawHtmlBytes;
    rawHtmlTokens += htmlTokens;
    screenshotVisionTokens += visionTokens;

    return {
      path: page.path,
      title: page.title,
      rawHtmlTokens: htmlTokens,
      visionTokens,
      legacyTotal,
    };
  });

  const totalLegacyTokens = rawHtmlTokens + screenshotVisionTokens;

  const toolDefinitionsPayload = JSON.stringify(
    tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }))
  );
  const compiledToolTokens = estimateTokens(toolDefinitionsPayload);
  const tokensSaved = Math.max(0, totalLegacyTokens - compiledToolTokens);
  const reductionPercent =
    totalLegacyTokens > 0
      ? Number((((totalLegacyTokens - compiledToolTokens) / totalLegacyTokens) * 100).toFixed(1))
      : 0;

  return {
    crawledPagesCount,
    rawHtmlBytes,
    rawHtmlTokens,
    screenshotVisionTokens,
    totalLegacyTokens,
    compiledToolTokens,
    tokensSaved,
    reductionPercent,
    methodology:
      'Legacy cost sums raw DOM outerHTML tokenization across crawled pages plus 1280x800 vision screenshot tiling (ceil(1280*800/750) = 1366 tokens/page). Compiled cost tokenizes deduplicated MCP tool names, descriptions, and JSON input schemas.',
    perPage,
  };
}
