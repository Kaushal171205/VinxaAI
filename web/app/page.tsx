import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-8 bg-slate-900 text-white">
      <div className="max-w-xl text-center space-y-6">
        <div className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
          Phase 0: Scaffold & De-risking Spikes
        </div>
        <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">
          Wrap<span className="text-indigo-400">Up</span>
        </h1>
        <p className="text-slate-300 text-lg">
          Zero-install browser meeting intelligence. Captures mic + tab audio as separate channels, live streams transcripts, and generates meeting summaries on demand.
        </p>

        <div className="pt-4 flex flex-col sm:flex-row justify-center gap-4">
          <Link
            href="/record-test"
            className="px-6 py-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium transition shadow-lg shadow-indigo-500/25 text-center"
          >
            Phase 1: Dual Audio Capture Engine (/record-test) →
          </Link>
          <Link
            href="/spike"
            className="px-6 py-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium transition text-center"
          >
            Phase 0: De-risking Spikes (/spike)
          </Link>
        </div>
      </div>
    </main>
  );
}
