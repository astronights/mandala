"use client";

import { useEffect, useRef, useState } from "react";
import { formatDay, type Mandala } from "@/lib/mandala";
import { shareDay, type ShareResult } from "@/lib/share";
import styles from "./FinishPanel.module.css";

const NOTE_MS = 2400;

/** Share today's finished mandala: a card, a short line and the link. */
export function ShareButton({ mandala }: { mandala: Mandala }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const say = (result: ShareResult) => {
    const text =
      result === "copied"
        ? "Copied, ready to paste"
        : result === "failed"
          ? "Couldn’t share from this browser"
          : "";
    setNote(text);
    if (timer.current) clearTimeout(timer.current);
    if (text) timer.current = setTimeout(() => setNote(""), NOTE_MS);
  };

  const share = async () => {
    if (busy) return;
    setBusy(true);
    try {
      say(await shareDay(mandala, `${window.location.origin}/`, formatDay(mandala.date)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={styles.action} onClick={share} disabled={busy}>
        Share
      </button>
      <p className={styles.shareNote} aria-live="polite" data-testid="share-note">
        {note}
      </p>
    </>
  );
}
