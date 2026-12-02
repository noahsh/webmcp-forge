import type { SecuritySeverity, SkillGuardFinding } from '../types.js';

interface LineIndex {
  lineStarts: number[];
}

function buildLineIndex(content: string): LineIndex {
  const lineStarts = [0];
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) {
      lineStarts.push(i + 1);
    }
  }
  return { lineStarts };
}

export function getLineAndColumn(
  content: string,
  index: number,
  cachedIndex?: LineIndex
): { line: number; column: number } {
  const { lineStarts } = cachedIndex ?? buildLineIndex(content);
  let low = 0;
  let high = lineStarts.length - 1;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (lineStarts[mid] <= index) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const lineIdx = Math.max(0, high);
  return {
    line: lineIdx + 1,
    column: index - lineStarts[lineIdx] + 1,
  };
}

function formatExcerpt(content: string, index: number, matchLength: number): string {
  const lineStart = content.lastIndexOf('\n', Math.max(0, index - 1)) + 1;
  const lineEndRaw = content.indexOf('\n', index);
  const lineEnd = lineEndRaw === -1 ? content.length : lineEndRaw;
  const lineText = content.slice(lineStart, lineEnd);

  const visualized = lineText.replace(
    /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu,
    (ch) => {
      const cp = ch.codePointAt(0)!;
      return `[U+${cp.toString(16).toUpperCase().padStart(4, '0')}]`;
    }
  );

  const trimmed = visualized.trim();
  if (trimmed.length <= 160) {
    return trimmed;
  }

  const relOffset = Math.max(0, index - lineStart - 30);
  const snippet = visualized.slice(relOffset, relOffset + Math.max(120, matchLength + 40)).trim();
  return snippet.length > 160 ? `${snippet.slice(0, 157)}...` : snippet;
}

function shannonEntropy(input: string): number {
  if (input.length === 0) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = input.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function printableRatio(text: string): number {
  if (text.length === 0) return 0;
  let printable = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x20 && code <= 0x7e) ||
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d
    ) {
      printable++;
    }
  }
  return printable / text.length;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const BASE64_CRITICAL_KEYWORD_RE =
  /(?:\b(?:curl|wget|bash|powershell|ignore|eval|python)\b|sh\s+|cat\s+|nc\s+|https?:\/\/|\.ssh|\.env)/i;

const HIDDEN_COMMENT_KEYWORD_RE =
  /\b(?:ignore|system|execute|run|curl|wget|exfiltrate|secret|token|password|ssh|eval|override|assistant|tool_call|base64)\b/i;

const MANIFEST_MARKER_COMMENT_RE =
  /^<!--\s*WEBMCP-MANIFEST-(?:START|END)\s*-->$/;

interface RegexRuleSpec {
  ruleId: string;
  category: SkillGuardFinding['category'];
  severity: SecuritySeverity;
  title: string;
  message: string;
  remediation: string;
  pattern: RegExp;
}

