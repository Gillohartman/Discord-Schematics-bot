# KELPI Schematic Library — Discord bot

A Discord bot that lets people browse your **KELPI / DonutSMP** schematic library right in Discord.
It reads the **same Firestore** your website uses (`kelp-1e11a`), so it's always in sync — including
category **renames** and per-category **counts**.

**`/schematics`** posts a plain-text Library panel (bold folder lines + counts) with a category
dropdown and a Refresh button. Pick a category → list of schematic names. Pick a name → the preview
picture as a real image attachment + a **Download** button that sends the actual `.litematic` file.

No rich embeds, no message-content intent, no privileged intents.

---

## What each file is
- `index.js` — the whole bot.
- `package.json` — dependencies + the `start` script Railway runs.
- `.env.example` — the list of variables (you'll set the real values in Railway, not in a file).

---

## Setup — GitHub website + Railway (no terminal needed)

### 1) Make the Discord application + bot
1. Go to <https://discord.com/developers/applications> → **New Application** → name it.
2. **General Information** → copy the **Application ID** → this is `DISCORD_CLIENT_ID`.
3. Left menu → **Bot** → **Reset Token** → copy it → this is `DISCORD_TOKEN`. (Keep it secret.)
4. Still on **Bot**: no privileged intents are required — you can leave them all off.
5. Left menu → **Installation** (or **OAuth2 → URL Generator**):
   - Scopes: **`bot`** and **`applications.commands`**
   - Bot permissions: **Send Messages**, **Embed Links**, **Attach Files**
   - Copy the generated URL, open it, and add the bot to your server.

### 2) Put this code on GitHub (web upload)
1. Create a new repo at <https://github.com/new> (e.g. `kelpi-schematics-bot`), **Public or Private**.
2. On the empty repo page → **uploading an existing file**.
3. Drag in **`index.js`**, **`package.json`**, and **`.env.example`** (and this `README.md`).
   - ⚠️ Upload the files themselves — make sure they land at the **root** of the repo,
     not inside a `discord-bot/` subfolder. (If they do end up nested, set Railway's
     **Root Directory** to that folder in step 3.)
4. **Commit changes.**

### 3) Deploy on Railway
1. Go to <https://railway.app> → **New Project** → **Deploy from GitHub repo** → pick your repo.
2. Railway auto-detects Node and runs `npm install` then `npm start`. If it doesn't pick a start
   command, set **Settings → Deploy → Start Command** to `npm start`.
3. Open the **Variables** tab and add:
   - `DISCORD_TOKEN` = your bot token
   - `DISCORD_CLIENT_ID` = your application ID
   - `GUILD_ID` = your server's ID *(optional but recommended for instant commands —
     enable Discord Developer Mode, right-click your server → Copy Server ID)*
   - The `FIREBASE_*` variables are **optional** — the code already defaults to the KELPI project.
4. Deploy. Watch **Deployments → Logs** for `Logged in as …` and
   `Registered /schematics …`.

### 4) Use it
In your server, type **`/schematics`**. Done.

- With `GUILD_ID` set, the command shows up **instantly**.
- Without it (global), it can take up to ~1 hour the first time.

---

## How it stays in sync
- Categories come from `settings/main.schematicCategories` (your live, editable list).
- Names + counts come from the lightweight `settings/sch_index` (no heavy file data).
- The preview image and the `.litematic` are pulled from `schematics/{id}` only when someone
  actually opens or downloads that one build.
- Data is cached for 60 seconds; the **🔄 Refresh** button forces an immediate re-read.

## Notes / limits
- Only the file data stored in Firestore is served. Very large builds saved via Firebase Storage
  (rather than inline base64) would need a small extra fetch step — not included here.
- Discord select menus show up to 25 options; categories with more than 25 builds show the first
  25 with a note pointing to the website.

## Security
- Never commit your real `DISCORD_TOKEN`. Only put it in Railway's **Variables**.
- If a token ever leaks, **Reset Token** in the Developer Portal and update the Railway variable.
