"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, Phone } from "lucide-react";

// The home and contact pages already have their own "request a plumber" call to
// action, so the footer's plain Navigation link would be a second, duplicate one there.
const PAGES_WITH_OWN_REQUEST_CTA = new Set(["/", "/contact"]);

export function FooterRequestNavItem() {
  const pathname = usePathname();
  if (PAGES_WITH_OWN_REQUEST_CTA.has(pathname)) return null;
  return (
    <li>
      <Link href="/request" className="text-[#C9D3E0] hover:text-[#F5B301] transition-colors">
        Request a Plumber
      </Link>
    </li>
  );
}

export default function FooterCta({ phone }: { phone?: string | null }) {
  return (
    <div className="mb-14 flex flex-col gap-5 rounded-2xl border border-white/10 bg-gradient-to-r from-[#0B1F3A] to-[#102c52] p-6 sm:p-8 lg:flex-row lg:items-center lg:justify-between">
      <div className="max-w-xl">
        <h2 className="font-heading text-xl font-bold text-white sm:text-2xl">
          Have a leak, blockage or installation job?
        </h2>
        <p className="mt-1.5 text-sm text-[#C9D3E0]">
          Tell us what is wrong. You get an itemised quotation and approve it before any work starts.
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Link
          href="/request"
          className="inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#F5B301] px-6 text-base font-semibold text-[#0B1F3A] transition-colors hover:bg-[#E0A200]"
        >
          Request a Plumber
          <ArrowRight className="h-4 w-4" />
        </Link>
        {phone && (
          <a
            href={`tel:${phone.replace(/[^\d+]/g, "")}`}
            className="inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-white/30 px-6 text-base font-semibold text-white transition-colors hover:border-[#F5B301] hover:text-[#F5B301]"
          >
            <Phone className="h-4 w-4" />
            Call {phone}
          </a>
        )}
      </div>
    </div>
  );
}
