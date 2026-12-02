import path from 'node:path';
import { crawlSite } from '../crawler/index.js';
import { auditTarget } from '../security/index.js';
import type { CompileResult, CrawlOptions } from '../types.js';
import { compileSite } from './generator.js';

export interface ScanAndCompileOptions {
  outDir?: string;
  crawlOptions?: CrawlOptions;
}

/**
 * Crawl a live web application, compile its WebMCP pack artifacts, and verify SKILL.md via SkillGuard.
 */
export async function scanAndCompile(
  targetUrl: string,
  options: ScanAndCompileOptions = {}
): Promise<CompileResult> {
  const outDir = path.resolve(options.outDir ?? './agent-pack');
  const crawlOutput = await crawlSite(targetUrl, options.crawlOptions);
  return compileSite(crawlOutput, outDir, {
    auditRunner: (skillPath) => auditTarget(skillPath),
  });
}
