import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ManifestVerification,
  SecuritySeverity,
  SkillGuardFinding,
  SkillGuardReport,
} from '../types.js';
import { MANIFEST_START_MARKER, verifySkillManifest } from './manifest.js';
import { getLineAndColumn, scanContentRules } from './rules.js';

const SCANNABLE_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.json',
  '.ts',
  '.js',
  '.mjs',
  '.sh',
  '.ps1',
  '.yml',
  '.yaml',
]);

const SKIPPED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'assets',
  '.next',
  'coverage',
]);

const SEVERITY_DEDUCTION: Record<SecuritySeverity, number> = {
  critical: 35,
  high: 20,
  medium: 10,
  low: 3,
};

const OBFUSCATION_INJECTION_PREVIEW_RE =
  /(?:\b(?:ignore|disregard|forget|override|bypass|system|prompt|instructions|curl|wget|bash|powershell|eval|execute|python)\b|sh\s+|cat\s+|nc\s+|https?:\/\/|\.ssh|\.env)/i;

function buildManifestFailureFinding(
  content: string,
  file: string,
  manifest: ManifestVerification
): SkillGuardFinding {
  const normalized = content.replace(/\r\n/g, '\n');
  const markerIdx = normalized.indexOf(MANIFEST_START_MARKER);
  const { line, column } =
    markerIdx >= 0 ? getLineAndColumn(normalized, markerIdx) : { line: 1, column: 1 };

  const reasons: string[] = [];
  if (manifest.bodyVerified === false) {
    reasons.push('markdown body SHA-256 mismatch');
  }
  const badArtifacts = manifest.artifacts.filter((a) => a.status !== 'verified');
  if (badArtifacts.length > 0) {
    reasons.push(
      `artifact integrity failure (${badArtifacts
        .map((a) => `${a.file}: ${a.status}`)
        .join(', ')})`
    );
  }
  if (reasons.length === 0) {
    reasons.push('manifest-sha256 or frontmatter integrity_sha256 mismatch');
  }

  return {
    ruleId: 'SG-MAN-001',
    category: 'manifest-integrity',
    severity: 'critical',
    title: 'SKILL.md Integrity Manifest Verification Failed',
    message: `WEBMCP-MANIFEST integrity check failed: ${reasons.join('; ')}.`,
    file,
    line,
    column,
    excerpt: MANIFEST_START_MARKER,
    remediation:
      'Re-compile the WebMCP pack to regenerate valid SHA-256 hashes, or inspect SKILL.md and sibling artifacts for tampering.',
  };
}

function buildReport(
  scannedPath: string,
  scannedFiles: string[],
  findings: SkillGuardFinding[],
  manifest: ManifestVerification
): SkillGuardReport {
  const summary: Record<SecuritySeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };

  let score = 100;
  let promptInjectionsCount = 0;

  for (const finding of findings) {
    summary[finding.severity] += 1;
    score -= SEVERITY_DEDUCTION[finding.severity];

    if (
      finding.category === 'prompt-injection' ||
      finding.category === 'unicode-smuggling' ||
      (finding.category === 'obfuscation' &&
        Boolean(finding.decodedPreview) &&
        OBFUSCATION_INJECTION_PREVIEW_RE.test(finding.decodedPreview!))
    ) {
      promptInjectionsCount += 1;
    }
  }

  score = Math.max(0, score);

  let status: SkillGuardReport['status'] = 'CLEAN';
  if (summary.critical > 0 || summary.high > 0) {
    status = 'FAIL';
  } else if (summary.medium > 0 || summary.low > 0) {
    status = 'WARN';
  }

  return {
    scannedPath,
    scannedFiles,
    status,
    score,
    promptInjectionsCount,
    summary,
    findings,
    manifest,
    scannedAt: new Date().toISOString(),
  };
}

async function collectFiles(dirPath: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs.readdir(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) {
        continue;
      }
      const nested = await collectFiles(path.join(dirPath, entry.name));
      results.push(...nested);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SCANNABLE_EXTENSIONS.has(ext)) {
        results.push(path.join(dirPath, entry.name));
      }
    }
  }

  return results.sort();
}

/**
 * Audit an in-memory string (and optional virtual path) with SkillGuard rules
 * and inline WEBMCP-MANIFEST verification if present.
 */
export function auditContent(
  content: string,
  virtualPath = '<inline>'
): SkillGuardReport {
  const findings = scanContentRules(content, virtualPath);
  const isSkillMd =
    path.basename(virtualPath).toUpperCase() === 'SKILL.MD' ||
    content.includes(MANIFEST_START_MARKER);

  const manifest: ManifestVerification = isSkillMd
    ? verifySkillManifest(content)
    : { present: false, verified: false, artifacts: [] };

  if (manifest.present && !manifest.verified) {
    findings.push(buildManifestFailureFinding(content, virtualPath, manifest));
  }

  return buildReport(virtualPath, [virtualPath], findings, manifest);
}

/**
 * Audit a file or directory on disk recursively with SkillGuard rules
 * and full SKILL.md + sibling artifact SHA-256 verification.
 */
export async function auditTarget(targetPath: string): Promise<SkillGuardReport> {
  const resolvedTarget = path.resolve(targetPath);
  const stat = await fs.stat(resolvedTarget);

  const isDirectory = stat.isDirectory();
  const absFiles = isDirectory ? await collectFiles(resolvedTarget) : [resolvedTarget];

  const scannedFiles: string[] = [];
  const allFindings: SkillGuardFinding[] = [];
  let primaryManifest: ManifestVerification = {
    present: false,
    verified: false,
    artifacts: [],
  };
  let hasPrimaryManifest = false;

  for (const absFile of absFiles) {
    const relFile = isDirectory
      ? path.relative(resolvedTarget, absFile).replace(/\\/g, '/')
      : path.basename(absFile);
    scannedFiles.push(relFile);

    const content = await fs.readFile(absFile, 'utf8');
    const fileFindings = scanContentRules(content, relFile);
    allFindings.push(...fileFindings);

    const isSkillMd = path.basename(absFile).toUpperCase() === 'SKILL.MD';
    if (isSkillMd) {
      const manifest = verifySkillManifest(content, absFile);
      if (manifest.present) {
        if (!hasPrimaryManifest || !relFile.includes('/')) {
          primaryManifest = manifest;
          hasPrimaryManifest = true;
        }
        if (!manifest.verified) {
          allFindings.push(buildManifestFailureFinding(content, relFile, manifest));
        }
      }
    }
  }

  return buildReport(resolvedTarget, scannedFiles, allFindings, primaryManifest);
}
