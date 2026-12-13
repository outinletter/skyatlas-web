# SkyAtlas web

Browser (PWA) version of the SkyAtlas Pilot iOS app (`outinletter/skyatlas`).
Static files only: open `index.html` through any static web host (GitHub Pages).

- Map: Leaflet 1.9.4 (`lib/`), base maps CARTO dark ("Map") / Esri imagery ("Satellite"), built-in offline map from `data/land.geojson`.
- Data: copied unchanged from `SkyAtlas/Resources/Data` in the iOS repo. Update both together.
- Features: FIR/UIR boundaries (country / detailed / all, colors, current FIR highlight, labels), international airports with METAR/TAF (aviationweather.gov, last report saved), capitals with flags, country facts and Wikipedia summaries (Korean from `ko_texts.json`), terrain names and peaks, search, long-press point info (FIRs + 5 nearest airports with NM / true bearing), text size A+/A−, FIR crossing alerts with early warning (while the page is open), safety notice.
- Home screen: `apple-touch-icon` 180/167/152 px and `manifest.webmanifest` icons are resized from the app's `AppIcon` (icon-1024.png). On iPad: Safari › Share › Add to Home Screen.
- Offline: `sw.js` caches the app and data after the first visit. Bump `V` in `sw.js` and `?v=` in `index.html` when files change.

Data credits: OurAirports (public domain), OpenFlights routes (ODbL), VATSIM VAT-Spy FIR boundaries (CC BY-SA 4.0), Natural Earth (public domain), Wikipedia (CC BY-SA), Wikidata (CC0), World Bank (CC BY 4.0), NOAA aviationweather.gov.
Reference only. Not for navigation.
