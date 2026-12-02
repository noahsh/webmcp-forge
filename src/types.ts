export type ToolCategory = 'form' | 'action' | 'navigation' | 'table' | 'api';

export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: string[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  format?: string;
}

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required: string[];
  additionalProperties: false;
}

export interface LocatorStrategy {
  testId?: string;
  id?: string;
  role?: string;
  name?: string;
  label?: string;
  css: string;
  text?: string;
}

export interface FormFieldSpec {
  name: string;
  label: string;
  inputType: string;
  tag: 'input' | 'select' | 'textarea';
  required: boolean;
  selector: string;
  locator: LocatorStrategy;
  placeholder?: string;
  defaultValue?: string;
  options?: string[];
  min?: number;
  max?: number;
  pattern?: string;
}

export type ToolExecutionSpec =
  | {
      kind: 'form_submit';
      fields: FormFieldSpec[];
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

export interface SourceNodeMeta {
  tag: string;
  role?: string;
  landmark?: string;
  ariaLabel?: string;
  domPath: string;
  textPreview?: string;
}

export interface WebMcpTool {
  name: string;
  title: string;
  description: string;
  category: ToolCategory;
  pageUrl: string;
  pagePath: string;
  readOnly: boolean;
  selector: string;
  locator: LocatorStrategy;
  execution: ToolExecutionSpec;
  inputSchema: JsonSchemaObject;
  outputSchema: Record<string, unknown>;
  sourceNode: SourceNodeMeta;
}

export interface AriaLandmark {
  role: string;
  label?: string;
  tag: string;
  domPath: string;
}

export interface ObservedApiEndpoint {
  method: string;
  url: string;
  path: string;
  status: number;
  contentType: string;
  queryParams: string[];
  sampleKeys: string[];
  pageUrl: string;
}

export interface CrawledPage {
  url: string;
  path: string;
  title: string;
  description: string;
  rawHtmlBytes: number;
  rawHtmlChars: number;
  estimatedHtmlTokens: number;
  estimatedVisionTokens: number;
  landmarks: AriaLandmark[];
  formsCount: number;
  actionsCount: number;
  tablesCount: number;
  linksCount: number;
}

export interface TokenMetrics {
  crawledPagesCount: number;
  rawHtmlBytes: number;
  rawHtmlTokens: number;
  screenshotVisionTokens: number;
  totalLegacyTokens: number;
  compiledToolTokens: number;
  tokensSaved: number;
  reductionPercent: number;
  methodology: string;
  perPage: Array<{
    path: string;
    title: string;
    rawHtmlTokens: number;
    visionTokens: number;
    legacyTotal: number;
  }>;
}

export type SecuritySeverity = 'critical' | 'high' | 'medium' | 'low';

export interface SkillGuardFinding {
  ruleId: string;
  category:
    | 'unicode-smuggling'
    | 'prompt-injection'
    | 'obfuscation'
    | 'network-exfiltration'
    | 'dangerous-shell'
    | 'manifest-integrity';
  severity: SecuritySeverity;
  title: string;
  message: string;
  file: string;
  line: number;
  column: number;
  excerpt: string;
  decodedPreview?: string;
  remediation: string;
}

export interface ManifestVerification {
  present: boolean;
  verified: boolean;
  manifestSha256?: string;
  bodyVerified?: boolean;
  artifacts: Array<{
    file: string;
    expectedSha256: string;
    actualSha256?: string;
    status: 'verified' | 'mismatch' | 'missing';
  }>;
}

export interface SkillGuardReport {
  scannedPath: string;
  scannedFiles: string[];
  status: 'CLEAN' | 'WARN' | 'FAIL';
  score: number;
  promptInjectionsCount: number;
  summary: Record<SecuritySeverity, number>;
  findings: SkillGuardFinding[];
  manifest: ManifestVerification;
  scannedAt: string;
}

export interface WebMcpManifest {
  schemaVersion: '1.0.0';
  generator: {
    name: 'webmcp-forge';
    version: '1.0.0';
  };
  generatedAt: string;
  site: {
    baseUrl: string;
    origin: string;
    title: string;
    description: string;
  };
  pages: CrawledPage[];
  apiEndpoints: ObservedApiEndpoint[];
  tools: WebMcpTool[];
  tokenMetrics: TokenMetrics;
  security: {
    status: 'CLEAN' | 'WARN' | 'FAIL';
    score: number;
    findingsCount: number;
    promptInjectionsCount: number;
    manifestVerified: boolean;
    manifestSha256?: string;
  };
}

export interface ToolExecutionResult {
  ok: boolean;
  toolName: string;
  category: ToolCategory;
  url: string;
  durationMs: number;
  executedAt: string;
  pageTitle?: string;
  data: unknown;
  apiResponses?: Array<{
    url: string;
    status: number;
    bodyPreview?: unknown;
  }>;
  error?: string;
}

export interface CrawlOptions {
  maxPages?: number;
  maxDepth?: number;
  timeoutMs?: number;
  maxActionsPerPage?: number;
}

export interface CrawlOutput {
  baseUrl: string;
  origin: string;
  title: string;
  description: string;
  pages: CrawledPage[];
  rawTools: WebMcpTool[];
  apiEndpoints: ObservedApiEndpoint[];
}

export interface CompileResult {
  outDir: string;
  manifest: WebMcpManifest;
  auditReport: SkillGuardReport;
  files: {
    webmcpJson: string;
    mcpServerTs: string;
    llmsTxt: string;
    llmsFullTxt: string;
    skillMd: string;
  };
  hashes: Record<string, string>;
}
