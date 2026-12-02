import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Play,
  Terminal,
} from 'lucide-react';
import type {
  JsonSchemaProperty,
  ToolExecutionResult,
  WebMcpTool,
} from '../types';

interface ToolRunnerPanelProps {
  tool: WebMcpTool | null;
}

function inferDemoStringValue(
  key: string,
  prop: JsonSchemaProperty,
  tool: WebMcpTool,
  isRequired: boolean,
): string {
  if (prop.default !== undefined && prop.default !== null) {
    return String(prop.default);
  }
  if (prop.enum && prop.enum.length > 0) {
    return prop.enum[0];
  }

  if (tool.execution.kind === 'form_submit') {
    const field = tool.execution.fields.find((f) => f.name === key);
    if (field?.defaultValue) return field.defaultValue;
    if (field?.options && field.options.length > 0) return field.options[0];
  }

  if (!isRequired) {
    return '';
  }

  const lowerKey = key.toLowerCase();
  const desc = (prop.description ?? '').toLowerCase();

  if (prop.format === 'email' || lowerKey.includes('email')) {
    return 'architect@acme-compute.io';
  }
  if (lowerKey.includes('url') || prop.format === 'uri') {
    return 'https://example.com';
  }
  if (lowerKey === 'q' || lowerKey.includes('query') || lowerKey.includes('search')) {
    return 'NVMe';
  }
  if (lowerKey.includes('sku') || lowerKey.includes('part')) {
    return 'GPU-H200-SXM';
  }
  if (lowerKey.includes('name') || lowerKey.includes('customer')) {
    return 'Ada Lovelace';
  }
  if (lowerKey.includes('company') || lowerKey.includes('org')) {
    return 'Forge Systems';
  }
  if (lowerKey.includes('note') || lowerKey.includes('message') || lowerKey.includes('comment')) {
    return 'Automated WebMCP verification request';
  }
  if (desc.includes('phone') || lowerKey.includes('phone')) {
    return '+1-555-0142';
  }

  return 'sample';
}

function buildInitialValues(tool: WebMcpTool): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  const properties = tool.inputSchema?.properties ?? {};
  const requiredSet = new Set(tool.inputSchema?.required ?? []);

  for (const [key, prop] of Object.entries(properties)) {
    const isRequired = requiredSet.has(key);

    if (prop.type === 'boolean') {
      values[key] = typeof prop.default === 'boolean' ? prop.default : false;
      continue;
    }

    if (prop.type === 'number' || prop.type === 'integer') {
      if (typeof prop.default === 'number') {
        values[key] = String(prop.default);
      } else if (key.toLowerCase() === 'limit') {
        values[key] = '5';
      } else if (typeof prop.minimum === 'number') {
        values[key] = String(prop.minimum);
      } else if (isRequired) {
        values[key] = '1';
      } else {
        values[key] = '';
      }
      continue;
    }

    if (prop.type === 'array' || prop.type === 'object') {
      values[key] =
        prop.default !== undefined ? JSON.stringify(prop.default) : '';
      continue;
    }

    values[key] = inferDemoStringValue(key, prop, tool, isRequired);
  }

  return values;
}

function getPlaceholder(
  key: string,
  prop: JsonSchemaProperty,
  tool: WebMcpTool,
): string {
  if (tool.execution.kind === 'form_submit') {
    const field = tool.execution.fields.find((f) => f.name === key);
    if (field?.placeholder) return field.placeholder;
  }
  if (prop.description) return prop.description;
  return `Enter ${key}...`;
}

