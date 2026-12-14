# Google Drive in Sketch Proto

Sketch Proto can save drawings to your own Google Drive and open them there on another device (Mac, iPad, any
browser). Code: `web/www/drive.js` and `web/www/drive-auth.html`.

## How it works

- **No server.** The browser signs in with Google and talks to the Drive API itself. Sign-in gives a token that lasts
  about an hour, after which Google asks again (usually a popup that closes by itself).
- **Only its own files.** The scope is `drive.file`: the app sees only the drawings it put on Drive (in a folder
  *Sketch Proto*), nothing else in the Drive.
- **Saving.** Choose *Menu → Save to Google Drive*, or *Save to Google Drive* in a drawing's ⋯ menu under Drawings.
  After that, ⌘S / Save saves that drawing to the same Drive file again (⇧⌘S still saves a file on disk).
- **Opening.** Choose *Menu → Google Drive…* (or the *Google Drive* button under Drawings) to list your drawings on
  Drive. Tap one to open it. Opening a drawing that's on Drive also checks Drive for a newer version.
- **Two devices.** Before a save, the app checks whether the Drive file was changed since you opened or saved it here.
  If it was, it asks: replace it, save yours as a copy, or cancel. If a drawing was changed both here and on Drive,
  opening the Drive version keeps yours as a copy under Drawings, so nothing is lost.
- **Card tags under Drawings.** *Drive*: saved there. *Drive · not saved*: drawn on since the last save to Drive.
- **Sign-in.** In a browser tab, sign-in uses a popup. In the installed app (home screen) the page goes to Google and
  comes back. The drawing is saved first, and the save or open you asked for carries on after you return.
- The single-file offline version (opened from disk) can't sign in to Google, so it has no Drive menu items.

## Setting up the Google client ID (once, about 10 minutes)

Google needs to know which website is allowed to ask for Drive access. That is the *OAuth client ID*. It is not a
secret: it's in the page for anyone to read, and it only works from the addresses listed below.

1. Go to <https://console.cloud.google.com/> and sign in with the Google account that should own the setup.
   Create a project (top bar → project picker → *New project*), for example *Sketch Proto*.
2. **Turn on the Drive API.** *APIs & Services → Library*, search for *Google Drive API*, then click *Enable*.
3. **Consent screen** (*Google Auth Platform*, or *APIs & Services → OAuth consent screen*):
   - *Branding*: app name *Sketch Proto*, your support email, and your developer contact email.
   - *Audience*: **External**. Leave it in **Testing** and, under *Test users*, add the Google account(s) that will
     use it (yours). In Testing, only the listed accounts can sign in (up to 100). If other people should use it
     later, click *Publish app*. `drive.file` is a non-sensitive scope, so Google's full review isn't needed for it.
   - *Data access*: *Add or remove scopes*, then add `https://www.googleapis.com/auth/drive.file`.
4. **Create the client.** *Clients* (or *Credentials → Create credentials → OAuth client ID*) → type
   **Web application**, name *Sketch Proto web*.
   - *Authorized JavaScript origins*:
     - `https://cekuhnen.github.io`
     - `http://localhost:8769` (testing on the Mac: the drive-sync worktree's server)
   - *Authorized redirect URIs*:
     - `https://cekuhnen.github.io/sketch-proto/drive-auth.html`
     - `http://localhost:8769/drive-auth.html`
   - Click *Create* and copy the **Client ID** (`…apps.googleusercontent.com`).
5. **Put it in the app.** Either:
   - to try it in one browser: open *Drawings → Google Drive → Enter client ID…* and paste it (kept only in that
     browser), or
   - for every device: set `DRIVE_CLIENT_ID` at the top of `web/www/drive.js` to it and publish.

Google refuses plain-http addresses other than `localhost`, so the iPad test server (`http://192.168.1.86:8766`) can't
sign in. On the iPad, test on the published site (GitHub Pages).

Changes to the client in the console can take a few minutes to start working. If sign-in shows
`redirect_uri_mismatch`, the address in the error must be added exactly as shown under *Authorized redirect URIs*.
