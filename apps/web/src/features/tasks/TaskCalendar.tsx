import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { TaskView } from "@mfcrm/contracts";
import { Button, ErrorNotice, Panel, Select, Spinner } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import TaskDetailModal from "./TaskDetailModal";
import TaskFormModal from "./TaskFormModal";
import { TypeIcon, type CalendarTask } from "./shared";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
const dayLabel = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

const keyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const sameDay = (a: Date, b: Date) => keyOf(a) === keyOf(b);

function chipClass(t: CalendarTask) {
  if (t.status === "COMPLETED") return "bg-surface text-ink-muted line-through";
  if (t.overdue || t.priority === "URGENT") return "bg-red-50 text-danger";
  if (t.priority === "HIGH") return "bg-[#fdf1e1] text-[#8a5a0b]";
  return "bg-brand-tint text-navy";
}

export default function TaskCalendar() {
  const trpc = useTRPC();
  const can = useCan();
  const today = new Date();
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [view, setView] = useState<TaskView>("mine");
  const [selected, setSelected] = useState<Date>(today);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [addingOn, setAddingOn] = useState<Date | null>(null);

  // Six-week grid starting on the Monday on or before the 1st.
  const { days, from, to } = useMemo(() => {
    const first = new Date(month);
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
    const list = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    return { days: list, from: list[0]!, to: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 42) };
  }, [month]);

  const tasks = useQuery(trpc.tasks.calendar.queryOptions({ from, to, view }));
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarTask[]>();
    for (const t of tasks.data ?? []) {
      if (!t.dueAt) continue;
      const k = keyOf(new Date(t.dueAt));
      map.set(k, [...(map.get(k) ?? []), t]);
    }
    return map;
  }, [tasks.data]);
  const selectedTasks = byDay.get(keyOf(selected)) ?? [];

  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  return (
    <>
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <div className="flex items-center gap-2">
            <button onClick={() => shift(-1)} className="grid size-9 place-items-center rounded-lg border border-line hover:bg-surface" aria-label="Previous month">
              <ChevronLeft className="size-4" />
            </button>
            <button onClick={() => shift(1)} className="grid size-9 place-items-center rounded-lg border border-line hover:bg-surface" aria-label="Next month">
              <ChevronRight className="size-4" />
            </button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                setSelected(today);
              }}
            >
              Today
            </Button>
            <h2 className="ml-2 text-lg font-semibold text-ink">{monthLabel.format(month)}</h2>
          </div>
          <Select aria-label="Whose tasks" value={view} onChange={(e) => setView(e.target.value as TaskView)} className="w-auto">
            <option value="mine">My tasks</option>
            <option value="created">Created by me</option>
            <option value="team">Team</option>
          </Select>
        </div>

        {tasks.isError && <ErrorNotice error={tasks.error} className="m-4" />}
        <div className="grid grid-cols-7 border-b border-line bg-[#f6f8fb] text-center text-xs font-medium text-ink-muted">
          {WEEKDAYS.map((d) => (
            <div key={d} className="py-2">
              {d}
            </div>
          ))}
        </div>
        <div className="relative grid grid-cols-7">
          {tasks.isPending && <div className="absolute inset-0 z-10 grid place-items-center bg-white/60"><Spinner label="" /></div>}
          {days.map((d, i) => {
            const items = byDay.get(keyOf(d)) ?? [];
            const inMonth = d.getMonth() === month.getMonth();
            const isToday = sameDay(d, today);
            const isSelected = sameDay(d, selected);
            return (
              <button
                key={i}
                onClick={() => setSelected(d)}
                className={cn(
                  "min-h-14 border-b border-r border-line p-1.5 text-left align-top transition-colors sm:min-h-28",
                  i % 7 === 6 && "border-r-0",
                  !inMonth && "bg-surface/50",
                  isSelected ? "bg-brand-tint/40" : "hover:bg-surface/60",
                )}
              >
                <span
                  className={cn(
                    "inline-grid size-6 place-items-center rounded-full text-xs",
                    isToday ? "bg-navy font-semibold text-white" : inMonth ? "text-ink" : "text-ink-muted/60",
                  )}
                >
                  {d.getDate()}
                </span>
                {/* Chips on larger screens, dots on phones. */}
                <div className="mt-1 hidden space-y-1 sm:block">
                  {items.slice(0, 3).map((t) => (
                    <span key={t.id} className={cn("block truncate rounded px-1.5 py-0.5 text-[11px] font-medium", chipClass(t))}>
                      {t.dueAt && `${time.format(new Date(t.dueAt))} `}
                      {t.title}
                    </span>
                  ))}
                  {items.length > 3 && <span className="block px-1.5 text-[11px] text-ink-muted">+{items.length - 3} more</span>}
                </div>
                {items.length > 0 && (
                  <div className="mt-1 flex gap-0.5 sm:hidden">
                    {items.slice(0, 4).map((t) => (
                      <span key={t.id} className={cn("size-1.5 rounded-full", t.overdue ? "bg-danger" : t.status === "COMPLETED" ? "bg-line" : "bg-navy")} />
                    ))}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel className="mt-6">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold text-ink">{dayLabel.format(selected)}</h2>
          {can("tasks.manage") && (
            <Button size="sm" variant="secondary" onClick={() => setAddingOn(selected)}>
              <Plus className="size-3.5" aria-hidden /> Add task on this day
            </Button>
          )}
        </div>
        {selectedTasks.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-muted">Nothing due on this day.</p>
        ) : (
          <ul className="divide-y divide-line">
            {selectedTasks.map((t) => (
              <li key={t.id}>
                <button onClick={() => setOpenTask(t.id)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface/60">
                  <TypeIcon type={t.type} />
                  <span className={cn("min-w-0 flex-1 truncate text-sm font-medium text-ink", t.status === "COMPLETED" && "text-ink-muted line-through")}>{t.title}</span>
                  <span className={cn("text-sm", t.overdue ? "font-medium text-danger" : "text-ink-muted")}>{t.dueAt ? time.format(new Date(t.dueAt)) : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {openTask && <TaskDetailModal taskId={openTask} onClose={() => setOpenTask(null)} />}
      {addingOn && (
        <TaskFormModal
          defaults={{ dueAt: new Date(addingOn.getFullYear(), addingOn.getMonth(), addingOn.getDate(), 9, 0) }}
          onClose={() => setAddingOn(null)}
        />
      )}
    </>
  );
}
