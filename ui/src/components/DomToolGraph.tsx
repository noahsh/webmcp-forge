import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Database,
  FileText,
  FormInput,
  Globe,
  MousePointerClick,
  Navigation,
  Search,
  ShieldAlert,
  ShieldCheck,
  Table2,
  X,
} from 'lucide-react';
import type {
  CrawledPage,
  SkillGuardReport,
  ToolCategory,
  WebMcpManifest,
  WebMcpTool,
} from '../types';

interface DomToolGraphProps {
  manifest: WebMcpManifest;
  auditReport: SkillGuardReport;
  selectedTool: WebMcpTool | null;
  onSelectTool: (tool: WebMcpTool) => void;
  onNavigateSecurity?: () => void;
}

interface SourceNodeItem {
  id: string;
  pagePath: string;
  tagLabel: string;
  title: string;
  selector: string;
  domPath: string;
  category: ToolCategory;
  toolNames: string[];
}

interface BezierEdge {
  id: string;
  d: string;
  active: boolean;
}

const CATEGORIES: Array<{ id: 'all' | ToolCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'form', label: 'form' },
  { id: 'table', label: 'table' },
  { id: 'action', label: 'action' },
  { id: 'api', label: 'api' },
  { id: 'navigation', label: 'navigation' },
];

const CATEGORY_BADGE_STYLES: Record<ToolCategory, string> = {
  form: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]',
  table: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]',
  action: 'border-[#E5E7EB] bg-[#F9FAFB] text-[#111827]',
  api: 'border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]',
  navigation: 'border-[#E5E7EB] bg-white text-[#4B5563]',
};

function CategoryIcon({
  category,
  className,
}: {
  category: ToolCategory;
  className?: string;
}) {
  switch (category) {
    case 'form':
      return <FormInput className={className} />;
    case 'table':
      return <Table2 className={className} />;
    case 'api':
      return <Database className={className} />;
    case 'navigation':
      return <Navigation className={className} />;
    default:
      return <MousePointerClick className={className} />;
  }
}

function getSourceId(tool: WebMcpTool): string {
  const domKey = tool.sourceNode?.domPath || tool.selector || tool.name;
  return `${tool.pagePath}::${tool.category}::${domKey}`;
}

function formatSourceTag(tool: WebMcpTool): string {
  if (tool.execution.kind === 'api_request') {
    return `${tool.execution.method.toUpperCase()} API`;
  }
  const tag = tool.sourceNode?.tag?.toLowerCase() || tool.category;
  return `<${tag}>`;
}

