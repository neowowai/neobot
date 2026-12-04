import { Check } from "lucide-react";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";

export interface MenuOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  /** Rendered as a section heading above this option. */
  section?: string;
}

interface MenuProps<T extends string> {
  /** The button that opens the menu. */
  trigger: (props: { open: boolean; toggle(): void }) => ReactNode;
  options: MenuOption<T>[];
  selected: T | null;
  onSelect(value: T): void;
  /** Extra rows under the options, such as a link to settings. */
  footer?: (close: () => void) => ReactNode;
  /** Shown instead of the options while they load. */
  placeholder?: string;
  align?: "start" | "end";
  /** Composer menus open upwards; menus near the top of the window open downwards. */
  placement?: "above" | "below";
  onOpen?(): void;
  label: string;
  className?: string;
}

/** Closes what is open under `root` on a click outside it or on Escape. */
export function useDismiss(root: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [root, open, close]);
}

/** The choices of a menu, under their section headings, the selected one checked. */
export function MenuOptions<T extends string>(props: { options: MenuOption<T>[]; selected: T | null; placeholder?: string; onSelect(value: T): void }) {
  const { options, selected, placeholder, onSelect } = props;
  return (
    <>
      {options.length === 0 && placeholder && <div className="menu-placeholder">{placeholder}</div>}
      {options.map((option, i) => (
        <div key={`${option.section ?? ""}:${option.value}`}>
          {option.section && <div className={`menu-section ${i > 0 ? "divided" : ""}`}>{option.section}</div>}
          <button type="button" role="menuitemradio" aria-checked={option.value === selected} className="menu-item" onClick={() => onSelect(option.value)}>
            <span className="menu-item-text">
              <span className="menu-item-label">{option.label}</span>
              {option.description && <span className="menu-item-description">{option.description}</span>}
            </span>
            <span className="menu-check">{option.value === selected && <Check size={15} />}</span>
          </button>
        </div>
      ))}
    </>
  );
}

/** A popover list of choices, each with an optional description, anchored to its trigger. */
export function Menu<T extends string>(props: MenuProps<T>) {
  const { trigger, options, selected, onSelect, footer, placeholder, align = "start", placement = "above", onOpen, label, className = "" } = props;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(root, open, close);

  const toggle = () => {
    if (!open) onOpen?.();
    setOpen(!open);
  };

  return (
    <div className="menu-root" ref={root}>
      {trigger({ open, toggle })}
      {open && (
        <div className={`menu menu-${align} menu-${placement} ${className}`} role="menu" aria-label={label}>
          <MenuOptions
            options={options}
            selected={selected}
            placeholder={placeholder}
            onSelect={(value) => {
              onSelect(value);
              close();
            }}
          />
          {footer && <div className="menu-footer">{footer(close)}</div>}
        </div>
      )}
    </div>
  );
}
