import path from 'node:path';
import { Command } from 'commander';
import pc from 'picocolors';
import { scanAndCompile } from '../compiler/index.js';
import { startMcpServer } from '../mcp/index.js';
import { auditTarget } from '../security/index.js';
import { startInspectorServer } from '../ui-server/index.js';
import { formatAuditReport, formatScanReceipt } from './format.js';

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

function normalizeArgv(argv: string[]): string[] {
  const knownCommands = new Set(['scan', 'audit', 'serve', 'help', '-h', '--help', '-V', '--version']);
  const firstArg = argv[2];
  if (
    firstArg &&
    !knownCommands.has(firstArg) &&
    (/^https?:\/\//i.test(firstArg) || /^(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(firstArg))
  ) {
    return [argv[0], argv[1], 'scan', ...argv.slice(2)];
  }
  return argv;
}

const program = new Command();

program
  .name('webmcp-forge')
  .description(
    'Zero-config CLI & visual inspector that compiles any live web app into typed MCP servers, llms.txt, and signed SKILL.md packs.'
  )
  .version('0.1.0');

program
  .command('scan <url>')
  .description('Crawl a live URL, compile WebMCP artifacts, audit SKILL.md, and optionally launch the visual inspector')
  .option('-o, --out <dir>', 'Output directory for compiled agent pack', './agent-pack')
  .option('--ui', 'Launch the Swiss light-mode visual inspector after compilation', false)
  .option('-p, --port <number>', 'Port for the visual inspector UI server', '4173')
  .option('--max-pages <number>', 'Maximum same-origin pages to crawl', '8')
  .option('--max-depth <number>', 'Maximum link crawl depth', '2')
  .option('--timeout <number>', 'Per-page navigation timeout in ms', '15000')
  .option('--json', 'Output scan result as JSON', false)
  .option('--no-open', 'Do not attempt to open the browser automatically')
  .action(async (urlArg: string, opts: Record<string, unknown>) => {
    const targetUrl = normalizeUrlInput(urlArg);
    const outDir = path.resolve(String(opts.out ?? './agent-pack'));
    const maxPages = Number(opts.maxPages ?? 8);
    const maxDepth = Number(opts.maxDepth ?? 2);
    const timeoutMs = Number(opts.timeout ?? 15000);
    const port = Number(opts.port ?? 4173);
    const asJson = Boolean(opts.json);
    const launchUi = Boolean(opts.ui);

    if (!asJson) {
      console.log(pc.gray(`\n  Scanning ${targetUrl} with Playwright...`));
    }

    const result = await scanAndCompile(targetUrl, {
      outDir,
      crawlOptions: {
        maxPages: Number.isFinite(maxPages) ? maxPages : 8,
        maxDepth: Number.isFinite(maxDepth) ? maxDepth : 2,
        timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 15000,
      },
    });

    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatScanReceipt(result));
    }

    if (launchUi) {
      const inspector = await startInspectorServer({
        packDir: result.outDir,
        port: Number.isFinite(port) ? port : 4173,
      });
      console.log(
        pc.bold(pc.blue(`  Visual Inspector running at ${inspector.url}`))
      );
      console.log(pc.gray('  Press Ctrl+C to stop the inspector server.\n'));

      const shutdown = async () => {
        await inspector.close();
        process.exit(0);
      };
      process.once('SIGINT', () => void shutdown());
      process.once('SIGTERM', () => void shutdown());
      await new Promise(() => undefined);
    }
  });

program
  .command('audit <targetPath>')
  .description('Run SkillGuard static/entropy/cryptographic security audit on a SKILL.md file or directory')
  .option('--json', 'Output SkillGuard audit report as JSON', false)
  .option('--strict', 'Exit with code 1 on any finding (including warnings)', false)
  .action(async (targetPath: string, opts: { json?: boolean; strict?: boolean }) => {
    const resolved = path.resolve(targetPath);
    const report = await auditTarget(resolved);

    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatAuditReport(report));
    }

    const failed =
      report.status === 'FAIL' || (Boolean(opts.strict) && report.findings.length > 0);
    process.exitCode = failed ? 1 : 0;
  });

program
  .command('serve <manifestPath>')
  .description('Start a live MCP server backed by Playwright from a compiled webmcp.json manifest')
  .option('-t, --transport <mode>', 'MCP transport mode: stdio or sse', 'stdio')
  .option('-p, --port <number>', 'Port for SSE transport', '4174')
  .action(async (manifestPath: string, opts: { transport?: string; port?: string }) => {
    const transport = opts.transport === 'sse' ? 'sse' : 'stdio';
    const port = Number(opts.port ?? 4174);
    await startMcpServer(path.resolve(manifestPath), {
      transport,
      port: Number.isFinite(port) ? port : 4174,
    });
  });

program.parseAsync(normalizeArgv(process.argv)).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(pc.red(`Error: ${message}`));
  process.exit(1);
});
