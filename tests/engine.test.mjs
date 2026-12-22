// Engine tests. No dependencies, no network: node tests/engine.test.mjs
// Runs the code between the ENGINE markers of index.html in a bare VM context,
// which also proves that it needs no DOM.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function between(start, end) {
  const a = html.indexOf(start);
  const b = html.indexOf(end, a);
  if (a < 0 || b < 0) throw new Error(`index.html: could not find ${start} ... ${end}`);
  return html.slice(a, b);
}

const engineSource = between("// ==== ENGINE START", "// ==== ENGINE END");

// Fresh engine with its own fake network, storage and so on.
function loadEngine(globals = {}) {
  const names = [...engineSource.matchAll(/^(?:async )?(?:function|const) (\w+)/gm)].map(m => m[1]);
  return vm.runInNewContext(`${engineSource}\n;({ ${names.join(", ")} })`,
    { setTimeout, clearTimeout, ...globals });
}

const E = loadEngine();

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail !== "" ? `  (${detail})` : ""}`);
}
function inBand(name, value, lo, hi) {
  check(name, value >= lo && value <= hi, `${value.toFixed(1)}, band ${+lo.toFixed(1)}-${+hi.toFixed(1)}`);
}
// Values made inside the VM have other prototypes, so compare them as JSON.
function same(name, actual, expected) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  check(name, a === b, a === b ? "" : `got ${a}, expected ${b}`);
}

// ---- Member score: scenarios ----------------------------------------------
const no = [0, 0, 0], full = [1, 1, 1];
const score = (l, m, h, lp = no, mp = no, aod = 0.1) => E.memberScore(l, m, h, lp, mp, aod);
const s4 = score(0, 0.5, 0);

inBand("S1  clear everywhere", score(0, 0, 0), 12, 30);
inBand("S2  low overcast everywhere", score(1, 0, 0, full), 0, 5);
inBand("S3  all layers overcast everywhere", score(1, 1, 1, full, full), 0, 5);
inBand("S4  mid 50%, clear path", s4, 75, 95);
inBand("S5  mid 50% + high 50%, clear path", score(0, 0.5, 0.5), 85, 100);
inBand("S6  high 60%, clear path", score(0, 0, 0.6), 65, 90);
inBand("S7  mid 50%, low overcast path", score(0, 0.5, 0, full), 0, 15);
inBand("S8  mid 50%, low+mid overcast path", score(0, 0.5, 0, full, full), 0, 10);
inBand("S9  mid 100% overhead, clear path", score(0, 1, 0), 80, 100);
inBand("S10 mid deck to 200 km, then clear", score(0, 1, 0, no, [1, 1, 0]), 70, 100);
inBand("S11 mid deck everywhere", score(0, 1, 0, no, full), 0, 40);
inBand("S12 low 100% overhead, clear beyond", score(1, 0, 0), 20, 50);
inBand("S13 low 60% + mid 50%, clear path", score(0.6, 0.5, 0), 45, 80);
inBand("S14 S4 with AOD 1.0", score(0, 0.5, 0, no, no, 1.0), 0, 0.6 * s4);
inBand("S15 mid 10%, clear path", score(0, 0.1, 0), 30, 55);
inBand("S15 mid 25%, clear path", score(0, 0.25, 0), 55, 75);
inBand("S17 S4 with path low 30%", score(0, 0.5, 0, [0.3, 0.3, 0.3]), 60, 85);
inBand("S17 S4 with path low 50%", score(0, 0.5, 0, [0.5, 0.5, 0.5]), 25, 60);
inBand("S18 high 60%, mid overcast at 100-200 km", score(0, 0, 0.6, no, [1, 1, 0]), 0, 35);

// ---- Member score: monotonicity and range ---------------------------------
{
  let pathOk = true, aodOk = true, rangeOk = true;
  const grid = [0, 0.3, 0.7, 1];
  for (const l of grid) for (const m of grid) for (const h of grid)
    for (const base of [0, 0.3, 0.6]) for (const mp of [no, [0.5, 0.2, 0.4]]) {
      for (let p = 0; p < 3; p++) {
        let prev = Infinity;
        for (let c = 0; c <= 1.0001; c += 0.1) {
          const path = [base, base, base];
          path[p] = Math.min(1, c);
          const s = score(l, m, h, path, mp);
          if (s > prev + 1e-9) pathOk = false;
          if (!(s >= 0 && s <= 100)) rangeOk = false;
          prev = s;
        }
      }
      let prev = Infinity;
      for (let a = 0.15; a < 2; a += 0.05) {
        const s = score(l, m, h, [base, base, base], mp, a);
        if (s > prev + 1e-9) aodOk = false;
        prev = s;
      }
    }
  check("mono: more low cloud on the path never raises the score", pathOk);
  check("mono: AOD above 0.15 never raises the score", aodOk);
  check("score stays within 0-100", rangeOk);
  check("unknown AOD means neutral clarity",
    E.clarity(null) === 0.92 && E.clarity(undefined) === 0.92 && E.clarity(NaN) === 0.92);
}

// ---- Aggregation ----------------------------------------------------------
{
  const of = (...groups) => groups.flatMap(([n, s]) => Array(n).fill(s));
  const sums = [];
  const agg = scores => { const a = E.aggregateScores(scores); sums.push(a); return a; };
  inBand("all members 85 -> chance", agg(of([51, 85])).chance, 88, 92);
  inBand("all members 20 -> chance", agg(of([51, 20])).chance, 3, 5);
  inBand("half 85, half 15 -> chance", agg(of([25, 85], [25, 15])).chance, 43, 52);
  for (let i = 0; i <= 100; i++) agg(of([20, i], [31, (i * 37) % 101]));
  check("bands are integers >= 0 that sum to 100", sums.every(a =>
    [a.chance, a.pSome, a.pPlain].every(v => Number.isInteger(v) && v >= 0) &&
    a.chance + a.pSome + a.pPlain === 100));
  same("chance never claims certainty", [agg(of([51, 0])).chance, agg(of([51, 100])).chance], [3, 92]);
  same("verdict limits", [65, 64, 40, 39, 20, 19].map(E.verdictFor),
    ["likely", "good", "good", "possible", "possible", "unlikely"]);
  check("normal CDF", Math.abs(E.normalCdf(0) - 0.5) < 1e-6 && Math.abs(E.normalCdf(1.96) - 0.975) < 1e-4 &&
    Math.abs(E.normalCdf(-1) - 0.158655) < 1e-5);
  const cls = (low, clean, canvas = 1) => E.classifyMember(low, { clean, score: 0, canvas });
  same("member classes follow the sky before haze",
    [cls(0, 60), cls(0, 59.9), cls(0, 35), cls(0.7, 34.9), cls(0.1, 20, 0.1), cls(0.1, 20)],
    ["lit", "partial", "partial", "lowdeck", "clear", "blocked"]);
  const hazyDiag = E.memberDiagnostics(0, 0.5, 0, no, no, 1.5);
  check("haze lowers the score but not the clean score", Math.abs(hazyDiag.clean - s4) < 1e-9 &&
    Math.abs(hazyDiag.score - 0.3 * s4) < 1e-9);
  const reason = (counts, hazy = false, verdict = "good") =>
    E.reasonFor(Object.entries(counts).flatMap(([c, n]) => Array(n).fill(c)), hazy, verdict);
  same("reason: half lit is lit", reason({ lit: 5, blocked: 5 }), "lit");
  same("reason: lit and partial together are partial",
    [reason({ lit: 4, partial: 1, clear: 5 }, false, "possible"), reason({ partial: 5, blocked: 5 }, false, "unlikely")], ["partial", "partial"]);
  same("reason: a good or likely verdict is never explained as partial",
    ["good", "likely"].map(v => reason({ lit: 4, partial: 1, clear: 5 }, false, v)), ["lit", "lit"]);
  same("reason: lowdeck and blocked together give the larger, ties give blocked",
    [reason({ lowdeck: 3, blocked: 2, clear: 4, lit: 1 }), reason({ lowdeck: 2, blocked: 3, clear: 4, lit: 1 }),
      reason({ lowdeck: 3, blocked: 3, clear: 4 })], ["lowdeck", "blocked", "blocked"]);
  same("reason: half clear is clear", reason({ clear: 5, lit: 4, blocked: 1 }), "clear");
  same("reason: no group with half is mixed", reason({ lit: 4, clear: 4, blocked: 3 }), "mixed");
  same("reason: haze takes over when it spoils a colorful sky",
    [reason({ lit: 9 }, true, "unlikely"), reason({ partial: 9 }, true, "unlikely")], ["hazy", "hazy"]);
  same("reason: haze does not take over otherwise",
    [reason({ lit: 9 }, true, "possible"), reason({ lit: 9 }, false, "unlikely"), reason({ clear: 9 }, true, "unlikely"),
      reason({ blocked: 9 }, true, "unlikely"), reason({ lit: 4, clear: 4, blocked: 3 }, true, "unlikely")],
    ["lit", "lit", "clear", "blocked", "mixed"]);
}

// ---- Sun geometry ---------------------------------------------------------
{
  // Open-Meteo's own values (unix seconds) for its grid cell 47.5, -122.25.
  const reference = [
    ["2026-12-22", 1797954871, 1797985264],
    ["2026-12-23", 1798041298, 1798071698],
    ["2026-12-24", 1798127721, 1798158133],
    ["2026-12-25", 1798214142, 1798244572],
    ["2026-12-26", 1798300560, 1798331012],
  ];
  let worst = 0;
  for (const [day, rise, set] of reference) {
    const at = rising => E.sunElevationTime(Date.parse(day), 47.5, -122.25, -0.833, rising) / 1000;
    worst = Math.max(worst, Math.abs(at(true) - rise), Math.abs(at(false) - set));
  }
  check("sunrise/sunset within 2 min of Open-Meteo", worst <= 120, `worst ${worst.toFixed(1)} s`);

  const now = Date.parse("2026-12-22T22:00:00Z");
  same("no events at 69.65N in late December", E.listSunEvents(69.65, 18.96, now), []);
  same("no events at 75S in late December", E.listSunEvents(-75, 0, now), []);
  same("no events at the pole", E.listSunEvents(90, 0, now), []);

  let windowsOk = true, sortedOk = true, countOk = true;
  for (const lat of [-65, -34, 0, 47, 60, 66]) for (const lon of [-179.9, -122, 0, 77, 179.9]) {
    const events = E.listSunEvents(lat, lon, now);
    if (events.length < 9 || events.length > 11) countOk = false;
    events.forEach((e, i) => {
      if (i && events[i - 1].sunMs >= e.sunMs) sortedOk = false;
      const sign = e.kind === "sunset" ? 1 : -1;
      const min = ms => sign * (ms - e.sunMs) / 60000;
      const [day, night] = sign > 0 ? [e.winStartMs, e.winEndMs] : [e.winEndMs, e.winStartMs];
      if (!(min(day) >= -45.01 && min(day) <= -4.99 && min(e.peakMs) >= 2.99 && min(e.peakMs) <= 25.01 &&
            min(night) >= 9.99 && min(night) <= 50.01 && min(e.peakMs) <= min(night))) windowsOk = false;
    });
  }
  check("about 10 events in 5 days at any longitude", countOk);
  check("events are in time order", sortedOk);
  check("viewing windows stay within their limits", windowsOk);

  const june = E.sunAzimuths(47.6, Date.parse("2026-06-21")), dec = E.sunAzimuths(47.6, now);
  const equinox = E.sunAzimuths(47.6, Date.parse("2026-03-20T14:46:00Z"));
  check("azimuth: due east/west at the equinox", Math.abs(equinox.rise - 90) < 0.5 && Math.abs(equinox.set - 270) < 0.5);
  check("azimuth: north of east in June, south of east in December",
    june.rise < 60 && dec.rise > 120 && Math.abs(june.rise + june.set - 360) < 1e-9);
  check("azimuth: stays finite at high latitude", Number.isFinite(E.sunAzimuths(89.9, now).rise));

  const north = E.destinationPoint(10, 20, 0, 111.195);
  check("destination: one degree north", Math.abs(north.lat - 11) < 0.002 && north.lon === 20);
  const east = E.destinationPoint(0, 179.5, 90, 200), west = E.destinationPoint(0, -179.5, 270, 200);
  check("destination: wraps at the antimeridian",
    Math.abs(east.lon + 178.701) < 0.01 && Math.abs(west.lon - 178.701) < 0.01, `${east.lon}, ${west.lon}`);
  check("longitude: 179.9999 rounds into [-180, 180)", E.roundLon(179.9999) === -180);
  const points = E.requestPoints(47.61, -122.33, now);
  check("request points: observer, 3 toward sunset, 3 toward sunrise", points.length === 7 &&
    points.slice(1, 4).every(p => p.lon < -122.33) && points.slice(4).every(p => p.lon > -122.33));
}

// ---- Response parsing -----------------------------------------------------
{
  const layers = suffix => Object.fromEntries(["low", "mid", "high"].map(l => [`cloud_cover_${l}${suffix}`, [1]]));
  const plain = E.parseMembers({ time: [0], ...layers(""), ...layers("_member01"), ...layers("_member50") });
  same("member keys: single model", Object.keys(plain), ["#control", "#01", "#50"]);
  const multi = E.parseMembers({
    time: [0],
    ...layers("_ecmwf_ifs025_ensemble"), ...layers("_member01_ecmwf_ifs025_ensemble"),
    ...layers("_ecmwf_aifs025_ensemble"), ...layers("_member01_ecmwf_aifs025_ensemble"),
  });
  same("member keys: model suffixes stay separate", Object.keys(multi).sort(), [
    "ecmwf_aifs025_ensemble#01", "ecmwf_aifs025_ensemble#control",
    "ecmwf_ifs025_ensemble#01", "ecmwf_ifs025_ensemble#control"]);
  same("member keys: incomplete members are ignored", Object.keys(E.parseMembers({ cloud_cover_low: [1] })), []);

  const at = (arr, ms) => E.valueAt(arr, E.locateTime([100, 200, 300], ms));
  same("interpolation: between, on and outside the samples",
    [at([0, 10, 20], 150000), at([0, 10, 20], 300000), at([0, 10, 20], 99000), at([0, 10, 20], 301000)],
    [5, 20, null, null]);
  same("interpolation: null samples stay null", [at([0, null, 20], 150000), at([0, null, 20], 100000)], [null, 0]);
}

// ---- Haze beyond the end of its forecast ----------------------------------
{
  const H = 3600;
  const air = (aod, startH = 0) => ({ hourly: { time: aod.map((_, i) => (startH + i) * H), aerosol_optical_depth: aod } });
  const at = (loc, hours) => E.aodAt([loc, loc, loc], "sunset", hours * H * 1000);
  const tail = air([0.2, 0.4, 0.9, null, null]);
  same("aod: interpolated inside the covered range", at(tail, 0.5).toFixed(3), "0.300");
  same("aod: last value carried over null samples", at(tail, 3.5), 0.9);
  same("aod: carried past the end of the array, up to 48 h", [at(tail, 50), at(tail, 50.1)], [0.9, null]);
  same("aod: gaps, early times and missing data stay unknown",
    [at(air([0.2, null, 0.4]), 0.5), at(tail, -1), at(air([null, null]), 1), at({ hourly: {} }, 1), at(null, 1)],
    [null, null, null, null, null]);
}

// ---- Event keys -----------------------------------------------------------
{
  // Reykjavik in late June: sunset drifts back across local midnight.
  const keysFrom = iso => E.listSunEvents(64.15, -21.94, Date.parse(iso)).map(e => E.eventKey(e, 0));
  let unique = true, second = null;
  for (let d = 15; d <= 30; d++) {
    const keys = keysFrom(`2026-06-${d}T12:00:00Z`);
    if (new Set(keys).size !== keys.length) unique = false;
    second = second || keys.find(k => k.endsWith("#2"));
  }
  check("keys: unique when two sunsets share a date", unique && second, second);
  const day = (second || "").slice(7, 17);
  check("keys: unchanged after the first of the two has passed",
    keysFrom(`${day}T12:00:00Z`).includes(second) && !keysFrom(`${day}T12:00:00Z`).includes(`sunset|${day}`));
}

// ---- Choosing events ------------------------------------------------------
{
  const ev = (id, sunMs, chance) => ({ id, sunMs, winEndMs: sunMs + 30, chance, verdict: E.verdictFor(chance) });
  const list = [ev("past", 0, 99), ev("a", 100, 66), ev("b", 200, 71), ev("c", 300, 40)];
  same("pickNext skips finished windows", E.pickNext(list, 50).id, "a");
  same("pickNext keeps a window that is still open", E.pickNext(list, 120).id, "a");
  same("pickBest: within 5 points the sooner event wins", E.pickBest(list, 50).id, "a");
  same("pickBest: more than 5 points apart the higher wins",
    E.pickBest([ev("a", 100, 66), ev("b", 200, 72)], 50).id, "b");
  same("pickBest: a lower verdict never displaces a higher one, however close",
    [[16, 20], [39, 40], [61, 66]].map(([a, b]) => E.pickBest([ev("a", 100, a), ev("b", 200, b)], 50).id), ["b", "b", "b"]);
  same("no upcoming events", [E.pickNext(list, 1e6), E.pickBest([], 0)], [null, null]);
}

// ---- buildForecast with a fake network and storage ------------------------
{
  const LAT = 47.61, LON = -122.33;
  const NOW = Date.parse("2026-12-22T22:00:00Z");
  const MIDNIGHT = Date.parse("2026-12-22T08:00:00Z") / 1000;

  // Mid cloud 50% overhead, clear path. `shiftH` moves a location's midnight.
  function location(cover, shiftH = 0, members = 51) {
    const time = Array.from({ length: 144 }, (_, i) => MIDNIGHT + (i + shiftH) * 3600);
    const hourly = { time };
    for (let m = 0; m < members; m++) {
      const suffix = m ? "_member" + String(m).padStart(2, "0") : "";
      for (const layer of ["low", "mid", "high"])
        hourly[`cloud_cover_${layer}${suffix}`] = time.map(() => cover[layer] || 0);
    }
    return { timezone: "America/Los_Angeles", utc_offset_seconds: -28800, hourly };
  }
  const clearPath = [1, 2, 3, 4, 5, 6].map(i => location({}, i > 3 ? -1 : 0));
  const good = [location({ mid: 50 }), ...clearPath];
  const airOk = [0, 1, 2].map(() => ({ hourly: { time: good[0].hourly.time.slice(0, 120), aerosol_optical_depth: Array(120).fill(0.1) } }));
  const reply = (body, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });

  function world({ ens = reply(good), air = reply(airOk), storage = "memory" } = {}) {
    const calls = [], data = new Map();
    const localStorage = storage === "memory"
      ? { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } }
      : { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
    const w = { calls, data, ens, air };
    w.engine = loadEngine({
      ...(storage === "absent" ? {} : { localStorage }),
      fetch: url => { calls.push(url); return url.includes("ensemble-api") ? w.ens() : w.air(); },
    });
    w.run = (now = NOW, lat = LAT, lon = LON) => w.engine.buildForecast(lat, lon, now);
    return w;
  }
  const failure = promise => promise.then(() => null, e => e.message);

  const w = world();
  const first = await w.run();
  check("forecast: one ensemble and one air request", w.calls.length === 2);
  check("forecast: about 10 events, all scored", first.events.length >= 9 &&
    first.events.every(e => e.members === 51 && e.verdict === "likely" && e.reason === "lit" && !e.hazy && e.path === 100));
  same("forecast: event keys", first.events[0].key, "sunset|2026-12-22");
  same("forecast: event fields", Object.keys(first.events[0]).sort(), ["aod", "chance", "clouds", "early", "hazy",
    "key", "kind", "leadHours", "median", "members", "p25", "p75", "pPlain", "pSome", "path", "peakMs",
    "reason", "sunMs", "trend", "verdict", "winEndMs", "winStartMs"]);
  same("forecast: early flag follows lead time", first.events.every(e => e.early === (e.leadHours > 72)), true);

  const days = url => new URL(url).searchParams.get("forecast_days");
  same("requests: one extra day of clouds, not of haze",
    [days(w.calls.find(u => u.includes("ensemble-api"))), days(w.calls.find(u => u.includes("air-quality-api")))], ["6", "5"]);
  const lateNow = Date.parse("2026-12-23T07:30:00Z"); // 23:30 local
  const late = await world().run(lateNow);
  same("late in the evening the full 5 days are still covered",
    [late.events.length, late.events.every(e => e.aod != null)], [w.engine.listSunEvents(LAT, LON, lateNow).length, true]);

  const again = await w.run(NOW + 29 * 60000);
  check("cache: no request within 30 min, same numbers", w.calls.length === 2 && again.fromCache &&
    JSON.stringify(again.events) === JSON.stringify(first.events));
  await w.run(NOW + 31 * 60000);
  check("cache: expires after 30 min", w.calls.length === 4);

  w.ens = reply([location({}), ...clearPath]); // clouds gone: chance falls
  const early = await w.run(NOW + 2 * 3600000);
  check("trend: no baseline younger than 3 h", early.events.every(e => e.trend === null));
  const later = await w.run(NOW + 12 * 3600000);
  const tr = later.events[0].trend;
  check("trend: compares with the earlier visit", tr && tr.from === first.events[0].chance &&
    tr.delta === later.events[0].chance - tr.from && tr.delta < -80 && tr.sinceMs === NOW, JSON.stringify(tr));

  const noAir = await world({ air: reply({ error: true, reason: "down" }, 500) }).run();
  check("air quality failing still gives a forecast", noAir.events.length >= 9 && noAir.events.every(e => e.aod === null));
  const airThrows = await world({ air: async () => { throw new TypeError("network"); } }).run();
  check("air quality unreachable still gives a forecast", airThrows.events.length >= 9);

  same("ensemble error shows the API's reason",
    await failure(world({ ens: reply({ error: true, reason: "Daily limit exceeded" }, 429) }).run()), "Daily limit exceeded");
  same("ensemble error without a JSON body shows the status",
    await failure(world({ ens: async () => ({ ok: false, status: 502, json: async () => { throw new Error("x"); } }) }).run()), "HTTP 502");
  check("single-location object is an error, not an empty sky",
    /no usable data/.test(await failure(world({ ens: reply(location({ mid: 50 })) }).run())));
  check("fewer than 10 members is an error, not a forecast",
    /no usable data/.test(await failure(world({ ens: reply(good.map(() => location({ mid: 50 }, 0, 9))) }).run())));

  for (const storage of ["blocked", "absent"]) {
    const f = await world({ storage }).run();
    check(`works with storage ${storage}`, f.events.length >= 9 && f.events.every(e => e.trend === null));
  }
  const corrupt = world();
  corrupt.data.set("skyColorForecast.cache", "{not json");
  corrupt.data.set("skyColorForecast.trend", '{"47.6,-122.3":[null,5,{"t":1}]}');
  check("corrupt storage is ignored", (await corrupt.run()).events.length >= 9);

  const holes = structuredClone(good);
  for (let m = 1; m <= 5; m++) holes[2].hourly[`cloud_cover_low_member0${m}`].fill(null);
  const partial = await world({ ens: reply(holes) }).run();
  check("members with missing path data are dropped", partial.events.every(e => e.members === (e.kind === "sunset" ? 46 : 51)));

  const polar = world();
  const night = await polar.run(NOW, 69.65, 18.96);
  check("polar night: empty list, nothing fetched", night.events.length === 0 && polar.calls.length === 0);
}

// ---- Translations ---------------------------------------------------------
{
  const I18N = vm.runInNewContext(`(${between("const I18N = {", "\n};").slice("const I18N = ".length)}\n})`);
  const LANGS = vm.runInNewContext(`(${between("const LANGS = [", "];").slice("const LANGS = ".length)}])`);
  const en = Object.keys(I18N.en);
  for (const lang of Object.keys(I18N)) {
    const keys = new Set(Object.keys(I18N[lang]));
    const missing = en.filter(k => !keys.has(k));
    const extra = [...keys].filter(k => !(k in I18N.en));
    check(`i18n ${lang}: same keys as en`, !missing.length && !extra.length,
      missing.length || extra.length ? `missing: ${missing}; extra: ${extra}` : `${keys.size} keys`);
  }
  same("i18n: every selectable language has a table", LANGS.map(l => l.code).sort(), Object.keys(I18N).sort());
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
