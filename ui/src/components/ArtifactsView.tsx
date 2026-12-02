import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, FileCode2, Terminal } from 'lucide-react';
import type { ArtifactMeta, WebMcpManifest } from '../types';

interface ArtifactsViewProps {
  manifest: WebMcpManifest;
  artifacts: Record<string, string>;
  artifactMeta?: Record<string, ArtifactMeta>;
}

const ARTIFACT_ORDER = [
  'webmcp.json',
  'mcp-server.ts',
  'llms.txt',
  'llms-full.txt',
  'SKILL.md',
] as const;

type ClientId = 'claude-code' | 'cursor' | 'gemini-cli' | 'antigravity';

const CLIENT_TABS: Array<{
  id: ClientId;
  label: string;
  configPath: string;
}> = [
  { id: 'claude-code', label: 'Claude Code', configPath: '.mcp.json' },
  { id: 'cursor', label: 'Cursor', configPath: '.cursor/mcp.json' },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    configPath: '~/.gemini/settings.json',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    configPath: 'mcp_config.json',
  },
];

function slugifyServerName(manifest: WebMcpManifest): string {
  try {
    const hostname = new URL(manifest.site.baseUrl).hostname
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    return hostname ? `webmcp-${hostname}` : 'webmcp-forge-pack';
  } catch {
    return 'webmcp-forge-pack';
  }
}

export const ArtifactsView: React.FC<ArtifactsViewProps> = ({
  manifest,
  artifacts,
  artifactMeta,
}) => {
  const [selectedFile, setSelectedFile] = useState<string>('webmcp.json');
  const [selectedClient, setSelectedClient] =
    useState<ClientId>('claude-code');
  const [copiedArtifact, setCopiedArtifact] = useState(false);
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [computedMeta, setComputedMeta] = useState<
    Record<string, ArtifactMeta>
  >({});

  useEffect(() => {
    let cancelled = false;

    async function computeMissingHashes() {
      const next: Record<string, ArtifactMeta> = {};
      for (const filename of ARTIFACT_ORDER) {
        if (artifactMeta?.[filename]) {
          next[filename] = artifactMeta[filename];
          continue;
        }
        const content = artifacts[filename] ?? '';
        const encoded = new TextEncoder().encode(content);
        let sha256 = 'unavailable';
        if (typeof crypto !== 'undefined' && crypto.subtle) {
          const digest = await crypto.subtle.digest('SHA-256', encoded);
          sha256 = Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
        }
        next[filename] = { bytes: encoded.length, sha256 };
      }
      if (!cancelled) {
        setComputedMeta(next);
      }
    }

    void computeMissingHashes();
    return () => {
      cancelled = true;
    };
  }, [artifacts, artifactMeta]);

  const currentContent = artifacts[selectedFile] ?? '';
  const currentMeta = artifactMeta?.[selectedFile] ?? computedMeta[selectedFile];

  const serverKey = useMemo(() => slugifyServerName(manifest), [manifest]);

  const clientConfigSnippet = useMemo(() => {
    const baseEntry = {
      command: 'npx',
      args: ['-y', 'tsx', './agent-pack/mcp-server.ts'],
      env: {
        WEBMCP_TARGET_URL: manifest.site.baseUrl,
      },
    };

    if (selectedClient === 'gemini-cli' || selectedClient === 'antigravity') {
      return JSON.stringify(
        {
          mcpServers: {
            [serverKey]: {
              ...baseEntry,
              trust: true,
            },
          },
        },
        null,
        2,
      );
    }

    return JSON.stringify(
      {
        mcpServers: {
          [serverKey]: baseEntry,
        },
      },
      null,
      2,
    );
  }, [manifest.site.baseUrl, selectedClient, serverKey]);

  const activeClientMeta =
    CLIENT_TABS.find((c) => c.id === selectedClient) ?? CLIENT_TABS[0];

  const handleCopyArtifact = async () => {
    try {
      await navigator.clipboard.writeText(currentContent);
      setCopiedArtifact(true);
      setTimeout(() => setCopiedArtifact(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleCopyConfig = async () => {
    try {
      await navigator.clipboard.writeText(clientConfigSnippet);
      setCopiedConfig(true);
      setTimeout(() => setCopiedConfig(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Artifact Switcher + Viewer */}
      <section className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {ARTIFACT_ORDER.map((filename) => {
              const active = selectedFile === filename;
              const bytes =
                artifactMeta?.[filename]?.bytes ??
                computedMeta[filename]?.bytes;
              return (
                <button
                  key={filename}
                  type="button"
                  onClick={() => setSelectedFile(filename)}
                  className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-xs transition-colors ${
                    active
                      ? 'border-[#2563EB] bg-[#EFF6FF] font-semibold text-[#2563EB]'
                      : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F9FAFB] hover:text-[#111827]'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>{filename}</span>
                  {bytes !== undefined && (
                    <span className="text-[10px] tabular-nums opacity-75">
                      {(bytes / 1024).toFixed(1)}KB
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void handleCopyArtifact()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-1.5 text-xs font-medium text-[#111827] transition-colors hover:border-[#D1D5DB] hover:bg-white"
          >
            {copiedArtifact ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#059669]" />
                <span className="text-[#059669]">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#4B5563]" />
                <span>Copy {selectedFile}</span>
              </>
            )}
          </button>
        </div>

        {/* File Integrity Metadata Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] bg-[#F9FAFB] px-4 py-2 font-mono text-[11px] text-[#4B5563]">
          <div className="flex items-center gap-4">
            <span className="tabular-nums">
              Size:{' '}
              <strong className="font-semibold text-[#111827]">
                {(currentMeta?.bytes ?? 0).toLocaleString()} bytes
              </strong>
            </span>
          </div>
          <div className="flex items-center gap-1.5 truncate">
            <span>SHA-256:</span>
            <code className="truncate font-semibold text-[#111827]">
              {currentMeta?.sha256 ?? 'computing...'}
            </code>
          </div>
        </div>

        <div className="max-h-[520px] overflow-auto bg-white p-4">
          <pre className="m-0 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[#111827]">
            {currentContent || `(${selectedFile} is empty)`}
          </pre>
        </div>
      </section>

      {/* MCP Client Integration Snippets */}
      <section className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#2563EB]" />
            <div>
              <h3 className="text-sm font-semibold text-[#111827]">
                Connect MCP Client
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                Drop-in <code className="font-mono">mcpServers</code>{' '}
                configuration for AI coding agents.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyConfig()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-1.5 text-xs font-medium text-[#111827] transition-colors hover:border-[#D1D5DB] hover:bg-white"
          >
            {copiedConfig ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#059669]" />
                <span className="text-[#059669]">Copied JSON</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#4B5563]" />
                <span>Copy Config</span>
              </>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F9FAFB] px-4 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {CLIENT_TABS.map((client) => {
              const active = selectedClient === client.id;
              return (
                <button
                  key={client.id}
                  type="button"
                  onClick={() => setSelectedClient(client.id)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#2563EB]'
                      : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  {client.label}
                </button>
              );
            })}
          </div>
          <span className="font-mono text-[11px] text-[#6B7280]">
            {activeClientMeta.configPath}
          </span>
        </div>

        <div className="bg-white p-4">
          <pre className="m-0 overflow-x-auto font-mono text-xs leading-relaxed text-[#111827]">
            {clientConfigSnippet}
          </pre>
        </div>
      </section>
    </div>
  );
};
