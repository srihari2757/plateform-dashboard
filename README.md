# Plateform — Sheet quality control

A no-dependency Node.js dashboard for looking up sheet specifications and comparing ESP32 thickness readings against the assigned target (inclusive ±1 mm). The first page explains the workflow; **Open quality dashboard** takes the operator to the sheet lookup.

## Run locally

1. Install Node.js 18 or newer.
2. In this folder, run `npm start`.
3. Open `http://localhost:3000`.
4. Select sheet material `4` or `13`, then send a device reading to see it update. The dashboard polls the server every two seconds.

To try the UI without an ESP32, use this request after selecting a sheet:

```powershell
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/demo?sheetNumber=4"
```

The demo reading equals the selected sheet's desired thickness, so it passes. The browser displays a clear waiting state until a reading is received.

## Configure sheet specifications

Only sheet materials `4` and `13` are configured. Their desired thicknesses and inclusive passing ranges are:

| Sheet material | Desired thickness | Inclusive PASS range |
| --- | ---: | ---: |
| 4 | 3 mm | 2.0–4.0 mm |
| 13 | 6 mm | 5.0–7.0 mm |

The tolerance is `±1 mm`; a measurement exactly on either limit passes. Other sheet numbers are rejected by both the dashboard and API.

The server stores the latest measurement for each sheet in `data.json`. That file is created automatically and is ignored by Git. Set `DATA_FILE` to an absolute path if your host provides a persistent-disk mount.

## Connect the ESP32

Select the sheet material in the dashboard first. The server tracks that selection. Send one JSON `POST` to `/api/measurements` each time the ESP32 has a completed thickness reading. `sheetNumber` is optional: when omitted, the server uses the currently selected sheet; when present, it must be `4` or `13` and identifies the reading's sheet.

```http
POST /api/measurements
Content-Type: application/json
X-Device-Key: your-device-key

{
  "measuredThicknessMm": 3.2
}
```

`measuredThicknessMm` is the required incoming ESP32 thickness value in millimeters. The server compares it with the selected sheet's desired thickness and returns/stores the desired thickness, `deviationMm` (incoming minus desired), and `pass` status. `sheetNumber`, `lengthMm`, `breadthMm`, `areaM2`, and `measuredAt` (ISO 8601) are optional. If dimensions are omitted, the configured sheet dimensions are used. If area is omitted, it is calculated as `lengthMm × breadthMm / 1,000,000`.

The dashboard synchronizes its selection with `POST /api/selection` using `{"sheetNumber":"4"}` or `{"sheetNumber":"13"}`. `GET /api/selection` reports the current selection.

The server responds with `201` and the saved measurement, or an explanatory `4xx` JSON error for invalid input. The device may instead send `Authorization: Bearer your-device-key`.

**Protect the endpoint before deployment:** set a long random `DEVICE_API_KEY` environment variable on the server and configure the same secret on your ESP32. Without it, uploads are unauthenticated. Do not put the key in browser code or commit it to source control. Use HTTPS for the deployed server.

### Example ESP32 upload (ArduinoJson + HTTPClient)

Replace the URL and key with your deployed server details and provision the key securely on the device:

```cpp
HTTPClient http;
http.begin("https://YOUR-SERVICE.onrender.com/api/measurements");
http.addHeader("Content-Type", "application/json");
http.addHeader("X-Device-Key", DEVICE_API_KEY);
String body = "{\"measuredThicknessMm\":3.2}";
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
| `GET` | `/api/selection` | Read the currently selected sheet material |
| `POST` | `/api/selection` | Select sheet material `4` or `13` |
| `GET` | `/api/measurements/:sheetNumber` | Read the latest measurement (`null` if none yet) |
| `POST` | `/api/measurements` | Save an ESP32 reading; requires device key when configured |
| `POST` | `/api/demo?sheetNumber=4` | Save a passing sample reading for UI testing |
