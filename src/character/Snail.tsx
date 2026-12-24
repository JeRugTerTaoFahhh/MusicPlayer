import { useLook } from "../theme/look";
import { useEffect, useState, type ReactNode } from "react";

export type Mood = "playing" | "paused" | "empty" | "error";

const labels: Record<Mood, string> = { playing: "กำลังเล่น", paused: "หยุดอยู่", empty: "คิวว่าง", error: "เล่นไม่ได้" };

const eyes: Record<Mood, ReactNode> = {
  playing: <path className="ink-line" d="M84 71q4-6 8 0M95 71q4-6 8 0" />,
  paused: <path className="ink-line" d="M80 88h8M92 88h8" />,
  empty: <><circle className="ink" cx="89.5" cy="69" r="3" /><circle className="ink" cx="100.5" cy="69" r="3" /></>,
  error: <path className="ink-line" d="M85 67l6 3-6 3M102 67l-6 3 6 3" />,
};

function useWindowFocus() {
  const [focused, setFocused] = useState(document.hasFocus());
  useEffect(() => {
    // Focus inside the YouTube iframe also blurs this window, but hasFocus() stays true.
    const update = () => setFocused(document.hasFocus());
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, []);
  return focused;
}

/** A tin snail. Its key turns while music plays and falls out when a song cannot play. The user can turn it off. */
export function Snail({ mood, className }: { mood: Mood; className?: string }) {
  const focused = useWindowFocus();
  const shown = useLook((s) => s.design.character);
  if (!shown) return null;
  return (
    <svg className={`character overflow-visible ${className}`} viewBox="0 0 120 112" role="img" aria-label={`หอยทาก${labels[mood]}`} data-winding={mood === "playing" && focused}>
      <g transform={mood === "error" ? "translate(16 24) rotate(-35)" : "translate(48 32)"}>
        <path className="key key-tin" fillRule="evenodd" d="M-3-2h6v16h-6zM-10-17a9 9 0 1 0 .1 0zM-10-12a4 4 0 1 1-.1 0zM10-17a9 9 0 1 0 .1 0zM10-12a4 4 0 1 1-.1 0z" />
      </g>
      {mood === "paused" ? (
        <path className="body" d="M14 104q0-10 12-10h50V84q0-10 14-10t14 12v6q0 12-12 12z" />
      ) : (
        <>
          <path className="body" d="M10 104q0-10 12-10h50q8 0 8-12V66q0-12 13-12t13 12v20q0 18-18 18z" />
          <path className="toy-line" d="M88 56l-4-15M99 56l5-15" />
          <circle className="body" cx="84" cy="39" r="4" />
          <circle className="body" cx="104" cy="39" r="4" />
        </>
      )}
      {eyes[mood]}
      <circle className="shell-tin" cx="48" cy="70" r="30" />
      <path className="toy-line" d="M48 70c0-6 10-6 10 2s-12 13-20 6-6-24 9-25 25 9 22 24" />
      <circle className="body" cx="29" cy="52" r="2" />
      <circle className="body" cx="67" cy="88" r="2" />
    </svg>
  );
}
