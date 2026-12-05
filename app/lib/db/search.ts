import { type Client, type Page } from "./common";
import { listActors } from "./actors";
import { listPersonas } from "./personas";
import { listPgpKeys } from "./pgp-keys";
export async function searchRecords(
  client: Client,
  q: string,
  page: Page = {},
) {
  const [actors, personas, pgp_keys] = await Promise.all([
    listActors(client, { ...page, q }),
    listPersonas(client, { ...page, q }),
    listPgpKeys(client, { ...page, fingerprint: q }),
  ]);
  return { actors, personas, pgp_keys };
}
