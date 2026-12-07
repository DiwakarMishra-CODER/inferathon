"use client";

import { useState } from "react";
import s from "./features.module.css";

/**
 * The example supplier bill (handwritten, Kalam). A scan line sweeps it once when the section comes into view, again
 * on hover or focus, and on click; then the amount line is marked. Illustration only: no photo is read.
 */
export function ScanBill() {
  const [runs, setRuns] = useState(0);
  return (
    <button
      type="button"
      className={s.bill}
      data-rescan={runs > 0 ? "" : undefined}
      onClick={() => setRuns((n) => n + 1)}
      aria-label="Example supplier bill: Maida 50 kg, Sugar 30 kg, Amount ₹25,000. Total found: ₹25,000. Press to scan again."
    >
      <span className={s.paper} aria-hidden="true">
        <span className={s.billHead}>Supplier Bill</span>
        <span className={s.billLine}>Maida - 50 kg</span>
        <span className={s.billLine}>Sugar - 30 kg</span>
        <span className={`${s.billLine} ${s.billTotal}`}>
          <span className={s.billMark}>Amount - ₹25,000</span>
        </span>
      </span>
      <span className={`${s.corner} ${s.cTL}`} aria-hidden="true" />
      <span className={`${s.corner} ${s.cTR}`} aria-hidden="true" />
      <span className={`${s.corner} ${s.cBL}`} aria-hidden="true" />
      <span className={`${s.corner} ${s.cBR}`} aria-hidden="true" />
      <span key={runs} className={s.scan} aria-hidden="true">
        <span className={s.scanLine} />
      </span>
    </button>
  );
}
