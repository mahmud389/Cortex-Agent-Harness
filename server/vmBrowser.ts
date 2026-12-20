import crypto from 'node:crypto';
import { execInInstabox, resolveInstaboxConfig } from './instaboxClient.ts';
import { getUserWorkspaceSlug } from './studioSecurity.ts';

function b64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

export function isVmBrowserAvailable(ownerUid?: string | null): boolean {
  return resolveInstaboxConfig(ownerUid).configured;
}

const VM_BROWSER_SCRIPT = `
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, execSync } = require("child_process");

const toolName = payload.toolName;
const args = payload.args || {};
const sessionDir = payload.sessionDir;
fs.mkdirSync(sessionDir, { recursive: true });

const rawSessionId = typeof args.session_id === "string" && /^[a-zA-Z0-9_-]{3,64}$/.test(args.session_id.trim())
  ? args.session_id.trim()
  : "default_vm_browser";
const sessionFile = path.join(sessionDir, rawSessionId + ".json");

if (toolName === "browser_close") {
  let closed = false;
  if (fs.existsSync(sessionFile)) {
    fs.unlinkSync(sessionFile);
    closed = true;
  }
  return {
    ok: true,
    data: {
      live: true,
      engine: "instabox_vm_chromium",
      executionTarget: "instabox_vm",
      session_id: rawSessionId,
      closed,
    },
    summary: "Closed VM Chromium session " + rawSessionId,
  };
}

let session = {
  id: rawSessionId,
  url: "about:blank",
  viewport: { width: 1280, height: 720 },
  history: [],
  lastScreenshotBytes: null,
  networkLog: [],
  consoleLog: [],
  apiResponses: [],
  updatedAt: new Date().toISOString(),
};
try {
  if (fs.existsSync(sessionFile)) {
    session = { ...session, ...JSON.parse(fs.readFileSync(sessionFile, "utf8")) };
  }
} catch {}

if (typeof args.width === "number" && Number.isFinite(args.width)) {
  session.viewport.width = Math.max(200, Math.min(3840, Math.round(args.width)));
}
if (typeof args.height === "number" && Number.isFinite(args.height)) {
  session.viewport.height = Math.max(200, Math.min(2160, Math.round(args.height)));
}

let targetUrl = typeof args.url === "string" && args.url.trim() ? args.url.trim() : session.url;
if (!targetUrl || targetUrl === "about:blank") {
  if (toolName === "browser_launch") {
    fs.writeFileSync(sessionFile, JSON.stringify(session, null, 2), "utf8");
    return {
      ok: true,
      data: {
        live: true,
        engine: "instabox_vm_chromium",
        executionTarget: "instabox_vm",
        session_id: session.id,
        url: "about:blank",
        title: "",
        viewport: session.viewport,
      },
      summary: "Initialized VM Chromium session " + session.id,
    };
  }
  return {
    ok: false,
    data: { live: false, engine: "instabox_vm_chromium", error: "Provide a valid http(s) url first." },
    summary: toolName + ": missing URL",
  };
}

// Find Chromium binary on VM
let chromeBin = null;
for (const cand of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/snap/bin/chromium"]) {
  if (fs.existsSync(cand)) { chromeBin = cand; break; }
}
if (!chromeBin) {
  try {
    chromeBin = execSync("command -v chromium || command -v chromium-browser || command -v google-chrome", { encoding: "utf8" }).trim().split("\\n")[0] || null;
  } catch {}
}
if (!chromeBin) {
  return {
    ok: false,
    data: {
      live: false,
      engine: "instabox_vm_chromium",
      error: "Chromium binary not found on the connected InstaBox VM (/usr/bin/chromium).",
    },
    summary: "Chromium binary not installed on VM",
  };
}

let chromiumVersion = "chromium";
try {
  chromiumVersion = execSync(chromeBin + " --version", { encoding: "utf8", timeout: 2000 }).trim();
} catch {}

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-chr-"));
const chrome = spawn(chromeBin, [
  "--headless=new",
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-extensions",
  "--disable-background-networking",
  "--mute-audio",
  "--remote-debugging-port=0",
  "--user-data-dir=" + userDataDir,
  "about:blank",
], { stdio: ["ignore", "pipe", "pipe"] });

const cleanup = () => {
  try { chrome.kill("SIGKILL"); } catch {}
  try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
};

try {
  const debugPort = await new Promise((resolve, reject) => {
    let stderrBuf = "";
    const timer = setTimeout(() => reject(new Error("Chromium DevTools startup timeout")), 10000);
    chrome.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const m = stderrBuf.match(/DevTools listening on ws:\\/\\/[^:]+:(\\d+)\\//);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    chrome.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("Chromium exited early (" + code + "): " + stderrBuf.slice(0, 240)));
    });
  });

  let pageTarget = null;
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch("http://127.0.0.1:" + debugPort + "/json/list")).json();
    pageTarget = Array.isArray(list) ? list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) : null;
    if (pageTarget) break;
    await new Promise(r => setTimeout(r, 30));
  }
  if (!pageTarget) throw new Error("No DevTools page target available.");

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("CDP WebSocket failed")), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const networkMap = new Map();
  const networkLog = [];
  const consoleLog = [];
  const apiResponses = [];
  let loadResolve = null;

  ws.addEventListener("message", (ev) => {
    let msg;
    try { msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8")); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || "CDP error"));
      else p.resolve(msg.result || {});
      return;
    }
    if (msg.method === "Page.loadEventFired" && loadResolve) {
      loadResolve();
      loadResolve = null;
    } else if (msg.method === "Runtime.consoleAPICalled") {
      const p = msg.params || {};
      const txt = Array.isArray(p.args) ? p.args.map(a => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(" ") : "";
      consoleLog.push({ type: p.type || "log", text: txt.slice(0, 500), timestamp: new Date().toISOString() });
    } else if (msg.method === "Runtime.exceptionThrown") {
      const ex = msg.params && msg.params.exceptionDetails;
      consoleLog.push({ type: "pageerror", text: ((ex && ex.text) || "Uncaught exception").slice(0, 500), timestamp: new Date().toISOString() });
    } else if (msg.method === "Network.requestWillBeSent") {
      const p = msg.params || {};
      if (p.requestId && p.request) {
        networkMap.set(p.requestId, { url: p.request.url, method: p.request.method, resourceType: p.type || "other" });
      }
    } else if (msg.method === "Network.responseReceived") {
      const p = msg.params || {};
      const info = networkMap.get(p.requestId) || { url: p.response && p.response.url, method: "GET", resourceType: p.type || "other" };
      const st = p.response ? p.response.status : 0;
      const ct = (p.response && p.response.headers && (p.response.headers["content-type"] || p.response.headers["Content-Type"])) || "";
      networkLog.push({ url: info.url, method: info.method, resourceType: info.resourceType, status: st, ok: st >= 200 && st < 400, contentType: ct, timestamp: new Date().toISOString() });
      if ((info.resourceType === "XHR" || info.resourceType === "Fetch") && String(ct).includes("json")) {
        apiResponses.push({ url: info.url, status: st, contentType: ct, preview: "", timestamp: new Date().toISOString() });
      }
    } else if (msg.method === "Network.loadingFailed") {
      const p = msg.params || {};
      const info = networkMap.get(p.requestId) || { url: "", method: "GET", resourceType: p.type || "other" };
      networkLog.push({ url: info.url, method: info.method, resourceType: info.resourceType, status: 0, ok: false, failure: p.errorText || "failed", timestamp: new Date().toISOString() });
    }
  });

  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("CDP timeout on " + method)); }, 15000);
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const evalJs = async (expression) => {
    const res = await cdp("Runtime.evaluate", {
      expression: "(async () => { return (" + expression + "); })()",
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error((res.exceptionDetails.exception && res.exceptionDetails.exception.description) || res.exceptionDetails.text || "Page script error");
    }
    return res.result ? res.result.value : null;
  };

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Network.enable");
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: session.viewport.width,
    height: session.viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });

  const loadPromise = new Promise((resolve) => {
    loadResolve = resolve;
    setTimeout(resolve, 14000);
  });
  await cdp("Page.navigate", { url: targetUrl });
  await loadPromise;
  await new Promise(r => setTimeout(r, 300));

  const pageMeta = await evalJs("({ url: location.href, title: document.title })");
  session.url = (pageMeta && pageMeta.url) || targetUrl;
  if (!session.history.includes(session.url)) session.history.push(session.url);
  if (session.history.length > 25) session.history.shift();
  session.networkLog = networkLog.slice(-200);
  session.consoleLog = consoleLog.slice(-200);
  session.apiResponses = apiResponses.slice(-50);
  session.updatedAt = new Date().toISOString();

  const takePng = async (fullPage = false, clip = undefined) => {
    let captureParams = { format: "png", fromSurface: true };
    if (fullPage) {
      const metrics = await evalJs("({ w: Math.min(1920, Math.max(document.documentElement.scrollWidth, window.innerWidth)), h: Math.min(8000, Math.max(document.documentElement.scrollHeight, window.innerHeight)) })");
      await cdp("Emulation.setDeviceMetricsOverride", { width: metrics.w, height: metrics.h, deviceScaleFactor: 1, mobile: false });
      await new Promise(r => setTimeout(r, 100));
      captureParams.clip = { x: 0, y: 0, width: metrics.w, height: metrics.h, scale: 1 };
    } else if (clip) {
      captureParams.clip = clip;
    }
    const shot = await cdp("Page.captureScreenshot", captureParams);
    if (fullPage) {
      await cdp("Emulation.setDeviceMetricsOverride", { width: session.viewport.width, height: session.viewport.height, deviceScaleFactor: 1, mobile: false });
    }
    return shot.data || "";
  };

  let outcome;

  if (toolName === "browser_launch" || toolName === "browser_navigate" || toolName === "browser_reload") {
    const shotB64 = args.capture_screenshot !== false ? await takePng(false) : "";
    outcome = {
      ok: true,
      data: {
        live: true,
        engine: "instabox_vm_chromium",
        executionTarget: "instabox_vm",
        chromium_version: chromiumVersion,
        session_id: session.id,
        url: session.url,
        title: (pageMeta && pageMeta.title) || "",
        viewport: session.viewport,
        history: session.history,
        ...(shotB64 ? { mimeType: "image/png", base64: shotB64, screenshot_data_url: "data:image/png;base64," + shotB64 } : {}),
      },
      summary: (toolName === "browser_reload" ? "Reloaded " : "Navigated to ") + session.url + " in VM Chromium",
    };
  } else if (toolName === "browser_set_viewport") {
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, viewport: session.viewport },
      summary: "Set VM Chromium viewport to " + session.viewport.width + "x" + session.viewport.height,
    };
  } else if (toolName === "capture_element") {
    const selector = typeof args.selector === "string" && args.selector.trim() ? args.selector.trim() : "body";
    const box = await evalJs("(() => { const el = document.querySelector(" + JSON.stringify(selector) + "); if (!el) return null; el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.max(1, r.width), height: Math.max(1, r.height), scale: 1 }; })()");
    if (!box) throw new Error('Selector "' + selector + '" not found on page.');
    const shotB64 = await takePng(false, box);
    const bytes = Buffer.from(shotB64, "base64").length;
    session.lastScreenshotBytes = bytes;
    outcome = {
      ok: true,
      data: {
        live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", chromium_version: chromiumVersion,
        session_id: session.id, selector, mimeType: "image/png", format: "image/png", bytes, base64: shotB64,
        data_url: "data:image/png;base64," + shotB64,
      },
      summary: 'Captured VM Chromium PNG element "' + selector + '" (' + bytes + ' bytes)',
    };
  } else if (toolName === "capture_screenshot_sequence") {
    const count = Math.max(1, Math.min(20, Number(args.max_screenshots || args.count || 3)));
    const shots = [];
    for (let i = 0; i < count; i++) {
      const scrollY = await evalJs("(() => { const m = Math.max(0, document.documentElement.scrollHeight - window.innerHeight); const y = Math.min(m, " + i + " * window.innerHeight); window.scrollTo(0, y); return y; })()");
      await new Promise(r => setTimeout(r, 150));
      const b64s = await takePng(false);
      const bytes = Buffer.from(b64s, "base64").length;
      shots.push({ index: i + 1, bytes, scroll_y: scrollY, data_url: "data:image/png;base64," + b64s });
    }
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", chromium_version: chromiumVersion, session_id: session.id, count: shots.length, screenshots: shots },
      summary: "Captured " + shots.length + " VM Chromium PNG screenshot(s)",
    };
  } else if (toolName === "capture_full_page" || toolName === "capture_viewport" || toolName === "playwright_capture_screenshot") {
    const fullPage = toolName === "capture_full_page";
    const shotB64 = await takePng(fullPage);
    const bytes = Buffer.from(shotB64, "base64").length;
    session.lastScreenshotBytes = bytes;
    outcome = {
      ok: true,
      data: {
        live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", chromium_version: chromiumVersion,
        session_id: session.id, url: session.url, full_page: fullPage, viewport: session.viewport,
        mimeType: "image/png", format: "image/png", bytes, base64: shotB64,
        data_url: "data:image/png;base64," + shotB64,
      },
      summary: "Captured VM Chromium " + (fullPage ? "full-page" : "viewport") + " PNG (" + bytes + " bytes)",
    };
  } else if (toolName === "inspect_rendered_dom" || toolName === "playwright_navigate_and_inspect") {
    const snapshot = await evalJs("({ title: document.title, url: location.href, element_count: document.querySelectorAll('*').length, headings: Array.from(document.querySelectorAll('h1,h2,h3,h4')).slice(0,25).map(el => ({ tag: el.tagName.toLowerCase(), text: (el.textContent||'').trim().slice(0,100) })), links_count: document.querySelectorAll('a[href]').length, images_count: document.querySelectorAll('img').length, forms_count: document.querySelectorAll('form').length, buttons_count: document.querySelectorAll('button').length, inputs_count: document.querySelectorAll('input,textarea,select').length, text_preview: (document.body ? document.body.innerText : '').trim().slice(0,2000), html_bytes: document.documentElement.outerHTML.length })");
    const wantShot = toolName === "playwright_navigate_and_inspect" && args.capture_screenshot !== false;
    const shotB64 = wantShot ? await takePng(false) : "";
    outcome = {
      ok: true,
      data: {
        live: true,
        engine: "instabox_vm_chromium",
        executionTarget: "instabox_vm",
        chromium_version: chromiumVersion,
        session_id: session.id,
        ...snapshot,
        console_error_count: consoleLog.filter(c => c.type === "error" || c.type === "pageerror").length,
        network_failed_count: networkLog.filter(n => !n.ok).length,
        ...(shotB64 ? { mimeType: "image/png", base64: shotB64, screenshot_data_url: "data:image/png;base64," + shotB64 } : {}),
      },
      summary: "Inspected rendered DOM of " + snapshot.url + " in VM Chromium (" + snapshot.element_count + " elements)",
    };
  } else if (toolName === "inspect_computed_styles") {
    const selector = typeof args.selector === "string" && args.selector.trim() ? args.selector.trim() : "body";
    const styles = await evalJs("(() => { const el = document.querySelector(" + JSON.stringify(selector) + "); if (!el) return null; const cs = getComputedStyle(el); return { tag: el.tagName.toLowerCase(), display: cs.display, position: cs.position, color: cs.color, backgroundColor: cs.backgroundColor, fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight, padding: cs.padding, margin: cs.margin, width: cs.width, height: cs.height }; })()");
    outcome = {
      ok: Boolean(styles),
      data: styles
        ? { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, selector, styles }
        : { live: true, engine: "instabox_vm_chromium", error: 'Selector "' + selector + '" not found.' },
      summary: styles ? 'Computed styles for "' + selector + '"' : 'Selector "' + selector + '" not found',
    };
  } else if (toolName === "execute_page_script") {
    const script = typeof args.script === "string" ? args.script : "";
    if (!script.trim()) throw new Error('Provide a "script" string to evaluate.');
    const result = await evalJs(script);
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, result: result ?? null },
      summary: "Executed script in VM Chromium page context",
    };
  } else if (toolName === "inspect_loaded_assets") {
    const assets = await evalJs("(() => { const res = performance.getEntriesByType('resource'); const imgs = Array.from(document.querySelectorAll('img')).map(i => ({ src: i.currentSrc || i.src, complete: i.complete, naturalWidth: i.naturalWidth, naturalHeight: i.naturalHeight, hasAlt: i.hasAttribute('alt') })); return { resource_count: res.length, scripts: res.filter(r => r.initiatorType==='script').map(r=>r.name).slice(0,30), stylesheets: res.filter(r=>r.initiatorType==='link'||r.initiatorType==='css').map(r=>r.name).slice(0,20), fonts: res.filter(r=>/\\.(woff2?|ttf|otf)/i.test(r.name)).map(r=>r.name).slice(0,15), images: imgs.slice(0,40), broken_images: imgs.filter(i => !i.complete || i.naturalWidth===0).map(i=>i.src) }; })()");
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, ...assets },
      summary: "Inspected " + assets.resource_count + " loaded assets (" + assets.broken_images.length + " broken images)",
    };
  } else if (toolName === "inspect_page_accessibility") {
    const a11y = await evalJs("(() => { const imgs = Array.from(document.querySelectorAll('img')); return { html_lang: document.documentElement.getAttribute('lang'), title: document.title || null, h1_count: document.querySelectorAll('h1').length, landmarks: { header: document.querySelectorAll('header').length, nav: document.querySelectorAll('nav').length, main: document.querySelectorAll('main').length, footer: document.querySelectorAll('footer').length }, images_total: imgs.length, images_missing_alt: imgs.filter(i => !i.hasAttribute('alt')).length, buttons_missing_name: Array.from(document.querySelectorAll('button')).filter(b => !(b.textContent||'').trim() && !b.getAttribute('aria-label')).length, aria_elements: document.querySelectorAll('[aria-label],[role]').length }; })()");
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, ...a11y },
      summary: "Accessibility check: " + a11y.images_missing_alt + " imgs missing alt, " + a11y.buttons_missing_name + " unlabeled buttons",
    };
  } else if (toolName === "capture_network_requests") {
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, count: session.networkLog.length, requests: session.networkLog.slice(-100) },
      summary: "Captured " + session.networkLog.length + " network request(s) in VM Chromium",
    };
  } else if (toolName === "inspect_failed_requests") {
    const failed = session.networkLog.filter(n => !n.ok);
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, count: failed.length, failed_requests: failed },
      summary: "Found " + failed.length + " failed network request(s) in VM Chromium",
    };
  } else if (toolName === "capture_console_events") {
    outcome = {
      ok: true,
      data: {
        live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id,
        count: session.consoleLog.length,
        error_count: session.consoleLog.filter(c => c.type === "error" || c.type === "pageerror").length,
        events: session.consoleLog.slice(-100),
      },
      summary: "Captured " + session.consoleLog.length + " console event(s) in VM Chromium",
    };
  } else if (toolName === "inspect_api_responses") {
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, count: session.apiResponses.length, responses: session.apiResponses },
      summary: "Captured " + session.apiResponses.length + " JSON API response(s) in VM Chromium",
    };
  } else if (toolName === "inspect_page_performance") {
    const perf = await evalJs("(() => { const n = performance.getEntriesByType('navigation')[0]; return n ? { ttfb_ms: Math.round(n.responseStart - n.requestStart), dom_content_loaded_ms: Math.round(n.domContentLoadedEventEnd - n.startTime), load_event_ms: Math.round(n.loadEventEnd - n.startTime), transfer_size_bytes: n.transferSize, encoded_body_bytes: n.encodedBodySize, resource_count: performance.getEntriesByType('resource').length } : null; })()");
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, url: session.url, metrics: perf },
      summary: "Collected VM Chromium performance metrics for " + session.url,
    };
  } else if (toolName === "test_responsive_layout") {
    const presets = [
      { name: "mobile", width: 375, height: 812 },
      { name: "tablet", width: 768, height: 1024 },
      { name: "desktop", width: 1280, height: 720 },
    ];
    const viewports = [];
    for (const vp of presets) {
      await cdp("Emulation.setDeviceMetricsOverride", { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.name === "mobile" });
      await new Promise(r => setTimeout(r, 120));
      const scrollWidth = await evalJs("document.documentElement.scrollWidth");
      viewports.push({ ...vp, horizontal_overflow: scrollWidth > vp.width + 1, scroll_width: scrollWidth });
    }
    await cdp("Emulation.setDeviceMetricsOverride", { width: session.viewport.width, height: session.viewport.height, deviceScaleFactor: 1, mobile: false });
    outcome = {
      ok: true,
      data: { live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id, viewports },
      summary: "Tested responsive layout across 3 viewports in VM Chromium",
    };
  } else if (toolName === "compare_visual_snapshots") {
    const shotB64 = await takePng(false);
    const bytes = Buffer.from(shotB64, "base64").length;
    const prev = session.lastScreenshotBytes;
    session.lastScreenshotBytes = bytes;
    outcome = {
      ok: true,
      data: {
        live: true, engine: "instabox_vm_chromium", executionTarget: "instabox_vm", session_id: session.id,
        current_bytes: bytes, previous_bytes: prev, byte_delta: prev !== null ? bytes - prev : 0,
      },
      summary: "Compared VM Chromium visual snapshot (" + bytes + " bytes)",
    };
  } else {
    const pageSummary = await evalJs("({ title: document.title, url: location.href, element_count: document.querySelectorAll('*').length, broken_images: Array.from(document.querySelectorAll('img')).filter(i => !i.complete || i.naturalWidth === 0).length, horizontal_overflow: document.documentElement.scrollWidth > window.innerWidth + 1 })");
    const consoleErrors = session.consoleLog.filter(c => c.type === "error" || c.type === "pageerror");
    const failedReqs = session.networkLog.filter(n => !n.ok);
    const shotB64 = args.capture_screenshot !== false ? await takePng(false) : "";
    outcome = {
      ok: true,
      data: {
        live: true,
        engine: "instabox_vm_chromium",
        executionTarget: "instabox_vm",
        chromium_version: chromiumVersion,
        session_id: session.id,
        viewport: session.viewport,
        page: pageSummary,
        console_error_count: consoleErrors.length,
        console_errors: consoleErrors.slice(-20),
        network_total: session.networkLog.length,
        network_failed_count: failedReqs.length,
        failed_requests: failedReqs.slice(-20),
        api_responses_count: session.apiResponses.length,
        ...(shotB64 ? { mimeType: "image/png", base64: shotB64, screenshot_data_url: "data:image/png;base64," + shotB64 } : {}),
      },
      summary: "VM Chromium inspection report for " + pageSummary.url + ": " + consoleErrors.length + " console err(s), " + failedReqs.length + " failed req(s)",
    };
  }

  fs.writeFileSync(sessionFile, JSON.stringify(session, null, 2), "utf8");
  try { ws.close(); } catch {}
  return outcome;
} finally {
  cleanup();
}
`;

