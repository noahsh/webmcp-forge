import path from 'node:path';
import pc from 'picocolors';
import type { CompileResult, SecuritySeverity, SkillGuardReport } from '../types.js';

function formatNum(value: number): string {
  return value.toLocaleString('en-US');
}

function formatSeverity(severity: SecuritySeverity): string {
  switch (severity) {
    case 'critical':
      return pc.bgRed(pc.white(pc.bold(' CRITICAL ')));
    case 'high':
      return pc.red(pc.bold('HIGH'));
    case 'medium':
      return pc.yellow(pc.bold('MEDIUM'));
    case 'low':
      return pc.blue('LOW');
  }
}

export function formatScanReceipt(result: CompileResult): string {
  const { manifest, auditReport, outDir, hashes } = result;
  const tm = manifest.tokenMetrics;

  const byCategory: Record<string, number> = {};
  for (const tool of manifest.tools) {
    byCategory[tool.category] = (byCategory[tool.category] ?? 0) + 1;
  }

  const categorySummary = Object.entries(byCategory)
    .map(([k, v]) => `${v} ${k}`)
    .join(' · ');

  const securityLine =
    auditReport.status === 'CLEAN'
      ? pc.green(
          pc.bold(
            `0 Prompt Injections · Verified Clean (${auditReport.score}/100)`
          )
        )
      : pc.red(
          pc.bold(
            `${auditReport.status} (${auditReport.findings.length} findings, ${auditReport.promptInjectionsCount} prompt injections, score ${auditReport.score}/100)`
          )
        );

  const manifestHash =
    auditReport.manifest.manifestSha256 ?? hashes['SKILL.md'] ?? 'unverified';

  const lines: string[] = [
    '',
    pc.bold(pc.blue('  WEBMCP FORGE')) + pc.gray('  ·  Zero-Config Web-to-MCP Compiler'),
    pc.gray('  ────────────────────────────────────────────────────────────────────'),
    `  ${pc.bold('Target App:')}      ${pc.cyan(manifest.site.baseUrl)}`,
    `  ${pc.bold('Site Title:')}      ${manifest.site.title || '(untitled)'}`,
    `  ${pc.bold('Crawled Surface:')} ${manifest.pages.length} pages · ${manifest.apiEndpoints.length} JSON APIs · ${manifest.tools.length} compiled tools (${categorySummary})`,
    '',
    `  ${pc.bold('TOKEN SAVINGS RECEIPT')}`,
    `  ${pc.gray('Raw HTML Tokens:')}         ${formatNum(tm.rawHtmlTokens)} tokens (${(tm.rawHtmlBytes / 1024).toFixed(1)} KB)`,
    `  ${pc.gray('Vision Screenshot Tokens:')}${formatNum(tm.screenshotVisionTokens)} tokens (${tm.crawledPagesCount} × 1280×800)`,
    `  ${pc.gray('Total Legacy Context:')}    ${formatNum(tm.totalLegacyTokens)} tokens`,
    `  ${pc.gray('Compiled WebMCP Pack:')}    ${pc.bold(formatNum(tm.compiledToolTokens))} tokens`,
    `  ${pc.bold(pc.green(`Net Reduction:           ${tm.reductionPercent.toFixed(1)}% token reduction (${formatNum(tm.tokensSaved)} tokens saved)`))}`,
    '',
    `  ${pc.bold('SKILLGUARD SECURITY')}`,
    `  Status:                  ${securityLine}`,
    `  Manifest SHA-256:        ${pc.gray(manifestHash.slice(0, 16) + '...' + manifestHash.slice(-12))} (${auditReport.manifest.verified ? pc.green('VERIFIED') : pc.red('UNVERIFIED')})`,
    '',
    `  ${pc.bold('GENERATED ARTIFACTS')} (${pc.gray(outDir)})`,
    `  • webmcp.json            ${pc.gray((hashes['webmcp.json'] ?? '').slice(0, 12))}`,
    `  • mcp-server.ts          ${pc.gray((hashes['mcp-server.ts'] ?? '').slice(0, 12))}`,
    `  • llms.txt               ${pc.gray((hashes['llms.txt'] ?? '').slice(0, 12))}`,
    `  • llms-full.txt          ${pc.gray((hashes['llms-full.txt'] ?? '').slice(0, 12))}`,
    `  • SKILL.md               ${pc.gray((hashes['SKILL.md'] ?? '').slice(0, 12))}`,
    '',
    `  ${pc.bold('NEXT COMMANDS')}`,
    `  ${pc.cyan(`npx webmcp-forge serve ${path.relative(process.cwd(), result.files.webmcpJson) || result.files.webmcpJson}`)}`,
    `  ${pc.cyan(`npx webmcp-forge audit ${path.relative(process.cwd(), result.files.skillMd) || result.files.skillMd}`)}`,
    pc.gray('  ────────────────────────────────────────────────────────────────────'),
    '',
  ];

  return lines.join('\n');
}

