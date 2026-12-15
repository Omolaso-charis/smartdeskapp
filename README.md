# SmartDesk

**Your smart assistant for the day-to-day.** Book, block, plan and post, in one chat.

An installable web app (PWA). New accounts start empty. Spaces (Personal, Business, Work) can be switched on or off in Settings. Busy time in one space shows as busy in the others.

## What it does

- **Ask SmartDesk** (chat): say what you need in plain words. It shows a plan first, and nothing changes until you tap Confirm. It can also take voice input where the browser supports it: after one tap on the mic it keeps listening after each reply (questions, yes or no) until you say "that's all", "stop" or "bye", stay silent, or tap the mic again.
- **Calendar**: book time, block time, and add repeating items (daily or weekly, on chosen weekdays). Editing or deleting a repeating item lets you pick This one, This and future, or All.
- **To-dos**: grouped by space, then by due date (Overdue, Today, Tomorrow, Later, No date). Monthly to-dos roll to the next date when ticked off, and bill reminders can alert you a set number of days before.
- **Reminders**: shown on screen and spoken aloud. They fire only while the app is open.
- **Sections**: one-off or recurring checklists.
- **Posts** (Personal and Business): drafts, previews and schedules. With Buffer set up (see below), "Schedule in Buffer" and "Post now" send posts to your real accounts.
- **Recently deleted**: items are kept for 7 days and can be restored.
- **Calendar file**: Settings → Export to calendar makes an .ics file. Open it on your phone to add the items and their reminders to your calendar. This is how alerts reach you when the app is closed.

## Files

| File | Purpose |
|---|---|
| `index.html` | The whole app (screens, styles and logic) |
| `manifest.json` | App name, colours and icons, so phones can install it |
| `sw.js` | Service worker: lets the app open offline after the first visit |
| `favicon.svg`, `favicon-32.png`, `icon-*.png` | SmartDesk logo as browser and home-screen icons |

## Put it online

The app must be served over **HTTPS** for installing and offline use to work.

### Option A: Netlify Drop (easiest)
1. Unzip the file.
2. Go to https://app.netlify.com/drop and sign in (free).
3. Drag the **`smartdesk-pwa` folder** onto the page.
4. Netlify gives you a link like `https://random-name.netlify.app`.

### Option B: GitHub Pages
1. Put the `smartdesk-pwa` folder contents in a GitHub repository.
2. On GitHub: Settings → Pages → Source: "Deploy from a branch" → Branch `main`, folder `/ (root)` → Save.
3. After a minute, open the Pages address shown.

## Install on a phone

**iPhone (Safari):** open the link in Safari, tap Share, then **Add to Home Screen**.

**Android (Chrome):** open the link, tap the ⋮ menu, then **Install app**.

**Laptop (Chrome or Edge):** open the link and click the install icon in the address bar.

## Notes

- All data is saved on the device only, except calendar items when the phone calendar is switched on (below). Clearing the site's data in the browser removes it.
- The assistant uses live AI when `GROQ_API_KEY` is set on Netlify (see below). Without it, or with no connection, it uses its built-in rules (marked "Offline mode").

## Posting through Buffer

Real posting goes through Buffer, by way of a Netlify Function (`netlify/functions/buffer.mjs`, served at `/api/buffer`). Buffer credentials stay on the server.

### Each user connects their own Buffer (Connect with Buffer)

1. In Buffer, under Settings → API, register an OAuth app. Set its redirect URI to `https://YOUR-SITE.netlify.app/api/buffer/callback` (use your real site address, and add your custom domain too if you have one).
2. In Netlify → Site configuration → Environment variables, add `BUFFER_CLIENT_ID` and `BUFFER_CLIENT_SECRET` from that app, scoped to Functions (or all scopes). Redeploy.
3. Each user opens Settings → Social accounts → **Connect with Buffer**, signs in to their own Buffer account and approves SmartDesk. Their posts go to the social accounts in their Buffer.

The user's Buffer tokens are encrypted with the client secret and kept on their device; only the server can read them. Changing `BUFFER_CLIENT_SECRET` disconnects everyone, and they connect again. Disconnecting in the app removes the connection from that device; to revoke it fully, remove SmartDesk in Buffer's settings.

### Optional: the owner's own Buffer key

`BUFFER_API_KEY` (a personal key from Buffer → Settings → API) lets the app post to the owner's Buffer accounts without signing in. Anyone using "Use the owner's Buffer" posts to those accounts, so also set `SMARTDESK_PASSCODE` and enter it in the app.

Notes: Deploy from Git (Netlify Drop does not run functions). Instagram posts need a photo. Use **+ More** in the post form to add X, Threads, Bluesky, Mastodon, Pinterest, TikTok or Substack, or type any other platform (those are drafts you post yourself). Editing or deleting a post in SmartDesk after it is sent does not change it in Buffer. On iPhone, an app added to the Home Screen keeps its storage apart from Safari, so if Buffer sign-in finishes in Safari, connect again from inside the app or use the app in Safari.

## Live AI assistant

The chat assistant calls an AI model on Groq through a Netlify Function (`netlify/functions/ai.mjs`, served at `/api/ai`). It works on the website and in the app added to the home screen. The key stays on the server.

1. Sign up at console.groq.com (free, no card) and create an API key under **API Keys**.
2. In Netlify: **Project configuration → Environment variables**, add `GROQ_API_KEY` with that key, then redeploy.
3. Open the chat. The badge shows **Live AI** instead of **Offline mode**.

Optional: `GROQ_MODEL` (default `openai/gpt-oss-120b`). Groq retires models from time to time; if the assistant stops working, check console.groq.com/docs/deprecations.

On the free plan, all users of the site share your daily limit (see **Limits** in the Groq console). When it runs out the assistant switches to offline mode until the limit resets; nothing is charged.

## Phone calendar (subscription)

Settings → **Phone calendar** → **Add to phone calendar** makes a private link that the phone's calendar subscribes to and refreshes by itself (`netlify/functions/cal.mjs`, feed at `/cal/<id>.ics`).

- The app uploads its blocks and appointments (with real titles and reminders) and its open to-dos that have a date to Netlify Blobs whenever they change and each time it opens. Posts and undated to-dos are not uploaded.
- To-dos with a time appear as 15-minute entries with their reminders as alerts (at the time if none is set). Date-only to-dos appear as all-day entries with an 8:00 alert that morning. "Days before" reminders add alerts on the earlier days. Done to-dos drop off at the next update; monthly to-dos show their current due date.
- iPhone: **Subscribe on this iPhone**, then Subscribe. Switch off "Remove Alerts" to get alerts. iPhone refreshes about every 15 to 60 minutes.
- Android: **Copy link for Google Calendar**, then calendar.google.com → Other calendars → + → From URL. Google refreshes every few hours and sends no alerts for these calendars.
- One-way only: events added in the phone's calendar do not come back to SmartDesk.
- Once a calendar app collects the link, the card shows **Subscribed** with the app (iPhone / Apple Calendar, Google Calendar, Outlook) and when it last checked; the site notes these check-ins from the app's user agent. **Add to another calendar** shows the subscribe options again.
- **Reset link** makes a new link and kills the old one (subscribe again). **Stop sharing** deletes the copy on the site.
- Anyone with the link can read the calendar, so keep it private. Netlify installs `@netlify/blobs` from `package.json`; no setup is needed.
