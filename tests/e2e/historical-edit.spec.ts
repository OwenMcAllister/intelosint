import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { localAuthAdmin } from "../users";
import { signInFixture } from "./auth-helpers";

test("editors preserve historical fields and skip unchanged writes", async ({page,context}) => {
  test.setTimeout(90000);
  await signInFixture(page, "admin");
  const db = localAuthAdmin();
  const id = randomUUID(), p = randomUUID(), other = randomUUID(), key = randomUUID();
  const name = id + "\nsource", badUrl = "https://bad\\@valid.example/path";
  const dialog = page.getByRole("dialog");
  const mutations: string[] = [];
  page.on("request", r => {
    if (r.url().includes("/api/") && ["POST","PUT","PATCH"].includes(r.method())) mutations.push(r.url());
  });
  async function edit(title: string, field: string, value: string, group?: string) {
    const open = async () => {
      if (group) await page.getByRole("button", {name: group + " actions", exact: true}).first().click();
      await page.getByRole("button", {name: title, exact: true}).first().click();
    };
    const save = async () => {
      await dialog.getByRole("button", {name: "Save", exact: true}).click();
      await expect(dialog).toHaveCount(0);
    };
    await open();
    const before = mutations.length;
    await save();
    expect(mutations.length).toBe(before);
    await open();
    await dialog.getByLabel(field, {exact: true}).fill(value);
    await save();
    expect(mutations.length).toBe(before + 1);
  }
  try {
    await db.from("threat_actors").insert({id, name, aliases: []}).throwOnError();
    await page.goto("/actors/" + id);
    const second = await context.newPage();
    await second.goto("/actors/" + id);
    await second.getByRole("button",{name:"Edit actor",exact:true}).click();
    await page.getByRole("button",{name:"Edit actor",exact:true}).click();
    await dialog.getByRole("button",{name:"Save",exact:true}).click();
    await expect(dialog).toHaveCount(0);
    const secondDialog = second.getByRole("dialog");
    await secondDialog.getByLabel("Summary").fill("Other editor");
    await secondDialog.getByRole("button",{name:"Save",exact:true}).click();
    await expect(secondDialog).toHaveCount(0);
    await second.close();
    await page.reload();
    await edit("Edit actor", "Summary", "Reviewed");
    expect((await db.from("threat_actors").select("name,summary").eq("id",id).single().throwOnError()).data).toEqual({name,summary:"Reviewed"});

    await db.from("personas").insert([{id:p,platform:name,handle:id,profile_url:badUrl},{id:other,platform:"test",handle:other}]).throwOnError();
    await db.from("messages").insert({persona_id:p,posted_at:"2020-01-01T00:00:00Z",url:badUrl,signing_key_id:null}).throwOnError();
    await db.from("persona_links").insert({source_persona_id:p,target_persona_id:other,link_type:"other",rationale:"Historic",evidence_url:badUrl}).throwOnError();
    await page.goto("/personas/" + p);
    await edit("Edit persona", "Image source URL", "https://example.test/source");
    expect((await db.from("personas").select("platform,profile_url,avatar_source_url").eq("id",p).single().throwOnError()).data).toEqual({platform:name,profile_url:badUrl,avatar_source_url:"https://example.test/source"});
    await edit("Upload avatar", "Image source URL", "https://example.test/revised", "Persona");
    expect((await db.from("personas").select("avatar_source_url,avatar_path").eq("id",p).single().throwOnError()).data).toEqual({avatar_source_url:"https://example.test/revised",avatar_path:null});
    await edit("Edit message","Excerpt","Reviewed","Message");
    expect((await db.from("messages").select("url,excerpt").eq("persona_id",p).single().throwOnError()).data).toEqual({url:badUrl,excerpt:"Reviewed"});
    await edit("Edit link","Rationale","Updated","Link");
    expect((await db.from("persona_links").select("evidence_url,rationale").eq("source_persona_id",p).single().throwOnError()).data).toEqual({evidence_url:badUrl,rationale:"Updated"});

    const fingerprint = randomBytes(20).toString("hex").toUpperCase();
    await db.from("pgp_keys").insert({id:key,fingerprint,armored_key:""}).throwOnError();
    await page.goto("/pgp-keys/" + key);
    await edit("Add armored key","Armored public key","Revised armor");
    expect((await db.from("pgp_keys").select("fingerprint,armored_key").eq("id",key).single().throwOnError()).data).toEqual({fingerprint,armored_key:"Revised armor"});

    await page.request.put("/api/watchlist/" + id,{data:{}});
    await db.from("watchlist").update({note:""}).eq("actor_id",id).throwOnError();
    await page.goto("/watchlist");
    const card = page.getByRole("article").filter({hasText:id});
    await card.getByRole("button",{name:"Add note"}).click();
    const before = mutations.length;
    await card.getByRole("button",{name:"Save note"}).click();
    await expect(card.getByRole("button",{name:"Add note"})).toBeVisible();
    expect(mutations.length).toBe(before);
    expect((await db.from("watchlist").select("note").eq("actor_id",id).single().throwOnError()).data?.note).toBe("");
  } finally {
    await db.from("personas").delete().in("id",[p,other]).throwOnError();
    await db.from("pgp_keys").delete().eq("id",key).throwOnError();
    await db.from("threat_actors").delete().eq("id",id).throwOnError();
  }
});

test("pasted line breaks remain visible as an identity error before submission", async ({page}) => {
  await signInFixture(page,"admin");
  await page.goto("/actors");
  await page.getByRole("button",{name:"New actor",exact:true}).click();
  const dialog = page.getByRole("dialog"), name = dialog.getByLabel("Name",{exact:true});
  await name.fill("Source\nidentity");
  await dialog.getByRole("button",{name:"Save",exact:true}).click();
  await expect(name).toHaveValue("Source\nidentity");
  await expect(name).toHaveAccessibleDescription(/line breaks/);
});