export const ToolRunnerPanel: React.FC<ToolRunnerPanelProps> = ({ tool }) => {
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ToolExecutionResult | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  useEffect(() => {
    if (!tool) {
      setFormValues({});
      setResult(null);
      setRequestError(null);
      return;
    }
    setFormValues(buildInitialValues(tool));
    setResult(null);
    setRequestError(null);
  }, [tool]);

  const propertyEntries = useMemo(() => {
    if (!tool) return [];
    return Object.entries(tool.inputSchema?.properties ?? {});
  }, [tool]);

  const requiredSet = useMemo(
    () => new Set(tool?.inputSchema?.required ?? []),
    [tool],
  );

  const handleRunLive = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!tool) return;

    setRunning(true);
    setRequestError(null);

    const args: Record<string, unknown> = {};
    for (const [key, prop] of propertyEntries) {
      const raw = formValues[key];

      if (prop.type === 'boolean') {
        args[key] = Boolean(raw);
        continue;
      }

      if (prop.type === 'number' || prop.type === 'integer') {
        const str = String(raw ?? '').trim();
        if (str !== '') {
          const parsed = Number(str);
          if (!Number.isNaN(parsed)) {
            args[key] =
              prop.type === 'integer' ? Math.trunc(parsed) : parsed;
          }
        }
        continue;
      }

      if (prop.type === 'array' || prop.type === 'object') {
        const str = String(raw ?? '').trim();
        if (str !== '') {
          try {
            args[key] = JSON.parse(str);
          } catch {
            args[key] = str;
          }
        }
        continue;
      }

      const str = String(raw ?? '');
      if (str !== '' || requiredSet.has(key)) {
        args[key] = str;
      }
    }

    try {
      const response = await fetch('/api/test-tool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toolName: tool.name, args }),
      });

      const payload = (await response.json()) as ToolExecutionResult;
      setResult(payload);
      if (!response.ok && payload.error) {
        setRequestError(payload.error);
      }
    } catch (err) {
      setRequestError(
        err instanceof Error ? err.message : 'Failed to execute tool',
      );
    } finally {
      setRunning(false);
    }
  };

  const formattedOutput = useMemo(() => {
    if (!result) return '';
    return JSON.stringify(result, null, 2);
  }, [result]);

  const handleCopyResult = async () => {
    if (!formattedOutput) return;
    try {
      await navigator.clipboard.writeText(formattedOutput);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // Clipboard write unavailable in restricted context
    }
  };

  if (!tool) {
    return (
      <aside className="w-full shrink-0 rounded-lg border border-[#E5E7EB] bg-white p-5 lg:w-[420px]">
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <Terminal className="h-6 w-6 text-[#6B7280]" />
          <p className="mt-3 text-sm font-medium text-[#111827]">
            Select an MCP tool
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">
            Choose any node in the graph to inspect its schema and execute it
            live against the target application.
          </p>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Live Tool Runner"
      className="flex w-full shrink-0 flex-col rounded-lg border border-[#E5E7EB] bg-white lg:w-[420px]"
    >
      {/* Tool Metadata Header */}
      <div className="border-b border-[#E5E7EB] p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#2563EB]">
            {tool.category}
          </span>
          <span className="font-mono text-[11px] text-[#6B7280]">
            {tool.pagePath}
          </span>
        </div>

        <h2 className="mt-2.5 break-all font-mono text-sm font-semibold text-[#111827]">
          {tool.name}
        </h2>
        <p className="mt-0.5 text-xs font-medium text-[#4B5563]">{tool.title}</p>
        <p className="mt-2 text-xs leading-relaxed text-[#6B7280]">
          {tool.description}
        </p>

        <div className="mt-3 rounded border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-2 text-[10px] text-[#6B7280]">
            <span className="font-semibold uppercase tracking-wider">
              Selector
            </span>
            <span className="font-mono">{tool.execution.kind}</span>
          </div>
          <code className="mt-0.5 block truncate font-mono text-[11px] text-[#111827]">
            {tool.selector || tool.locator?.css || '—'}
          </code>
        </div>
      </div>

      {/* Typed Input Schema Form */}
      <form onSubmit={handleRunLive} className="flex flex-col gap-3.5 p-4">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
            Input Parameters
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[#6B7280]">
            {propertyEntries.length}{' '}
            {propertyEntries.length === 1 ? 'field' : 'fields'}
          </span>
        </div>

        {propertyEntries.length === 0 ? (
          <div className="rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2.5 text-xs text-[#6B7280]">
            Zero-argument tool. Click below to execute directly.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {propertyEntries.map(([key, prop]) => {
              const isRequired = requiredSet.has(key);
              const val = formValues[key];
              const inputId = `tool-arg-${tool.name}-${key}`;

              if (prop.type === 'boolean') {
                return (
                  <label
                    key={key}
                    htmlFor={inputId}
                    className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2"
                  >
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={Boolean(val)}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          [key]: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-3.5 w-3.5 rounded border-[#D1D5DB] text-[#2563EB] focus:ring-[#2563EB]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 font-mono text-xs font-medium text-[#111827]">
                        <span>{key}</span>
                        {isRequired && (
                          <span className="text-[10px] text-[#DC2626]">*</span>
                        )}
                      </div>
                      {prop.description && (
                        <p className="mt-0.5 text-[11px] text-[#6B7280]">
                          {prop.description}
                        </p>
                      )}
                    </div>
                  </label>
                );
              }

              if (prop.enum && prop.enum.length > 0) {
                return (
                  <div key={key} className="flex flex-col gap-1">
                    <label
                      htmlFor={inputId}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="font-mono font-medium text-[#111827]">
                        {key}
                        {isRequired && (
                          <span className="ml-1 text-[#DC2626]">*</span>
                        )}
                      </span>
                      <span className="font-mono text-[10px] text-[#6B7280]">
                        enum
                      </span>
                    </label>
                    <select
                      id={inputId}
                      value={String(val ?? prop.enum[0])}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          [key]: e.target.value,
                        }))
                      }
                      className="rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#111827] focus:border-[#2563EB] focus:outline-none"
                    >
                      {prop.enum.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                    {prop.description && (
                      <span className="text-[11px] text-[#6B7280]">
                        {prop.description}
                      </span>
                    )}
                  </div>
                );
              }

              const isNumber =
                prop.type === 'number' || prop.type === 'integer';

              return (
                <div key={key} className="flex flex-col gap-1">
                  <label
                    htmlFor={inputId}
                    className="flex items-center justify-between text-xs"
                  >
                    <span className="font-mono font-medium text-[#111827]">
                      {key}
                      {isRequired && (
                        <span className="ml-1 text-[#DC2626]">*</span>
                      )}
                    </span>
                    <span className="font-mono text-[10px] text-[#6B7280]">
                      {prop.type}
                    </span>
                  </label>
                  <input
                    id={inputId}
                    type={isNumber ? 'number' : 'text'}
                    min={isNumber ? prop.minimum : undefined}
                    max={isNumber ? prop.maximum : undefined}
                    value={String(val ?? '')}
                    placeholder={getPlaceholder(key, prop, tool)}
                    onChange={(e) =>
                      setFormValues((prev) => ({
                        ...prev,
                        [key]: e.target.value,
                      }))
                    }
                    className="rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-xs text-[#111827] placeholder-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
                  />
                  {prop.description && (
                    <span className="text-[11px] text-[#6B7280]">
                      {prop.description}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <button
          type="submit"
          disabled={running}
          data-testid="test-tool-live-btn"
          className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {running ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Executing via Playwright...</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Test Tool Live</span>
            </>
          )}
        </button>
      </form>

      {/* Execution Result Output */}
      <div className="border-t border-[#E5E7EB] bg-[#F9FAFB] p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
            Execution Output
          </span>
          {result && (
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                  result.ok
                    ? 'border border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]'
                    : 'border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
                }`}
              >
                {result.ok ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertCircle className="h-3 w-3" />
                )}
                <span>{result.ok ? '200 OK · Executed' : 'Error'}</span>
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[#4B5563]">
                <Clock className="h-3 w-3 text-[#6B7280]" />
                {result.durationMs}ms
              </span>
            </div>
          )}
        </div>

        {result && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[11px]">
            <span className="truncate font-mono text-[#4B5563]">
              {result.url}
            </span>
            <button
              type="button"
              onClick={handleCopyResult}
              className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-medium text-[#4B5563] hover:text-[#111827]"
            >
              {copiedJson ? (
                <>
                  <Check className="h-3 w-3 text-[#059669]" />
                  <span className="text-[#059669]">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        )}

        {requestError && !result && (
          <div className="mb-2 rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#DC2626]">
            {requestError}
          </div>
        )}

        <div
          data-testid="tool-execution-output"
          className="max-h-[340px] overflow-auto rounded-md border border-[#E5E7EB] bg-white p-3 font-mono text-[11px] leading-relaxed text-[#111827]"
        >
          {running ? (
            <span className="text-[#6B7280]">
              Launching headless Chromium and executing {tool.name}...
            </span>
          ) : result ? (
            <pre className="m-0 whitespace-pre-wrap break-words">
              {formattedOutput}
            </pre>
          ) : (
            <span className="text-[#6B7280]">
              Click &ldquo;Test Tool Live&rdquo; to execute this compiled MCP
              tool against the live target site.
            </span>
          )}
        </div>
      </div>
    </aside>
  );
};
