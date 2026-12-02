import React from 'react';
import {
  Activity,
  Calculator,
  FileCode2,
  GitFork,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { InspectorTab, SkillGuardReport, WebMcpManifest } from '../types';

interface HeaderProps {
  manifest: WebMcpManifest;
  auditReport: SkillGuardReport;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
}

const TABS: Array<{
  id: InspectorTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'graph', label: 'DOM-to-Tool Graph', icon: GitFork },
  { id: 'tokens', label: 'Token Calculator', icon: Calculator },
  { id: 'security', label: 'SkillGuard Audit', icon: ShieldCheck },
  { id: 'artifacts', label: 'Artifacts', icon: FileCode2 },
];

export const Header: React.FC<HeaderProps> = ({
  manifest,
  auditReport,
  activeTab,
  onTabChange,
}) => {
  const reductionPct = manifest.tokenMetrics.reductionPercent.toFixed(1);
  const isClean =
    auditReport.status === 'CLEAN' && auditReport.promptInjectionsCount === 0;

  return (
    <header className="sticky top-0 z-30 border-b border-[#E5E7EB] bg-white">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Geometric logo mark + title + target URL pill */}
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#E5E7EB] bg-[#F9FAFB]"
                aria-hidden="true"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <rect
                    x="2.5"
                    y="2.5"
                    width="7"
                    height="7"
                    rx="1.5"
                    stroke="#111827"
                    strokeWidth="2"
                  />
                  <rect
                    x="14.5"
                    y="2.5"
                    width="7"
                    height="7"
                    rx="1.5"
                    fill="#2563EB"
                  />
                  <rect
                    x="14.5"
                    y="14.5"
                    width="7"
                    height="7"
                    rx="1.5"
                    stroke="#111827"
                    strokeWidth="2"
                  />
                  <path
                    d="M9.5 6H14.5M6 9.5V18H14.5"
                    stroke="#2563EB"
                    strokeWidth="2"
                    strokeLinecap="square"
                  />
                </svg>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-[15px] font-semibold tracking-tight text-[#111827]">
                  WebMCP Forge
                </span>
                <span className="hidden text-xs font-medium text-[#6B7280] sm:inline">
                  Visual Inspector
                </span>
              </div>
            </div>

            <span className="hidden h-4 w-px bg-[#E5E7EB] sm:inline-block" />

            <a
              href={manifest.site.baseUrl}
              target="_blank"
              rel="noreferrer"
              title={manifest.site.baseUrl}
              className="inline-flex max-w-[320px] items-center gap-1.5 truncate rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 font-mono text-xs text-[#4B5563] transition-colors hover:border-[#D1D5DB] hover:text-[#111827]"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2563EB]" />
              <span className="truncate">{manifest.site.baseUrl}</span>
            </a>
          </div>

          {/* Right: Telemetry & Audit badges */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onTabChange('tokens')}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1 text-xs font-semibold tabular-nums text-[#2563EB] transition-colors hover:bg-[#DBEAFE]"
            >
              <Activity className="h-3.5 w-3.5" />
              <span>{reductionPct}% tokens saved</span>
            </button>

            <button
              type="button"
              onClick={() => onTabChange('security')}
              className={
                isClean
                  ? 'inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 text-xs font-semibold tabular-nums text-[#059669] transition-colors hover:bg-[#D1FAE5]'
                  : 'inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3 py-1 text-xs font-semibold tabular-nums text-[#DC2626] transition-colors hover:bg-[#FEE2E2]'
              }
            >
              {isClean ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>0 Prompt Injections · Verified Clean</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="h-3.5 w-3.5" />
                  <span>
                    {auditReport.promptInjectionsCount} Prompt Injections ·{' '}
                    {auditReport.status}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav
          aria-label="Inspector sections"
          className="-mb-3 flex items-center gap-1 overflow-x-auto"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[#2563EB] text-[#2563EB]'
                    : 'border-transparent text-[#6B7280] hover:border-[#D1D5DB] hover:text-[#111827]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
};
