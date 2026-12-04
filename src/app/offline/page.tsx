export const metadata = {
  title: "Offline",
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#07152B] px-6 text-center text-white">
      <div className="text-5xl" aria-hidden>📡</div>
      <h1 className="text-2xl font-bold">You&apos;re offline</h1>
      <p className="max-w-xs text-sm text-[#C9D3E0]">
        FlowGuard needs a connection to load your jobs and messages. Check your
        network and try again.
      </p>
      <a
        href="/app"
        className="rounded-full bg-[#F5B301] px-6 py-3 text-sm font-semibold text-[#0B1F3A]"
      >
        Try again
      </a>
    </main>
  );
}
