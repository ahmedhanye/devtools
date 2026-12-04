import Link from "next/link";
import { DevToolsBrandMark } from "@/components/brand-mark";

/**
 * Branded 404 page providing clear navigation back to the landing page and documentation.
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70dvh] max-w-2xl flex-col items-start justify-center gap-6 px-6 py-16">
      <DevToolsBrandMark size={28} />
      <div className="space-y-2">
        <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
          404 · Page not found
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          We couldn&apos;t find that page.
        </h1>
        <p className="text-base text-muted-foreground">
          The page you requested may have moved or does not exist. Head back to
          the overview or browse the documentation.
        </p>
      </div>
      <nav aria-label="Recovery links" className="flex flex-wrap gap-3">
        <Link
          href="/"
          className="inline-flex items-center rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
        >
          Back to Home
        </Link>
        <Link
          href="/docs"
          className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          Browse Documentation
        </Link>
      </nav>
    </main>
  );
}
