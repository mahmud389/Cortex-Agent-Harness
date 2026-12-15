# Cortex Remote Chromium Worker

Deploy this standalone Playwright + Chromium worker on Railway, Fly.io, Render, or any Docker VPS (kept separate from Vercel serverless functions).

## Required Cortex Environment Variables (on Vercel)
- `BROWSER_WORKER_URL` — Base URL of your deployed worker (e.g. `https://cortex-browser.up.railway.app`)
- `BROWSER_WORKER_TOKEN` — Shared Bearer token for authenticating Cortex → worker requests

## Contract
`POST /v1/execute` with `Authorization: Bearer <BROWSER_WORKER_TOKEN>` and JSON body:
```json
{
  "tool": "capture_full_page",
  "args": { "url": "https://example.com", "session_id": "sess_123" },
  "owner_uid": "firebase-uid",
  "limits": {
    "max_screenshots": 20,
    "max_recording_seconds": 300
  }
}
```

Cortex strictly enforces:
- Safe `http://` and `https://` target URLs (private/loopback SSRF blocked)
- Maximum 20 screenshots per sequence (`max_screenshots`)
- Maximum 300 seconds (5 minutes) per video recording (`duration_seconds`)
