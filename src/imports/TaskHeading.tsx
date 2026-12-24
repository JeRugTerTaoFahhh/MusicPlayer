import type { ReactNode } from "react";
import { actions, type Task } from "../app/store";
import { IconButton } from "../ui/controls";

/** The heading of a step that takes the library's place, with the way back. */
export function TaskHeading({ back, children, aside }: { back: Task; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center gap-2 pr-3 pb-2">
      <IconButton icon="back" label={back === null ? "กลับไปคลัง" : "กลับไปหน้านำเข้า"} onClick={() => actions.openTask(back)} />
      <h1 className="flex-1">{children}</h1>
      {aside}
    </div>
  );
}
