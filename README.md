# YouTube Country Filter

A browser extension that hides YouTube videos, Shorts, channels and posts from countries or whole regions you choose. It works in Brave, Chrome and Firefox on desktop, and in Firefox and Brave on Android.

India and Southeast Asia are blocked by default. You can change that in the extension's menu. The extension is available in English and German and follows your browser language.

| Filter off | Filter on |
| --- | --- |
| ![Demo page with eight videos, three of them from blocked countries](docs/before.png) | ![The same page with the three blocked videos gone](docs/after.png) |

| Menu | Blocked Short on a phone |
| --- | --- |
| <img src="docs/menu.png" width="300" alt="Extension menu with hidden channels, blocked countries and options"> | <img src="docs/android-short.png" width="300" alt="Notice covering a blocked Short, with buttons to go back, show once or always allow the channel"> |

The screenshots show a demo page with invented channels.

## What it does

- **Hides cards** on the home page, in search results, in recommendations and in Shorts shelves.
- **Skips blocked Shorts** while you scroll. If skipping fails, it covers the Short so you can swipe on.
- **Covers blocked videos and channel pages** that you open directly, with buttons to go back, watch once or always allow the channel.
- **Blocks regions in one click**: Southeast Asia, South Asia, East Asia, Central Asia, Middle East, North Africa, Eastern Europe and Latin America. You can also add single countries.
- **Keeps your own lists** of channels to always block or always allow.
- **Filters comments** if you turn that on.

## How it decides

1. Your own allow and block lists come first.
2. Next comes the country the channel states in its "About" section.
3. If a channel states no country, the extension checks whether its name or title uses a script from a blocked country, such as Hindi, Thai or Vietnamese. You can turn this off.
4. In strict mode, every channel without a stated country is hidden. This is off by default.

### Limits

- Channels can state a wrong country or none at all, so some will slip through. Add those to your block list.
- Scripts are only a hint. Devanagari is also used in Nepal, and Bengali in Bangladesh.
- It works on the YouTube website only, not in the YouTube app.
- YouTube changes its pages often, which can break the filter until it is updated.

## Status

The automated tests run in Chromium against a simulated YouTube. The extension has not yet been tested on the live site, in Firefox, or on a real Android phone. The Firefox build passes Mozilla's `web-ext lint`.

## Install

Build the extension first (see [Development](#development)). The results are in `dist/`.

### Brave and Chrome on desktop

1. Open `brave://extensions` or `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose `dist/youtube-country-filter-chromium`.
4. Reload YouTube.

### Firefox on desktop (140 or later)

To try it out, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and choose `dist/youtube-country-filter-firefox.zip`. Firefox removes it when you restart.

To keep it installed, [sign it](#signing-for-firefox) and open the signed `.xpi` in Firefox.

### Firefox on Android (142 or later)

1. [Sign the add-on](#signing-for-firefox) and save the `.xpi` on your phone.
2. In Firefox, go to **Settings > About Firefox** and tap the logo five times.
3. Go back to **Settings**, tap **Install extension from file** and choose the `.xpi`.

### Brave on Android (1.102.72 or later, experimental)

1. Turn on `brave://flags/#brave-android-extensions` and restart Brave.
2. Open `brave://extensions` and turn on **Developer mode**.
3. Load the unpacked `youtube-country-filter-chromium` folder, or drag a packed `.crx` file onto the page.

Brave's support for extensions on Android is new, so these steps may change.

### Signing for Firefox

1. Sign in at [addons.mozilla.org/developers](https://addons.mozilla.org/developers/) with a free Mozilla account.
2. Submit `dist/youtube-country-filter-firefox.zip` and choose **On your own**, so it is not listed publicly.
3. Download the signed `.xpi`.

If you publish your own fork, change the add-on ID in `scripts/build.py` first.

## Privacy

The extension only contacts YouTube. It looks up each channel once and keeps the result in your browser for up to 60 days. It has no server, analytics or tracking.

## Development

You need Python 3. For the tests you also need Node.js and OpenSSL.

```sh
npm run build                     # creates dist/

npm install
npx playwright install chromium
npm test                          # desktop and mobile tests
npm run lint:firefox              # Mozilla's checks
npm run screenshots               # recreates docs/*.png
```

| Path | Contents |
| --- | --- |
| `extension/content.js` | Filter, country lookup, Shorts skipping |
| `extension/common.js` | Default settings, regions, script rules |
| `extension/popup.*` | Settings menu |
| `extension/_locales/` | English and German texts |
| `scripts/build.py` | Builds the Chromium and Firefox versions |
| `test/` | Tests against a simulated YouTube, and the screenshot script |

## License

[Apache License 2.0](LICENSE). This project is not affiliated with YouTube or Google.
