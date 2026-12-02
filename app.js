/* Blantyre / Ndirande E2E Mapping - app.js
   Manifest-driven MapLibre map. Reads the static files baked by
   scripts/build-data.mjs (data/manifest.json + data/*.geojson).
   No live API calls happen here. */

"use strict";

const COLORS = {
  osmNew: "#d73f3f",
  osmEdited: "#4c78a8",
  aoi: "#1f9d8f",
};

const ATTRIB = {
  osm: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  esri: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
  oam: 'Drone imagery &copy; <a href="https://openaerialmap.org" target="_blank" rel="noopener">OpenAerialMap</a> / HOTOSM',
};

// Base style: two raster basemaps (OSM visible, Esri hidden). Overlays added after load.
const baseStyle = {
  version: 8,
  sources: {
    "basemap-osm": {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: ATTRIB.osm,
    },
    "basemap-esri": {
      type: "raster",
      tiles: [
        "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 21,
      attribution: ATTRIB.esri,
    },
  },
  layers: [
    { id: "basemap-osm", type: "raster", source: "basemap-osm" },
    { id: "basemap-esri", type: "raster", source: "basemap-esri", layout: { visibility: "none" } },
  ],
};

const map = new maplibregl.Map({
  container: "map",
  style: baseStyle,
  center: [35.037217, -15.771874],
  zoom: 14.3,
  attributionControl: false,
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
map.addControl(
  new maplibregl.AttributionControl({ compact: true, customAttribution: ATTRIB.oam }),
  "bottom-right"
);

const $ = (sel) => document.querySelector(sel);

// ---------------------------------------------------------------------------
// Boot: load manifest, then wire everything.
// ---------------------------------------------------------------------------
map.on("load", async () => {
  // The sidebar (collapse/expand) must work even if data fails to load.
  wireSidebar();

  let manifest;
  try {
    const res = await fetch("data/manifest.json");
    if (!res.ok) throw new Error("HTTP " + res.status);
    manifest = await res.json();
  } catch (err) {
    console.error("Could not load manifest:", err);
    showError("Could not load map data. Check that data/manifest.json and the required GeoJSON files are present, then reload.");
    return;
  }

  if (Array.isArray(manifest.bbox)) {
    map.fitBounds(
      [
        [manifest.bbox[0], manifest.bbox[1]],
        [manifest.bbox[2], manifest.bbox[3]],
      ],
      { padding: 30, duration: 0 }
    );
  }

  try {
    addOamLayers(manifest.oam || []);
    await addDroneAois();
    await addOsmThematicLayers(manifest);
    wireLayerControls();
  } catch (err) {
    console.error("Layer setup failed:", err);
    showError("Some map layers failed to load. Check the console for details.");
  }

  populateMeta(manifest);
});

// Show a dismissible error banner over the map.
function showError(msg) {
  let el = document.getElementById("map-error");
  if (!el) {
    el = document.createElement("div");
    el.id = "map-error";
    el.className = "map-error";
    el.setAttribute("role", "alert");
    document.getElementById("map").appendChild(el);
  }
  el.textContent = msg;
}

// ---------------------------------------------------------------------------
// OpenAerialMap raster overlays
// ---------------------------------------------------------------------------
const oamLayerIds = [];
function addOamLayers(oam) {
  // Ignore stale fallback imagery outside the current Ndirande map extent.
  const mapBounds = map.getBounds();
  const relevant = (oam || []).filter((cap) => {
    if (!Array.isArray(cap.bbox) || cap.bbox.length !== 4) return false;
    const [west, south, east, north] = cap.bbox;
    return east >= mapBounds.getWest() && west <= mapBounds.getEast() &&
      north >= mapBounds.getSouth() && south <= mapBounds.getNorth();
  });
  relevant.forEach((cap, i) => {
    const sid = "oam-" + i;
    map.addSource(sid, {
      type: "raster",
      tiles: [cap.tms],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 22,
      bounds: cap.bbox, // restrict requests to the footprint
      attribution: ATTRIB.oam,
    });
    map.addLayer({ id: sid, type: "raster", source: sid, paint: { "raster-fade-duration": 200 } });
    oamLayerIds.push(sid);
  });
  const c = $("#oam-count");
  if (c) c.textContent = relevant.length ? `(${relevant.length})` : "";
}

// ---------------------------------------------------------------------------
// Drone flight AOIs
// ---------------------------------------------------------------------------
async function addDroneAois() {
  map.addSource("drone-aois", { type: "geojson", data: "data/drone-aois.geojson" });
  map.addLayer({
    id: "drone-aoi-fill",
    type: "fill",
    source: "drone-aois",
    paint: { "fill-color": COLORS.aoi, "fill-opacity": 0.08 },
  });
  map.addLayer({
    id: "drone-aoi-line",
    type: "line",
    source: "drone-aois",
    paint: { "line-color": COLORS.aoi, "line-width": 2, "line-dasharray": [3, 2] },
  });
}

// ---------------------------------------------------------------------------
// Ndirande OSM thematic layers: buildings, roads and points of interest.
// Each dataset is loaded separately so it can be switched on/off independently.
// ---------------------------------------------------------------------------
async function addOsmThematicLayers(manifest) {
  const datasets = [
    { key: "buildings", url: "data/buildings.geojson", color: "#d97706" },
    { key: "roads", url: "data/roads.geojson", color: "#2563eb" },
    { key: "pois", url: "data/pois.geojson", color: "#7c3aed" },
  ];

  for (const item of datasets) {
    const response = await fetch(item.url);
    if (!response.ok) throw new Error(`Could not load ${item.url} (HTTP ${response.status})`);
    const data = await response.json();
    const sourceId = `osm-${item.key}`;
    map.addSource(sourceId, { type: "geojson", data });

    if (item.key === "buildings") {
      map.addLayer({
        id: "osm-buildings-fill", type: "fill", source: sourceId,
        filter: ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false],
        paint: { "fill-color": item.color, "fill-opacity": 0.30 },
      });
      map.addLayer({
        id: "osm-buildings-line", type: "line", source: sourceId,
        filter: ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false],
        paint: { "line-color": "#92400e", "line-width": 0.8, "line-opacity": 0.9 },
      });
      map.addLayer({
        id: "osm-buildings-point", type: "circle", source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 3, "circle-color": item.color, "circle-stroke-color": "#fff", "circle-stroke-width": 0.7 },
      });
      bindPopup("osm-buildings-fill", osmPopupHtml);
      bindPopup("osm-buildings-point", osmPopupHtml);
    }

    if (item.key === "roads") {
      map.addLayer({
        id: "osm-roads", type: "line", source: sourceId,
        paint: {
          "line-color": [
            "match", ["get", "highway"],
            "motorway", "#b91c1c", "trunk", "#c2410c", "primary", "#ea580c",
            "secondary", "#d97706", "tertiary", "#ca8a04",
            "residential", "#2563eb", "unclassified", "#64748b",
            "service", "#94a3b8", "#475569"
          ],
          "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 16, 3.2],
          "line-opacity": 0.9,
        },
      });
      bindPopup("osm-roads", osmPopupHtml);
    }

    if (item.key === "pois") {
      map.addLayer({
        id: "osm-pois-fill", type: "fill", source: sourceId,
        filter: ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false],
        paint: { "fill-color": item.color, "fill-opacity": 0.18 },
      });
      map.addLayer({
        id: "osm-pois-line", type: "line", source: sourceId,
        filter: ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false],
        paint: { "line-color": item.color, "line-width": 1.5 },
      });
      map.addLayer({
        id: "osm-pois-points", type: "circle", source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 5, "circle-color": item.color, "circle-stroke-color": "#fff", "circle-stroke-width": 1.2 },
      });
      bindPopup("osm-pois-fill", osmPopupHtml);
      bindPopup("osm-pois-points", osmPopupHtml);
    }
  }

  // Start with each thematic layer visible unless its matching checkbox exists
  // and is explicitly unchecked. The legacy "lyr-osm" checkbox remains supported.
  const legacy = document.getElementById("lyr-osm");
  const layerGroups = {
    buildings: ["osm-buildings-fill", "osm-buildings-line", "osm-buildings-point"],
    roads: ["osm-roads"],
    pois: ["osm-pois-fill", "osm-pois-line", "osm-pois-points"],
  };
  for (const [key, ids] of Object.entries(layerGroups)) {
    const control = document.getElementById(`lyr-${key}`);
    const visible = control ? control.checked : (legacy ? legacy.checked : true);
    setVisibility(ids, visible);
  }
}

