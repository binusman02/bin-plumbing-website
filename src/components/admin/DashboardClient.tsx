"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRealtimeHub } from "@/lib/realtime-hub";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  Heart,
  MessageCircle,
} from "lucide-react";
import type { GuideRecord, PlumberProfile, StructuredQuotation, ServiceRequestRecord } from "@/lib/marketplace";
import type { BlogEngagementMap } from "@/lib/blog-engagement";
import { formatDateTime, formatNGN } from "@/lib/currency";
import { getStatusMeta } from "@/lib/status-styles";

interface DashboardMetrics {
  totalEnquiries: number;
  unreadEnquiries: number;
  totalRequests: number;
  newRequestsCount: number;
  awaitingQualificationCount: number;
  qualifiedCount: number;
  assignedJobsCount: number;
  activeJobsCount: number;
  completedJobsCount: number;
  cancelledJobsCount: number;
  registeredPlumbersCount: number;
  approvedPlumbersCount: number;
  revenueCollected: number;
  outstandingPayments: number;
  companyCommission: number;
  openComplaintsCount: number;
}

interface DashboardClientProps {
  metrics: DashboardMetrics;
  latestRequests: ServiceRequestRecord[];
  pendingPlumbers: PlumberProfile[];
  pendingQuotations: StructuredQuotation[];
  unverifiedPaymentsCount: number;
  categoryBreakdown: { name: string; count: number }[];
  approvedPlumbers?: PlumberProfile[];
  initialOnlinePlumberIds?: string[];
  recentGuides?: GuideRecord[];
  blogEngagementMap?: BlogEngagementMap;
}

