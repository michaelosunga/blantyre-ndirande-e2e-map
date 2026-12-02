// build-data.mjs - bakes live HOT data sources into static GeoJSON + a manifest.
//
// The published map only ever reads the files this script writes into data/.
// We deliberately do NOT hit the live APIs from the browser on every page load:
// it keeps the map fast, immune to Overpass rate limits / API outages, and
// reproducible. Re-run with `npm run build:data` (or the weekly GitHub Action).
//
// Requires Node 18+ (global fetch). Single dependency: osmtogeojson.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import osmtogeojson from "osmtogeojson";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data");

// --- Constants describing the exercise ------------------------------------
// Ndirande AOIs are read from data/drone-aois.geojson.
// OSM extraction uses the complete drone-AOI polygons, not a fixed Sanur bbox.
const AOI_FILE = path.join(DATA_DIR, "drone-aois.geojson");
const PLAN_ID = "f302da17-95ef-4e13-ba03-7b670e5d170f";
const PLAN_URL = `https://portal.hotosm.org/api/plans/shared/${PLAN_ID}`;
const PLAN_PUBLIC_URL = `https://portal.hotosm.org/en/plan/${PLAN_ID}`;

const WINDOW_DAYS = 7;
// Keep recent OAM captures for the Ndirande AOI extent.
const OAM_MAX_AGE_DAYS = 120;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// OAM's own tile endpoint (tiles.openaerialmap.org) is a 302 redirect that does
// NOT send CORS headers, so MapLibre's fetch-based raster loader is blocked.
// We instead point MapLibre straight at the TiTiler COG endpoint OAM redirects
// to (titiler.hotosm.org sends `access-control-allow-origin: *`), built from the
// imagery's COG url (the meta `uuid` field).
function titilerTms(cogUrl) {
  return (
    "https://titiler.hotosm.org/cog/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?url=" +
    encodeURIComponent(cogUrl)
  );
}

// No Sanur imagery fallback: if Ndirande has no OAM capture, show no OAM layer.
const OAM_FALLBACK = [];

// --- Small helpers ---------------------------------------------------------
// A descriptive User-Agent is required: Overpass (and good API etiquette)
// reject Node's default UA with HTTP 406.
const USER_AGENT =
  "ndirande-e2e-map/1.0 (HOT humanitarian mapping data build)";

