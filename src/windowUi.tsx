import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export function workspaceShortcut(event: KeyboardEvent) {
  if (!event.ctrlKey && !event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === "k") return "commands";
  if (key === "p") return "search";
  if (event.shiftKey && key === "n") return "new-note";
}

export function useAppTheme() {
  const key = "ydt-theme";
  const [theme, update] = useState(() => localStorage.getItem(key) || "light");
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme:dark)");
    const apply = () => {
      document.documentElement.dataset.theme = theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    const receive = (e: StorageEvent) => { if (e.key === key) update(e.newValue || "light"); };
    apply();
    media.addEventListener("change", apply);
    window.addEventListener("storage", receive);
    return () => {
      media.removeEventListener("change", apply);
      window.removeEventListener("storage", receive);
    };
  }, [theme]);
  return [theme, (value: string) => { localStorage.setItem(key, value); update(value); }] as const;
}

export function useNotice() {
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const notify = useCallback((text: string) => {
    clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(""), 5200);
  }, []);
  const notice = message && <div className="toast" role="status">
    {message}<button aria-label="关闭提示" onClick={() => setMessage("")}><X size={15} /></button>
  </div>;
  return { notify, notice };
}
