# Aviator Quant Terminal — Android build

This is the Android-friendly PWA port of the existing browser application. The original statistical modules, chart engine, OCR library, and local-browser storage are retained. Mobile layout and install/offline support are added.

## Install on Android

A PWA must be served from HTTPS (or localhost) to be installable. The simplest deployment is GitHub Pages, Cloudflare Pages, or Netlify:

1. Upload the **contents of this folder** to a new repository or static-site deployment.
2. Publish the folder as the site root. No build command is needed; there is no npm dependency.
3. Open the resulting HTTPS URL in Chrome on Android.
4. Allow the first load to finish, then use Chrome's menu → **Install app** or **Add to Home screen**.
5. Open it from the new home-screen icon. After the first successful load, the app shell and OCR engine are cached for offline use.

## What works on Android

- Manual round entry and undo.
- Bulk paste, CSV import/export (browser support permitting), demo data.
- Existing chart engine, touch pan/zoom, symbols and indicators.
- Statistics, regime summaries, Edge Check, strategy tester and risk guardrail.
- Browser-local persistence via localStorage.
- OCR library is bundled and cached, but the existing automatic screen-share capture flow is not guaranteed on Android.

## Screen capture limitation

The desktop workflow uses `navigator.mediaDevices.getDisplayMedia()` to share a game tab/window continuously. Android Chrome support for display capture is inconsistent and Android does not provide a general-purpose way for one app to continuously inspect another app's screen. The capture tab may therefore report that screen sharing is unavailable. Use manual entry or bulk paste on Android for now. A native Android capture/OCR implementation would require a separate Android app and explicit user-granted MediaProjection permission.

## Data

Records remain in the browser's local storage on that device/profile. They do not automatically sync with the Windows installation or another browser. Export CSV on one device and import it on the other to transfer history. Clearing Chrome site data can erase locally stored records.

## Development / local preview

Any static HTTP server can preview the site. For PWA installation, use HTTPS or `localhost`. Do not use a raw `file://` URL.
