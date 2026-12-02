import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ManifestVerification } from '../types.js';

export const MANIFEST_START_MARKER = '<!-- WEBMCP-MANIFEST-START -->';
export const MANIFEST_END_MARKER = '<!-- WEBMCP-MANIFEST-END -->';

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

/**
 * Compute lowercase hexadecimal SHA-256 digest of a UTF-8 string or raw Buffer.
 */
export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

function stripCellWrappers(value: string): string {
  return value.trim().replace(/^[`'"]+|[`'"]+$/g, '').trim();
}

interface ParsedManifestBlock {
  expectedBodySha256?: string;
  expectedManifestSha256?: string;
  artifacts: Array<{ file: string; expectedSha256: string }>;
}

function parseManifestBlock(blockContent: string): ParsedManifestBlock {
  let expectedBodySha256: string | undefined;
  let expectedManifestSha256: string | undefined;
  const artifactMap = new Map<string, string>();

  const lines = blockContent.split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Parse Markdown table rows: | key | sha256 | ... |
    if (line.includes('|')) {
      const rawCells = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map(stripCellWrappers);

      if (rawCells.length < 2) continue;

      // Skip markdown separator rows like | --- | --- |
      if (rawCells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) {
        continue;
      }

      const key = rawCells[0];
      const digestCell = rawCells.slice(1).find((cell) => SHA256_HEX_RE.test(cell));
      if (!key || !digestCell) continue;

      const normalizedKey = key.toLowerCase();
      const digest = digestCell.toLowerCase();

      if (
        normalizedKey === 'body-sha256' ||
        normalizedKey === 'body_sha256' ||
        normalizedKey === 'bodysha256'
      ) {
        expectedBodySha256 = digest;
      } else if (
        normalizedKey === 'manifest-sha256' ||
        normalizedKey === 'manifest_sha256' ||
        normalizedKey === 'manifestsha256'
      ) {
        expectedManifestSha256 = digest;
      } else {
        artifactMap.set(key, digest);
      }
      continue;
    }

    // Fallback: key: sha256 or key=sha256 lines
    const kvMatch = line.match(/^([A-Za-z0-9_.-]+)\s*[:=]\s*['"`]?([a-f0-9]{64})['"`]?$/i);
    if (kvMatch) {
      const key = kvMatch[1];
      const normalizedKey = key.toLowerCase();
      const digest = kvMatch[2].toLowerCase();

      if (
        normalizedKey === 'body-sha256' ||
        normalizedKey === 'body_sha256' ||
        normalizedKey === 'bodysha256'
      ) {
        expectedBodySha256 = digest;
      } else if (
        normalizedKey === 'manifest-sha256' ||
        normalizedKey === 'manifest_sha256' ||
        normalizedKey === 'manifestsha256'
      ) {
        expectedManifestSha256 = digest;
      } else {
        artifactMap.set(key, digest);
      }
    }
  }

  return {
    expectedBodySha256,
    expectedManifestSha256,
    artifacts: Array.from(artifactMap.entries()).map(([file, expectedSha256]) => ({
      file,
      expectedSha256,
    })),
  };
}

/**
 * Verify a SKILL.md manifest block, frontmatter integrity_sha256, body hash,
 * and (when skillFilePath is provided) sibling artifact file digests on disk.
 */
export function verifySkillManifest(
  skillContent: string,
  skillFilePath?: string
): ManifestVerification {
  const normalized = skillContent.replace(/\r\n/g, '\n');

  const startIdx = normalized.indexOf(MANIFEST_START_MARKER);
  const endIdx = normalized.indexOf(MANIFEST_END_MARKER);

  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return {
      present: false,
      verified: false,
      artifacts: [],
    };
  }

  // Extract optional YAML frontmatter and integrity_sha256
  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  let frontmatterIntegritySha256: string | undefined;
  let bodyStartIdx = 0;

  if (fmMatch && fmMatch.index === 0) {
    bodyStartIdx = fmMatch[0].length;
    const integrityMatch = fmMatch[1].match(
      /^\s*integrity_sha256\s*:\s*['"]?([a-f0-9]{64})['"]?\s*$/im
    );
    if (integrityMatch) {
      frontmatterIntegritySha256 = integrityMatch[1].toLowerCase();
    }
  }

  const blockContent = normalized.slice(startIdx + MANIFEST_START_MARKER.length, endIdx);
  const parsed = parseManifestBlock(blockContent);

  const rawBody = normalized.slice(bodyStartIdx, startIdx);
  const rawBodyHash = sha256Hex(rawBody);
  const edgeTrimmedBodyHash = sha256Hex(rawBody.replace(/^\n+|\n+$/g, ''));
  const trimmedBodyHash = sha256Hex(rawBody.trim());

  let actualBodySha256 = rawBodyHash;
  let bodyVerified = false;

  if (parsed.expectedBodySha256) {
    if (rawBodyHash === parsed.expectedBodySha256) {
      actualBodySha256 = rawBodyHash;
      bodyVerified = true;
    } else if (edgeTrimmedBodyHash === parsed.expectedBodySha256) {
      actualBodySha256 = edgeTrimmedBodyHash;
      bodyVerified = true;
    } else if (trimmedBodyHash === parsed.expectedBodySha256) {
      actualBodySha256 = trimmedBodyHash;
      bodyVerified = true;
    }
  }

  // Deterministic sorted-key artifact map for manifest hash recomputation
  const sortedExpectedArtifacts: Record<string, string> = {};
  const sortedFiles = parsed.artifacts.map((a) => a.file).sort();
  const artifactLookup = new Map(parsed.artifacts.map((a) => [a.file, a.expectedSha256]));
  for (const fileName of sortedFiles) {
    sortedExpectedArtifacts[fileName] = artifactLookup.get(fileName)!;
  }

  const recomputedManifestSha256 = sha256Hex(
    JSON.stringify({
      bodySha256: actualBodySha256,
      artifacts: sortedExpectedArtifacts,
    })
  );

  const tableManifestMatches =
    Boolean(parsed.expectedManifestSha256) &&
    parsed.expectedManifestSha256 === recomputedManifestSha256;
  const frontmatterManifestMatches =
    Boolean(frontmatterIntegritySha256) &&
    frontmatterIntegritySha256 === recomputedManifestSha256;
  const manifestHashValid = tableManifestMatches && frontmatterManifestMatches;

  const baseDir = skillFilePath ? path.dirname(path.resolve(skillFilePath)) : undefined;

  const verifiedArtifacts: ManifestVerification['artifacts'] = parsed.artifacts.map(
    ({ file, expectedSha256 }) => {
      if (!baseDir) {
        return {
          file,
          expectedSha256,
          status: 'missing',
        };
      }

      const resolvedArtifact = path.resolve(baseDir, file);
      const isInsideDir =
        resolvedArtifact === baseDir ||
        resolvedArtifact.startsWith(baseDir + path.sep);
      if (!isInsideDir) {
        return {
          file,
          expectedSha256,
          status: 'mismatch',
        };
      }

      try {
        const bytes = fs.readFileSync(resolvedArtifact);
        const actualSha256 = sha256Hex(bytes);
        return {
          file,
          expectedSha256,
          actualSha256,
          status: actualSha256 === expectedSha256 ? 'verified' : 'mismatch',
        };
      } catch {
        return {
          file,
          expectedSha256,
          status: 'missing',
        };
      }
    }
  );

  const siblingsOk = baseDir
    ? verifiedArtifacts.every((artifact) => artifact.status === 'verified')
    : true;

  return {
    present: true,
    verified: bodyVerified && manifestHashValid && siblingsOk,
    manifestSha256:
      parsed.expectedManifestSha256 ??
      frontmatterIntegritySha256 ??
      recomputedManifestSha256,
    bodyVerified,
    artifacts: verifiedArtifacts,
  };
}
