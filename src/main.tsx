import { createRoot } from "react-dom/client";
import App from "./App";
import { lazy, Suspense } from "react";
import "./base.css";

const ReaderWindow = lazy(() => import("./ReaderWindow"));
const route = new URLSearchParams(location.hash.slice(1));
createRoot(document.getElementById("root")!).render(route.has("reader") ? <Suspense fallback={<p role="status">正在打开阅读器…</p>}><ReaderWindow route={route} /></Suspense> : <App />);
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () =>
    navigator.serviceWorker.register("/sw.js").catch(console.error),
  );
}
