import { useGT } from "gt-react";
import { type CSSProperties, useState } from "react";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "../../hooks/useResizableWidth";
import { observeResize } from "../../lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { cn } from "../../lib/utils";

export function useWorkflowPanes(wide: boolean, review: boolean, threadOpen: boolean) {
  const gt = useGT();
  const [available, setAvailable] = useState(0);
  const observe = (row: HTMLDivElement | null) => {
    if (!row) return;
    const measure = () => setAvailable(row.clientWidth);
    measure();
    return observeResize(row, measure);
  };
  const beside = wide && review && threadOpen && available >= 1120;
  const minRun = 420;
  const minThread = 340;
  const list = usePane({
    label: gt`Resize workflow list`,
    storageKey: "t3code.workflows.listWidth",
    edge: "right",
    minWidth: 212,
    defaultWidth: Math.min(review ? 340 : 540, Math.round(available * (review ? 0.22 : 0.38))),
    maxWidth: Math.max(212, Math.min(640, available - minRun - (beside ? minThread : 0))),
  });
  const detail = available - list.width;
  const thread = usePane({
    label: gt`Resize role chat`,
    storageKey: "t3code.workflows.threadWidth",
    edge: "left",
    minWidth: minThread,
    defaultWidth: Math.round(detail * 0.43),
    maxWidth: Math.max(minThread, detail - minRun),
  });
  return { observe, list: wide ? list : null, thread: beside ? thread : null };
}

export function usePane({
  label,
  ...options
}: Parameters<typeof useResizableWidth>[0] & { label: string }) {
  const gt = useGT();
  const { width, handlers, setWidth, resetWidth } = useResizableWidth(options);
  const left = options.edge === "left";
  const { minWidth, maxWidth } = options;
  const handle = (
    <div
      {...handlers}
      role="separator"
      aria-label={label}
      aria-description={gt`Drag to resize. Double-click to reset.`}
      aria-orientation="vertical"
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      onDoubleClick={resetWidth}
      onKeyDown={(event) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        const step = event.shiftKey ? 48 : 16;
        switch (event.key) {
          case "ArrowLeft":
            setWidth(width + (left ? step : -step));
            break;
          case "ArrowRight":
            setWidth(width + (left ? -step : step));
            break;
          case "Home":
            setWidth(minWidth);
            break;
          case "End":
            setWidth(maxWidth);
            break;
          case "Enter":
            resetWidth();
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
      className={cn(
        "group/split absolute inset-y-0 z-40 flex w-3 cursor-col-resize touch-none items-center justify-center outline-none select-none any-pointer-coarse:w-5",
        left ? "left-0 -translate-x-1/2" : "right-0 translate-x-1/2",
      )}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 w-px bg-foreground/30 group-hover/split:w-0.5 group-hover/split:bg-primary group-focus-visible/split:w-0.5 group-focus-visible/split:bg-primary group-active/split:bg-primary"
      />
      <SharedTooltipTrigger
        label={gt`Drag to resize. Double-click to reset.`}
        render={
          <span
            aria-hidden
            className="relative h-10 w-1 rounded-full bg-muted-foreground ring-2 ring-background group-hover/split:bg-primary group-focus-visible/split:bg-primary group-active/split:bg-primary"
          />
        }
      />
    </div>
  );
  return { width, handle, style: { [RESIZABLE_WIDTH_PROPERTY]: width + "px" } as CSSProperties };
}
