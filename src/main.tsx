import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { start } from "./app/store";
import { startKeys } from "./player/keys";
import "./theme/theme.css";

const root = createRoot(document.getElementById("root")!);

start().then(
  () => {
    startKeys();
    root.render(<App />);
  },
  (error) => root.render(<p className="p-6">เปิดคลังเพลงไม่ได้ ปิดแอปจาก tray แล้วเปิดใหม่ ({JSON.stringify(error)})</p>),
);
