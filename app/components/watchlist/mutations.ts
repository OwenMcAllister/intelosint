const pending = new Map<string, Promise<unknown>>();

export function mutateActor<T>(actorId: string, operation: () => Promise<T>) {
  const previous = pending.get(actorId) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(operation);
  pending.set(actorId, next);
  return next.finally(() => {
    if (pending.get(actorId) === next) pending.delete(actorId);
  });
}
