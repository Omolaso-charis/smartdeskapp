# SmartDesk demo app

**Your smart assistant for the day-to-day.** Book, block, plan and post, in one chat.

An installable web app (PWA) demo. Spaces (Personal, Business, Work) can be switched on or off in Settings. Busy time in one space shows as busy in the others.

## What it does

- **Ask SmartDesk** (chat): say what you need in plain words. It shows a plan first, and nothing changes until you tap Confirm. It can also take voice input where the browser supports it.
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

- All data is saved on the device only. Settings → Reset demo data clears it.
- Live AI replies work only inside the Claude viewer. Elsewhere the assistant uses its built-in rules (marked "Offline mode").

## Posting through Buffer

Real posting goes through Buffer, by way of a Netlify Function (`netlify/functions/buffer.mjs`), so the API key stays on the server.

1. In Buffer, connect your social accounts. Then make an API key in Buffer's API settings. Give it the `assets:write` and `assets:read` scopes if you want posts to include photos.
2. In Netlify: Site configuration → Environment variables, add `BUFFER_API_KEY` with the key. Other names that start with `BUFFER` and contain `KEY` or `TOKEN` also work.
3. Recommended: add `SMARTDESK_PASSCODE` with a passcode of your choice. Without it, anyone who finds your site's address can post to your accounts. Enter the same passcode in the app under Settings → Social accounts.
4. Deploy from Git (Netlify Drop does not run functions), then open Settings → Social accounts → Load my Buffer accounts.

Notes: Instagram posts need a photo. WhatsApp Status can't be posted to through Buffer. Editing or deleting a post in SmartDesk after it is sent does not change it in Buffer.
