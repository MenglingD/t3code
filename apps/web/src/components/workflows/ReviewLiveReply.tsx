import type { ScopedThreadRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useThreadVisibleTurnItems } from "../../state/entities";

export function ReviewLiveReply({ thread, since }: { thread: ScopedThreadRef; since: number }) {
  const rows = useThreadVisibleTurnItems(thread);
  const reply = rows.findLast(
    ({ item }) =>
      item.type === "assistant_message" &&
      DateTime.toEpochMillis(item.startedAt ?? item.updatedAt) >= since &&
      item.text.trim().length > 0,
  )?.item;
  if (reply?.type !== "assistant_message") return null;
  return (
    <p
      className="my-1 max-h-44 overflow-y-auto text-sm leading-relaxed break-words whitespace-pre-wrap"
      dir="auto"
    >
      {reply.text.slice(-1600)}
    </p>
  );
}