export const DomToolGraph: React.FC<DomToolGraphProps> = ({
  manifest,
  auditReport,
  selectedTool,
  onSelectTool,
  onNavigateSecurity,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | ToolCategory>(
    'all',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRoutePath, setSelectedRoutePath] = useState<string | null>(
    null,
  );
  const [edges, setEdges] = useState<BezierEdge[]>([]);

  const graphContainerRef = useRef<HTMLDivElement | null>(null);
  const routesColRef = useRef<HTMLDivElement | null>(null);
  const sourcesColRef = useRef<HTMLDivElement | null>(null);
  const toolsColRef = useRef<HTMLDivElement | null>(null);

  const routeRefs = useRef<Map<string, HTMLElement>>(new Map());
  const sourceRefs = useRef<Map<string, HTMLElement>>(new Map());
  const toolRefs = useRef<Map<string, HTMLElement>>(new Map());

  const categoryCounts = useMemo(() => {
    const counts: Record<'all' | ToolCategory, number> = {
      all: manifest.tools.length,
      form: 0,
      table: 0,
      action: 0,
      api: 0,
      navigation: 0,
    };
    for (const tool of manifest.tools) {
      counts[tool.category] = (counts[tool.category] ?? 0) + 1;
    }
    return counts;
  }, [manifest.tools]);

  const totalLandmarks = useMemo(
    () =>
      manifest.pages.reduce(
        (sum, page) => sum + (page.landmarks?.length ?? 0),
        0,
      ),
    [manifest.pages],
  );

  const filteredTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const priority: Record<ToolCategory, number> = {
      table: 0,
      form: 1,
      api: 2,
      action: 3,
      navigation: 4,
    };
    const filtered = manifest.tools.filter((tool) => {
      if (categoryFilter !== 'all' && tool.category !== categoryFilter) {
        return false;
      }
      if (selectedRoutePath && tool.pagePath !== selectedRoutePath) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        tool.name.toLowerCase().includes(q) ||
        tool.title.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q) ||
        tool.pagePath.toLowerCase().includes(q) ||
        tool.selector.toLowerCase().includes(q)
      );
    });
    return [...filtered].sort((a, b) => priority[a.category] - priority[b.category]);
  }, [manifest.tools, categoryFilter, selectedRoutePath, searchQuery]);

  const routesList = useMemo<CrawledPage[]>(() => {
    const byPath = new Map<string, CrawledPage>();
    for (const page of manifest.pages) {
      byPath.set(page.path, page);
    }
    for (const tool of manifest.tools) {
      if (!byPath.has(tool.pagePath)) {
        byPath.set(tool.pagePath, {
          url: tool.pageUrl,
          path: tool.pagePath,
          title: tool.pagePath,
          description: '',
          rawHtmlBytes: 0,
          rawHtmlChars: 0,
          estimatedHtmlTokens: 0,
          estimatedVisionTokens: 0,
          landmarks: [],
          formsCount: 0,
          actionsCount: 0,
          tablesCount: 0,
          linksCount: 0,
        });
      }
    }
    return Array.from(byPath.values());
  }, [manifest.pages, manifest.tools]);

  const toolCountByRoute = useMemo(() => {
    const map = new Map<string, number>();
    for (const tool of filteredTools) {
      map.set(tool.pagePath, (map.get(tool.pagePath) ?? 0) + 1);
    }
    return map;
  }, [filteredTools]);

  const sourceNodes = useMemo<SourceNodeItem[]>(() => {
    const map = new Map<string, SourceNodeItem>();
    for (const tool of filteredTools) {
      const id = getSourceId(tool);
      const existing = map.get(id);
      if (existing) {
        existing.toolNames.push(tool.name);
      } else {
        map.set(id, {
          id,
          pagePath: tool.pagePath,
          tagLabel: formatSourceTag(tool),
          title:
            tool.sourceNode?.ariaLabel ||
            tool.sourceNode?.textPreview ||
            tool.title,
          selector: tool.selector,
          domPath: tool.sourceNode?.domPath || tool.selector,
          category: tool.category,
          toolNames: [tool.name],
        });
      }
    }
    return Array.from(map.values());
  }, [filteredTools]);

  const recalculateEdges = useCallback(() => {
    const container = graphContainerRef.current;
    if (!container) {
      setEdges([]);
      return;
    }

    const containerRect = container.getBoundingClientRect();
    if (containerRect.width === 0 || containerRect.height === 0) {
      return;
    }

    const activeToolName = selectedTool?.name ?? null;
    const activeSourceId = selectedTool ? getSourceId(selectedTool) : null;
    const activeRoutePath = selectedTool?.pagePath ?? selectedRoutePath;

    const routesColRect = routesColRef.current?.getBoundingClientRect();
    const sourcesColRect = sourcesColRef.current?.getBoundingClientRect();
    const toolsColRect = toolsColRef.current?.getBoundingClientRect();

    const isMidpointVisible = (rect: DOMRect, colRect?: DOMRect): boolean => {
      if (!colRect) return true;
      const midY = rect.top + rect.height / 2;
      return midY >= colRect.top + 4 && midY <= colRect.bottom - 4;
    };

    const nextEdges: BezierEdge[] = [];
    const seenRouteSource = new Set<string>();

    for (const tool of filteredTools) {
      const sourceId = getSourceId(tool);
      const routeEl = routeRefs.current.get(tool.pagePath);
      const sourceEl = sourceRefs.current.get(sourceId);
      const toolEl = toolRefs.current.get(tool.name);

      if (routeEl && sourceEl) {
        const rsKey = `${tool.pagePath}=>${sourceId}`;
        if (!seenRouteSource.has(rsKey)) {
          seenRouteSource.add(rsKey);
          const rRect = routeEl.getBoundingClientRect();
          const sRect = sourceEl.getBoundingClientRect();

          if (
            isMidpointVisible(rRect, routesColRect) &&
            isMidpointVisible(sRect, sourcesColRect)
          ) {
            const x1 = rRect.right - containerRect.left;
            const y1 = rRect.top + rRect.height / 2 - containerRect.top;
            const x2 = sRect.left - containerRect.left;
            const y2 = sRect.top + sRect.height / 2 - containerRect.top;

            if (x2 > x1 + 4) {
              const cx = (x1 + x2) / 2;
              const isActive =
                (activeSourceId === sourceId &&
                  activeRoutePath === tool.pagePath) ||
                (selectedRoutePath !== null &&
                  selectedRoutePath === tool.pagePath);
              nextEdges.push({
                id: `rs-${rsKey}`,
                d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx.toFixed(1)} ${y1.toFixed(1)}, ${cx.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
                active: isActive,
              });
            }
          }
        }
      }

      if (sourceEl && toolEl) {
        const sRect = sourceEl.getBoundingClientRect();
        const tRect = toolEl.getBoundingClientRect();

        if (
          isMidpointVisible(sRect, sourcesColRect) &&
          isMidpointVisible(tRect, toolsColRect)
        ) {
          const x1 = sRect.right - containerRect.left;
          const y1 = sRect.top + sRect.height / 2 - containerRect.top;
          const x2 = tRect.left - containerRect.left;
          const y2 = tRect.top + tRect.height / 2 - containerRect.top;

          if (x2 > x1 + 4) {
            const cx = (x1 + x2) / 2;
            const isActive = activeToolName === tool.name;
            nextEdges.push({
              id: `st-${sourceId}=>${tool.name}`,
              d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx.toFixed(1)} ${y1.toFixed(1)}, ${cx.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
              active: isActive,
            });
          }
        }
      }
    }

    // Draw inactive edges first so active electric-blue paths render on top
    nextEdges.sort((a, b) => Number(a.active) - Number(b.active));
    setEdges(nextEdges);
  }, [filteredTools, selectedTool, selectedRoutePath]);

  useLayoutEffect(() => {
    recalculateEdges();
    const rafId = requestAnimationFrame(recalculateEdges);
    return () => cancelAnimationFrame(rafId);
  }, [recalculateEdges]);

  useEffect(() => {
    const container = graphContainerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => {
      recalculateEdges();
    });
    observer.observe(container);

    const onResizeOrScroll = () => recalculateEdges();
    window.addEventListener('resize', onResizeOrScroll);

    const cols = [routesColRef.current, sourcesColRef.current, toolsColRef.current];
    for (const col of cols) {
      col?.addEventListener('scroll', onResizeOrScroll, { passive: true });
    }

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResizeOrScroll);
      for (const col of cols) {
        col?.removeEventListener('scroll', onResizeOrScroll);
      }
    };
  }, [recalculateEdges]);

  const { tokenMetrics, security } = manifest;
  const isSecurityClean =
    auditReport.status === 'CLEAN' && auditReport.promptInjectionsCount === 0;
  const shortSha = (
    auditReport.manifest.manifestSha256 ||
    security.manifestSha256 ||
    'unsigned'
  ).slice(0, 12);

  const breakdownSummary = (['form', 'table', 'action', 'api', 'navigation'] as const)
    .filter((cat) => categoryCounts[cat] > 0)
    .map((cat) => `${categoryCounts[cat]} ${cat === 'navigation' ? 'nav' : cat}`)
    .join(' · ');

  return (
    <div className="flex flex-col gap-5">
      {/* Top 4-Card Swiss KPI Bar */}
      <section
        aria-label="Key pack metrics"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        {/* 1. Token Reduction */}
        <div className="rounded-lg border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              Token Reduction
            </span>
            <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#2563EB]">
              WebMCP
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tracking-tight tabular-nums text-[#2563EB]">
              {tokenMetrics.reductionPercent.toFixed(1)}%
            </span>
            <span className="text-xs text-[#6B7280]">saved</span>
          </div>
          <p className="mt-1.5 font-mono text-[11px] tabular-nums text-[#4B5563]">
            {tokenMetrics.totalLegacyTokens.toLocaleString()} →{' '}
            {tokenMetrics.compiledToolTokens.toLocaleString()} tokens
          </p>
        </div>

        {/* 2. Compiled MCP Tools */}
        <div className="rounded-lg border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              Compiled MCP Tools
            </span>
            <span className="font-mono text-[11px] text-[#6B7280]">
              v{manifest.schemaVersion}
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tracking-tight tabular-nums text-[#111827]">
              {manifest.tools.length}
            </span>
            <span className="text-xs text-[#6B7280]">typed schemas</span>
          </div>
          <p className="mt-1.5 truncate text-[11px] text-[#4B5563]">
            {breakdownSummary || '0 tools discovered'}
          </p>
        </div>

        {/* 3. Crawled Surface */}
        <div className="rounded-lg border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              Crawled Surface
            </span>
            <Globe className="h-3.5 w-3.5 text-[#6B7280]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tracking-tight tabular-nums text-[#111827]">
              {manifest.pages.length}
            </span>
            <span className="text-xs text-[#6B7280]">
              {manifest.pages.length === 1 ? 'page' : 'pages'}
            </span>
          </div>
          <p className="mt-1.5 font-mono text-[11px] tabular-nums text-[#4B5563]">
            {totalLandmarks} landmarks · {manifest.apiEndpoints.length} API
            endpoints
          </p>
        </div>

        {/* 4. SkillGuard Security */}
        <button
          type="button"
          onClick={onNavigateSecurity}
          className="rounded-lg border border-[#E5E7EB] bg-white p-4 text-left transition-colors hover:border-[#D1D5DB] hover:bg-[#F9FAFB]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              SkillGuard Security
            </span>
            {isSecurityClean ? (
              <ShieldCheck className="h-4 w-4 text-[#059669]" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
            )}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={`text-[13px] font-semibold leading-snug ${
                isSecurityClean ? 'text-[#059669]' : 'text-[#DC2626]'
              }`}
            >
              {isSecurityClean
                ? '0 Prompt Injections · Verified Clean'
                : `${auditReport.promptInjectionsCount} Prompt Injections · ${auditReport.status}`}
            </span>
          </div>
          <p className="mt-2 truncate whitespace-nowrap font-mono text-[11px] tabular-nums text-[#4B5563]">
            Score {auditReport.score}/100 · SHA-256 {shortSha}
          </p>
        </button>
      </section>

      {/* Filter & Search Toolbar */}
      <section className="rounded-lg border border-[#E5E7EB] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#2563EB]'
                      : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F9FAFB] hover:text-[#111827]'
                  }`}
                >
                  <span>{cat.label}</span>
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      active ? 'text-[#2563EB]' : 'text-[#6B7280]'
                    }`}
                  >
                    {categoryCounts[cat.id]}
                  </span>
                </button>
              );
            })}

            {selectedRoutePath && (
              <button
                type="button"
                onClick={() => setSelectedRoutePath(null)}
                className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-1 font-mono text-[11px] text-[#2563EB] hover:bg-[#DBEAFE]"
              >
                <span>route: {selectedRoutePath}</span>
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter tools, selectors, routes..."
              aria-label="Filter tools, selectors, or routes"
              className="w-full rounded-md border border-[#E5E7EB] bg-[#F9FAFB] py-1.5 pl-8 pr-7 text-xs text-[#111827] placeholder-[#6B7280] focus:border-[#2563EB] focus:bg-white focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* 3-Column DOM-to-Tool Graph with SVG Bezier overlay */}
        <div
          ref={graphContainerRef}
          className="relative overflow-hidden bg-[#F9FAFB]/50 p-4"
        >
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {edges.map((edge) => (
              <path
                key={edge.id}
                d={edge.d}
                fill="none"
                stroke={edge.active ? '#2563EB' : '#E5E7EB'}
                strokeWidth={edge.active ? 2 : 1.25}
                strokeLinecap="round"
              />
            ))}
          </svg>

          <div className="relative z-10 grid grid-cols-1 gap-6 md:grid-cols-3 md:gap-8">
            {/* Column 1: Routes */}
            <div className="flex flex-col">
              <div className="mb-2.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  1. Routes
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#6B7280]">
                  {routesList.length}
                </span>
              </div>
              <div
                ref={routesColRef}
                className="flex max-h-[560px] flex-col gap-2 overflow-y-auto pr-0.5"
              >
                {routesList.map((page) => {
                  const count = toolCountByRoute.get(page.path) ?? 0;
                  const isRouteSelected = selectedRoutePath === page.path;
                  const isSelectedToolRoute =
                    selectedTool?.pagePath === page.path;
                  const highlighted = isRouteSelected || isSelectedToolRoute;

                  return (
                    <button
                      key={page.path}
                      type="button"
                      ref={(el) => {
                        if (el) routeRefs.current.set(page.path, el);
                        else routeRefs.current.delete(page.path);
                      }}
                      onClick={() =>
                        setSelectedRoutePath((prev) =>
                          prev === page.path ? null : page.path,
                        )
                      }
                      className={`group flex flex-col gap-1 rounded-md border px-3 py-2.5 text-left transition-colors ${
                        highlighted
                          ? 'border-[#2563EB] bg-[#EFF6FF]'
                          : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate font-mono text-xs font-semibold ${
                            highlighted ? 'text-[#2563EB]' : 'text-[#111827]'
                          }`}
                        >
                          {page.path}
                        </span>
                        <span className="shrink-0 rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#4B5563]">
                          {count} {count === 1 ? 'tool' : 'tools'}
                        </span>
                      </div>
                      <span className="truncate text-[11px] text-[#6B7280]">
                        {page.title || page.url}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Column 2: DOM & API Sources */}
            <div className="flex flex-col">
              <div className="mb-2.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  2. DOM &amp; API Sources
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#6B7280]">
                  {sourceNodes.length}
                </span>
              </div>
              <div
                ref={sourcesColRef}
                className="flex max-h-[560px] flex-col gap-2 overflow-y-auto pr-0.5"
              >
                {sourceNodes.map((source) => {
                  const isActive =
                    selectedTool !== null &&
                    getSourceId(selectedTool) === source.id;
                  const firstMatchingTool = filteredTools.find(
                    (t) => getSourceId(t) === source.id,
                  );

                  return (
                    <button
                      key={source.id}
                      type="button"
                      ref={(el) => {
                        if (el) sourceRefs.current.set(source.id, el);
                        else sourceRefs.current.delete(source.id);
                      }}
                      onClick={() => {
                        if (firstMatchingTool) {
                          onSelectTool(firstMatchingTool);
                        }
                      }}
                      className={`flex flex-col gap-1 rounded-md border px-3 py-2.5 text-left transition-colors ${
                        isActive
                          ? 'border-[#2563EB] bg-[#EFF6FF]'
                          : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-[#2563EB]">
                          <FileText className="h-3 w-3" />
                          <span>{source.tagLabel}</span>
                        </span>
                        <span className="font-mono text-[10px] text-[#6B7280]">
                          {source.pagePath}
                        </span>
                      </div>
                      <span className="truncate text-xs font-medium text-[#111827]">
                        {source.title}
                      </span>
                      <span className="truncate font-mono text-[10px] text-[#6B7280]">
                        {source.selector || source.domPath}
                      </span>
                    </button>
                  );
                })}
                {sourceNodes.length === 0 && (
                  <div className="rounded-md border border-dashed border-[#E5E7EB] bg-white px-3 py-6 text-center text-xs text-[#6B7280]">
                    No matching DOM or API sources.
                  </div>
                )}
              </div>
            </div>

            {/* Column 3: Compiled MCP Tools */}
            <div className="flex flex-col">
              <div className="mb-2.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  3. Compiled MCP Tools
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#6B7280]">
                  {filteredTools.length}
                </span>
              </div>
              <div
                ref={toolsColRef}
                className="flex max-h-[560px] flex-col gap-2 overflow-y-auto pr-0.5"
              >
                {filteredTools.map((tool) => {
                  const isSelected = selectedTool?.name === tool.name;
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      ref={(el) => {
                        if (el) toolRefs.current.set(tool.name, el);
                        else toolRefs.current.delete(tool.name);
                      }}
                      onClick={() => onSelectTool(tool)}
                      className={`flex flex-col gap-1.5 rounded-md border px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-[#2563EB] bg-[#EFF6FF] ring-1 ring-[#2563EB]/20'
                          : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            CATEGORY_BADGE_STYLES[tool.category]
                          }`}
                        >
                          <CategoryIcon
                            category={tool.category}
                            className="h-2.5 w-2.5"
                          />
                          <span>{tool.category}</span>
                        </span>
                        <span className="font-mono text-[10px] text-[#6B7280]">
                          {tool.readOnly ? 'readOnly' : 'mutating'}
                        </span>
                      </div>
                      <span
                        className={`truncate font-mono text-xs font-semibold ${
                          isSelected ? 'text-[#2563EB]' : 'text-[#111827]'
                        }`}
                      >
                        {tool.name}
                      </span>
                      <span className="truncate text-[11px] text-[#4B5563]">
                        {tool.title}
                      </span>
                    </button>
                  );
                })}
                {filteredTools.length === 0 && (
                  <div className="rounded-md border border-dashed border-[#E5E7EB] bg-white px-3 py-6 text-center text-xs text-[#6B7280]">
                    No tools match the current filter.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
