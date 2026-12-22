"use client";

import { useEffect, useMemo, useState } from "react";
import { formatDay, generateMandala, mandalaNumber, todayISO } from "@/lib/mandala";
import { Journey } from "@/components/Journey";
import { ThemeToggle } from "@/components/ThemeToggle";
import styles from "./daily.module.css";

/** "No. 1 · Thu, 19 Nov", or just the date before launch. */
export function dayLabel(date: string): string {
  const n = mandalaNumber(date);
  return n ? `No. ${n} · ${formatDay(date)}` : formatDay(date);
}

/**
 * The user's only view: today's mandala, drawn (optionally) and then
 * coloured. There is no way to browse other days here; history lives on the
 * admin page.
 */
export default function DailyClient() {
  const [today, setToday] = useState<string | null>(null);

  // "Today" is the viewer's local date, so it can only be known on the client.
  // Re-check when the tab comes back, and every minute, so midnight brings
  // the new mandala even if the page stays open.
  useEffect(() => {
    const sync = () => setToday((prev) => (prev === todayISO() ? prev : todayISO()));
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    const minute = setInterval(sync, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      clearInterval(minute);
    };
  }, []);

  const mandala = useMemo(() => (today ? generateMandala(today) : null), [today]);

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Mandala</h1>
          {today && (
            <p className={styles.date} data-testid="today">
              {dayLabel(today)}
            </p>
          )}
        </div>
        <ThemeToggle />
      </header>
      {mandala ? (
        <Journey key={mandala.date} mandala={mandala} />
      ) : (
        <div className={styles.placeholder} aria-hidden />
      )}
    </main>
  );
}
