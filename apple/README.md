# Marquee — Apple TV & iOS app

Native SwiftUI client for your Marquee server. One app, ships to **iPhone, iPad, and Apple TV**.
It builds, signs, and uploads to **TestFlight entirely on GitHub's Mac runners** — you don't
need a Mac.

## What it does (v1)
Connect to your server (address + PIN) → browse your Home rows → tap a title → it plays over
HLS using a short-lived stream token (no cookie needed). It's intentionally minimal to prove
the pipeline; the full 10-foot UI comes next.

---

## One-time setup (≈15 min, once your paid Apple Developer account is active)

You only have to do **two** things: get an API key, and paste 4 secrets into GitHub. Then
every build ships itself.

### 1. Create an App Store Connect API key
1. Go to **App Store Connect → Users and Access → Integrations → App Store Connect API**.
2. Click **+**, name it `Marquee CI`, give it the **App Manager** role, **Generate**.
3. Download the **`.p8`** file (you can only download it once).
4. Note the **Key ID** (next to the key) and the **Issuer ID** (at the top of the page).

### 2. Add 3 repository secrets
(Team ID `YOURTEAMID` is baked into `project.yml`, so it's not a secret.)
In your GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Value |
|---|---|
| `ASC_KEY_ID` | `YOURKEYID0` |
| `ASC_ISSUER_ID` | the Issuer ID (UUID at the top of the API keys page) |
| `ASC_KEY_CONTENT` | the `.p8` file contents, **base64-encoded** (see below) |

To base64 the key file:
- macOS/Linux: `base64 -i AuthKey_XXXX.p8 | pbcopy`
- Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("AuthKey_XXXX.p8")) | Set-Clipboard`

### 3. Run it
In this copy of the project the build recipe is the file `apple/ci/testflight.yml`. Put it in
`.github/workflows/` of **your own private repository** first: it keeps your signing
certificates (encrypted) on a branch of the repository it runs in, so it must not run in a
public one. Set your own team id and bundle id in `project.yml`, `fastlane/Appfile` and
`fastlane/Fastfile` (search for `YOURTEAMID` and `com.example`).

GitHub → **Actions → "iOS & tvOS → TestFlight" → Run workflow** (or push a tag `app-v1.0.0`).
It will auto-create the app record, build iOS + tvOS, and push both to TestFlight.

### 4. Install on your devices
- Install **TestFlight** from the App Store on your iPhone/iPad **and on your Apple TV**.
- Open TestFlight → the Marquee build appears → **Install**. Done. No 7-day expiry, no cable.

---

## Notes
- **Bundle ID** is `com.example.marquee`. Change it in `project.yml` + `fastlane/Fastfile`
  + `fastlane/Appfile` if you want a different one.
- **App name** defaults to `Marquee`. If that's taken on the App Store, add a `MARQUEE_APP_NAME`
  secret with a unique name.
- The Xcode project isn't committed — it's generated from `project.yml` by XcodeGen in CI.
  To open it locally on a Mac: `brew install xcodegen && cd apple && xcodegen generate && open Marquee.xcodeproj`.
- Signing is Xcode **automatic cloud signing** (`-allowProvisioningUpdates`), so there are no
  certificates to manage by hand.
- App icons (iOS single-size + tvOS layered brand assets) are generated from `public/marquee-*.png`.

## Files
```
apple/
  project.yml                 XcodeGen spec (iOS + tvOS single app)
  Gemfile                     fastlane
  fastlane/Fastfile           build + TestFlight upload lane
  fastlane/Appfile            bundle id
  Marquee/
    MarqueeApp.swift          app entry
    Store.swift               server connection + API + models
    Views.swift               onboarding, home, player
    Assets.xcassets/          app icons (iOS + tvOS)
.github/workflows/apple-testflight.yml
```
