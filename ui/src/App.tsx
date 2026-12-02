import React, { useEffect, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { ArtifactsView } from './components/ArtifactsView';
import { DomToolGraph } from './components/DomToolGraph';
import { Header } from './components/Header';
import { SecurityAuditView } from './components/SecurityAuditView';
import { TokenCalculator } from './components/TokenCalculator';
import { ToolRunnerPanel } from './components/ToolRunnerPanel';
import type { InspectorTab, PackApiResponse, WebMcpTool } from './types';

function pickDefaultTool(tools: WebMcpTool[]): WebMcpTool | null {
  if (tools.length === 0) return null;
  const tableTool = tools.find((t) => t.category === 'table');
  if (tableTool) return tableTool;
  const formTool = tools.find((t) => t.category === 'form');
  if (formTool) return formTool;
  const apiTool = tools.find((t) => t.category === 'api');
  if (apiTool) return apiTool;
  return tools[0];
}

export const App: React.FC = () => {
  const [pack, setPack] = useState<PackApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<InspectorTab>('graph');
  const [selectedTool, setSelectedTool] = useState<WebMcpTool | null>(null);

  const loadPack = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/pack');
      if (!response.ok) {
        throw new Error(`Failed to load pack metadata (HTTP ${response.status})`);
      }
      const data = (await response.json()) as PackApiResponse;
      setPack(data);
      setSelectedTool((prev) => {
        if (prev) {
          const matching = data.manifest.tools.find(
            (t) => t.name === prev.name,
          );
          if (matching) return matching;
        }
        return pickDefaultTool(data.manifest.tools);
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to connect to inspector API',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPack();
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-white text-[#111827]">
        <Loader2 className="h-6 w-6 animate-spin text-[#2563EB]" />
        <p className="mt-3 text-xs font-medium text-[#4B5563]">
          Loading WebMCP Forge Pack...
        </p>
      </div>
    );
  }

  if (error || !pack) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-white px-4 text-[#111827]">
        <div className="max-w-md rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-5 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-[#DC2626]" />
          <h1 className="mt-2 text-sm font-semibold text-[#111827]">
            Inspector Failed to Load Pack
          </h1>
          <p className="mt-1 text-xs text-[#4B5563]">
            {error ?? 'No pack data returned from /api/pack.'}
          </p>
          <button
            type="button"
            onClick={() => void loadPack()}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  const { manifest, auditReport, artifacts, artifactMeta } = pack;

  return (
    <div className="min-h-screen bg-white text-[#111827]">
      <Header
        manifest={manifest}
        auditReport={auditReport}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6">
        {activeTab === 'graph' && (
          <div className="flex flex-col items-start gap-5 lg:flex-row">
            <div className="min-w-0 w-full flex-1">
              <DomToolGraph
                manifest={manifest}
                auditReport={auditReport}
                selectedTool={selectedTool}
                onSelectTool={setSelectedTool}
                onNavigateSecurity={() => setActiveTab('security')}
              />
            </div>
            <ToolRunnerPanel tool={selectedTool} />
          </div>
        )}

        {activeTab === 'tokens' && (
          <TokenCalculator tokenMetrics={manifest.tokenMetrics} />
        )}

        {activeTab === 'security' && (
          <SecurityAuditView
            auditReport={auditReport}
            skillMdContent={artifacts['SKILL.md'] ?? ''}
          />
        )}

        {activeTab === 'artifacts' && (
          <ArtifactsView
            manifest={manifest}
            artifacts={artifacts}
            artifactMeta={artifactMeta}
          />
        )}
      </main>
    </div>
  );
};

export default App;
