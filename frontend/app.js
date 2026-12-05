(() => {
  "use strict";

  const AREA_PER_HECTARE_M2 = 10000;
  const AREA_PER_ACRE_M2 = 4046.8564224;
  const STORAGE_KEY = "fieldwise.records.v1";
  const AUTH_KEY = "fieldwise.auth.v1";
  const TRACK_DRAFT_KEY = "fieldwise.track-draft.v1";
  const WEATHER_KEY = "fieldwise.weather.v1";
  const config = window.FIELDWISE_CONFIG || {};
  const main = document.querySelector("#main-content");
  const toast = document.querySelector("#toast");
  const connection = document.querySelector("#connection-status");
  const accountDialog = document.querySelector("#account-dialog");
  let view = "home";
  let toastTimer;
  let gpsWatchId = null;
  let gpsPoints = [];
  let gpsTracePoints = [];
  let gpsCurrentPoint = null;
  let gpsAccuracy = null;
  let gpsCaptureIncomplete = false;
  let gpsBoundaryClosed = false;
  let gpsBoundaryMessage = "";
  let movementWatchId = null;
  let movementTimerId = null;
  let movementDraft = loadMovementDraft();
  let movementPoints = movementDraft ? movementDraft.points : [];
  let movementDistanceM = movementDraft ? movementDraft.distanceM : 0;
  let movementStartedAt = movementDraft ? movementDraft.startedAt : null;
  let movementElapsedMs = movementDraft ? movementDraft.elapsedMs || 0 : 0;
  let movementSessionStartedAt = null;
  let movementLastPoint = movementDraft
    ? movementDraft.lastPoint || movementDraft.points[movementDraft.points.length - 1]
    : null;
  let movementTitle = movementDraft ? movementDraft.title : "Field walk";
  let movementAccuracy = null;
  let movementError = "";
  let records = loadRecords();
  let weather = loadWeather();
  let weatherError = "";
  let weatherLoading = false;
  let auth = readAuth();
  let measureResult = null;
  let plannerResult = null;

  function loadRecords() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch (error) {
      console.error("Could not read saved field records.", error);
      return [];
    }
  }

  function persistRecords() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
      return true;
    } catch (error) {
      console.error("Could not save field records.", error);
      notify("Storage is full. Export or remove records before saving more.");
      return false;
    }
  }

  function readAuth() {
    try {
      return JSON.parse(localStorage.getItem(AUTH_KEY) || "null");
    } catch (error) {
      console.error("Could not read sign-in session.", error);
      return null;
    }
  }

  function loadMovementDraft() {
    try {
      const draft = JSON.parse(localStorage.getItem(TRACK_DRAFT_KEY) || "null");
      if (!draft || !Array.isArray(draft.points) || !draft.startedAt) return null;
      return draft;
    } catch (error) {
      console.error("Could not restore the unfinished GPS track.", error);
      return null;
    }
  }

  function loadWeather() {
    try {
      const saved = JSON.parse(localStorage.getItem(WEATHER_KEY) || "null");
      return saved && Array.isArray(saved.days) ? saved : null;
    } catch (error) {
      console.error("Could not read the last saved forecast.", error);
      return null;
    }
  }

  function saveWeatherSnapshot(snapshot) {
    try {
      localStorage.setItem(WEATHER_KEY, JSON.stringify(snapshot));
    } catch (error) {
      console.error("Could not cache the latest forecast.", error);
    }
  }

  function weatherAge(value) {
    const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
    if (!Number.isFinite(minutes)) return "previously";
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  }

  function visibleRecords() {
    const userId = auth && auth.user ? auth.user.id : null;
    return records.filter(record => !record.userId || (userId && record.userId === userId));
  }

  function notify(message) {
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function formatNumber(value, digits = 2) {
    return Number(value).toLocaleString(undefined, { maximumFractionDigits: digits });
  }

  function updateConnection() {
    const online = navigator.onLine;
    connection.classList.toggle("offline", !online);
    connection.querySelector("span").textContent = online ? "Online" : "Offline";
  }

  function getAreaM2(shape, data) {
    const n = key => Number(data[key]);
    switch (shape) {
      case "rectangle": return n("length") * n("width");
      case "square": return n("side") ** 2;
      case "triangle": return n("base") * n("height") / 2;
      case "circle": return Math.PI * (n("radius") ** 2);
      case "polygon": return polygonArea(data.coordinates);
      default: return NaN;
    }
  }

  function polygonArea(coordinates) {
    if (!Array.isArray(coordinates) || coordinates.length < 3) return NaN;
    const origin = coordinates[0];
    let twiceArea = 0;
    for (let index = 0; index < coordinates.length; index += 1) {
      const first = coordinates[index];
      const second = coordinates[(index + 1) % coordinates.length];
      const firstX = (first.longitude - origin.longitude) * Math.PI / 180 *
        6371008.8 * Math.cos(origin.latitude * Math.PI / 180);
      const firstY = (first.latitude - origin.latitude) * Math.PI / 180 * 6371008.8;
      const secondX = (second.longitude - origin.longitude) * Math.PI / 180 *
        6371008.8 * Math.cos(origin.latitude * Math.PI / 180);
      const secondY = (second.latitude - origin.latitude) * Math.PI / 180 * 6371008.8;
      twiceArea += firstX * secondY - secondX * firstY;
    }
    return Math.abs(twiceArea) / 2;
  }

  function getPerimeterM(shape, data, coordinates) {
    if (shape === "rectangle") return 2 * (Number(data.length) + Number(data.width));
    if (shape === "square") return 4 * Number(data.side);
    if (shape === "circle") return 2 * Math.PI * Number(data.radius);
    if (shape !== "polygon" || coordinates.length < 3) return null;
    return coordinates.reduce((sum, point, index) =>
      sum + distanceMetres(point, coordinates[(index + 1) % coordinates.length]), 0);
  }

  function boundaryPreviewSvg() {
    if (!gpsTracePoints.length) {
      return `<div class="gps-boundary-empty">The perimeter line will appear here when the starting point is recorded.</div>`;
    }
    const trace = gpsTracePoints.slice();
    const lastTracePoint = trace[trace.length - 1];
    if (gpsCurrentPoint && distanceMetres(lastTracePoint, gpsCurrentPoint) >= 0.5) trace.push(gpsCurrentPoint);
    if (gpsBoundaryClosed && gpsPoints.length >= 3) trace.push(gpsPoints[0]);

    const origin = trace[0];
    const cosine = Math.cos(origin.latitude * Math.PI / 180);
    const projected = trace.map(point => ({
      source: point,
      x: (point.longitude - origin.longitude) * Math.PI / 180 * 6371008.8 * cosine,
      y: (origin.latitude - point.latitude) * Math.PI / 180 * 6371008.8
    }));
    const minX = Math.min(...projected.map(point => point.x));
    const maxX = Math.max(...projected.map(point => point.x));
    const minY = Math.min(...projected.map(point => point.y));
    const maxY = Math.max(...projected.map(point => point.y));
    const width = 300;
    const height = 170;
    const margin = 20;
    const scale = Math.min(
      (width - margin * 2) / Math.max(maxX - minX, 1),
      (height - margin * 2) / Math.max(maxY - minY, 1)
    );
    const offsetX = (width - (maxX - minX) * scale) / 2;
    const offsetY = (height - (maxY - minY) * scale) / 2;
    const mapPoint = point => ({
      x: offsetX + (point.x - minX) * scale,
      y: offsetY + (point.y - minY) * scale
    });
    const line = projected.map(point => {
      const mapped = mapPoint(point);
      return `${mapped.x.toFixed(1)},${mapped.y.toFixed(1)}`;
    }).join(" ");
    const start = mapPoint(projected[0]);
    const corners = gpsPoints.map(point => {
      const projectedPoint = {
        x: (point.longitude - origin.longitude) * Math.PI / 180 * 6371008.8 * cosine,
        y: (origin.latitude - point.latitude) * Math.PI / 180 * 6371008.8
      };
      return mapPoint(projectedPoint);
    });
    const cornerMarkers = corners.slice(1).map(point =>
      `<circle class="gps-boundary-corner" cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="4"></circle>`).join("");
    const currentPoint = gpsCurrentPoint
      ? mapPoint({
        x: (gpsCurrentPoint.longitude - origin.longitude) * Math.PI / 180 * 6371008.8 * cosine,
        y: (origin.latitude - gpsCurrentPoint.latitude) * Math.PI / 180 * 6371008.8
      })
      : null;
    return `<svg class="gps-boundary-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${gpsBoundaryClosed ? "Closed farm perimeter" : "Live farm perimeter trace"}">
      <polyline class="gps-boundary-line${gpsBoundaryClosed ? " closed" : ""}" points="${line}"></polyline>
      ${cornerMarkers}
      <circle class="gps-boundary-start" cx="${start.x.toFixed(1)}" cy="${start.y.toFixed(1)}" r="6"></circle>
      ${currentPoint ? `<circle class="gps-boundary-current" cx="${currentPoint.x.toFixed(1)}" cy="${currentPoint.y.toFixed(1)}" r="5"></circle>` : ""}
    </svg>`;
  }

  function areaFields(shape) {
    const field = (name, label, unit = "m") =>
      `<label>${label}<span class="input-wrap"><input name="${name}" type="number" min="0" step="any" required inputmode="decimal"><small>${unit}</small></span></label>`;
    if (shape === "rectangle") return field("length", "Length") + field("width", "Width");
    if (shape === "square") return field("side", "Side length");
    if (shape === "triangle") return field("base", "Base") + field("height", "Perpendicular height");
    if (shape === "circle") return field("radius", "Radius");
    const tracking = gpsWatchId !== null;
    const coordinates = gpsPoints.map(point => `${point.latitude}, ${point.longitude}`).join("\n");
    const startLabel = gpsCaptureIncomplete ? "Continue perimeter walk" : "Start perimeter walk";
    const status = tracking
      ? gpsAccuracy === null
        ? "Waiting for GPS to set the starting point…"
        : `${gpsBoundaryMessage || (gpsPoints.length === 1 ? "Starting point saved. Walk to the first bend." : "Walk the perimeter and add a point at each bend.")} Accuracy ±${formatNumber(gpsAccuracy, 1)} m${gpsAccuracy > 30 ? " (poor signal; wait for a better fix)" : ""}`
      : gpsBoundaryMessage || "Start the GPS walk and follow the full perimeter, or enter at least 3 latitude,longitude points.";
    return `<label class="full-width">Boundary corner points <span class="field-hint">The first GPS fix marks your start. Walk to each bend and tap Add corner. Return near the start and close the boundary. Keep this page open; phone GPS is approximate.</span><textarea name="coordinates" rows="4" placeholder="Corner coordinates will appear here, or enter one latitude,longitude pair per line" ${tracking ? "disabled" : ""}>${escapeHtml(coordinates)}</textarea></label>
      <div class="full-width gps-controls"><button class="button button-secondary" type="button" data-action="gps-start"${tracking ? " disabled" : ""}>${tracking ? "Recording GPS…" : startLabel}</button><button class="button button-secondary" type="button" data-action="gps-corner"${tracking && gpsCurrentPoint ? "" : " disabled"}>Add corner (${gpsPoints.length})</button><button class="button button-secondary gps-close-button" type="button" data-action="gps-stop"${tracking ? "" : " disabled"}>Finish &amp; close boundary</button></div>
      <div class="full-width gps-boundary-preview" aria-label="Perimeter drawing">${boundaryPreviewSvg()}</div>
      <p class="full-width gps-status" role="status" aria-live="polite">${escapeHtml(status)}</p>`;
  }

  function renderHome() {
    const userRecords = visibleRecords();
    const areaTotal = userRecords.filter(record => record.type === "measurement")
      .reduce((sum, record) => sum + (Number(record.payload.areaHa) || 0), 0);
    const recent = userRecords.slice().sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).slice(0, 3);
    return `<section class="welcome">
      <div><p class="eyebrow">YOUR FARM, AT A GLANCE</p><h1>Good day,<br><span>farmer.</span></h1>
      <p class="welcome-copy">Measure confidently. Plan your next field day.</p></div>
      <div class="sun-art" aria-hidden="true"><span>☀</span><i></i><b></b></div>
    </section>
    <section class="weather-card">
      <div class="weather-heading"><div><p class="eyebrow">LOCAL FORECAST</p><h2>${weather ? escapeHtml(weather.location) : "Field weather"}</h2></div>
        <button class="text-button" type="button" data-action="weather">${weatherLoading ? "Loading…" : "Update ↗"}</button></div>
      ${weather ? `<div class="weather-summary"><span class="weather-icon">${weather.icon}</span><div><strong>${weather.temperature}°</strong><span>${escapeHtml(weather.description)}</span></div><div class="weather-extra"><span>Rain chance ${weather.rain}%</span><span>UV ${weather.uv}</span><span>Sun ${weather.sunshineHours}h</span></div></div>
        <div class="forecast-strip">${weather.days.map(day => `<div class="forecast-day"><span>${day.day}</span><span>${day.icon}</span><strong>${day.high}°</strong><small>${day.low}° · ${day.rain}%</small><small>☼ ${day.sunshine}h</small></div>`).join("")}</div>
        <div class="weather-footer"><span>Sunrise ${weather.sunrise}</span><span>Sunset ${weather.sunset}</span><span>${weather.fetchedAt ? `Updated ${weatherAge(weather.fetchedAt)}` : "7-day forecast"}</span></div>
        <div class="weather-attribution">Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a></div>
        ${weatherError ? `<p class="weather-warning">Forecast refresh failed: ${escapeHtml(weatherError)} Showing the last saved forecast.</p>` : ""}` :
        `<p class="weather-empty">${weatherError ? escapeHtml(weatherError) : "Allow location access to see your local forecast and daylight."}</p><button class="button button-light" type="button" data-action="weather">Get local forecast</button>`}
    </section>
    <section class="section-block">
      <div class="section-heading"><div><p class="eyebrow">FIELD SNAPSHOT</p><h2>Your progress</h2></div><span class="sync-pill">${userRecords.filter(record => !record.synced).length} to sync</span></div>
      <div class="stat-grid"><article class="stat-card"><span class="stat-icon">▱</span><strong>${formatNumber(areaTotal, 2)}</strong><span>ha measured</span></article>
        <article class="stat-card"><span class="stat-icon">▤</span><strong>${userRecords.length}</strong><span>field records</span></article></div>
    </section>
    <section class="section-block">
      <div class="section-heading"><div><p class="eyebrow">GET STARTED</p><h2>Field tools</h2></div></div>
      <div class="tool-grid">
        <button class="tool-card tool-green" type="button" data-view="measure"><span class="tool-icon">↗</span><strong>Measure a field</strong><small>Shapes, boundaries & row spacing</small><span class="tool-arrow">↗</span></button>
        <button class="tool-card tool-yellow" type="button" data-view="planner"><span class="tool-icon">✳</span><strong>Plan inputs & yield</strong><small>Scale your rate to field size</small><span class="tool-arrow">↗</span></button>
        <button class="tool-card tool-green" type="button" data-view="track"><span class="tool-icon">⌁</span><strong>Track a field walk</strong><small>Record GPS distance offline</small><span class="tool-arrow">↗</span></button>
      </div>
    </section>
    ${recent.length ? `<section class="section-block"><div class="section-heading"><div><p class="eyebrow">RECENT ACTIVITY</p><h2>Latest records</h2></div><button class="text-button" type="button" data-view="fieldbook">See all →</button></div>${recordList(recent)}</section>` : ""}
    <section class="notice-card"><span>✦</span><div><strong>Built for the field, even offline</strong><p>Your measurements stay on this device until you sign in and sync.</p></div></section>`;
  }

  function renderMeasure() {
    return `<section class="page-intro"><p class="eyebrow">FIELD TOOLS · 01</p><h1>Measure your<br><span>field.</span></h1><p>Choose a shape, enter dimensions in metres, or walk the full field perimeter to capture GPS points.</p></section>
      <form id="measure-form" class="panel form-panel">
        <label>Field name<input name="title" type="text" maxlength="80" placeholder="e.g. North plot" required></label>
        <label>Field shape<select name="shape" id="shape-select"><option value="rectangle">Rectangle</option><option value="square">Square</option><option value="triangle">Triangle</option><option value="circle">Circle</option><option value="polygon">Irregular / GPS boundary</option></select></label>
        <div id="shape-fields" class="form-grid">${areaFields("rectangle")}</div>
        <div class="divider"></div>
        <div class="subsection-title"><span class="subsection-icon">↔</span><div><strong>Row layout <span class="optional">OPTIONAL</span></strong><small>Record row length and spacing for planting calculations.</small></div></div>
        <div class="form-grid">${`<label>Row length<span class="input-wrap"><input name="rowLength" type="number" min="0" step="any" inputmode="decimal" placeholder="—"><small>m</small></span></label>
          <label>Within-row spacing<span class="input-wrap"><input name="withinRow" type="number" min="0" step="any" inputmode="decimal" placeholder="—"><small>cm</small></span></label>
          <label>Between-row spacing<span class="input-wrap"><input name="betweenRow" type="number" min="0" step="any" inputmode="decimal" placeholder="—"><small>cm</small></span></label>`}</div>
        <button class="button button-primary button-wide" type="submit">Calculate field area <span>→</span></button>
      </form>
      <div id="measure-result"></div>`;
  }

  function renderTrack() {
    const tracking = movementWatchId !== null;
    const hasDraft = movementPoints.length > 0;
    return `<section class="page-intro"><p class="eyebrow">GPS FIELDWORK · 03</p><h1>Track your<br><span>field walk.</span></h1><p>Record a GPS walking route and distance. Your track stays on this device until you sync it.</p></section>
      <form id="track-form" class="panel form-panel">
        <label>Walk name<input id="track-name" name="title" type="text" maxlength="80" value="${escapeHtml(movementTitle)}" placeholder="e.g. South field patrol" required></label>
        <div id="track-live" class="track-live"></div>
        <div class="track-actions">
          ${tracking ? `<button class="button button-primary button-wide" type="button" data-action="track-stop">Stop & save walk</button>` :
            `<button class="button button-primary button-wide" type="button" data-action="${hasDraft ? "track-resume" : "track-start"}">${hasDraft ? "Resume GPS tracking" : "Start GPS tracking"} <span>→</span></button>`}
          ${hasDraft && !tracking ? `<div class="track-secondary-actions"><button class="button button-secondary" type="button" data-action="track-save">Save current track</button><button class="text-button" type="button" data-action="track-discard">Discard draft</button></div>` : ""}
        </div>
        <p class="helper-note"><span>ⓘ</span> Keep this page open while tracking. GPS accuracy varies with device and surroundings; recorded distance is an estimate, not a survey-grade measurement.</p>
        ${movementError ? `<p class="form-message">${escapeHtml(movementError)}</p>` : ""}
      </form>`;
  }

  function renderPlanner() {
    return `<section class="page-intro"><p class="eyebrow">CROP PLANNER · 02</p><h1>Plan inputs.<br><span>Grow well.</span></h1><p>Scale a label rate to your field. Use the rate and units recommended for your crop and product.</p></section>
      <form id="planner-form" class="panel form-panel">
        <label>Crop or plan name<input name="title" type="text" maxlength="80" placeholder="e.g. Maize — basal fertilizer" required></label>
        <div class="form-grid">
          <label>Field size<input name="area" type="number" min="0.0001" step="any" required inputmode="decimal" placeholder="1"></label>
          <label>Area unit<select name="areaUnit"><option value="ha">Hectares (ha)</option><option value="acre">Acres</option></select></label>
        </div>
        <div class="form-grid">
          <label>Input / output<select name="category"><option>Seed</option><option>Fertilizer</option><option>Pesticide</option><option>Nematicide</option><option>Herbicide</option><option>Fungicide</option><option>Expected yield</option></select></label>
          <label>Rate<input name="rate" type="number" min="0" step="any" required inputmode="decimal" placeholder="e.g. 80"></label>
        </div>
        <div class="form-grid">
          <label>Rate unit<input name="unit" type="text" maxlength="20" placeholder="kg, L, bags…" required></label>
          <label>Reference area<select name="rateBasis"><option value="ha">per hectare</option><option value="acre">per acre</option></select></label>
        </div>
        <p class="helper-note"><span>ⓘ</span> This tool does not recommend application rates. Always follow your product label and local agricultural guidance.</p>
        <button class="button button-primary button-wide" type="submit">Calculate field quantity <span>→</span></button>
      </form>
      <div id="planner-result"></div>
      <section class="notice-card notice-warm"><span>☼</span><div><strong>Crop health tools are coming next</strong><p>Photo-based pest, disease and nutrient checks need a verified diagnosis service. This app will not guess from a photo.</p></div></section>`;
  }

  function recordList(list) {
    return `<div class="record-list">${list.map(record => {
      const measurement = record.type === "measurement";
      const movement = record.type === "movement";
      const date = new Date(record.recordedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
      const detail = measurement
        ? `${formatNumber(record.payload.areaHa, 3)} ha · ${formatNumber(record.payload.areaAcres, 3)} ac`
        : `${escapeHtml(record.payload.category || "Field note")} · ${escapeHtml(record.payload.result || "")}`;
      return `<article class="record-item"><span class="record-icon ${measurement || movement ? "icon-area" : "icon-plan"}">${measurement ? "▱" : movement ? "⌁" : "✳"}</span><div class="record-main"><strong>${escapeHtml(record.title)}</strong><span>${detail}</span></div><div class="record-meta"><span>${date}</span><span class="${record.synced ? "status-synced" : "status-local"}">${record.synced ? "Synced" : "On device"}</span></div></article>`;
    }).join("")}</div>`;
  }

  function renderFieldbook() {
    const userRecords = visibleRecords();
    const sorted = userRecords.slice().sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    return `<section class="page-intro"><p class="eyebrow">YOUR FARM JOURNAL</p><h1>Field<span>book.</span></h1><p>Measurements, field walks, and crop plans saved on this device.</p></section>
      <div class="fieldbook-actions"><button class="button button-secondary" type="button" data-action="sync"${auth ? "" : " disabled"}>Sync records ↻</button><button class="text-button" type="button" data-action="add-note">＋ Add field note</button></div>
      ${sorted.length ? recordList(sorted) : `<div class="empty-state"><span>▤</span><strong>Your fieldbook is ready</strong><p>Save a measurement or add a note to start your farm journal.</p><button class="button button-primary" type="button" data-view="measure">Measure your first field</button></div>`}
      <form id="note-form" class="panel form-panel note-form hidden"><label>Field note<input name="title" type="text" maxlength="80" placeholder="e.g. West field inspection" required></label><label>Details<textarea name="details" rows="3" maxlength="1000" placeholder="What did you observe?"></textarea></label><button class="button button-primary" type="submit">Save note</button></form>
      ${!auth ? `<p class="helper-note">Sign in from ↗ to sync your fieldbook securely with Supabase.</p>` : ""}`;
  }

  function render() {
    const screens = { home: renderHome, measure: renderMeasure, planner: renderPlanner, fieldbook: renderFieldbook, track: renderTrack };
    main.innerHTML = (screens[view] || renderHome)();
    document.querySelectorAll(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    updateConnection();
    if (view === "measure" && measureResult) renderMeasureResult(measureResult);
    if (view === "planner" && plannerResult) renderPlannerResult(plannerResult);
    if (view === "track") updateMovementDisplay();
  }

  function saveRecord(type, title, payload) {
    const record = {
      id: makeId(),
      type,
      title,
      payload,
      recordedAt: new Date().toISOString(),
      userId: auth && auth.user ? auth.user.id : null,
      synced: false
    };
    records.unshift(record);
    if (persistRecords()) return record;
    records.shift();
    return null;
  }

  function makeId() {
    return typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, character => {
        const random = Math.random() * 16 | 0;
        return (character === "x" ? random : (random & 3 | 8)).toString(16);
      });
  }

  function parseCoordinates(text) {
    return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
      const values = line.split(",").map(value => Number(value.trim()));
      if (values.length !== 2 || !values.every(Number.isFinite) ||
        Math.abs(values[0]) > 90 || Math.abs(values[1]) > 180) {
        throw new Error("Enter each point as valid latitude,longitude coordinates.");
      }
      return { latitude: values[0], longitude: values[1] };
    });
  }

  function renderMeasureResult(result) {
    const target = document.querySelector("#measure-result");
    if (!target) return;
    target.innerHTML = `<section class="result-card"><div class="result-topline"><span>FIELD AREA</span><span class="saved-label">${result.saved ? "✓ Saved" : "Not saved"}</span></div>
      <strong>${formatNumber(result.areaHa, 3)} <small>ha</small></strong><div class="result-conversions"><span>${formatNumber(result.areaAcres, 3)} acres</span><span>${formatNumber(result.areaM2, 1)} m²</span></div>
      ${result.perimeterM ? `<div class="result-extra">Boundary length · <b>${formatNumber(result.perimeterM, 1)} m</b></div>` : ""}
      ${result.plantsInField ? `<div class="result-extra">Approx. <b>${formatNumber(result.plantsInField, 0)}</b> planting positions at your row spacing. Actual stand may vary.</div>` : ""}
      ${result.shape === "polygon" ? `<div class="result-extra">Boundary area is an estimate based on GPS or entered coordinates. Phone GPS is not survey-grade.</div>` : ""}
      <button class="button button-light button-wide" type="button" data-view="planner">Plan inputs for this area <span>→</span></button></section>`;
  }

  function renderPlannerResult(result) {
    const target = document.querySelector("#planner-result");
    if (!target) return;
    target.innerHTML = `<section class="result-card"><div class="result-topline"><span>${escapeHtml(result.category).toUpperCase()} · ${escapeHtml(result.title)}</span><span class="saved-label">${result.saved ? "✓ Saved" : "Not saved"}</span></div>
      <strong>${formatNumber(result.quantity, 2)} <small>${escapeHtml(result.unit)}</small></strong>
      <div class="result-conversions">${formatNumber(result.areaHa, 3)} ha · ${formatNumber(result.areaAcres, 3)} acres</div>
      <div class="result-extra">Calculated from ${formatNumber(result.rate, 3)} ${escapeHtml(result.unit)} per ${result.rateBasis === "ha" ? "hectare" : "acre"}. This is arithmetic only, not a product recommendation.</div></section>`;
  }

  function handleMeasure(form) {
    if (gpsWatchId !== null) throw new Error("Finish the perimeter walk before calculating the area.");
    const data = Object.fromEntries(new FormData(form).entries());
    const shape = data.shape;
    let coordinates = [];
    if (shape === "polygon") {
      coordinates = data.coordinates && data.coordinates.trim()
        ? parseCoordinates(data.coordinates)
        : gpsPoints.slice();
    }
    if (shape === "polygon" && coordinates.length < 3) throw new Error("An irregular field needs at least 3 boundary points.");
    const areaM2 = getAreaM2(shape, { ...data, coordinates });
    if (!Number.isFinite(areaM2) || areaM2 <= 0) throw new Error("Enter positive dimensions to calculate the area.");
    const areaHa = areaM2 / AREA_PER_HECTARE_M2;
    const areaAcres = areaM2 / AREA_PER_ACRE_M2;
    const perimeterM = getPerimeterM(shape, data, coordinates);
    const rowLength = Number(data.rowLength) || 0;
    const withinRow = Number(data.withinRow) || 0;
    const betweenRow = Number(data.betweenRow) || 0;
    const plantsInField = withinRow && betweenRow
      ? areaHa * AREA_PER_HECTARE_M2 / ((withinRow / 100) * (betweenRow / 100))
      : 0;
    const record = saveRecord("measurement", data.title.trim(), {
      shape, areaM2, areaHa, areaAcres, perimeterM, coordinates,
      rowLength: rowLength || null,
      withinRowCm: withinRow || null,
      betweenRowCm: betweenRow || null,
      estimatedPlantingPositions: plantsInField || null
    });
    measureResult = { shape, areaM2, areaHa, areaAcres, perimeterM, plantsInField, saved: Boolean(record) };
    renderMeasureResult(measureResult);
    notify(record ? "Field measurement saved on this device." : "Measurement calculated, but could not be saved.");
  }

  function handlePlanner(form) {
    const data = Object.fromEntries(new FormData(form).entries());
    const areaInput = Number(data.area);
    const rate = Number(data.rate);
    if (!Number.isFinite(areaInput) || areaInput <= 0 || !Number.isFinite(rate) || rate < 0) {
      throw new Error("Enter a field size above zero and a valid rate.");
    }
    const areaHa = data.areaUnit === "acre" ? areaInput / (AREA_PER_HECTARE_M2 / AREA_PER_ACRE_M2) : areaInput;
    const areaAcres = areaHa * AREA_PER_HECTARE_M2 / AREA_PER_ACRE_M2;
    const areaInRateUnit = data.rateBasis === "acre" ? areaAcres : areaHa;
    const quantity = areaInRateUnit * rate;
    const record = saveRecord("field_note", data.title.trim(), {
      category: data.category, rate, unit: data.unit.trim(),
      rateBasis: data.rateBasis, areaHa, areaAcres, quantity,
      result: `${formatNumber(quantity, 2)} ${data.unit.trim()}`
    });
    plannerResult = { ...data, quantity, areaHa, areaAcres, saved: Boolean(record) };
    renderPlannerResult(plannerResult);
    notify(record ? "Crop plan saved on this device." : "Calculation ready, but could not be saved.");
  }

  function beginGpsWalk() {
    if (gpsWatchId !== null) return;
    if (!navigator.geolocation) {
      gpsBoundaryMessage = "GPS is not available in this browser.";
      updateGpsControls();
      notify(gpsBoundaryMessage);
      return;
    }
    if (!window.isSecureContext) {
      gpsBoundaryMessage = "GPS needs a secure connection (HTTPS).";
      updateGpsControls();
      notify(gpsBoundaryMessage);
      return;
    }
    if (movementWatchId !== null) stopMovementTracking(false);
    const resume = gpsCaptureIncomplete && gpsPoints.length > 0;
    if (!resume) {
      gpsPoints = [];
      gpsTracePoints = [];
      gpsCurrentPoint = null;
      gpsBoundaryClosed = false;
    }
    gpsAccuracy = null;
    gpsCaptureIncomplete = false;
    gpsBoundaryMessage = "";
    gpsWatchId = navigator.geolocation.watchPosition(position => {
      const { latitude, longitude, accuracy } = position.coords;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        gpsBoundaryMessage = "The device returned an invalid GPS position. Keep the page open and try again.";
        updateGpsControls();
        return;
      }
      gpsAccuracy = Number.isFinite(accuracy) ? accuracy : null;
      const point = { latitude, longitude };
      gpsCurrentPoint = point;
      if (!gpsPoints.length) gpsPoints.push(point);
      const previousTracePoint = gpsTracePoints[gpsTracePoints.length - 1];
      if (!previousTracePoint || distanceMetres(previousTracePoint, point) >= 2) gpsTracePoints.push(point);
      if (gpsPoints.length === 1 && gpsTracePoints.length === 1) {
        gpsBoundaryMessage = "Starting point saved. Walk to each bend and tap Add corner.";
      }
      updateGpsControls();
    }, error => {
      const message = error.code === 1 ? "Location access was denied." : "Could not read GPS location. Try again outside.";
      stopGpsWalk(message);
    }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
    updateGpsControls();
    notify(resume
      ? `Continue the perimeter walk from the last saved location (${gpsPoints.length} corners saved).`
      : "Starting a new GPS perimeter. The first fix marks the start and replaces any entered coordinates.");
  }

  function addGpsCorner() {
    if (gpsWatchId === null || !gpsCurrentPoint || !gpsPoints.length) return;
    const previousCorner = gpsPoints[gpsPoints.length - 1];
    if (distanceMetres(previousCorner, gpsCurrentPoint) < 2) {
      notify("Move at least 2 metres from the previous point before recording this corner.");
      return;
    }
    gpsPoints.push({ ...gpsCurrentPoint });
    gpsBoundaryMessage = `Corner ${gpsPoints.length} recorded. Continue to the next bend.`;
    updateGpsControls();
    notify(gpsBoundaryMessage);
  }

  function updateGpsControls() {
    const tracking = gpsWatchId !== null;
    const startButton = document.querySelector('[data-action="gps-start"]');
    const cornerButton = document.querySelector('[data-action="gps-corner"]');
    const stopButton = document.querySelector('[data-action="gps-stop"]');
    const count = document.querySelector(".gps-count");
    const status = document.querySelector(".gps-status");
    const preview = document.querySelector(".gps-boundary-preview");
    const coordinates = document.querySelector('[name="coordinates"]');
    const shape = document.querySelector("#shape-select");
    const submit = document.querySelector('#measure-form button[type="submit"]');
    if (startButton) {
      startButton.disabled = tracking;
      startButton.textContent = tracking
        ? "Recording GPS…"
        : gpsCaptureIncomplete ? "Continue perimeter walk" : "Start perimeter walk";
    }
    if (cornerButton) {
      cornerButton.disabled = !tracking || !gpsCurrentPoint || !gpsPoints.length;
      cornerButton.textContent = `Add corner (${gpsPoints.length})`;
    }
    if (stopButton) stopButton.disabled = !tracking;
    if (count) count.textContent = String(gpsPoints.length);
    if (coordinates) {
      coordinates.disabled = tracking;
      if (!tracking && gpsPoints.length) {
        coordinates.value = gpsPoints.map(point => `${point.latitude}, ${point.longitude}`).join("\n");
      }
    }
    if (shape) shape.disabled = tracking;
    if (submit) submit.disabled = tracking;
    if (preview) preview.innerHTML = boundaryPreviewSvg();
    if (status) {
      status.textContent = tracking
        ? gpsAccuracy === null
          ? "Waiting for GPS to set the starting point…"
          : `${gpsBoundaryMessage || (gpsPoints.length === 1 ? "Starting point saved. Walk to the first bend." : "Walk the perimeter and add a point at each bend.")} Accuracy ±${formatNumber(gpsAccuracy, 1)} m${gpsAccuracy > 30 ? " (poor signal; wait for a better fix)" : ""}`
        : gpsBoundaryMessage || (gpsPoints.length >= 3
          ? `${gpsPoints.length} boundary points captured. Calculate the area when ready.`
          : "Start the GPS walk and follow the full perimeter, or enter at least 3 latitude,longitude points.");
    }
  }

  function stopGpsWalk(errorMessage = "", showToast = true) {
    if (gpsWatchId !== null) navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
    if (errorMessage) {
      gpsBoundaryMessage = errorMessage;
      gpsCaptureIncomplete = gpsPoints.length > 0;
    } else if (gpsPoints.length >= 3) {
      gpsBoundaryMessage = `Boundary closed to the starting point with ${gpsPoints.length} points. Calculate the area when ready.`;
      gpsCaptureIncomplete = false;
      gpsBoundaryClosed = true;
    } else if (gpsPoints.length) {
      gpsBoundaryMessage = `Only ${gpsPoints.length} boundary point${gpsPoints.length === 1 ? "" : "s"} saved. Continue the perimeter walk to add more.`;
      gpsCaptureIncomplete = true;
    } else {
      gpsBoundaryMessage = "No GPS points captured. Allow location access and try again outdoors.";
      gpsCaptureIncomplete = false;
    }
    if (!gpsCaptureIncomplete && errorMessage) gpsBoundaryClosed = false;
    updateGpsControls();
    if (showToast) notify(gpsBoundaryMessage);
  }

  function distanceMetres(first, second) {
    const radians = value => value * Math.PI / 180;
    const lat1 = radians(first.latitude);
    const lat2 = radians(second.latitude);
    const deltaLat = lat2 - lat1;
    const deltaLon = radians(second.longitude - first.longitude);
    const a = Math.sin(deltaLat / 2) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function movementDurationMs() {
    return movementElapsedMs + (movementSessionStartedAt ? Date.now() - movementSessionStartedAt : 0);
  }

  function formatDuration(milliseconds) {
    const totalSeconds = Math.floor(milliseconds / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return hours
      ? `${hours}h ${String(minutes).padStart(2, "0")}m`
      : `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }

  function movementRouteSvg() {
    if (movementPoints.length < 2) {
      return `<div class="route-empty"><span>⌁</span><p>${movementPoints.length ? "Waiting for more GPS points…" : "Your route will appear here once tracking starts."}</p></div>`;
    }
    const latitudes = movementPoints.map(point => point.latitude);
    const longitudes = movementPoints.map(point => point.longitude);
    const minLat = Math.min(...latitudes);
    const maxLat = Math.max(...latitudes);
    const minLon = Math.min(...longitudes);
    const maxLon = Math.max(...longitudes);
    const latRange = maxLat - minLat || 0.000001;
    const lonRange = maxLon - minLon || 0.000001;
    const points = movementPoints.map(point => {
      const x = 12 + (point.longitude - minLon) / lonRange * 176;
      const y = 12 + (maxLat - point.latitude) / latRange * 176;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    const [startX, startY] = points.split(" ")[0].split(",");
    const [endX, endY] = points.split(" ").slice(-1)[0].split(",");
    return `<svg class="route-svg" viewBox="0 0 200 200" role="img" aria-label="Recorded walking route"><polyline points="${points}"></polyline><circle class="route-start" cx="${startX}" cy="${startY}" r="5"></circle><circle class="route-end" cx="${endX}" cy="${endY}" r="5"></circle></svg>`;
  }

  function updateMovementDisplay() {
    const container = document.querySelector("#track-live");
    if (!container) return;
    const distance = movementDistanceM >= 1000
      ? `${formatNumber(movementDistanceM / 1000, 2)} km`
      : `${formatNumber(movementDistanceM, 0)} m`;
    const tracking = movementWatchId !== null;
    container.innerHTML = `<div class="track-stat-grid"><div><strong>${distance}</strong><span>distance</span></div><div><strong>${formatDuration(movementDurationMs())}</strong><span>walk time</span></div><div><strong>${movementPoints.length}</strong><span>GPS points</span></div></div>
      <div class="route-preview">${movementRouteSvg()}</div>
      <div class="track-state"><span class="track-dot ${tracking ? "tracking" : ""}"></span>${tracking ? `Tracking · GPS accuracy ±${movementAccuracy == null ? "…" : `${movementAccuracy} m`}` : movementPoints.length ? "Track saved as a draft on this device" : "GPS is waiting to start"}</div>`;
  }

  function saveMovementDraft() {
    if (!movementStartedAt || !movementPoints.length) return;
    try {
      localStorage.setItem(TRACK_DRAFT_KEY, JSON.stringify({
        title: movementTitle,
        startedAt: movementStartedAt,
        elapsedMs: movementDurationMs(),
        distanceM: movementDistanceM,
        lastPoint: movementLastPoint,
        points: movementPoints
      }));
    } catch (error) {
      console.error("Could not save the active GPS track.", error);
      movementError = "This device could not save more GPS points. Stop and save the walk.";
      stopMovementTracking(false, false);
      notify(movementError);
    }
  }

  function startMovementTracking(resume) {
    if (!navigator.geolocation) {
      notify("GPS tracking is not available in this browser.");
      return;
    }
    if (!window.isSecureContext) {
      notify("GPS tracking needs a secure connection (HTTPS).");
      return;
    }
    if (movementWatchId !== null) return;
    if (gpsWatchId !== null) stopGpsWalk();
    if (!resume) {
      movementPoints = [];
      movementDistanceM = 0;
      movementElapsedMs = 0;
      movementStartedAt = new Date().toISOString();
      movementLastPoint = null;
      const name = document.querySelector("#track-name");
      movementTitle = name && name.value.trim() ? name.value.trim() : "Field walk";
    } else {
      const name = document.querySelector("#track-name");
      if (name && name.value.trim()) movementTitle = name.value.trim();
    }
    movementError = "";
    movementSessionStartedAt = Date.now();
    movementWatchId = navigator.geolocation.watchPosition(position => {
      const point = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: Math.round(position.coords.accuracy || 0),
        capturedAt: new Date(position.timestamp).toISOString()
      };
      movementAccuracy = point.accuracy;
      const previous = movementLastPoint;
      if (!previous) movementPoints.push(point);
      else {
        const segment = distanceMetres(previous, point);
        if (segment >= 2) {
          movementDistanceM += segment;
          if (movementPoints.length < 5000) movementPoints.push(point);
          movementLastPoint = point;
        }
      }
      if (!previous) movementLastPoint = point;
      saveMovementDraft();
      updateMovementDisplay();
    }, error => {
      movementError = error.code === 1
        ? "Location access was denied. Allow location permission to track a walk."
        : "GPS signal was lost. Your recorded points are saved as a draft.";
      stopMovementTracking(false);
      if (view === "track") {
        render();
        notify(movementError);
      }
    }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    movementTimerId = window.setInterval(updateMovementDisplay, 1000);
    render();
  }

  function stopMovementTracking(save, preserveDraft = true) {
    if (movementWatchId !== null) navigator.geolocation.clearWatch(movementWatchId);
    movementWatchId = null;
    if (movementTimerId !== null) window.clearInterval(movementTimerId);
    movementTimerId = null;
    if (movementSessionStartedAt) {
      movementElapsedMs += Date.now() - movementSessionStartedAt;
      movementSessionStartedAt = null;
    }
    if (save && movementPoints.length >= 2) {
      const name = document.querySelector("#track-name");
      if (name && name.value.trim()) movementTitle = name.value.trim();
      const record = saveRecord("movement", movementTitle, {
        category: "GPS field walk",
        result: `${formatNumber(movementDistanceM / 1000, 2)} km · ${movementPoints.length} GPS points`,
        distanceM: movementDistanceM,
        durationMs: movementElapsedMs,
        points: movementPoints
      });
      if (record) {
        localStorage.removeItem(TRACK_DRAFT_KEY);
        movementPoints = [];
        movementDistanceM = 0;
        movementElapsedMs = 0;
        movementStartedAt = null;
        movementLastPoint = null;
        movementTitle = "Field walk";
        movementError = "";
        notify("GPS field walk saved on this device.");
      } else {
        saveMovementDraft();
      }
    } else if (save && movementPoints.length < 2) {
      movementError = "At least two GPS points are needed to save a walking route.";
      saveMovementDraft();
      notify(movementError);
    } else if (movementPoints.length && preserveDraft) {
      saveMovementDraft();
    }
    if (view === "track") render();
  }

  function weatherDescription(code) {
    const descriptions = {
      0: ["Clear", "☀"], 1: ["Mostly clear", "🌤"], 2: ["Partly cloudy", "⛅"],
      3: ["Overcast", "☁"], 45: ["Fog", "〰"], 48: ["Fog", "〰"],
      51: ["Drizzle", "🌦"], 53: ["Drizzle", "🌦"], 55: ["Heavy drizzle", "🌧"],
      61: ["Light rain", "🌦"], 63: ["Rain", "🌧"], 65: ["Heavy rain", "🌧"],
      71: ["Light snow", "❄"], 73: ["Snow", "❄"], 75: ["Heavy snow", "❄"],
      80: ["Showers", "🌦"], 81: ["Showers", "🌧"], 82: ["Heavy showers", "🌧"],
      95: ["Thunderstorm", "⛈"], 96: ["Thunderstorm", "⛈"], 99: ["Thunderstorm", "⛈"]
    };
    return descriptions[code] || ["Updated", "☁"];
  }

  async function getWeather() {
    if (!navigator.onLine) {
      weatherError = "Forecast needs an internet connection.";
      render();
      return;
    }
    if (!navigator.geolocation) {
      weatherError = "Location is not available in this browser.";
      render();
      return;
    }
    weatherLoading = true;
    weatherError = "";
    render();
    navigator.geolocation.getCurrentPosition(async position => {
      try {
        const { latitude, longitude } = position.coords;
        const params = new URLSearchParams({
          latitude: latitude.toFixed(4),
          longitude: longitude.toFixed(4),
          current: "temperature_2m,precipitation,weather_code",
          daily: "uv_index_max,sunrise,sunset,sunshine_duration,weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
          timezone: "auto",
          forecast_days: "7"
        });
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
        if (!response.ok) throw new Error("Weather provider did not respond. Try again later.");
        const data = await response.json();
        const current = data.current;
        const description = weatherDescription(current.weather_code);
        const sunshineSeconds = Number(data.daily.sunshine_duration && data.daily.sunshine_duration[0]);
        weather = {
          location: `${latitude.toFixed(2)}°, ${longitude.toFixed(2)}°`,
          temperature: Math.round(current.temperature_2m),
          description: description[0],
          icon: description[1],
          rain: Math.round(data.daily.precipitation_probability_max[0] || 0),
          uv: Math.round(data.daily.uv_index_max[0] || 0),
          sunshineHours: Number.isFinite(sunshineSeconds) ? Math.round(sunshineSeconds / 360) / 10 : 0,
          sunrise: new Date(data.daily.sunrise[0]).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          sunset: new Date(data.daily.sunset[0]).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          days: data.daily.time.slice(0, 7).map((date, index) => ({
            day: index === 0 ? "Today" : new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: "short" }),
            icon: weatherDescription(data.daily.weather_code[index])[1],
            high: Math.round(data.daily.temperature_2m_max[index]),
            low: Math.round(data.daily.temperature_2m_min[index]),
            rain: Math.round(data.daily.precipitation_probability_max[index] || 0),
            sunshine: Math.round((Number(data.daily.sunshine_duration && data.daily.sunshine_duration[index]) || 0) / 360) / 10
          })),
          fetchedAt: new Date().toISOString()
        };
        saveWeatherSnapshot(weather);
        weatherError = "";
      } catch (error) {
        console.error("Weather lookup failed.", error);
        weatherError = error.message || "Could not load the forecast.";
      } finally {
        weatherLoading = false;
        if (view === "home") render();
      }
    }, error => {
      weatherLoading = false;
      weatherError = error.code === 1 ? "Allow location access to get the forecast." : "Location could not be read. Try again outside.";
      if (view === "home") render();
    }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
  }

  function openAccount() {
    renderAccount();
    accountDialog.showModal();
  }

  function renderAccount(message = "") {
    const content = document.querySelector("#account-content");
    if (auth && auth.access_token) {
      content.innerHTML = `<p class="eyebrow">SELE ACCOUNT</p><h2>Sync your farmbook</h2><p class="dialog-copy">Signed in as <strong>${escapeHtml(auth.email || "your account")}</strong>.</p>
        <div class="account-stat"><span>${visibleRecords().filter(record => !record.synced).length} records waiting to sync</span><span>🔒 Private to your account</span></div>
        <button class="button button-primary button-wide" type="button" data-action="sync">Sync records ↻</button>
        <button class="button button-secondary button-wide signout-button" type="button" data-action="signout">Sign out</button>`;
      return;
    }
    const configured = Boolean(config.supabaseUrl && config.supabaseAnonKey);
    content.innerHTML = `<p class="eyebrow">BACK UP YOUR FIELDWORK</p><h2>Sync across devices.</h2><p class="dialog-copy">Your data stays on this device until you sign in. Supabase sync needs a project URL and public anon key in <code>config.js</code>.</p>
      ${!configured ? `<div class="config-warning">Add your Supabase URL and anon key in <code>frontend/config.js</code> after setting up the backend.</div>` : ""}
      ${message ? `<p class="form-message">${escapeHtml(message)}</p>` : ""}
      <form id="auth-form"><label>Email<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" minlength="6" autocomplete="current-password" required></label>
        <button class="button button-primary button-wide" type="submit" ${configured ? "" : "disabled"}>Sign in</button>
        <button class="text-button auth-signup" type="button" data-action="signup" ${configured ? "" : "disabled"}>New here? Create an account</button></form>`;
  }

  async function authenticate(email, password, isSignup) {
    const baseUrl = String(config.supabaseUrl || "").replace(/\/+$/, "");
    if (!baseUrl || !config.supabaseAnonKey) throw new Error("Supabase is not configured yet.");
    const response = await fetch(`${baseUrl}/auth/v1/${isSignup ? "signup" : "token?grant_type=password"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: config.supabaseAnonKey },
      body: JSON.stringify({ email, password })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.msg || result.message || result.error_description || "Could not sign in.");
    if (!result.access_token) throw new Error("Account created. Check your email to confirm it, then sign in.");
    auth = { ...result, email };
    localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    renderAccount();
    render();
    notify("Signed in. Sync your on-device records when you're ready.");
  }

  async function refreshAuth() {
    if (!auth || !auth.refresh_token) return false;
    if (auth.expires_at && Date.now() < (auth.expires_at - 60) * 1000) return true;
    const response = await fetch(`${String(config.supabaseUrl).replace(/\/+$/, "")}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: config.supabaseAnonKey },
      body: JSON.stringify({ refresh_token: auth.refresh_token })
    });
    const result = await response.json();
    if (!response.ok || !result.access_token) {
      auth = null;
      localStorage.removeItem(AUTH_KEY);
      renderAccount();
      render();
      return false;
    }
    auth = { ...auth, ...result };
    localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    return true;
  }

  async function syncRecords() {
    if (!auth || !navigator.onLine) {
      if (!navigator.onLine) notify("You are offline. Records will sync when you're back online.");
      else notify("Sign in to sync your fieldbook.");
      return;
    }
    if (!await refreshAuth()) {
      notify("Your session expired. Please sign in again.");
      return;
    }
    if (!auth.user || !auth.user.id) {
      notify("Your sign-in session has no user profile. Sign in again to sync.");
      return;
    }
    const pending = records.filter(record =>
      !record.synced && (!record.userId || record.userId === auth.user.id));
    const url = `${String(config.supabaseUrl).replace(/\/+$/, "")}/rest/v1/field_records`;
    let synced = 0;
    let syncError = "";
    for (const record of pending) {
      try {
        const response = await fetch(`${url}?on_conflict=id`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: config.supabaseAnonKey,
            Authorization: `Bearer ${auth.access_token}`,
            Prefer: "resolution=merge-duplicates,return=minimal"
          },
          body: JSON.stringify({
            id: record.id,
            user_id: auth.user.id,
            record_type: record.type,
            title: record.title,
            payload: record.payload,
            recorded_at: record.recordedAt
          })
        });
        if (!response.ok) {
          const issue = await response.json().catch(() => ({}));
          throw new Error(issue.message || `Sync failed (${response.status}).`);
        }
        record.synced = true;
        record.userId = auth.user.id;
        synced += 1;
      } catch (error) {
        console.error("Could not sync field record.", error);
        syncError = error.message || "Check your connection and Supabase setup.";
        break;
      }
    }
    try {
      const remote = await fetchRemoteRecords(url);
      mergeRemoteRecords(remote);
    } catch (error) {
      console.error("Could not retrieve remote field records.", error);
      persistRecords();
      render();
      if (accountDialog.open) renderAccount();
      notify(`${synced} uploaded. Could not download records: ${error.message}`);
      return;
    }
    persistRecords();
    render();
    if (accountDialog.open) renderAccount();
    if (syncError) notify(`${synced} uploaded. ${syncError}`);
    else if (synced === pending.length) {
      notify(pending.length ? `${synced} field record${synced === 1 ? "" : "s"} synced.` : "Your fieldbook is up to date.");
    }
  }

  async function fetchRemoteRecords(url) {
    const batchSize = 500;
    const remoteRecords = [];
    for (let offset = 0; ; offset += batchSize) {
      const response = await fetch(`${url}?select=id,record_type,title,payload,recorded_at&order=recorded_at.desc,id.asc&limit=${batchSize}&offset=${offset}`, {
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${auth.access_token}`
        }
      });
      if (!response.ok) {
        const issue = await response.json().catch(() => ({}));
        throw new Error(issue.message || `Download failed (${response.status}).`);
      }
      const batch = await response.json();
      if (!Array.isArray(batch)) throw new Error("Supabase returned an unexpected record list.");
      remoteRecords.push(...batch);
      if (batch.length < batchSize) return remoteRecords;
    }
  }

  function mergeRemoteRecords(remoteRecords) {
    const existing = new Map(records.map(record => [record.id, record]));
    for (const remote of remoteRecords) {
      if (!remote || !remote.id || !remote.record_type || !remote.recorded_at) continue;
      const local = existing.get(remote.id);
      if (local) {
        local.synced = true;
        local.userId = auth.user.id;
        continue;
      }
      records.push({
        id: remote.id,
        type: remote.record_type,
        title: remote.title,
        payload: remote.payload || {},
        recordedAt: remote.recorded_at,
        userId: auth.user.id,
        synced: true
      });
    }
  }

  function handleClick(event) {
    const target = event.target.closest("[data-view], [data-action]");
    if (!target) return;
    if (target.dataset.view) {
      event.preventDefault();
      if (target.dataset.view !== view &&
        (gpsWatchId !== null || (view === "measure" && gpsPoints.length && !measureResult))) {
        notify(gpsWatchId !== null
          ? "Finish the perimeter walk before changing screens."
          : "Calculate this captured boundary before changing screens.");
        return;
      }
      view = target.dataset.view;
      measureResult = view === "measure" ? measureResult : null;
      plannerResult = view === "planner" ? plannerResult : null;
      render();
      main.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      return;
    }
    switch (target.dataset.action) {
      case "weather": getWeather(); break;
      case "gps-start": beginGpsWalk(); break;
      case "gps-corner": addGpsCorner(); break;
      case "gps-stop": stopGpsWalk(); break;
      case "track-start": startMovementTracking(false); break;
      case "track-resume": startMovementTracking(true); break;
      case "track-stop": stopMovementTracking(true); break;
      case "track-save": stopMovementTracking(true); break;
      case "track-discard":
        stopMovementTracking(false);
        localStorage.removeItem(TRACK_DRAFT_KEY);
        movementPoints = [];
        movementDistanceM = 0;
        movementElapsedMs = 0;
        movementStartedAt = null;
        movementLastPoint = null;
        movementTitle = "Field walk";
        movementError = "";
        render();
        notify("Unfinished track discarded.");
        break;
      case "sync": syncRecords(); break;
      case "signout":
        if (movementWatchId !== null) stopMovementTracking(true);
        if (gpsWatchId !== null) stopGpsWalk();
        auth = null;
        localStorage.removeItem(AUTH_KEY);
        renderAccount();
        render();
        break;
      case "signup": {
        const form = document.querySelector("#auth-form");
        const email = form.elements.email.value;
        const password = form.elements.password.value;
        authenticate(email, password, true).catch(error => renderAccount(error.message));
        break;
      }
      case "add-note": {
        const form = document.querySelector("#note-form");
        form.classList.toggle("hidden");
        if (!form.classList.contains("hidden")) form.elements.title.focus();
        break;
      }
      default: break;
    }
  }

  document.addEventListener("click", handleClick);
  document.querySelector("#account-button").addEventListener("click", openAccount);
  document.addEventListener("change", event => {
    if (event.target.id !== "shape-select") return;
    gpsPoints = [];
    gpsTracePoints = [];
    gpsCurrentPoint = null;
    gpsAccuracy = null;
    gpsCaptureIncomplete = false;
    gpsBoundaryClosed = false;
    gpsBoundaryMessage = "";
    document.querySelector("#shape-fields").innerHTML = areaFields(event.target.value);
  });
  document.addEventListener("submit", event => {
    if (event.target.id === "measure-form") {
      event.preventDefault();
      try { handleMeasure(event.target); } catch (error) { notify(error.message); }
    } else if (event.target.id === "planner-form") {
      event.preventDefault();
      try { handlePlanner(event.target); } catch (error) { notify(error.message); }
    } else if (event.target.id === "note-form") {
      event.preventDefault();
      const data = new FormData(event.target);
      const title = String(data.get("title") || "").trim();
      if (!title) return;
      const record = saveRecord("field_note", title, {
        category: "Field note",
        result: String(data.get("details") || "").trim()
      });
      if (record) {
        event.target.reset();
        event.target.classList.add("hidden");
        render();
        notify("Field note saved on this device.");
      }
    } else if (event.target.id === "auth-form") {
      event.preventDefault();
      const data = new FormData(event.target);
      authenticate(String(data.get("email")), String(data.get("password")), false)
        .catch(error => renderAccount(error.message));
    }
  });

  window.addEventListener("online", () => {
    updateConnection();
    if (auth) syncRecords();
  });
  window.addEventListener("offline", updateConnection);
  window.addEventListener("beforeunload", () => stopGpsWalk("", false));
  window.addEventListener("beforeunload", () => stopMovementTracking(false));

  render();
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("./sw.js").catch(error => console.error("Offline support could not be registered.", error));
  }
})();