// ---------------------------------------------------------------------------
// ChatMap point datasets
// ---------------------------------------------------------------------------
async function addChatmap(key, url, color) {
  const sid = "chatmap-" + key;
  map.addSource(sid, { type: "geojson", data: url });
  map.addLayer({
    id: sid,
    type: "circle",
    source: sid,
    paint: {
      "circle-radius": 6,
      "circle-color": color,
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 2,
    },
  });
  bindPopup(sid, chatmapPopupHtml);
}

// ---------------------------------------------------------------------------
// Popups
// ---------------------------------------------------------------------------
function bindPopup(layerId, htmlFn) {
  map.on("click", layerId, (e) => {
    const f = e.features && e.features[0];
    if (!f) return;
    new maplibregl.Popup({ closeButton: true, maxWidth: "300px" })
      .setLngLat(popupAnchor(f, e.lngLat))
      .setHTML(htmlFn(f))
      .addTo(map);
  });
  map.on("mouseenter", layerId, () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", layerId, () => (map.getCanvas().style.cursor = ""));
}

// For point features, anchor on the actual coordinate; otherwise the click point.
function popupAnchor(f, lngLat) {
  if (f.geometry && f.geometry.type === "Point") return f.geometry.coordinates;
  return lngLat;
}

const INTERNAL_KEYS = new Set([
  "id", "type", "timestamp", "version", "changeset", "uid", "user",
  "_created", "_user", "_timestamp", "_version", "_osmId", "meta",
]);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

// Field data for this project is in Malawi (CAT, UTC+2); show timestamps
// in Africa/Blantyre so they do not shift with the viewer's local timezone.
const PROJECT_TZ = "Africa/Blantyre";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Format a real UTC instant (ISO string with Z) in Malawi local time.
function fmtInstant(iso) {
  try {
    return (
      new Date(iso).toLocaleString(undefined, {
        timeZone: PROJECT_TZ, year: "numeric", month: "short", day: "numeric",
        hour: "numeric", minute: "2-digit",
      }) + " CAT"
    );
  } catch {
    return String(iso);
  }
}

// Field-survey timestamps without a timezone are rendered as literal wall-clock
// components so the browser's timezone never shifts them.
function fmtFieldTime(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s || "");
  if (!m) return s ? escapeHtml(s) : "";
  let h = +m[4];
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}, ${h}:${m[5]} ${ap} CAT`;
}

// Render ChatMap media: photos as <img>, videos as <video>, anything else a link.
function mediaHtml(url) {
  if (!url) return "";
  const ext = url.split("?")[0].split(".").pop().toLowerCase();
  if (["mp4", "webm", "mov", "m4v", "ogg"].includes(ext)) {
    return `<video class="popup-img" src="${escapeHtml(url)}" controls preload="metadata"></video>`;
  }
  if (["jpg", "jpeg", "png", "gif", "webp"].includes(ext)) {
    return `<img class="popup-img" src="${escapeHtml(url)}" alt="Field photo" loading="lazy" />`;
  }
  return `<a class="popup-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">Open attachment &nearr;</a>`;
}

function osmPopupHtml(f) {
  const p = f.properties || {};
  const tags = Object.keys(p)
    .filter((k) => !INTERNAL_KEYS.has(k) && p[k] !== "" && p[k] != null)
    .slice(0, 8);

  const title =
    p.name || p.building && "Building" || p.highway && "Road" || p.amenity || p.shop || "OSM feature";

  let rows = tags
    .map((k) => `<tr><td class="k">${escapeHtml(k)}</td><td>${escapeHtml(p[k])}</td></tr>`)
    .join("");

  const osmId = p._osmId || (p.type && p.id ? `${p.type}/${p.id}` : null);
  const osmLink = osmId
    ? `<a class="popup-link" href="https://www.openstreetmap.org/${osmId}" target="_blank" rel="noopener">View on OSM &nearr;</a>`
    : "";

  const badge = p._version
    ? `<span class="popup-badge badge-edited">OSM version ${escapeHtml(p._version)}</span>`
    : '<span class="popup-badge badge-edited">OpenStreetMap feature</span>';

  const meta = [];
  if (p._user) meta.push("by " + escapeHtml(p._user));
  if (p._timestamp) meta.push(fmtInstant(p._timestamp));
  if (p._version) meta.push("v" + p._version);

  return (
    `<p class="popup-title">${escapeHtml(title)}</p>` +
    badge +
    (rows ? `<table class="popup-table">${rows}</table>` : "") +
    (meta.length ? `<p class="popup-meta">${meta.join(" &middot; ")}</p>` : "") +
    osmLink
  );
}

function chatmapPopupHtml(f) {
  const p = f.properties || {};
  const media = mediaHtml(p.file);
  const msg = p.message ? `<p class="popup-msg">${escapeHtml(p.message)}</p>` : "";
  const time = p.time ? `<p class="popup-meta">${fmtFieldTime(p.time)}</p>` : "";
  const ds = p.dataset ? `<p class="popup-title">${escapeHtml(p.dataset)}</p>` : "";
  const body = media + msg + time;
  return ds + (body || '<p class="popup-meta">No details recorded.</p>');
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------
function setVisibility(layerIds, visible) {
  layerIds.forEach((id) => {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  });
}

const OVERLAY_LAYERS = {
  "lyr-oam": () => oamLayerIds,
  "lyr-osm": () => [
    "osm-buildings-fill", "osm-buildings-line", "osm-buildings-point",
    "osm-roads", "osm-pois-fill", "osm-pois-line", "osm-pois-points"
  ],
};

// Basemap + overlay toggles - wired after layers exist.
function wireLayerControls() {
  document.querySelectorAll('input[name="basemap"]').forEach((r) => {
    r.addEventListener("change", () => {
      const osm = r.value === "osm";
      setVisibility(["basemap-osm"], osm);
      setVisibility(["basemap-esri"], !osm);
    });
  });

  Object.entries(OVERLAY_LAYERS).forEach(([inputId, getLayers]) => {
    const el = document.getElementById(inputId);
    if (!el) return;
    el.addEventListener("change", () => setVisibility(getLayers(), el.checked));
  });
}

// Sidebar collapse/expand - wired first, independent of data load.
function wireSidebar() {
  const sidebar = $("#sidebar");
  const openBtn = $("#sidebar-open");
  $("#sidebar-close").addEventListener("click", () => {
    sidebar.classList.add("collapsed");
    openBtn.classList.remove("hidden");
    setTimeout(() => map.resize(), 260);
  });
  openBtn.addEventListener("click", () => {
    sidebar.classList.remove("collapsed");
    openBtn.classList.add("hidden");
    setTimeout(() => map.resize(), 260);
  });
}

// ---------------------------------------------------------------------------
// Populate counts, links, "last updated"
// ---------------------------------------------------------------------------
function populateMeta(m) {
  const setCount = (sel, n) => {
    const el = $(sel);
    if (el && n != null) el.textContent = `(${n.toLocaleString()})`;
  };
  const osm = m.osm || {};
  setCount("#osm-count", osm.count);
  setCount("#buildings-count", osm.buildings_count ?? osm.buildings);
  setCount("#roads-count", osm.roads_count ?? osm.roads);
  setCount("#pois-count", osm.pois_count ?? osm.pois);
  setCount("#aoi-count", m.drone && m.drone.aoi_count);

  const plan = m.plan || {};
  const planLink = $("#plan-link");
  if (planLink && plan.url) {
    planLink.href = plan.url;
    planLink.textContent = plan.name || "HOT Portal plan";
  }

  if (plan.tm) {
    const li = $("#src-tm");
    if (li)
      li.replaceChildren(
        makeLink(plan.tm.url, "Tasking Manager"),
        document.createTextNode(` - mapathon (${Number(plan.tm.percentMapped) || 0}% mapped)`)
      );
  }
  if (plan.field_tm) {
    const li = $("#src-ftm");
    if (li)
      li.replaceChildren(
        makeLink(plan.field_tm.base_url, "Field-TM"),
        document.createTextNode(" - " + (plan.field_tm.name || ""))
      );
  }

  if (m.generated_at) {
    const upd = $("#updated");
    if (upd)
      upd.textContent = `OSM data updated ${fmtInstant(m.generated_at)} - Ndirande drone AOI coverage.`;
  }
}

// Build an anchor with text set safely; only accept http(s) URLs.
function makeLink(href, text) {
  const a = document.createElement("a");
  a.textContent = text;
  if (/^https?:\/\//i.test(href || "")) {
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
  }
  return a;
}
