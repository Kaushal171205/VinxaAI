import Link from 'next/link';

export default function ProjectNotFound() {
  return (
    <main className="min-h-screen bg-stage text-ink flex items-center justify-center px-4">
      <div className="max-w-md w-full rounded-card border border-line bg-surface p-6 text-center space-y-4">
        <h1 className="text-xl font-extrabold text-ink">Project not found.</h1>
        <p className="text-sm text-muted">
          This project does not exist or belongs to a different workspace.
        </p>
        <Link
          href="/projects"
          className="inline-flex items-center justify-center rounded-pill bg-accent text-accent-ink px-4 py-2 text-xs font-bold"
        >
          Back to Projects
        </Link>
      </div>
    </main>
  );
}