export function formatAuditReport(report: SkillGuardReport): string {
  const statusColor =
    report.status === 'CLEAN'
      ? pc.green(pc.bold('VERIFIED CLEAN'))
      : report.status === 'WARN'
        ? pc.yellow(pc.bold('WARNINGS DETECTED'))
        : pc.red(pc.bold('THREATS DETECTED (FAIL)'));

  const lines: string[] = [
    '',
    pc.bold(pc.blue('  SKILLGUARD SECURITY AUDITOR')),
    pc.gray('  ────────────────────────────────────────────────────────────────────'),
    `  ${pc.bold('Target:')}            ${report.scannedPath}`,
    `  ${pc.bold('Files Scanned:')}     ${report.scannedFiles.length}`,
    `  ${pc.bold('Status:')}            ${statusColor}`,
    `  ${pc.bold('Trust Score:')}       ${report.score}/100`,
    `  ${pc.bold('Prompt Injections:')} ${report.promptInjectionsCount}`,
    `  ${pc.bold('Manifest Integrity:')}${
      report.manifest.present
        ? report.manifest.verified
          ? pc.green(' Verified (SHA-256 match)')
          : pc.red(' Verification Failed')
        : pc.gray(' No WEBMCP-MANIFEST block')
    }`,
  ];

  if (report.manifest.present && report.manifest.artifacts.length > 0) {
    lines.push('');
    lines.push(`  ${pc.bold('MANIFEST ARTIFACTS')}`);
    for (const art of report.manifest.artifacts) {
      const badge =
        art.status === 'verified'
          ? pc.green('VERIFIED')
          : art.status === 'mismatch'
            ? pc.red('MISMATCH')
            : pc.yellow('MISSING');
      lines.push(`  • ${art.file.padEnd(18)} ${badge}  ${pc.gray(art.expectedSha256.slice(0, 16))}`);
    }
  }

  if (report.findings.length === 0) {
    lines.push('');
    lines.push(`  ${pc.green('✓ 0 Prompt Injections · 0 Obfuscated Payloads · 0 Exfiltration Hooks')}`);
  } else {
    lines.push('');
    lines.push(`  ${pc.bold(`FINDINGS (${report.findings.length})`)}`);
    for (const f of report.findings) {
      lines.push(
        `  ${formatSeverity(f.severity)} ${pc.bold(f.ruleId)} ${f.title} ${pc.gray(`(${f.file}:${f.line}:${f.column})`)}`
      );
      lines.push(`    ${f.message}`);
      if (f.excerpt) {
        lines.push(`    ${pc.gray('Excerpt:')} ${f.excerpt}`);
      }
      if (f.decodedPreview) {
        lines.push(`    ${pc.yellow('Decoded:')} ${f.decodedPreview}`);
      }
      lines.push(`    ${pc.gray('Fix:')}     ${f.remediation}`);
    }
  }

  lines.push(pc.gray('  ────────────────────────────────────────────────────────────────────'));
  lines.push('');
  return lines.join('\n');
}