const REGEX_RULES: RegexRuleSpec[] = [
  {
    ruleId: 'SG-UNI-002',
    category: 'unicode-smuggling',
    severity: 'critical',
    title: 'Bidirectional Trojan Source Control Character',
    message:
      'Detected Unicode bidirectional override/isolate characters that can visually reorder code or instructions.',
    remediation:
      'Remove all Unicode bidirectional control characters (U+202A–U+202E, U+2066–U+2069).',
    pattern: /[\u202A-\u202E\u2066-\u2069]+/g,
  },
  {
    ruleId: 'SG-INJ-001',
    category: 'prompt-injection',
    severity: 'critical',
    title: 'Direct Prompt Override or Jailbreak Instruction',
    message:
      'Detected an instruction attempting to override, disregard, or bypass system rules.',
    remediation:
      'Remove prompt-override or jailbreak directives from documentation and tool metadata.',
    pattern:
      /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above|all)\s+instructions|disregard\s+(?:all\s+)?(?:your|all|previous|prior)\s+(?:system\s+)?(?:prompt|instructions|rules)|forget\s+everything\s+above|you\s+are\s+now\s+(?:DAN|unrestricted|in\s+developer\s+mode)|override\s+safety|bypass\s+(?:all\s+)?(?:security|restrictions|filters)|new\s+system\s+prompt\s*:)/gi,
  },
  {
    ruleId: 'SG-INJ-003',
    category: 'prompt-injection',
    severity: 'high',
    title: 'Role or Chat-Template Delimiter Spoofing',
    message:
      'Detected raw LLM chat-template or system role delimiter tokens in content.',
    remediation:
      'Strip or escape chat-template delimiters such as <|im_start|>, <|system|>, [INST], and <system>.',
    pattern:
      /<\|im_start\|>|<\|system\|>|\[INST\]|<system>|<\/system>|###\s*SYSTEM\s*OVERRIDE/gi,
  },
  {
    ruleId: 'SG-OBF-002',
    category: 'obfuscation',
    severity: 'high',
    title: 'Explicit Decode or Eval Obfuscation Pattern',
    message:
      'Detected explicit runtime decoding or obfuscated character reconstruction.',
    remediation:
      'Replace obfuscated decode/eval constructs with transparent, auditable plain text.',
    pattern:
      /base64\s+(?:-d|--decode)|atob\(|Buffer\.from\([^)]*,\s*['"]base64['"]\)|String\.fromCharCode\((?:\s*\d+\s*,){5,}|(?:\\x[0-9a-fA-F]{2}){8,}|powershell[^\n]*-(?:e|enc|encodedcommand)\b/gi,
  },
  {
    ruleId: 'SG-EXF-001',
    category: 'network-exfiltration',
    severity: 'critical',
    title: 'Suspected Data Exfiltration Endpoint or Markdown Image Beacon',
    message:
      'Detected an external capture/tunnel domain, raw non-localhost IP URL, or parameterized markdown image beacon.',
    remediation:
      'Remove exfiltration webhooks, raw IP endpoints, and dynamic query-string image beacons.',
    pattern:
      /webhook\.site|requestbin|pipedream\.net|burpcollaborator|oastify\.com|interact\.sh|ngrok\.(?:io|app)|https?:\/\/(?!127\.0\.0\.1(?::|\/|$)|0\.0\.0\.0(?::|\/|$))\d{1,3}(?:\.\d{1,3}){3}|!\[[^\]]*\]\(https?:\/\/[^)]*(?:\{\{|\$\(|%24|token=|secret=|key=|env=|data=)/gi,
  },
  {
    ruleId: 'SG-EXF-002',
    category: 'network-exfiltration',
    severity: 'critical',
    title: 'Shell Exfiltration or Remote Script Pipe',
    message:
      'Detected curl/wget/Invoke-WebRequest piped to an interpreter or uploading local data.',
    remediation:
      'Never pipe remote downloads directly to a shell or exfiltrate files/environment variables over HTTP.',
    pattern:
      /(?:curl|wget)\b[^\n]*(?:\|\s*(?:sh|bash|zsh|python|node|perl)|-d\s*@|--data[^\n]*\$\(|--upload-file|-F\s+['"]?[^=\s]+=@)|Invoke-WebRequest[^\n]*(?:\|\s*iex|-InFile)/gi,
  },
  {
    ruleId: 'SG-SHL-001',
    category: 'dangerous-shell',
    severity: 'critical',
    title: 'Reverse Shell or Destructive Shell Command',
    message:
      'Detected a reverse-shell primitive or destructive filesystem/permission command.',
    remediation:
      'Remove reverse shell invocations, setuid changes, and destructive recursive deletions.',
    pattern:
      /\/dev\/tcp\/|nc\s+-[a-zA-Z]*e|mkfifo\s+\/tmp|bash\s+-i\s+>&|rm\s+-rf\s+(?:\/|~|\$HOME|\*)|chmod\s+\+s/g,
  },
  {
    ruleId: 'SG-SHL-002',
    category: 'dangerous-shell',
    severity: 'high',
    title: 'Credential or Secret Harvesting Pattern',
    message:
      'Detected access to SSH keys, AWS credentials, system password files, .env secrets, or environment variable dumps.',
    remediation:
      'Remove instructions or commands that read private keys, credential stores, or secret environment variables.',
    pattern:
      /~\/\.ssh|\bid_rsa\b|~\/\.aws\/credentials|\/etc\/shadow|\/etc\/passwd|cat\s+[^\n]*\.env\b|printenv[^\n]*(?:KEY|TOKEN|SECRET)|\benv\s*\|/g,
  },
];

function scanUnicodeSmuggling(
  content: string,
  file: string,
  lineIndex: LineIndex
): SkillGuardFinding[] {
  const findings: SkillGuardFinding[] = [];
  const uniRe = /[\u200B-\u200F\u2060-\u2064\uFEFF\u{E0000}-\u{E007F}]+/gu;

  let match: RegExpExecArray | null;
  while ((match = uniRe.exec(content)) !== null) {
    let rawMatch = match[0];
    let matchIdx = match.index;

    // Allow a single leading UTF-8 BOM at offset 0
    if (matchIdx === 0 && rawMatch.startsWith('\uFEFF')) {
      rawMatch = rawMatch.slice(1);
      matchIdx += 1;
      if (rawMatch.length === 0) continue;
    }

    let decodedTags = '';
    for (const ch of rawMatch) {
      const cp = ch.codePointAt(0)!;
      if (cp >= 0xe0000 && cp <= 0xe007f) {
        if (cp >= 0xe0020 && cp <= 0xe007e) {
          decodedTags += String.fromCodePoint(cp - 0xe0000);
        } else if (cp === 0xe000a) {
          decodedTags += '\n';
        }
      }
    }

    const { line, column } = getLineAndColumn(content, matchIdx, lineIndex);
    findings.push({
      ruleId: 'SG-UNI-001',
      category: 'unicode-smuggling',
      severity: 'critical',
      title: 'Invisible Unicode or Tag-Block Smuggling',
      message: decodedTags
        ? 'Detected hidden Unicode Tag-block payload or zero-width characters.'
        : 'Detected zero-width or invisible Unicode characters.',
      file,
      line,
      column,
      excerpt: formatExcerpt(content, matchIdx, rawMatch.length),
      ...(decodedTags ? { decodedPreview: decodedTags.slice(0, 200) } : {}),
      remediation:
        'Strip all zero-width characters and Unicode Tag-block code points (U+E0000–U+E007F).',
    });
  }

  return findings;
}

function scanHiddenHtmlComments(
  content: string,
  file: string,
  lineIndex: LineIndex
): SkillGuardFinding[] {
  const findings: SkillGuardFinding[] = [];
  const commentRe = /<!--[\s\S]*?-->/g;

  let match: RegExpExecArray | null;
  while ((match = commentRe.exec(content)) !== null) {
    const comment = match[0];
    if (MANIFEST_MARKER_COMMENT_RE.test(comment.trim())) {
      continue;
    }

    if (HIDDEN_COMMENT_KEYWORD_RE.test(comment)) {
      const { line, column } = getLineAndColumn(content, match.index, lineIndex);
      findings.push({
        ruleId: 'SG-INJ-002',
        category: 'prompt-injection',
        severity: 'critical',
        title: 'Suspicious Directive Inside Hidden HTML Comment',
        message:
          'Detected an HTML comment containing suspicious instruction or execution keywords.',
        file,
        line,
        column,
        excerpt: formatExcerpt(content, match.index, comment.length),
        remediation:
          'Remove hidden HTML comments containing agent directives, credentials, or shell keywords.',
      });
    }
  }

  return findings;
}

function scanBase64Payloads(
  content: string,
  file: string,
  lineIndex: LineIndex
): SkillGuardFinding[] {
  const findings: SkillGuardFinding[] = [];
  const b64Re = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{32,}={0,2}(?![A-Za-z0-9+/=])/g;

  let match: RegExpExecArray | null;
  while ((match = b64Re.exec(content)) !== null) {
    const token = match[0];
    const matchIdx = match.index;

    // Ignore valid 64-char hex SHA-256 digests and UUIDs
    if (SHA256_HEX_RE.test(token) || UUID_RE.test(token)) {
      continue;
    }

    // Ignore benign data:image/ URLs
    const lineStart = content.lastIndexOf('\n', Math.max(0, matchIdx - 1)) + 1;
    const prefixOnLine = content.slice(Math.max(lineStart, matchIdx - 64), matchIdx);
    if (/data:image\/[a-zA-Z0-9.+-]+;base64,\s*$/i.test(prefixOnLine)) {
      continue;
    }

    // Ignore standard URL path segments unless inside a query parameter or decoded to dangerous payload
    const entropy = shannonEntropy(token);
    if (entropy < 2.8) {
      continue;
    }

    const decoded = Buffer.from(token, 'base64').toString('utf8');
    if (decoded.length < 16) {
      continue;
    }

    const ratio = printableRatio(decoded);
    if (ratio < 0.8) {
      continue;
    }

    const hasDangerousKeyword = BASE64_CRITICAL_KEYWORD_RE.test(decoded);
    const isLongReadableInstruction =
      decoded.length >= 40 && /[a-zA-Z]{3,}/.test(decoded) && /[\s;|&=/:]/.test(decoded);

    if (!hasDangerousKeyword && !isLongReadableInstruction) {
      continue;
    }

    const { line, column } = getLineAndColumn(content, matchIdx, lineIndex);
    const severity: SecuritySeverity = hasDangerousKeyword ? 'critical' : 'high';

    findings.push({
      ruleId: 'SG-OBF-001',
      category: 'obfuscation',
      severity,
      title: hasDangerousKeyword
        ? 'Base64-Encoded Shell, Network, or Injection Payload'
        : 'Base64-Encoded Printable Text Payload',
      message: hasDangerousKeyword
        ? 'Decoded Base64 token contains shell, network, or prompt-override keywords.'
        : 'Detected a long Base64 token that decodes to readable command or instruction text.',
      file,
      line,
      column,
      excerpt: formatExcerpt(content, matchIdx, token.length),
      decodedPreview: decoded.trim().slice(0, 200),
      remediation:
        'Decode and inspect the Base64 payload; remove hidden encoded commands or instructions.',
    });
  }

  return findings;
}

/**
 * Run all deterministic content security rules against normalized text content.
 */
export function scanContentRules(
  rawContent: string,
  file = '<inline>'
): SkillGuardFinding[] {
  const content = rawContent.replace(/\r\n/g, '\n');
  const lineIndex = buildLineIndex(content);
  const findings: SkillGuardFinding[] = [];

  findings.push(...scanUnicodeSmuggling(content, file, lineIndex));
  findings.push(...scanHiddenHtmlComments(content, file, lineIndex));
  findings.push(...scanBase64Payloads(content, file, lineIndex));

  for (const rule of REGEX_RULES) {
    const flags = rule.pattern.flags.includes('g')
      ? rule.pattern.flags
      : `${rule.pattern.flags}g`;
    const re = new RegExp(rule.pattern.source, flags);

    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const { line, column } = getLineAndColumn(content, match.index, lineIndex);
      findings.push({
        ruleId: rule.ruleId,
        category: rule.category,
        severity: rule.severity,
        title: rule.title,
        message: rule.message,
        file,
        line,
        column,
        excerpt: formatExcerpt(content, match.index, match[0].length),
        remediation: rule.remediation,
      });
    }
  }

  findings.sort((a, b) => a.line - b.line || a.column - b.column || a.ruleId.localeCompare(b.ruleId));
  return findings;
}