export function DashboardClient({
  metrics,
  latestRequests,
  pendingPlumbers,
  pendingQuotations,
  unverifiedPaymentsCount,
  categoryBreakdown,
  approvedPlumbers = [],
  initialOnlinePlumberIds = [],
  recentGuides = [],
  blogEngagementMap = {},
}: DashboardClientProps) {
  const [onlinePlumberIds, setOnlinePlumberIds] = useState<string[]>(
    initialOnlinePlumberIds
  );
  const [availabilityMap, setAvailabilityMap] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const p of approvedPlumbers) {
      map[p.id] = Boolean(p.is_available);
    }
    return map;
  });

  useEffect(() => {
    setOnlinePlumberIds(initialOnlinePlumberIds);
  }, [initialOnlinePlumberIds]);

  useEffect(() => {
    const map: Record<string, boolean> = {};
    for (const p of approvedPlumbers) {
      map[p.id] = Boolean(p.is_available);
    }
    setAvailabilityMap(map);
  }, [approvedPlumbers]);

  useRealtimeHub({
    role: "admin",
    onPresenceSync: (p) => {
      if (p.onlinePlumberIds.length > 0) {
        setOnlinePlumberIds(p.onlinePlumberIds);
      }
      if (Object.keys(p.availabilityUpdates).length > 0) {
        setAvailabilityMap((prev) => ({ ...prev, ...p.availabilityUpdates }));
      }
    },
    onAvailability: ({ plumberId, isAvailable }) => {
      setAvailabilityMap((prev) => ({ ...prev, [plumberId]: isAvailable }));
    },
  });

  useEffect(() => {
    let active = true;
    const syncOnce = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/chat/presence", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;
        if (Array.isArray(data?.presence?.onlinePlumberIds)) {
          setOnlinePlumberIds(data.presence.onlinePlumberIds);
        }
        if (data?.plumberAvailability && typeof data.plumberAvailability === "object") {
          setAvailabilityMap(data.plumberAvailability);
        }
      } catch {}
    };
    const id = window.setInterval(syncOnce, 30000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const sortedPlumbers = useMemo(() => {
    const onlineSet = new Set(onlinePlumberIds);
    return [...approvedPlumbers].sort((a, b) => {
      const aOnline = onlineSet.has(a.id) ? 1 : 0;
      const bOnline = onlineSet.has(b.id) ? 1 : 0;
      if (aOnline !== bOnline) return bOnline - aOnline;
      if (aOnline && bOnline) {
        const aAvail = (availabilityMap[a.id] ?? a.is_available) ? 1 : 0;
        const bAvail = (availabilityMap[b.id] ?? b.is_available) ? 1 : 0;
        if (aAvail !== bAvail) return bAvail - aAvail;
      }
      return a.full_name.localeCompare(b.full_name);
    });
  }, [approvedPlumbers, onlinePlumberIds, availabilityMap]);

  const onlineCount = useMemo(() => {
    const onlineSet = new Set(onlinePlumberIds);
    return approvedPlumbers.filter((p) => onlineSet.has(p.id)).length;
  }, [approvedPlumbers, onlinePlumberIds]);
  const offlineCount = Math.max(0, approvedPlumbers.length - onlineCount);

  const waitingForAssignment =
    metrics.newRequestsCount + metrics.awaitingQualificationCount;
  const heroCount =
    waitingForAssignment > 0 ? waitingForAssignment : metrics.activeJobsCount;
  const heroLabel =
    waitingForAssignment > 0
      ? waitingForAssignment === 1
        ? "request waiting for assignment"
        : "requests waiting for assignment"
      : metrics.activeJobsCount === 1
      ? "active job in Kano"
      : "active jobs in Kano";

  const quietStats = [
    {
      label: "Active jobs",
      value: String(metrics.activeJobsCount),
      sub: `${metrics.completedJobsCount} done`,
      href: "/admin/requests",
    },
    {
      label: "Revenue",
      value: formatNGN(metrics.revenueCollected),
      sub: `Fee ${formatNGN(metrics.companyCommission)}`,
      href: "/admin/financials",
    },
    {
      label: "Outstanding",
      value: formatNGN(metrics.outstandingPayments),
      sub: `${unverifiedPaymentsCount} to verify`,
      href: "/admin/financials",
    },
    {
      label: "Complaints",
      value: String(metrics.openComplaintsCount),
      sub: `${metrics.unreadEnquiries} unread`,
      href: "/admin/complaints",
    },
  ];

  const totalCategoryCount = categoryBreakdown.reduce((acc, item) => acc + item.count, 0);
  const attentionCount =
    pendingPlumbers.length +
    pendingQuotations.length +
    (unverifiedPaymentsCount > 0 ? 1 : 0) +
    (metrics.unreadEnquiries > 0 ? 1 : 0) +
    (metrics.openComplaintsCount > 0 ? 1 : 0);

  return (
    <div className="space-y-8">
      {/* Single Navy Hero Block: the one number that needs attention */}
      <section className="-mx-4 -mt-4 rounded-b-[28px] bg-[#0B1F3A] px-5 pb-6 pt-5 text-white sm:mx-0 sm:mt-0 sm:rounded-[24px] sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-white/75">
            <span
              className={`inline-flex h-2 w-2 rounded-full ${
                waitingForAssignment > 0
                  ? "bg-[#F5B301] animate-pulse"
                  : "bg-emerald-400"
              }`}
            />
            <span>
              {onlineCount} online · {offlineCount} offline · {metrics.totalRequests} total jobs
            </span>
          </div>
          <Link
            href="/admin/plumbers"
            className="text-xs font-medium text-white/75 underline-offset-4 hover:text-white hover:underline"
          >
            Review plumbers
          </Link>
        </div>

        <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-heading text-5xl font-bold leading-none tracking-[-0.03em] tabular-nums text-white sm:text-6xl">
              {heroCount}
            </p>
            <p className="mt-2 text-base text-white/85">{heroLabel}</p>
          </div>
          <Link
            href="/admin/requests"
            className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] active:scale-[0.98] transition-transform duration-150"
          >
            Manage requests
            <ArrowRight className="h-4 w-4 shrink-0" />
          </Link>
        </div>
      </section>

      {/* Quiet flat stats strip (no equal boxed card grid) */}
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 border-b border-[#E7DFD0] pb-6 sm:grid-cols-4">
        {quietStats.map((stat) => (
          <Link key={stat.label} href={stat.href} className="group min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6557]">
              {stat.label}
            </p>
            <p className="mt-1 truncate font-heading text-2xl font-bold tracking-[-0.02em] tabular-nums text-[#0B1F3A] group-hover:text-[#14213D]">
              {stat.value}
            </p>
            <p className="mt-0.5 truncate text-xs text-[#6B6557]">{stat.sub}</p>
          </Link>
        ))}
      </div>

      {/* Main two-column flat layout */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Latest requests + Service mix */}
        <div className="space-y-8 lg:col-span-7">
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-heading text-lg font-bold tracking-[-0.02em] text-[#0B1F3A]">
                Latest requests
              </h2>
              <Link
                href="/admin/requests"
                className="min-h-[44px] inline-flex items-center text-sm font-medium text-[#6B6557] hover:text-[#0B1F3A]"
              >
                View all
              </Link>
            </div>

            {latestRequests.length === 0 ? (
              <p className="border-t border-[#E7DFD0] py-8 text-sm text-[#6B6557]">
                No service requests yet.
              </p>
            ) : (
              <div className="divide-y divide-[#E7DFD0] border-t border-[#E7DFD0]">
                {latestRequests.map((req) => {
                  const badge = getStatusMeta(req.status);
                  return (
                    <Link
                      key={req.id}
                      href="/admin/requests"
                      className="flex min-h-[68px] items-center justify-between gap-3 py-3.5 transition-colors hover:bg-[#0B1F3A]/[0.02]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#14213D]">
                          {req.problem_category || req.property_type}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[#6B6557]">
                          {req.customer_name || req.property_type} · {req.address_in_kano}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#6B6557]">
                          {req.ticket_number} · {formatDateTime(req.created_at)}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-[#0B1F3A]">
                        {badge.label}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          <section>
            <h2 className="font-heading text-lg font-bold tracking-[-0.02em] text-[#0B1F3A]">
              Requests by type
            </h2>
            {totalCategoryCount === 0 ? (
              <p className="mt-3 border-t border-[#E7DFD0] py-6 text-sm text-[#6B6557]">
                No data yet.
              </p>
            ) : (
              <div className="mt-3 space-y-3 border-t border-[#E7DFD0] pt-4">
                {categoryBreakdown.map((item) => {
                  const pct = Math.round((item.count / totalCategoryCount) * 100);
                  return (
                    <div key={item.name} className="space-y-1.5">
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-[#14213D]">{item.name}</span>
                        <span className="font-semibold tabular-nums text-[#0B1F3A]">
                          {item.count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E7DFD0]">
                        <div
                          className="h-full rounded-full bg-[#0B1F3A]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right: Needs attention + Plumbers */}
        <div className="space-y-8 lg:col-span-5">
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-heading text-lg font-bold tracking-[-0.02em] text-[#0B1F3A]">
                Needs attention
              </h2>
              <Link
                href="/admin/notifications"
                className="min-h-[44px] inline-flex items-center text-sm font-medium text-[#6B6557] hover:text-[#0B1F3A]"
              >
                Queue
              </Link>
            </div>

            {attentionCount === 0 ? (
              <div className="flex items-center gap-2.5 border-t border-[#E7DFD0] py-6 text-sm text-[#6B6557]">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                <span>All clear. No urgent items waiting.</span>
              </div>
            ) : (
              <div className="divide-y divide-[#E7DFD0] border-t border-[#E7DFD0]">
                {pendingPlumbers.map((plumber) => {
                  const badge = getStatusMeta(plumber.verification_status);
                  return (
                    <Link
                      key={plumber.id}
                      href="/admin/plumbers"
                      className="flex min-h-[56px] items-center justify-between gap-3 py-3 transition-colors hover:bg-[#0B1F3A]/[0.02]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#14213D]">
                          Plumber review · {plumber.full_name}
                        </p>
                        <p className="truncate text-xs text-[#6B6557]">
                          {plumber.application_ref || plumber.phone}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-[#6B6557]">
                        {badge.label}
                      </span>
                    </Link>
                  );
                })}

                {pendingQuotations.map((quote) => (
                  <Link
                    key={quote.id}
                    href="/admin/requests"
                    className="flex min-h-[56px] items-center justify-between gap-3 py-3 transition-colors hover:bg-[#0B1F3A]/[0.02]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#14213D]">
                        Quote · {quote.ticket_number}
                      </p>
                      <p className="truncate text-xs text-[#6B6557]">
                        {quote.plumber_name}
                      </p>
                    </div>
                    <span className="shrink-0 font-heading text-sm font-bold tabular-nums text-[#0B1F3A]">
                      {formatNGN(quote.total_amount)}
                    </span>
                  </Link>
                ))}

                {unverifiedPaymentsCount > 0 && (
                  <Link
                    href="/admin/financials"
                    className="flex min-h-[56px] items-center justify-between gap-3 py-3 transition-colors hover:bg-[#0B1F3A]/[0.02]"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[#14213D]">
                        Payments to verify
                      </p>
                      <p className="text-xs text-[#6B6557]">Awaiting confirmation</p>
                    </div>
                    <span className="shrink-0 font-heading text-sm font-bold tabular-nums text-[#0B1F3A]">
                      {unverifiedPaymentsCount}
                    </span>
                  </Link>
                )}

                {metrics.unreadEnquiries > 0 && (
                  <Link
                    href="/admin/enquiries"
                    className="flex min-h-[56px] items-center justify-between gap-3 py-3 transition-colors hover:bg-[#0B1F3A]/[0.02]"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[#14213D]">
                        Unread enquiries
                      </p>
                      <p className="text-xs text-[#6B6557]">Direct messages</p>
                    </div>
                    <span className="shrink-0 font-heading text-sm font-bold tabular-nums text-[#0B1F3A]">
                      {metrics.unreadEnquiries}
                    </span>
                  </Link>
                )}

                {metrics.openComplaintsCount > 0 && (
                  <Link
                    href="/admin/complaints"
                    className="flex min-h-[56px] items-center justify-between gap-3 py-3 transition-colors hover:bg-[#0B1F3A]/[0.02]"
                  >
                    <div>
                      <p className="text-sm font-semibold text-red-800">
                        Open complaints
                      </p>
                      <p className="text-xs text-[#6B6557]">Need response</p>
                    </div>
                    <span className="shrink-0 font-heading text-sm font-bold tabular-nums text-red-700">
                      {metrics.openComplaintsCount}
                    </span>
                  </Link>
                )}
              </div>
            )}
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="font-heading text-lg font-bold tracking-[-0.02em] text-[#0B1F3A]">
                Plumbers
              </h2>
              <span className="text-xs text-[#6B6557]">
                {onlineCount} online · {offlineCount} offline
              </span>
            </div>

            {sortedPlumbers.length === 0 ? (
              <p className="border-t border-[#E7DFD0] py-6 text-sm text-[#6B6557]">
                No approved plumbers yet.
              </p>
            ) : (
              <div className="max-h-80 divide-y divide-[#E7DFD0] overflow-y-auto border-t border-[#E7DFD0]">
                {sortedPlumbers.map((plumber) => {
                  const isOnline = onlinePlumberIds.includes(plumber.id);
                  const isAvail = availabilityMap[plumber.id] ?? plumber.is_available;
                  const statusLabel = !isOnline
                    ? "Offline"
                    : isAvail
                    ? "Online"
                    : "Busy";
                  const dotClass = !isOnline
                    ? "bg-[#6B6557]/35"
                    : isAvail
                    ? "bg-emerald-500"
                    : "bg-[#F5B301]";

                  return (
                    <div
                      key={plumber.id}
                      className="flex min-h-[56px] items-center justify-between gap-3 py-3"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#14213D]">
                            {plumber.full_name}
                          </p>
                          <p className="truncate text-xs text-[#6B6557]">
                            {plumber.skills?.[0] || plumber.residential_location} · {statusLabel}
                          </p>
                        </div>
                      </div>
                      <Link
                        href="/admin/requests"
                        className="shrink-0 text-xs font-semibold text-[#0B1F3A] underline-offset-4 hover:underline"
                      >
                        Assign
                      </Link>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Recent guides flat list */}
      <section className="border-t border-[#E7DFD0] pt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-lg font-bold tracking-[-0.02em] text-[#0B1F3A]">
            Recent guides
          </h2>
          <Link
            href="/admin/guides"
            className="text-sm font-medium text-[#6B6557] hover:text-[#0B1F3A]"
          >
            Manage blog
          </Link>
        </div>

        {recentGuides.length === 0 ? (
          <p className="py-4 text-sm text-[#6B6557]">No blog posts yet.</p>
        ) : (
          <div className="divide-y divide-[#E7DFD0] border-t border-[#E7DFD0]">
            {recentGuides.map((post) => {
              const eng = blogEngagementMap[post.id] || {
                views: 0,
                likes: 0,
                comments: [],
              };
              const isPublished =
                post.status === "published" ||
                post.en_status === "published" ||
                post.ha_status === "published";
              const enUrl = post.en_slug ? `/en/blog/${post.en_slug}` : null;
              const haUrl = post.ha_slug ? `/ha/blog/${post.ha_slug}` : null;

              return (
                <div
                  key={post.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#14213D]">
                      {post.en_title || post.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[#6B6557]">
                      {post.category || "Guide"} · {isPublished ? "Published" : "Draft"}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-[#6B6557] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Eye className="h-3.5 w-3.5" />
                      {eng.views}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Heart className="h-3.5 w-3.5" />
                      {eng.likes}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle className="h-3.5 w-3.5" />
                      {eng.comments.length}
                    </span>
                    {enUrl && (
                      <Link
                        href={enUrl}
                        target="_blank"
                        className="font-semibold text-[#0B1F3A] hover:underline"
                      >
                        EN
                      </Link>
                    )}
                    {haUrl && (
                      <Link
                        href={haUrl}
                        target="_blank"
                        className="font-semibold text-[#0B1F3A] hover:underline"
                      >
                        HA
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
