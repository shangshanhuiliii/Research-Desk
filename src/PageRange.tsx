import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import "./pagination.css";

export const PAGE_SIZE = 48;

// One in-memory store per mounted library. Remember only presentation state,
// never an API preview, payment consent, modal or running job.
const Views = createContext<Map<string, unknown> | null>(null);

export function ViewMemory({ children }: { children: ReactNode }) {
  const [values] = useState(() => new Map<string, unknown>());
  return <Views.Provider value={values}>{children}</Views.Provider>;
}

export function useViewState<T>(key: string, initial: T, resetOnMount = false) {
  const values = useContext(Views);
  const [value, set] = useState<T>(() =>
    key && !resetOnMount && values?.has(key) ? values.get(key) as T : initial
  );
  useLayoutEffect(() => {
    if (key) values?.set(key, value);
  }, [key, values, value]);
  return [value, set] as const;
}

export function usePageRange<T>(rows: readonly T[], scope = "", key = "", resetOnMount = false) {
  const [saved, save] = useViewState(key, { scope, page: 0 }, resetOnMount);
  const last = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1);
  const page = saved.scope === scope ? Math.min(last, saved.page) : 0;
  const start = page * PAGE_SIZE;
  const change = (index: number) => save({ scope, page: index });
  return { items: rows.slice(start, start + PAGE_SIZE), start, page, change };
}

export function Pager({ label, count, page, change }: {
  label: string;
  count: number;
  page: number;
  change: (page: number) => void;
}) {
  const pages = Math.ceil(count / PAGE_SIZE);
  if (pages <= 1) return null;
  return (
    <nav className="rd-pagination" aria-label={label}>
      <span aria-live="polite">{page * PAGE_SIZE + 1}–{Math.min(count, (page + 1) * PAGE_SIZE)} / {count}</span>
      <button type="button" aria-label="上一页" disabled={!page} onClick={() => change(page - 1)}>
        <ChevronLeft size={15} />
      </button>
      <select aria-label="页码" value={page} onChange={e => change(Number(e.target.value))}>
        {Array.from({ length: pages }, (_, i) =>
          <option key={i} value={i}>{i + 1} / {pages}</option>
        )}
      </select>
      <button type="button" aria-label="下一页" disabled={page + 1 >= pages} onClick={() => change(page + 1)}>
        <ChevronRight size={15} />
      </button>
    </nav>
  );
}
