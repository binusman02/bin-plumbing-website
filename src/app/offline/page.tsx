import { Phone, RefreshCw, WifiOff } from "lucide-react";

const FLOWGUARD_DISPATCH_PHONE = "0806 329 8575";
const FLOWGUARD_DISPATCH_TEL = "tel:+2348063298575";

export const metadata = {
  title: "Offline",
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  const telHref = FLOWGUARD_DISPATCH_TEL;

  return (
    <main className="flex min-h-dvh flex-col justify-between bg-[#FBF7F0] text-[#14213D]">
      <section className="rounded-b-[28px] bg-[#0B1F3A] px-6 pb-8 pt-[calc(3rem+env(safe-area-inset-top))] text-white">
        <div className="mx-auto max-w-md space-y-4">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-[#F5B301]">
            <WifiOff className="h-5 w-5" />
          </span>
          <h1 className="font-heading text-3xl font-bold tracking-tight text-white">
            You&apos;re offline, your job is not.
          </h1>
          <p className="text-sm leading-relaxed text-[#C9D3E0]">
            Your active plumbing request stays live with our Kano dispatch desk. Reconnect to see the latest update, or call us directly.
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-md flex-1 px-6 py-6">
        <div className="divide-y divide-[#E7DFD0] border-y border-[#E7DFD0] text-sm">
          <div className="flex items-center justify-between gap-4 py-3.5">
            <span className="text-[#6B6557]">Status</span>
            <span className="font-semibold text-[#14213D]">Waiting for connection</span>
          </div>
          <div className="flex items-center justify-between gap-4 py-3.5">
            <span className="text-[#6B6557]">Dispatch line</span>
            <span className="font-semibold tabular-nums text-[#14213D]">
              {FLOWGUARD_DISPATCH_PHONE}
            </span>
          </div>
        </div>
      </section>

      <footer className="mx-auto w-full max-w-md space-y-3 px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <a
          href={telHref}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] transition duration-150 active:opacity-90"
        >
          <Phone className="h-4 w-4" />
          Call FlowGuard
        </a>
        <a
          href="/app"
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] border border-[#E7DFD0] bg-white px-5 text-sm font-semibold text-[#14213D] transition duration-150 active:opacity-80"
        >
          <RefreshCw className="h-4 w-4" />
          Try again
        </a>
      </footer>
    </main>
  );
}
