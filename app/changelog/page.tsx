import { changelog } from "@/lib/changelog";

export const metadata = {
  title: "Changelog — Lane",
  description: "What's new in Lane, shipped weekly.",
};

export default function ChangelogPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <header className="mb-12">
        <h1 className="text-3xl font-semibold tracking-tight">Changelog</h1>
        <p className="mt-2 text-muted-foreground">
          What we shipped this week. Updated every Friday.
        </p>
      </header>

      <div className="space-y-12">
        {changelog.map((entry) => (
          <section key={entry.week}>
            <h2 className="text-sm font-medium uppercase tracking-wide text-muted-foreground">
              {entry.week}
            </h2>
            <ul className="mt-3 space-y-2">
              {entry.items.map((item, i) => (
                <li key={i} className="flex gap-3">
                  <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-foreground/40" />
                  <span className="leading-relaxed">{item}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
