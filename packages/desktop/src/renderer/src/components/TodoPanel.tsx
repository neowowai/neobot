import type { TodoItem } from "@neobot/protocol";
import { ChevronDown, Circle, CircleCheck, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";

/** The agent's checklist for the current task, kept above the message box. */
export function TodoPanel({ todos, busy }: { todos: TodoItem[]; busy: boolean }) {
  const { t } = useI18n();
  const done = todos.filter((x) => x.status === "completed").length;
  const finished = done === todos.length;
  const [open, setOpen] = useState(!finished);
  useEffect(() => {
    if (finished) setOpen(false);
  }, [finished]);
  const current = todos.find((x) => x.status === "in_progress");
  return (
    <div className={`todo-panel ${open ? "open" : ""}`}>
      <button type="button" className="todo-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="todo-title">{t("todo.title")}</span>
        <span className="todo-progress">{t("todo.progress", { done, total: todos.length })}</span>
        {!open && current && <span className="todo-current">{current.content}</span>}
        <span className="spacer" />
        <ChevronDown size={14} className="todo-caret" />
      </button>
      {open && (
        <ul className="todo-list">
          {todos.map((todo, i) => (
            <li key={`${i}-${todo.content}`} className={`todo ${todo.status}`}>
              {todo.status === "completed" ? (
                <CircleCheck size={15} />
              ) : todo.status === "in_progress" && busy ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <Circle size={15} />
              )}
              <span>{todo.content}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
