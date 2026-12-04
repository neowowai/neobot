import { Check, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export interface Choice {
  label: string;
  selected: boolean;
  pick(): void;
}

/**
 * A menu row that shows the current choice and opens the choices beside it, on hover or
 * click. `up` opens them upwards, for rows near the bottom of the window.
 */
export function ChoiceRow(props: {
  label: string;
  icon?: ReactNode;
  choices: Choice[];
  open: boolean;
  onOpen(open: boolean): void;
  /** After a choice is made, usually to close the menu. */
  onPicked(): void;
  up?: boolean;
}) {
  const { label, icon, choices, open, onOpen, onPicked, up = false } = props;
  return (
    <div className="view-row" onMouseEnter={() => onOpen(true)}>
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      >
        {icon}
        <span className="menu-item-label">{label}</span>
        <span className="view-value">{choices.find((c) => c.selected)?.label}</span>
        <ChevronRight size={14} className="view-chevron" />
      </button>
      {open && (
        <div className={`popover view-submenu ${up ? "up" : ""}`} role="menu" aria-label={label}>
          {choices.map((choice) => (
            <button
              key={choice.label}
              type="button"
              role="menuitemradio"
              aria-checked={choice.selected}
              className="menu-item"
              onClick={() => {
                choice.pick();
                onPicked();
              }}
            >
              <span className="menu-item-label">{choice.label}</span>
              <span className="menu-check">{choice.selected && <Check size={15} />}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
