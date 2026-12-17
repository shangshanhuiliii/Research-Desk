import { createRoot } from "react-dom/client";
import App from "./App";
import ReaderWindow from "./ReaderWindow";
import "./base.css";

const route = new URLSearchParams(location.hash.slice(1));
createRoot(document.getElementById("root")!).render(route.has("reader") ? <ReaderWindow route={route} /> : <App />);
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () =>
    navigator.serviceWorker.register("/sw.js").catch(console.error),
  );
}
