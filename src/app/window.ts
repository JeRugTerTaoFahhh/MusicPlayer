import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** The mini player is its own window running the same page. */
export const isMini = getCurrentWebviewWindow().label === "mini";