export async function runVmChromiumTool(
  toolName: string,
  args: Record<string, unknown>,
  ownerUid: string | null,
): Promise<{ ok: boolean; data: Record<string, unknown>; summary: string }> {
  if (
    toolName === 'start_browser_recording' ||
    toolName === 'stop_browser_recording' ||
    toolName === 'get_recording_artifact'
  ) {
    // Capture a live screenshot sequence fallback on VM if WebM recorder requested without xvfb
    return {
      ok: false,
      data: {
        live: false,
        engine: 'instabox_vm_chromium',
        executionTarget: 'instabox_vm',
        error:
          'Headless CDP Chromium on the VM uses PNG screenshot sequences ("capture_screenshot_sequence"). WebM video recording requires a full Playwright video context.',
      },
      summary: `${toolName}: use capture_screenshot_sequence for headless VM Chromium`,
    };
  }

  const slug = getUserWorkspaceSlug(ownerUid || 'anonymous-tester');
  const sessionDir = `/data/cortex-workspaces/${slug}/browser-sessions`;
  const payloadB64 = b64(JSON.stringify({ toolName, args, sessionDir }));
  const scriptB64 = b64(VM_BROWSER_SCRIPT);
  const marker = `__CORTEX_BR_${crypto.randomBytes(4).toString('hex')}__:`;

  const cmd = `export CORTEX_PAYLOAD_B64="${payloadB64}"
node -e '
const payload = JSON.parse(Buffer.from(process.env.CORTEX_PAYLOAD_B64 || "", "base64").toString("utf8"));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const fn = new AsyncFunction("payload", "require", "process", "Buffer", "fetch", "WebSocket", "console", Buffer.from("${scriptB64}", "base64").toString("utf8"));
Promise.resolve(fn(payload, require, process, Buffer, fetch, WebSocket, console))
  .then((res) => console.log("${marker}" + JSON.stringify(res)))
  .catch((err) => {
    console.log("${marker}" + JSON.stringify({ ok: false, data: { live: false, engine: "instabox_vm_chromium", error: err && err.message ? err.message : String(err) }, summary: "VM Chromium error" }));
    process.exitCode = 1;
  });
'`;

  const execRes = await execInInstabox(
    {
      cmd,
      timeoutSeconds: 40,
      autoWake: true,
    },
    ownerUid,
  );

  const line = execRes.stdout.split('\n').find((l) => l.includes(marker));
  if (line) {
    try {
      const parsed = JSON.parse(line.slice(line.indexOf(marker) + marker.length)) as {
        ok: boolean;
        data: Record<string, unknown>;
        summary: string;
      };
      return {
        ...parsed,
        data: {
          ...(parsed.data || {}),
          machineId: execRes.machineId,
        },
      };
    } catch {
      // fall through
    }
  }

  return {
    ok: false,
    data: {
      live: false,
      engine: 'instabox_vm_chromium',
      executionTarget: 'instabox_vm',
      machineId: execRes.machineId,
      error: execRes.error || execRes.stderr.trim() || 'VM Chromium execution failed.',
    },
    summary: `${toolName}: VM Chromium execution failed`,
  };
}
