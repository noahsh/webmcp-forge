import React, { useMemo, useState } from 'react';
import type { TokenMetrics } from '../types';

interface TokenCalculatorProps {
  tokenMetrics: TokenMetrics;
}

const MODEL_PRICING: Array<{
  name: string;
  provider: string;
  inputRatePerMillionUsd: number;
}> = [
  { name: 'Claude Sonnet', provider: 'Anthropic', inputRatePerMillionUsd: 3.0 },
  { name: 'GPT-5', provider: 'OpenAI', inputRatePerMillionUsd: 1.25 },
  { name: 'Gemini Pro', provider: 'Google', inputRatePerMillionUsd: 1.25 },
];

export const TokenCalculator: React.FC<TokenCalculatorProps> = ({
  tokenMetrics,
}) => {
  const [callsPerSession, setCallsPerSession] = useState(5);
  const [dailySessions, setDailySessions] = useState(1000);

  const legacyTotal = Math.max(tokenMetrics.totalLegacyTokens, 1);
  const htmlBarPct = Math.min(
    100,
    (tokenMetrics.rawHtmlTokens / legacyTotal) * 100,
  );
  const visionBarPct = Math.min(
    100 - htmlBarPct,
    (tokenMetrics.screenshotVisionTokens / legacyTotal) * 100,
  );
  const compiledBarPct = Math.max(
    1,
    Math.min(100, (tokenMetrics.compiledToolTokens / legacyTotal) * 100),
  );

  const monthlyTokensSaved = useMemo(() => {
    const perCallSaved = Math.max(0, tokenMetrics.tokensSaved);
    return perCallSaved * callsPerSession * dailySessions * 30;
  }, [tokenMetrics.tokensSaved, callsPerSession, dailySessions]);

  const formatCompactTokens = (value: number): string => {
    if (value >= 1_000_000_000) {
      return `${(value / 1_000_000_000).toFixed(2)}B`;
    }
    if (value >= 1_000_000) {
      return `${(value / 1_000_000).toFixed(1)}M`;
    }
    if (value >= 1_000) {
      return `${(value / 1_000).toFixed(1)}K`;
    }
    return value.toLocaleString();
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header Summary & Horizontal Comparison Bars */}
      <section className="rounded-lg border border-[#E5E7EB] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5E7EB] pb-4">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              Token Telemetry Comparison
            </span>
            <h2 className="mt-1 text-lg font-semibold tracking-tight text-[#111827]">
              Legacy Browser Scraping vs. Compiled WebMCP Surface
            </h2>
            <p className="mt-1 text-xs text-[#6B7280]">
              {tokenMetrics.methodology}
            </p>
          </div>
          <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-right">
            <div className="text-xl font-semibold tabular-nums text-[#2563EB]">
              -{tokenMetrics.reductionPercent.toFixed(1)}%
            </div>
            <div className="font-mono text-[11px] tabular-nums text-[#4B5563]">
              {tokenMetrics.tokensSaved.toLocaleString()} tokens saved / pass
            </div>
          </div>
        </div>

        {/* Comparison Bars */}
        <div className="mt-5 flex flex-col gap-5">
          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-[#111827]">
                Legacy Agent (Raw HTML + Vision Screenshot)
              </span>
              <span className="font-mono font-semibold tabular-nums text-[#111827]">
                {tokenMetrics.totalLegacyTokens.toLocaleString()} tokens
              </span>
            </div>
            <div className="flex h-7 w-full overflow-hidden rounded-md border border-[#E5E7EB] bg-[#F9FAFB]">
              <div
                style={{ width: `${htmlBarPct}%` }}
                title={`Raw HTML: ${tokenMetrics.rawHtmlTokens.toLocaleString()} tokens`}
                className="flex items-center justify-center bg-[#111827] px-2 font-mono text-[10px] font-medium text-white"
              >
                {htmlBarPct > 14 ? 'HTML' : ''}
              </div>
              <div
                style={{ width: `${visionBarPct}%` }}
                title={`Vision Screenshots: ${tokenMetrics.screenshotVisionTokens.toLocaleString()} tokens`}
                className="flex items-center justify-center bg-[#6B7280] px-2 font-mono text-[10px] font-medium text-white"
              >
                {visionBarPct > 14 ? 'Vision' : ''}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-4 font-mono text-[11px] tabular-nums text-[#4B5563]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#111827]" />
                Raw HTML: {tokenMetrics.rawHtmlTokens.toLocaleString()}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#6B7280]" />
                Vision Screenshots:{' '}
                {tokenMetrics.screenshotVisionTokens.toLocaleString()}
              </span>
            </div>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-[#2563EB]">
                Compiled WebMCP Pack (Typed Tool Schemas)
              </span>
              <span className="font-mono font-semibold tabular-nums text-[#2563EB]">
                {tokenMetrics.compiledToolTokens.toLocaleString()} tokens
              </span>
            </div>
            <div className="flex h-7 w-full overflow-hidden rounded-md border border-[#E5E7EB] bg-[#F9FAFB]">
              <div
                style={{ width: `${compiledBarPct}%` }}
                className="bg-[#2563EB]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Interactive ROI & Model Savings Calculator */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-lg border border-[#E5E7EB] bg-white p-5 lg:col-span-5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
            Workload Simulation
          </span>
          <h3 className="mt-1 text-sm font-semibold text-[#111827]">
            Monthly Production Footprint
          </h3>

          <div className="mt-5 flex flex-col gap-5">
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <label
                  htmlFor="calls-per-session-slider"
                  className="font-medium text-[#4B5563]"
                >
                  Calls / Session
                </label>
                <span className="font-mono font-semibold tabular-nums text-[#111827]">
                  {callsPerSession}
                </span>
              </div>
              <input
                id="calls-per-session-slider"
                type="range"
                min={1}
                max={25}
                step={1}
                value={callsPerSession}
                onChange={(e) => setCallsPerSession(Number(e.target.value))}
                className="w-full accent-[#2563EB]"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] text-[#6B7280]">
                <span>1</span>
                <span>25</span>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <label
                  htmlFor="daily-sessions-slider"
                  className="font-medium text-[#4B5563]"
                >
                  Daily Sessions
                </label>
                <span className="font-mono font-semibold tabular-nums text-[#111827]">
                  {dailySessions.toLocaleString()}
                </span>
              </div>
              <input
                id="daily-sessions-slider"
                type="range"
                min={100}
                max={50000}
                step={100}
                value={dailySessions}
                onChange={(e) => setDailySessions(Number(e.target.value))}
                className="w-full accent-[#2563EB]"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] text-[#6B7280]">
                <span>100</span>
                <span>50,000</span>
              </div>
            </div>

            <div className="rounded-md border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
              <div className="text-[11px] font-medium text-[#6B7280]">
                Projected Monthly Tokens Saved (30 days)
              </div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#2563EB]">
                {formatCompactTokens(monthlyTokensSaved)}
              </div>
              <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#4B5563]">
                {monthlyTokensSaved.toLocaleString()} tokens / month
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-[#E5E7EB] bg-white p-5 lg:col-span-7">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
            Estimated Monthly API Savings
          </span>
          <h3 className="mt-1 text-sm font-semibold text-[#111827]">
            Input Context Cost Reduction Across Frontier Models
          </h3>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {MODEL_PRICING.map((model) => {
              const usdSaved =
                (monthlyTokensSaved / 1_000_000) * model.inputRatePerMillionUsd;
              return (
                <div
                  key={model.name}
                  className="flex flex-col justify-between rounded-md border border-[#E5E7EB] bg-[#F9FAFB] p-4"
                >
                  <div>
                    <div className="text-[11px] font-medium text-[#6B7280]">
                      {model.provider}
                    </div>
                    <div className="mt-0.5 text-sm font-semibold text-[#111827]">
                      {model.name}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-[#6B7280]">
                      ${model.inputRatePerMillionUsd.toFixed(2)} / 1M input
                    </div>
                  </div>
                  <div className="mt-4 border-t border-[#E5E7EB] pt-3">
                    <div className="text-[10px] uppercase tracking-wider text-[#6B7280]">
                      Saved / Month
                    </div>
                    <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-[#059669]">
                      $
                      {usdSaved.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Per-Page Token Breakdown Table */}
      <section className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
        <div className="border-b border-[#E5E7EB] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#111827]">
            Per-Page Legacy Token Breakdown
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                <th className="px-5 py-2.5">Route</th>
                <th className="px-5 py-2.5">Page Title</th>
                <th className="px-5 py-2.5 text-right">Raw HTML Tokens</th>
                <th className="px-5 py-2.5 text-right">Vision Tokens</th>
                <th className="px-5 py-2.5 text-right">Total Legacy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {tokenMetrics.perPage.map((row) => (
                <tr key={row.path} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-mono font-medium text-[#2563EB]">
                    {row.path}
                  </td>
                  <td className="px-5 py-3 text-[#111827]">
                    {row.title || '—'}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-[#4B5563]">
                    {row.rawHtmlTokens.toLocaleString()}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-[#4B5563]">
                    {row.visionTokens.toLocaleString()}
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums text-[#111827]">
                    {row.legacyTotal.toLocaleString()}
                  </td>
                </tr>
              ))}
              {tokenMetrics.perPage.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-5 py-6 text-center text-xs text-[#6B7280]"
                  >
                    No crawled pages recorded in manifest.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
