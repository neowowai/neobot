import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const MARGIN = 8;

/**
 * A menu at a point in the window, kept inside it. Closes on a click outside, Escape, or a
 * window resize. Rendered into the body so a scrolling sidebar cannot clip it. With
 * `above`, the point is where the menu's bottom edge goes, for menus that open upwards.
 */
export function Popover({
  at,
  above = false,
  onClose,
  label,
  className = "",
  children,
}: {
  at: { x: number; y: number };
  above?: boolean;
  onClose(): void;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(at);

  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const top = above ? at.y - box.height : at.y;
    setPosition({
      x: Math.max(MARGIN, Math.min(at.x, window.innerWidth - box.width - MARGIN)),
      y: Math.max(MARGIN, Math.min(top, window.innerHeight - box.height - MARGIN)),
    });
  }, [at, above]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return createPortal(
    <div ref={ref} className={`popover ${className}`} role="menu" aria-label={label} style={{ left: position.x, top: position.y }}>
      {children}
    </div>,
    document.body,
  );
}
