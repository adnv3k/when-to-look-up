# when-to-look-up

> Know exactly when to step outside to catch a colorful sky.

A single-file web app that tells you when a colorful sunrise or sunset is likely where you are, and how sure the forecast is. It answers two questions first: is the next one worth stepping outside for, and which is the best bet in the next 5 days? No account, no API key, no build step, 10 languages.

**[Live demo](https://whentolookup.com)** 

---

## How it works

A colorful sky needs three things at once:

1. **A canvas**: mid and high clouds overhead for the light to land on.
2. **An open path toward the sun**: low-angle light has to slip under those clouds from 100–350 km away, so cloud in that direction matters as much as cloud above you.
3. **Clean air**: haze mutes the color.

Because all three are needed, the app multiplies them instead of adding up points. A clear sky gives only a soft glow; a perfect canvas behind a wall of low cloud gives nothing.

For every sunrise and sunset in the next 5 days:

- The sun's position, the sunrise and sunset times and the direction to look in are computed in the browser (NOAA equations).
- The app fetches the **51 runs of the ECMWF ensemble forecast**, with low, mid and high cloud cover at your location and at three points (100, 200 and 320 km) toward the sunrise and toward the sunset.
- Each run gets a score from 0 to 100 from the small physical model above, adjusted for haze with the CAMS aerosol forecast.
- The **chance of a colorful sky** comes from the share of runs that score as colorful. It is kept between 3% and 92%, because the method itself can be wrong even when all runs agree.

The viewing window runs from when the sun is about 2.5° above the horizon to when it is about 4° below it, so its length follows your latitude and the season. Events more than 72 hours away are marked as an early outlook. When you come back later, the app shows how each chance has moved since your earlier visit.

## What the words mean

| Chance | Verdict |
|---|---|
| 65% or more | Likely colorful |
| 40–64% | Good chance |
| 20–39% | Possible |
| below 20% | Unlikely |

The bar under each forecast shows how the runs split between *colorful*, *some color* and *plain*.

## Limits

These are odds, not promises: a 30% evening will sometimes deliver and a 70% one will sometimes fizzle. The scoring model rests on simple geometry and judgment. It has **not been calibrated against observed sunsets**, so do not read 70% as "7 out of 10 such evenings were colorful". No weather model places individual clouds, and hills or buildings on your horizon are not considered.

## Running locally

No dependencies, no build step — just open the file:

```bash
open index.html
```

Or serve it with anything:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Tests

```bash
node tests/engine.test.mjs
```

No dependencies and no network. The script takes the forecasting engine out of `index.html` (the part between the `ENGINE START` and `ENGINE END` markers) and checks the scoring model, the sun times, the parsing, the cache and trend logic, and that all 10 languages have the same strings.

## Data sources

- [`ensemble-api.open-meteo.com/v1/ensemble`](https://open-meteo.com/en/docs/ensemble-api): cloud layers from the ECMWF IFS ensemble (51 members)
- [`air-quality-api.open-meteo.com/v1/air-quality`](https://open-meteo.com/en/docs/air-quality-api): aerosol optical depth from CAMS (optional; the forecast works without it)
- [`geocoding-api.open-meteo.com/v1/search`](https://open-meteo.com/en/docs/geocoding-api): city name to coordinates

All three are free for non-commercial use, need no API key and have CORS enabled. Attribution is in the page footer, as Open-Meteo's terms ask.

Open-Meteo counts a request by variables, ensemble members and locations, so one forecast costs about **107 calls** of the free 10,000 per day per IP address. Results are therefore cached in the browser for **30 minutes**; a reload within that time costs nothing.

## Privacy

No tracking, no cookies, no analytics, no ads. City names you type, your coordinates and those of the points toward the sun are sent to Open-Meteo to fetch the forecast, and nowhere else.

The app keeps four things in your browser's `localStorage`: the chosen language, the last place you loaded (so the app opens on it next time), the cached forecast, and a short history of past chances per location (up to 6 days), which is what makes "up from 45% yesterday" possible. Forecasts and history are filed under coordinates rounded to 0.1 degree. The last place and the cached forecast hold the coordinates you asked for; your own location is first rounded to 0.01 degree (about 1 km). All of this stays in your browser: only the coordinates go to Open-Meteo, when a forecast is fetched. Clearing the site's data forgets it all.

## License

MIT
