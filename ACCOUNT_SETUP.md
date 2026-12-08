# Account login and cloud saves setup

This game remains playable offline. Account login is optional and uses Supabase Auth; cloud saves are stored in a Supabase Postgres table with row-level security.

## 1. Create a Supabase project
Create a project in Supabase, then copy its Project URL and publishable/anon key. Never use a service-role key in the browser or in these Vercel variables.

## 2. Create the save table
Open the Supabase SQL Editor and run all SQL in `supabase/player_saves.sql`.

## 3. Configure Vercel
In the Vercel project settings, add these encrypted environment variables to Preview and Production:
- `SUPABASE_URL` = your Supabase Project URL
- `SUPABASE_ANON_KEY` = your Supabase publishable/anon key

Redeploy after adding them. The `/api/account-config` endpoint exposes only the publishable key. Database access is restricted by the SQL row-level security policies to the signed-in user's own row.

## 4. Configure email authentication
In Supabase Authentication settings, set the site's URL to your deployed game URL and configure the allowed redirect URLs. Email confirmation can remain enabled. Use a valid email address you control; never share passwords or secret keys in chat.

## How saves work
- Local saves continue working when offline.
- Signed-in players can upload the current device save or restore a cloud save.
- While signed in and online, the game automatically uploads a save every 20 seconds.
- Restore explicitly replaces the current local progress after confirmation.
- Each account can read or change only its own save row.

The first sign-in deliberately does not silently overwrite either copy. Choose **UPLOAD THIS DEVICE** to keep the current local save, or **RESTORE CLOUD SAVE** to replace it with an existing cloud save.
