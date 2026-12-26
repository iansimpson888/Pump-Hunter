# Pump Hunter

Finds diesel, premium diesel or unleaded near you, near a saved place or along a route, and shows whether the detour is worth the time.

## Put it online (GitHub Pages)

1. On github.com, create a new **public** repository, for example `pump-hunter`.
2. Choose **uploading an existing file** and add every file from this folder. They must sit at the top level, not inside a subfolder. Commit.
3. Go to **Settings > Pages**. Under "Build and deployment", pick **Deploy from a branch**, branch **main**, folder **/ (root)**, then Save.
4. After a minute or two the app is at `https://YOUR-USERNAME.github.io/pump-hunter/`.
5. Open that in Chrome on your phone, then menu > **Add to Home screen**.

## Load prices

Download the CSV from the GOV.UK Fuel Finder page (linked in the app's Prices tab), then choose it in the app.

## Updating the app

Upload the changed files and raise both `VERSION` in `app.js` and the number in `sw.js` (for example `diesel-3`), or phones will keep the old version.

## How the saving is worked out

Saving at the pump minus the cost of the extra diesel burnt, compared with one nearby stop. That comparison stop is the cheapest within 1 mile, or the nearest if there is none. Your favourite brand is preferred when it costs only slightly more (set in the Settings tab). Drive times ignore live traffic.

## Privacy

Prices, saved places, routes and settings stay on the phone. With a signal, searched places go to postcodes.io, and start, end and candidate stations go to the public OSRM server.

## Credits

Prices: UK Government Fuel Finder (Open Government Licence v3.0). Routes: OSRM, (c) OpenStreetMap contributors. Font: Overpass (see FONT-LICENSE.txt).
