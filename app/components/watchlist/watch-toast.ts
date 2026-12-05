import { toast } from "sonner";

export function dismissWatchUndo(actorId: string) {
  const prefix = "watch-" + actorId + "/";
  for (const notification of toast.getToasts()) {
    if (String(notification.id).startsWith(prefix))
      toast.dismiss(notification.id);
  }
}

export function watchUndoId(actorId: string) {
  return "watch-" + actorId + "/" + crypto.randomUUID();
}
