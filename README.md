# Plateform — Sheet quality control

A no-dependency Node.js dashboard for looking up sheet specifications and comparing ESP32 thickness readings against the assigned target (inclusive ±2 mm). The first page explains the workflow; **Open quality dashboard** takes the operator to the sheet lookup.

## Run locally

1. Install Node.js 18 or newer.
2. In this folder, run `npm start`.
3. Open `http://localhost:3000`.
4. Choose a configured sheet number, such as `4`, then send a device reading to see it update. The dashboard polls the server every two seconds.

To try the UI without an ESP32, use this request after selecting a sheet:

```powershell
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/demo?sheetNumber=4"
```

The demo reading is deliberately `target + 1.1 mm`, so it passes. The browser displays a clear waiting state until a reading is received.

## Configure sheet specifications

Edit the `SPECS` object in `server.js`. Each key is a unique whole-number sheet ID, and each entry defines its assigned length, breadth, and target thickness in millimeters:

```js
"4": { lengthMm: 1000, breadthMm: 500, targetThicknessMm: 10 }
```

The tolerance is `±2 mm` for every sheet. Change the `TOLERANCE_MM` constant if your process needs a different limit. A measurement exactly on either limit passes.

The server stores the latest measurement for each sheet in `data.json`. That file is created automatically and is ignored by Git. Set `DATA_FILE` to an absolute path if your host provides a persistent-disk mount.

## Connect the ESP32

Send one JSON `POST` to `/api/measurements` each time the ESP32 has a completed measurement. The server validates the sheet ID and thickness, attaches the assigned dimensions when the device omits them, calculates area in m² if needed, and saves the latest reading.

```http
POST /api/measurements
Content-Type: application/json
X-Device-Key: your-device-key

{
  "sheetNumber": 4,
  "measuredThicknessMm": 10.7,
  "lengthMm": 1000,
  "breadthMm": 500
}
```

`sheetNumber` and `measuredThicknessMm` are required. `lengthMm`, `breadthMm`, `areaM2`, and `measuredAt` (ISO 8601) are optional. If dimensions are omitted, the configured sheet dimensions are used. If area is omitted, it is calculated as `lengthMm × breadthMm / 1,000,000`.

The server responds with `201` and the saved measurement, or an explanatory `4xx` JSON error for invalid input. The device may instead send `Authorization: Bearer your-device-key`.

**Protect the endpoint before deployment:** set a long random `DEVICE_API_KEY` environment variable on the server and configure the same secret on your ESP32. Without it, uploads are unauthenticated. Do not put the key in browser code or commit it to source control. Use HTTPS for the deployed server.

### Example ESP32 upload (ArduinoJson + HTTPClient)

Replace the URL and key with your deployed server details and provision the key securely on the device:

```cpp
HTTPClient http;
http.begin("https://YOUR-SERVICE.onrender.com/api/measurements");
http.addHeader("Content-Type", "application/json");
http.addHeader("X-Device-Key", DEVICE_API_KEY);
String body = "{\"sheetNumber\":4,\"measuredThicknessMm\":10.7,\"lengthMm\":1000,\"breadthMm\":500}";
int status = http.POST(body);
String response = http.getString();
http.end();
```

For ESP32 HTTPS, use a certificate bundle or validate the server certificate in production; do not disable certificate checks.

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render, create **New → Web Service** and connect that repository.
3. Set **Runtime** to Node, **Build Command** to `npm install`, and **Start Command** to `npm start`.
4. Add `DEVICE_API_KEY` in the Render service's Environment settings; use the same secret on the ESP32.
5. Deploy and open the Render URL. Configure the ESP32 with that HTTPS URL.

### Persistence note

The included `data.json` file is suitable for local testing and a single long-running server with a persistent disk. Many hosted services use ephemeral filesystems, so saved readings may disappear after a restart or redeploy. On a Render service with a persistent disk, mount it at `/var/data` and set `DATA_FILE=/var/data/data.json` in Environment settings. Persistent disks may require a paid plan. For durable production history or multiple server instances, move measurements to a managed database.

## API summary

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Server health check |
| `GET` | `/api/specs` | Read configured sheet specifications |
| `GET` | `/api/measurements/:sheetNumber` | Read the latest measurement (`null` if none yet) |
| `POST` | `/api/measurements` | Save an ESP32 reading; requires device key when configured |
| `POST` | `/api/demo?sheetNumber=4` | Save a passing sample reading for UI testing |
