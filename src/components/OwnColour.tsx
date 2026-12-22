"use client";

import { useState } from "react";
import { hueTrack, lightTrack, ownColour, type ColourRange } from "@/lib/colours";
import controls from "./controls.module.css";
import styles from "./OwnColour.module.css";

/** A calm bottom sheet for picking your own colour. */
export function OwnColourSheet({
  onPick,
  onClose,
}: {
  onPick: (css: string) => void;
  onClose: () => void;
}) {
  const [range, setRange] = useState<ColourRange>("soft");
  const [hue, setHue] = useState(200);
  const [light, setLight] = useState(55);
  const colour = ownColour(range, hue, light);

  return (
    <div className={styles.layer}>
      <button type="button" className={styles.backdrop} aria-label="Close" onClick={onClose} />
      <section
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label="Your own colour"
      >
        <div className={styles.handle} aria-hidden />
        <div className={styles.head}>
          <h2 className={styles.title}>Your own colour</h2>
          <div className={controls.segmented} role="group" aria-label="Range of colours">
            {(
              [
                ["soft", "Soft tones"],
                ["any", "Any colour"],
              ] as const
            ).map(([r, label]) => (
              <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.preview}>
          <span
            className={styles.previewSwatch}
            style={{ background: colour }}
            data-testid="own-preview"
          />
          <span className={styles.previewNote}>
            {range === "soft"
              ? "Gentle tones that always sit well with today’s colours."
              : "The full range, from deep to bright."}
          </span>
        </div>
        <label className={styles.slider}>
          <span>Colour</span>
          <span className={styles.track} style={{ background: hueTrack(range) }} />
          <input
            type="range"
            min={0}
            max={360}
            value={hue}
            onChange={(e) => setHue(Number(e.target.value))}
          />
        </label>
        <label className={styles.slider}>
          <span>Light</span>
          <span className={styles.track} style={{ background: lightTrack(range, hue) }} />
          <input
            type="range"
            min={0}
            max={100}
            value={light}
            onChange={(e) => setLight(Number(e.target.value))}
          />
        </label>
        <button type="button" className={styles.use} onClick={() => onPick(colour)}>
          Use this colour
        </button>
      </section>
    </div>
  );
}

/**
 * The end of a free palette: your own colours (today's, then recent ones)
 * and a "+" to pick a new one.
 */
export function OwnColourSwatches({
  colours,
  selected,
  onSelect,
  onAdd,
  swatchClass,
}: {
  colours: string[];
  selected: string | null;
  onSelect: (css: string) => void;
  onAdd: () => void;
  swatchClass: string;
}) {
  return (
    <>
      {colours.length > 0 && <span className={styles.divider} aria-hidden />}
      {colours.map((css) => (
        <button
          key={css}
          type="button"
          role="radio"
          aria-checked={selected === css}
          aria-label={`Your colour ${css}`}
          className={swatchClass}
          style={{ background: css }}
          onClick={() => onSelect(css)}
        />
      ))}
      <button
        type="button"
        className={styles.add}
        aria-label="Pick your own colour"
        onClick={onAdd}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
    </>
  );
}
