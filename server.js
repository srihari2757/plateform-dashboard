const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const DEVICE_API_KEY = process.env.DEVICE_API_KEY || "";
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const MAX_BODY_BYTES = 16 * 1024;
const TOLERANCE_MM = 2;

// Edit these values to match the unique target specification for each sheet.
const SPECS = {
  "1": { lengthMm: 1200, breadthMm: 600, targetThicknessMm: 8 },
  "4": { lengthMm: 1000, breadthMm: 500, targetThicknessMm: 10 },
  "13": { lengthMm: 1500, breadthMm: 750, targetThicknessMm: 12 },
  "21": { lengthMm: 1800, breadthMm: 900, targetThicknessMm: 15 },
};

let measurements = loadMeasurements();
let writeQueue = Promise.resolve();

function loadMeasurements() {
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    console.error("Could not read data.json:", error.message);
    throw error;
  }
}

function persistMeasurements(snapshot) {
  writeQueue = writeQueue.then(async () => {
    const tempFile = `${DATA_FILE}.tmp`;
    await fs.promises.writeFile(tempFile, JSON.stringify(snapshot, null, 2));
    await fs.promises.rename(tempFile, DATA_FILE);
  });
  return writeQueue;
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Device-Key, Authorization",
  });
  response.end(JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request body is too large"), { status: 413 }));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON"), { status: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function parseMeasurement(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { error: "JSON object required." };
  }
  const sheetNumber = String(input.sheetNumber ?? "").trim();
  if (!/^\d+$/.test(sheetNumber)) return { error: "sheetNumber must be a whole-number sheet ID." };
  if (!SPECS[sheetNumber]) return { error: `No specification is configured for sheet ${sheetNumber}.` };

  const measuredThicknessMm = Number(input.measuredThicknessMm);
  if (!Number.isFinite(measuredThicknessMm) || measuredThicknessMm <= 0 || measuredThicknessMm > 1000) {
    return { error: "measuredThicknessMm must be a positive number no greater than 1000." };
  }

  const values = { sheetNumber, measuredThicknessMm };
  for (const field of ["lengthMm", "breadthMm", "areaM2"]) {
    if (input[field] === undefined || input[field] === null) continue;
    const value = Number(input[field]);
    if (!Number.isFinite(value) || value <= 0 || value > 10000000) {
      return { error: `${field} must be a positive finite number.` };
    }
    values[field] = value;
  }
  if (input.measuredAt !== undefined) {
    const timestamp = new Date(input.measuredAt);
    if (Number.isNaN(timestamp.getTime())) return { error: "measuredAt must be a valid date/time." };
    values.measuredAt = timestamp.toISOString();
  } else {
    values.measuredAt = new Date().toISOString();
  }
  values.source = input.source === "Demo" ? "Demo" : "ESP32";
  return { measurement: values };
}

async function handle(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Device-Key, Authorization",
    });
    response.end();
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, { status: "ok" });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/specs") {
    const specs = Object.fromEntries(
      Object.entries(SPECS).map(([sheet, spec]) => [sheet, { ...spec, toleranceMm: TOLERANCE_MM }]),
    );
    sendJson(response, 200, specs);
    return;
  }
  if (request.method === "GET" && url.pathname.startsWith("/api/measurements/")) {
    const sheetNumber = decodeURIComponent(url.pathname.slice("/api/measurements/".length));
    if (!SPECS[sheetNumber]) {
      sendJson(response, 404, { error: "Unknown sheet number." });
      return;
    }
    sendJson(response, 200, measurements[sheetNumber] || null);
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/measurements") {
    if (DEVICE_API_KEY) {
      const auth = request.headers.authorization;
      const providedKey = request.headers["x-device-key"] ||
        (auth && auth.startsWith("Bearer ") ? auth.slice(7) : "");
      if (providedKey !== DEVICE_API_KEY) {
        sendJson(response, 401, { error: "Valid device API key required." });
        return;
      }
    }

    let input;
    try {
      input = await readJson(request);
    } catch (error) {
      if (!response.headersSent) sendJson(response, error.status || 400, { error: error.message });
      return;
    }
    const result = parseMeasurement(input);
    if (result.error) {
      sendJson(response, 400, { error: result.error });
      return;
    }
    const { measurement } = result;
    const spec = SPECS[measurement.sheetNumber];
    if (measurement.lengthMm === undefined) measurement.lengthMm = spec.lengthMm;
    if (measurement.breadthMm === undefined) measurement.breadthMm = spec.breadthMm;
    if (measurement.areaM2 === undefined) {
      measurement.areaM2 = (measurement.lengthMm * measurement.breadthMm) / 1000000;
    }
    measurements = { ...measurements, [measurement.sheetNumber]: measurement };
    try {
      await persistMeasurements(measurements);
    } catch (error) {
      console.error("Could not persist measurement:", error.message);
      sendJson(response, 500, { error: "Measurement received but could not be saved." });
      return;
    }
    sendJson(response, 201, { saved: true, measurement });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/demo") {
    const sheetNumber = String(url.searchParams.get("sheetNumber") || "");
    const spec = SPECS[sheetNumber];
    if (!spec) {
      sendJson(response, 400, { error: "Choose a sheet with a configured specification first." });
      return;
    }
    const measurement = {
      sheetNumber,
      lengthMm: spec.lengthMm,
      breadthMm: spec.breadthMm,
      areaM2: (spec.lengthMm * spec.breadthMm) / 1000000,
      measuredThicknessMm: Number((spec.targetThicknessMm + 1.1).toFixed(2)),
      measuredAt: new Date().toISOString(),
      source: "Demo",
    };
    measurements = { ...measurements, [sheetNumber]: measurement };
    try {
      await persistMeasurements(measurements);
    } catch (error) {
      console.error("Could not persist demo measurement:", error.message);
      sendJson(response, 500, { error: "Demo measurement could not be saved." });
      return;
    }
    sendJson(response, 201, { saved: true, measurement });
    return;
  }

  if (request.method === "GET" && url.pathname === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end(await fs.promises.readFile(path.join(__dirname, "index.html")));
    return;
  }
  sendJson(response, 404, { error: "Not found." });
}

const server = http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    console.error("Request failed:", error);
    if (!response.headersSent) sendJson(response, 500, { error: "Internal server error." });
    else response.destroy();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Plateform dashboard listening on http://${HOST}:${PORT}`);
  if (!DEVICE_API_KEY) console.warn("DEVICE_API_KEY is unset; measurement uploads are unauthenticated.");
});
