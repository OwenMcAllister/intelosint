import type { Message, MessageCreateInput } from "@/app/types/api";
import { fetcher, type Transport, queryString } from "./fetcher";
export function listMessages(
  id: string,
  filters: { limit?: number; offset?: number; signed?: boolean } = {},
  send?: Transport,
) {
  return fetcher<Message[]>(
    `/api/personas/${encodeURIComponent(id)}/messages` + queryString(filters),
    "GET",
    undefined,
    send,
  );
}

export function createMessage(
  id: string,
  body: MessageCreateInput,
  send?: Transport,
) {
  return fetcher<Message>(
    `/api/personas/${encodeURIComponent(id)}/messages`,
    "POST",
    body,
    send,
  );
}

export function deleteMessage(id: string, send?: Transport) {
  return fetcher<void>(
    `/api/messages/${encodeURIComponent(id)}`,
    "DELETE",
    undefined,
    send,
  );
}

export function updateMessage(
  id: string,
  body: Partial<MessageCreateInput> & { expected?: Partial<MessageCreateInput> },
  send?: Transport,
) {
  return fetcher<Message>(
    `/api/messages/${encodeURIComponent(id)}`,
    "PATCH",
    body,
    send,
  );
}