function log(...args) {
  console.log("[build-data]", ...args);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, init = {}) {
  const headers = { "User-Agent": USER_AGENT, ...(init.headers || {}) };
  // Bound every live request so a hung source can't stall the (CI) build.
  const signal = init.signal || AbortSignal.timeout(30000);
  const res = await fetch(url, { ...init, headers, signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

// Keys osmtogeojson copies from OSM element metadata - these are not real tags.
const OSM_META_KEYS = new Set(["id", "type", "timestamp", "version", "changeset", "uid", "user"]);

// True if a feature carries at least one human-meaningful tag (not just metadata).
function hasDisplayTags(props) {
  return Object.keys(props).some((k) => !OSM_META_KEYS.has(k) && !k.startsWith("_"));
}

// Drop continental route relations whose geometry sprawls far beyond the AOI
// (e.g. "Asian Highway 2"). Local Sanur features span well under this threshold.
const MAX_FEATURE_DEG = 0.5;
function featureExtentTooLarge(geom) {
  if (!geom || !geom.coordinates) return false;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const visit = (c) => {
    if (typeof c[0] === "number") {
      if (c[0] < minX) minX = c[0];
      if (c[0] > maxX) maxX = c[0];
      if (c[1] < minY) minY = c[1];
      if (c[1] > maxY) maxY = c[1];
    } else c.forEach(visit);
  };
  visit(geom.coordinates);
  return maxX - minX > MAX_FEATURE_DEG || maxY - minY > MAX_FEATURE_DEG;
}

function writeJSON(name, obj) {
  const file = path.join(DATA_DIR, name);
  fs.writeFileSync(file, JSON.stringify(obj));
  const kb = (fs.statSync(file).size / 1024).toFixed(0);
  log(`wrote ${name} (${kb} KB)`);
}

function featureCollection(features) {
  return { type: "FeatureCollection", features };
}

// --- 1. Portal plan --------------------------------------------------------
// Returns { plan, droneAois, chatmaps, oamFromPlan } extracted from the plan.
async function fetchPlan() {
  log("fetching portal plan ...");
  const plan = await getJSON(PLAN_URL);
  const projects = plan.projects || [];

  const droneAois = [];
  const chatmaps = [];
  let tm = null;
  let fieldTm = null;

  for (const p of projects) {
    const data = p.data || {};
    if (p.app === "drone-tasking-manager" && data.outline && data.outline.geometry) {
      droneAois.push({
        type: "Feature",
        geometry: data.outline.geometry,
        properties: {
          name: data.name || "Drone flight area",
          gsd_cm_px: data.gsd_cm_px ?? null,
          status: data.status || p.status || null,
          source: "Drone Tasking Manager",
        },
      });
    } else if (p.app === "chatmap" && data.id) {
      chatmaps.push({ id: data.id, name: data.name || "ChatMap dataset" });
    } else if (p.app === "tasking-manager" && data.name) {
      tm = {
        project_id: p.project_id,
        name: data.name,
        url: `https://tasks.hotosm.org/projects/${p.project_id}`,
        percentMapped: data.percentMapped ?? null,
        percentValidated: data.percentValidated ?? null,
        organisationName: data.organisationName || null,
      };
    } else if (p.app === "field-tm" && data.id) {
      fieldTm = { id: data.id, name: data.name, base_url: data.base_url || "https://field.hotosm.org" };
    }
  }

  return { plan, droneAois, chatmaps, tm, fieldTm };
}

// --- 2. OpenAerialMap ------------------------------------------------------
async function fetchOAM(bbox) {
  log("fetching OpenAerialMap meta for Ndirande AOI extent ...");
  const oamBbox = `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`;
  const url = `https://api.openaerialmap.org/meta?bbox=${oamBbox}&limit=50&sort=desc&order_by=acquisition_end`;
  let results = [];
  try {
    const data = await getJSON(url);
    results = data.results || [];
  } catch (err) {
    log("OAM meta query failed, using fallback:", err.message);
    return OAM_FALLBACK;
  }
  const cutoff = Date.now() - OAM_MAX_AGE_DAYS * 86400 * 1000;
  const recent = results
    .filter((r) => r.uuid) // COG url, required to build the TiTiler tile URL
    .filter((r) => {
      const t = Date.parse(r.acquisition_end || r.acquisition_start || "");
      return Number.isNaN(t) ? true : t >= cutoff;
    })
    .map((r) => ({
      _id: r._id,
      title: r.title || "Untitled imagery",
      gsd: r.gsd ?? null,
      acquisition_end: r.acquisition_end || r.acquisition_start || null,
      bbox: r.bbox,
      uuid: r.uuid,
      tms: titilerTms(r.uuid),
    }));
  if (recent.length === 0) {
    log("OAM returned no recent captures, using fallback");
    return OAM_FALLBACK;
  }
  log(`OAM: ${recent.length} recent capture(s)`);
  return recent;
}

// --- 3. ChatMap ------------------------------------------------------------
// Each ChatMap response is itself a GeoJSON FeatureCollection (points with a
// `file` photo URL, `message`, `time`). We strip it to a clean collection.
async function fetchChatmap(id, label) {
  log(`fetching ChatMap ${label} (${id}) ...`);
  const data = await getJSON(`https://chatmap.hotosm.org/api/v1/map/${id}`);
  const features = (data.features || []).map((f) => ({
    type: "Feature",
    geometry: f.geometry,
    properties: {
      id: f.properties?.id,
      time: f.properties?.time || null,
      message: f.properties?.message || "",
      file: f.properties?.file || null,
      dataset: data.name || label,
    },
  }));
  return { name: data.name || label, fc: featureCollection(features) };
}

// --- 4. OSM buildings, roads and POIs within the drone AOIs ---------------
function polygonRings(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") return geometry.coordinates || [];
  if (geometry.type === "MultiPolygon") return (geometry.coordinates || []).flat();
  return [];
}

function getAoiPolygons(fc) {
  const polygons = [];
  for (const feature of fc.features || []) {
    for (const ring of polygonRings(feature.geometry)) {
      // Overpass poly filters use "latitude longitude" pairs.
      // Use the outer ring only; holes are not represented by this filter.
      if (!ring || ring.length < 4) continue;
      const coords = ring.map(([lon, lat]) => `${lat} ${lon}`).join(" ");
      polygons.push(coords);
    }
  }
  if (!polygons.length) {
    throw new Error(`No usable Polygon/MultiPolygon geometries found in ${AOI_FILE}`);
  }
  return polygons;
}

function aoiBounds(fc) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  const visit = (coords) => {
    if (typeof coords[0] === "number") {
      const [lon, lat] = coords;
      west = Math.min(west, lon); east = Math.max(east, lon);
      south = Math.min(south, lat); north = Math.max(north, lat);
    } else coords.forEach(visit);
  };
  for (const feature of fc.features || []) {
    if (feature.geometry?.coordinates) visit(feature.geometry.coordinates);
  }
  if (![west, south, east, north].every(Number.isFinite)) {
    throw new Error("Could not calculate bounds from drone AOIs");
  }
  return { west, south, east, north };
}

async function fetchOSMForAois(aoiFc) {
  const polygons = getAoiPolygons(aoiFc);
  const since = new Date(Date.now() - WINDOW_DAYS * 86400 * 1000)
    .toISOString().replace(/\\.\\d{3}Z$/, "Z");

  // Fetch the full existing OSM inventory, not only edits from the last 7 days.
  // Separate filters keep the Overpass response focused on useful map features.
  const statements = [];
  for (const poly of polygons) {
    statements.push(`nwr["building"](poly:"${poly}");`);
    statements.push(`nwr["highway"](poly:"${poly}");`);
    statements.push(`nwr[~"^(amenity|shop|office|leisure|tourism|historic|healthcare|public_transport|craft|emergency|sport|club)$"~"."](poly:"${poly}");`);
  }
  const ql = `[out:json][timeout:180];(${statements.join("")});out geom meta;`;
  log(`fetching all OSM buildings, roads and POIs across ${polygons.length} AOI polygon(s) ...`);

  let osm = null;
  let lastErr = null;
  outer: for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": USER_AGENT,
          },
          body: "data=" + encodeURIComponent(ql),
          signal: AbortSignal.timeout(210000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        osm = await res.json();
        log(`Overpass ok via ${endpoint} (${(osm.elements || []).length} elements)`);
        break outer;
      } catch (err) {
        lastErr = err;
        log(`Overpass failed via ${endpoint} (attempt ${attempt}): ${err.message}`);
        if (attempt === 1) await sleep(5000);
      }
    }
  }
  if (!osm) throw lastErr || new Error("All Overpass endpoints failed");

  const raw = osmtogeojson(osm).features;
  const displayable = raw.filter((f) =>
    !featureExtentTooLarge(f.geometry) &&
    !(f.geometry?.type === "Point" && !hasDisplayTags(f.properties || {}))
  );

  const isBuilding = (p) => p.building && p.building !== "no";
  const isRoad = (p) => p.highway && p.highway !== "no";
  const poiKeys = [
    "amenity", "shop", "office", "leisure", "tourism", "historic",
    "healthcare", "public_transport", "craft", "emergency", "sport", "club"
  ];
  const isPoi = (p) => poiKeys.some((key) => p[key] && p[key] !== "no");

  const buildings = displayable.filter((f) => isBuilding(f.properties || {}));
  const roads = displayable.filter((f) => isRoad(f.properties || {}));
  const pois = displayable.filter((f) => isPoi(f.properties || {}));

  // Preserve OSM metadata for attribution and feature popups.
  const topUsers = {};
  let created = 0;
  for (const f of displayable) {
    const p = f.properties || (f.properties = {});
    const meta = p.meta || {};
    const version = Number(p.version ?? meta.version ?? 0);
    p._created = version === 1;
    if (p._created) created++;
    p._user = p.user || meta.user || null;
    p._timestamp = p.timestamp || meta.timestamp || null;
    p._version = version || null;
    if (p._user) topUsers[p._user] = (topUsers[p._user] || 0) + 1;
    p._osmId = f.id || (p.type && p.id ? `${p.type}/${p.id}` : null);
  }
  const top = Object.entries(topUsers).sort((a, b) => b[1] - a[1])
    .slice(0, 5).map(([user, count]) => ({ user, count }));

  return {
    all: featureCollection(displayable),
    buildings: featureCollection(buildings),
    roads: featureCollection(roads),
    pois: featureCollection(pois),
    count: displayable.length,
    buildingCount: buildings.length,
    roadCount: roads.length,
    poiCount: pois.length,
    created,
    topUsers: top,
    since,
  };
}

