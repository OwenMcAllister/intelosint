# Intelosint
An OSINT platform for conducting threat intelligence
### Background
On August 26th, 2026 the Austrialian Federal Police arrested two members of TeamPCP, a supply-chain hacking ground. This arrest was made possible by a handfull of OPSEC mistakes. TeamPCP was quite vocal on social media which allowed threat researchers to find many Twitter accounts linked to the group. These acounts had Telegram accounts linked, one of which had a matching cat profile picture to a Steam account which had the same name a HackerOne profile. Using this information, the AFP was able to deal a major blow to TeamPCP. 
### Description
Intelosint serves as a place to condense metadata scattered throughout websites, and social media sites in one spot. It is quite common for people to link social media accounts to a telegram or link a telegram in a Twitter account. By organizing all of these linked profiles, the job of a cyber security researcher becomes much easier. The goal is for Intelosint to be used as a tool by cybersecurity researchers who are trying to catch cyber crimanals.
## Features
1. **Add actors to a watchlist**
    * All users of the app will be able to add an actor to a watchlist. This will allow them to follow their activity and track any changes
    * This is implemented via the watchlist table in our database
    * This allows users of our app to easily keep track of actors they are interested in investigating
2. **Sign-in via Email and Password**
    * All users of our application will be required to login via Email and password.
    * This ensures that user activity is saved and linked to the correct person
3. **Admins can upload new data** 
    * Users with elevated permissions, assigned in Supabase, will be able to upload new and more data to the database in order to make sure everything is up to date
4. **Query database**
    * All users will be able to search through the database nodes to find tracked personas.
5. **Upload and Change Profile Picture**
    * All users will be able to upload and change their profile picture.
    * Profile pictures will be stored in a bucket
    * This allows users customization and the ability to express themselves on Intelosint
## Local development

Use Node 22.13+ and Docker. Run `npm ci`, then `npm run db:start`. Copy `.env.example` to `.env.local` and set the URL and publishable key from `npx supabase status`. The app also accepts `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Keep credentials local. For email confirmation, set `NEXT_PUBLIC_SITE_URL` to the app origin and allow its `/auth/callback` URL in Supabase Auth. A token-hash confirmation template can link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`.

Run `npm run db:reset` on a new stack to apply migrations, seed synthetic data and create two fixture accounts. Reset replaces this project's local database. Coordinate with anyone using the shared stack first. Sign in as `admin@fixture.example.test` or `regular@fixture.example.test` with local password `Fixture-local-only-426!`. The fixture provisioning script checks the Supabase API URL and refuses to create either account outside a loopback stack. Promote an existing local account with `npm run db:make-admin -- someone@example.test`. After reset, `npm run db:load-real` loads an optional dataset dump (`DATASET_DUMP`, default `../dataset-data.sql`) once. Stop the stack with `npm run db:stop`.

Run `npm run dev` for the app on port 3000. With Supabase running, `npm run check` lints, typechecks, runs Vitest and builds. Vitest starts and stops its own dev server on the port selected by `TEST_PORT`. Stop other Next dev servers in this checkout first. Run `npx playwright install chromium` once and `npm run e2e` after building. Playwright starts the production app on the port selected by `E2E_PORT`. Both suites create their own temporary users.

The historical parallel-link, Belarusian Cyber Partisans endpoint geometry and APT39 sparse-citation checks skip with a reason when the optional real dataset is absent. The styleguide check runs only in development.

## Deploying against a hosted Supabase project

1. In the Supabase dashboard, copy the Project URL and publishable key from Connect or Project Settings → API Keys. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or the legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY`), and `NEXT_PUBLIC_SITE_URL` (the public HTTPS app origin) in the build and runtime environment. Rebuild when these public settings change.
2. Follow the [database deployment runbook](documentation/deployment.md) using the intended database owner and a verified recovery point. For an empty hosted database, start with 0001. For a populated deployment, verify the existing 0001 schema and history before starting at 0002. Pause app and collector writes until checks and replay succeed.
3. In Authentication → URL Configuration, set Site URL to the same public app origin. Allow the exact URLs at that origin ending in `/auth/callback` and `/auth/confirm`. Enable the email provider. With Confirm email enabled, signup waits for confirmation. In the confirmation template use `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` for token-hash verification, or keep the provider confirmation URL for the PKCE callback flow. With confirmation disabled, signup establishes a session immediately.
4. Verify the private `persona-avatars` and `profile-avatars` buckets and their policies. The first holds admin-curated persona images and the second scopes profile pictures to each user's folder. Run `npm ci`, `npm run build` and `npm start` with the configured environment.
5. Sign up the intended administrator and complete confirmation. Copy their user UUID from Authentication → Users. In SQL Editor, replace the placeholder below and verify that exactly one intended profile is returned.

   ```sql
   update public.profiles set is_admin = true
   where id = '<confirmed-user-uuid>'::uuid returning id, username;
   ```

6. Sign in as the promoted account and verify access to Administration.