// --- Main ------------------------------------------------------------------
async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const generated_at = new Date().toISOString();

  // Use the existing local drone AOIs as the extraction boundary.
  if (!fs.existsSync(AOI_FILE)) {
    throw new Error(`Missing ${AOI_FILE}. Place the Ndirande drone AOIs there first.`);
  }
  const aoiFc = JSON.parse(fs.readFileSync(AOI_FILE, "utf8"));
  if (aoiFc.type !== "FeatureCollection" || !Array.isArray(aoiFc.features)) {
    throw new Error("drone-aois.geojson must be a GeoJSON FeatureCollection");
  }
  const bbox = aoiBounds(aoiFc);
  const center = [(bbox.west + bbox.east) / 2, (bbox.south + bbox.north) / 2];
  log(`Ndirande AOI extent: ${JSON.stringify(bbox)} (${aoiFc.features.length} AOI features)`);

  // Fetch plan metadata for any Ndirande ChatMaps. The plan API may return
  // 404 when a plan is not publicly shared or its shared endpoint is unavailable.
  // This is optional: local drone AOIs are authoritative for this data build,
  // and OSM extraction must continue even if Portal metadata cannot be fetched.
  let plan = { name: "Ndirande • E2E Mapping" };
  let chatmaps = [];
  let tm = null;
  let fieldTm = null;
  try {
    const portalData = await fetchPlan();
    plan = portalData.plan || plan;
    chatmaps = portalData.chatmaps || [];
    tm = portalData.tm || null;
    fieldTm = portalData.fieldTm || null;
  } catch (err) {
    log(`Portal plan metadata unavailable (${err.message}). Continuing with local AOIs and OSM extraction.`);
  }

  const oam = await fetchOAM(bbox);

  let infra = { name: "Critical infrastructure", fc: featureCollection([]) };
  let inter = { name: "Intersections", fc: featureCollection([]) };
  let infraEntry = null;
  let interEntry = null;
  const infraCandidate = chatmaps.find((c) => /infra/i.test(c.name));
  const interCandidate = chatmaps.find((c) => /intersection/i.test(c.name));
  if (infraCandidate) {
    infraEntry = infraCandidate;
    infra = await fetchChatmap(infraEntry.id, "Critical infrastructure");
  }
  if (interCandidate) {
    interEntry = interCandidate;
    inter = await fetchChatmap(interEntry.id, "Intersections");
  }

  const osm = await fetchOSMForAois(aoiFc);

  // Keep osm-recent.geojson for compatibility with the existing app.js.
  // The thematic files are available for separate layers in a later app.js update.
  writeJSON("osm-recent.geojson", osm.all);
  writeJSON("buildings.geojson", osm.buildings);
  writeJSON("roads.geojson", osm.roads);
  writeJSON("pois.geojson", osm.pois);
  writeJSON("chatmap-infrastructure.geojson", infra.fc);
  writeJSON("chatmap-intersections.geojson", inter.fc);

  const manifest = {
    generated_at,
    window_days: null,
    osm_since: null,
    bbox: [bbox.west, bbox.south, bbox.east, bbox.north],
    center,
    plan: {
      name: plan.name || "Ndirande • E2E Mapping",
      url: PLAN_PUBLIC_URL,
      tm,
      field_tm: fieldTm,
    },
    oam,
    chatmap: {
      infrastructure: { id: infraEntry?.id || null, name: infra.name, count: infra.fc.features.length },
      intersections: { id: interEntry?.id || null, name: inter.name, count: inter.fc.features.length },
    },
    osm: {
      count: osm.count,
      buildings_count: osm.buildingCount,
      roads_count: osm.roadCount,
      pois_count: osm.poiCount,
      created_count: osm.created,
      top_users: osm.topUsers,
      extraction_boundary: "data/drone-aois.geojson",
    },
    drone: { aoi_count: aoiFc.features.length },
  };
  writeJSON("manifest.json", manifest);

  log("done.");
  log(`  OSM total: ${osm.count}`);
  log(`  Buildings: ${osm.buildingCount}`);
  log(`  Roads: ${osm.roadCount}`);
  log(`  POIs: ${osm.poiCount}`);
  log(`  Drone AOIs: ${aoiFc.features.length}`);
}

main().catch((err) => {
  console.error("[build-data] FAILED:", err);
  process.exit(1);
});
