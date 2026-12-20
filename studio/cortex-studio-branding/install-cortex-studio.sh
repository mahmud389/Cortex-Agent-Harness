#!/usr/bin/env bash
set -euo pipefail

# Cortex Studio Lightweight Headless IDE Installer & Rebrander
# Upstream: https://github.com/gitpod-io/openvscode-server
# Release : openvscode-server-v1.109.5 (MIT License)

STUDIO_ROOT="/data/cortex-studio"
WORKSPACES_ROOT="/data/cortex-workspaces"
RUNTIME_ROOT="/data/cortex-runtime"
UPSTREAM_TAG="${CORTEX_UPSTREAM_TAG:-openvscode-server-v1.109.5}"
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) OVS_ARCH="linux-x64" ;;
  aarch64|arm64) OVS_ARCH="linux-arm64" ;;
  *) echo "Unsupported CPU architecture: $ARCH" >&2; exit 2 ;;
esac

TARBALL_NAME="${UPSTREAM_TAG}-${OVS_ARCH}.tar.gz"
DOWNLOAD_URL="https://github.com/gitpod-io/openvscode-server/releases/download/${UPSTREAM_TAG}/${TARBALL_NAME}"
IDE_PORT="${CORTEX_STUDIO_PORT:-31337}"
IDE_HOST="127.0.0.1"

echo "[1/7] Inspecting VM capacity & runtimes..."
mkdir -p \
  "${STUDIO_ROOT}/application" \
  "${STUDIO_ROOT}/server" \
  "${STUDIO_ROOT}/extensions" \
  "${STUDIO_ROOT}/configuration/user-data/User" \
  "${STUDIO_ROOT}/configuration/server-data" \
  "${STUDIO_ROOT}/configuration/gui-profile" \
  "${STUDIO_ROOT}/logs" \
  "${STUDIO_ROOT}/cache" \
  "${WORKSPACES_ROOT}/projects" \
  "${WORKSPACES_ROOT}/snapshots" \
  "${WORKSPACES_ROOT}/metadata" \
  "${RUNTIME_ROOT}/processes" \
  "${RUNTIME_ROOT}/previews" \
  "${RUNTIME_ROOT}/sessions"

DF_JSON="$(df -Pk /data 2>/dev/null | awk 'NR==2 {print $2" "$3" "$4" "$6}')"
MEM_KB="$(awk '/MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
CPU_COUNT="$(nproc 2>/dev/null || echo 1)"

echo "VM_HW: cpus=${CPU_COUNT} mem_kb=${MEM_KB} df_data='${DF_JSON}'"

echo "[2/7] Downloading lightweight OpenVSCode Server (${TARBALL_NAME})..."
TMP_TAR="${STUDIO_ROOT}/cache/${TARBALL_NAME}"
if [ ! -f "${TMP_TAR}" ]; then
  curl -fsSL "${DOWNLOAD_URL}" -o "${TMP_TAR}"
fi
COMPRESSED_BYTES="$(stat -c %s "${TMP_TAR}" 2>/dev/null || wc -c < "${TMP_TAR}")"

echo "[3/7] Extracting headless server runtime (preserving existing data)..."
EXTRACT_DIR="${STUDIO_ROOT}/server/openvscode-${UPSTREAM_TAG}"
if [ ! -x "${EXTRACT_DIR}/bin/openvscode-server" ]; then
  rm -rf "${EXTRACT_DIR}.tmp"
  mkdir -p "${EXTRACT_DIR}.tmp"
  tar -xzf "${TMP_TAR}" -C "${EXTRACT_DIR}.tmp" --strip-components=1
  mv "${EXTRACT_DIR}.tmp" "${EXTRACT_DIR}"
fi
ln -sfn "${EXTRACT_DIR}" "${STUDIO_ROOT}/server/current"

echo "[4/7] Applying Cortex Studio branding overlay & preserving MIT notices..."
PRODUCT_FILE="${EXTRACT_DIR}/product.json"
if [ -f "${PRODUCT_FILE}" ]; then
  cp -n "${PRODUCT_FILE}" "${STUDIO_ROOT}/configuration/upstream-product.backup.json" || true
  node -e '
    const fs = require("fs");
    const p = process.argv[1];
    const prod = JSON.parse(fs.readFileSync(p, "utf8"));
    prod.nameShort = "Cortex Studio";
    prod.nameLong = "Cortex Studio — AIRCIMPco";
    prod.applicationName = "cortex-studio";
    prod.dataFolderName = ".cortex-studio";
    prod.serverApplicationName = "cortex-studio-server";
    prod.serverDataFolderName = ".cortex-studio";
    prod.embedderIdentifier = "cortex-studio";
    prod.urlProtocol = "cortex-studio";
    prod.enableTelemetry = false;
    prod.telemetryOptIn = false;
    fs.writeFileSync(p, JSON.stringify(prod, null, 2));
  ' "${PRODUCT_FILE}"
fi

cat > "${STUDIO_ROOT}/NOTICE.txt" <<'EOF'
Cortex Studio (by AIRCIMPco)
Powered by OpenVSCode Server (https://github.com/gitpod-io/openvscode-server)
Upstream Release: openvscode-server-v1.109.5
Upstream License: MIT License (Copyright Gitpod GmbH & VS Code Contributors)
Preserves upstream third-party notices in server/current/ThirdPartyNotices.txt and server/current/LICENSE.txt.
EOF

echo "[5/7] Configuring loopback-only connection token & server settings..."
TOKEN_FILE="${RUNTIME_ROOT}/sessions/ide-connection.token"
if [ ! -f "${TOKEN_FILE}" ]; then
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "${TOKEN_FILE}"
  chmod 600 "${TOKEN_FILE}"
fi

cat > "${STUDIO_ROOT}/configuration/settings.json" <<'EOF'
{
  "workbench.colorTheme": "Default Dark Modern",
  "workbench.startupEditor": "none",
  "telemetry.telemetryLevel": "off",
  "files.autoSave": "afterDelay",
  "files.autoSaveDelay": 800,
  "editor.fontFamily": "'Geist Mono', 'JetBrains Mono', monospace",
  "editor.tabSize": 2,
  "editor.formatOnSave": false,
  "security.workspace.trust.enabled": false,
  "terminal.integrated.defaultProfile.linux": "bash"
}
EOF
cp -f "${STUDIO_ROOT}/configuration/settings.json" "${STUDIO_ROOT}/configuration/user-data/User/settings.json"

echo "[6/7] Installing smart workspace resolver, GUI launcher & VM Desktop shortcut..."
cat > "${STUDIO_ROOT}/application/cortex-studio.svg" <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="14" fill="#0a0a0a"/>
  <rect x="2" y="2" width="60" height="60" rx="12" stroke="#3f3f46" stroke-width="2"/>
  <path d="M23 22L13 32L23 42" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M41 22L51 32L41 42" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M35 18L29 46" stroke="#a1a1aa" stroke-width="3.5" stroke-linecap="round"/>
</svg>
EOF

cat > "${STUDIO_ROOT}/application/resolve-active-workspace.js" <<'EOF'
#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const WORKSPACES_ROOT = "/data/cortex-workspaces";
const RUNTIME_ACTIVE = "/data/cortex-runtime/sessions/active-workspace.json";
const CODE_WS_FILE = path.join(WORKSPACES_ROOT, "cortex-studio.code-workspace");

const reqArg = (process.argv[2] || "").trim();

function safeReadJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function getLatestMtime(dir, depth = 0) {
  let latest = 0;
  if (depth > 3) return latest;
  let items = [];
  try {
    items = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return latest;
  }
  for (const item of items) {
    if (["node_modules", ".git", "dist", "__pycache__", ".next"].includes(item.name)) continue;
    const full = path.join(dir, item.name);
    try {
      const st = fs.statSync(full);
      if (item.isDirectory()) {
        const sub = getLatestMtime(full, depth + 1);
        if (sub > latest) latest = sub;
      } else if (st.mtimeMs > latest) {
        latest = st.mtimeMs;
      }
    } catch {}
  }
  return latest;
}

function discoverProjects() {
  const projects = [];
  if (!fs.existsSync(WORKSPACES_ROOT)) return projects;

  const topEntries = fs.readdirSync(WORKSPACES_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const entry of topEntries) {
    if (entry.name === "projects" || entry.name === "snapshots" || entry.name === "metadata") {
      // Legacy top-level projects folder — include only real subfolders inside it
      if (entry.name === "projects") {
        const legacyDir = path.join(WORKSPACES_ROOT, "projects");
        try {
          for (const p of fs.readdirSync(legacyDir, { withFileTypes: true })) {
            if (!p.isDirectory()) continue;
            const full = path.join(legacyDir, p.name);
            const meta = safeReadJson(path.join(full, ".cortex-meta.json"));
            const updatedMs = Math.max(
              Date.parse(meta?.lastOpenedAt || meta?.updatedAt || meta?.createdAt || "") || 0,
              getLatestMtime(full),
            );
            projects.push({ id: p.name, name: meta?.name || p.name, userSlug: null, projectRoot: full, updatedMs, meta });
          }
        } catch {}
      }
      continue;
    }
    const userProjectsDir = path.join(WORKSPACES_ROOT, entry.name, "projects");
    if (!fs.existsSync(userProjectsDir)) continue;
    const activeMeta = safeReadJson(path.join(WORKSPACES_ROOT, entry.name, "metadata", "active.json"));
    const activeId = activeMeta?.activeWorkspaceId || null;
    const activeMs = Date.parse(activeMeta?.updatedAt || "") || 0;
    try {
      for (const p of fs.readdirSync(userProjectsDir, { withFileTypes: true })) {
        if (!p.isDirectory()) continue;
        const full = path.join(userProjectsDir, p.name);
        const meta = safeReadJson(path.join(full, ".cortex-meta.json"));
        const metaMs = Date.parse(meta?.lastOpenedAt || meta?.updatedAt || meta?.createdAt || "") || 0;
        const fileMs = getLatestMtime(full);
        const isUserActive = p.name === activeId;
        const updatedMs = Math.max(metaMs, fileMs, isUserActive ? activeMs : 0);
        projects.push({
          id: p.name,
          name: meta?.name || p.name,
          userSlug: entry.name,
          projectRoot: full,
          updatedMs,
          isUserActive,
          meta,
        });
      }
    } catch {}
  }

  projects.sort((a, b) => b.updatedMs - a.updatedMs);
  return projects;
}

const projects = discoverProjects();

// Keep shared multi-root workspace file fresh for browsing all projects in one IDE window
try {
  const wsDef = {
    folders: projects.map((p) => ({
      name: p.name && p.name !== p.id ? `${p.name} (${p.id})` : p.id,
      path: p.projectRoot,
    })),
    settings: {
      "workbench.colorTheme": "Default Dark Modern",
      "workbench.startupEditor": "none",
      "files.autoSave": "afterDelay",
      "files.autoSaveDelay": 800,
      "security.workspace.trust.enabled": false,
    },
  };
  fs.mkdirSync(path.dirname(CODE_WS_FILE), { recursive: true });
  fs.writeFileSync(CODE_WS_FILE, JSON.stringify(wsDef, null, 2), "utf8");
} catch {}

let chosen = null;

// 1. Explicit workspace ID or absolute path
if (reqArg) {
  if (reqArg.startsWith("/") && fs.existsSync(reqArg)) {
    chosen = { projectRoot: reqArg, id: path.basename(reqArg) };
  } else {
    chosen = projects.find((p) => p.id === reqArg) || null;
  }
}

// 2. Shared runtime active pointer (written by Cortex app & MCP tools)
if (!chosen) {
  const rt = safeReadJson(RUNTIME_ACTIVE);
  if (rt?.projectRoot && fs.existsSync(rt.projectRoot)) {
    chosen = projects.find((p) => p.projectRoot === rt.projectRoot) || { projectRoot: rt.projectRoot, id: rt.workspaceId || path.basename(rt.projectRoot) };
  }
}

// 3. Most recently updated real project across /data/cortex-workspaces/*/projects/*
if (!chosen && projects.length > 0) {
  chosen = projects[0];
}

// 4. Fallback only if zero projects exist
const targetFolder = chosen ? chosen.projectRoot : WORKSPACES_ROOT;

if (chosen) {
  try {
    fs.mkdirSync(path.dirname(RUNTIME_ACTIVE), { recursive: true });
    fs.writeFileSync(
      RUNTIME_ACTIVE,
      JSON.stringify(
        {
          workspaceId: chosen.id,
          name: chosen.name || chosen.id,
          userSlug: chosen.userSlug || null,
          projectRoot: chosen.projectRoot,
          activeFile: chosen.meta?.activeFile || null,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf8",
    );
  } catch {}
}

process.stdout.write(targetFolder + "\n");
EOF
chmod 755 "${STUDIO_ROOT}/application/resolve-active-workspace.js"

cat > "${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
STUDIO_ROOT="/data/cortex-studio"
WORKSPACES_ROOT="/data/cortex-workspaces"
RUNTIME_ROOT="/data/cortex-runtime"
TOKEN_FILE="${RUNTIME_ROOT}/sessions/ide-connection.token"
PID_FILE="${RUNTIME_ROOT}/processes/cortex-studio-ide.pid"

REOPEN=0
TARGET_ARG=""
for arg in "$@"; do
  if [ "$arg" = "--reopen" ] || [ "$arg" = "--switch" ]; then
    REOPEN=1
  elif [ -z "$TARGET_ARG" ] && [ -n "$arg" ]; then
    TARGET_ARG="$arg"
  fi
done

mkdir -p "${STUDIO_ROOT}/logs" "${STUDIO_ROOT}/configuration/gui-profile" "${STUDIO_ROOT}/configuration/user-data/User" "${RUNTIME_ROOT}/sessions" "${RUNTIME_ROOT}/processes"

if [ -f "${STUDIO_ROOT}/configuration/settings.json" ]; then
  cp -f "${STUDIO_ROOT}/configuration/settings.json" "${STUDIO_ROOT}/configuration/user-data/User/settings.json" 2>/dev/null || true
fi

if [ ! -f "${TOKEN_FILE}" ]; then
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "${TOKEN_FILE}"
  chmod 600 "${TOKEN_FILE}"
fi

# Resolve exact latest/active/requested workspace directory (never empty /projects root)
TARGET_FOLDER="$(node "${STUDIO_ROOT}/application/resolve-active-workspace.js" "${TARGET_ARG}" 2>/dev/null || echo "${WORKSPACES_ROOT}")"
[ -d "${TARGET_FOLDER}" ] || TARGET_FOLDER="${WORKSPACES_ROOT}"

# Ensure exactly ONE healthy OpenVSCode Server process is running on 127.0.0.1:31337
SERVER_COUNT="$(pgrep -fc '/data/cortex-studio/server/.*/out/server-main.js' 2>/dev/null || echo 0)"
NEED_SERVER_RESTART=0
if [ "$SERVER_COUNT" -ne 1 ]; then
  NEED_SERVER_RESTART=1
elif [ ! -f "${PID_FILE}" ] || ! kill -0 "$(cat "${PID_FILE}" 2>/dev/null)" 2>/dev/null; then
  NEED_SERVER_RESTART=1
elif [ "$REOPEN" -eq 1 ] && ! pgrep -af '/data/cortex-studio/server/.*/out/server-main.js' | grep -Fq -- "--default-folder ${TARGET_FOLDER}"; then
  NEED_SERVER_RESTART=1
fi

if [ "$NEED_SERVER_RESTART" -eq 1 ]; then
  pkill -f '/data/cortex-studio/server/.*/out/server-main.js' 2>/dev/null || true
  sleep 1
  nohup "${STUDIO_ROOT}/server/current/bin/openvscode-server" \
    --host 127.0.0.1 \
    --port 31337 \
    --connection-token-file "${TOKEN_FILE}" \
    --extensions-dir "${STUDIO_ROOT}/extensions" \
    --user-data-dir "${STUDIO_ROOT}/configuration/user-data" \
    --server-data-dir "${STUDIO_ROOT}/configuration/server-data" \
    --default-folder "${TARGET_FOLDER}" \
    --disable-telemetry \
    > "${STUDIO_ROOT}/logs/ide-server.log" 2>&1 &
  echo $! > "${PID_FILE}"
  for _ in $(seq 1 15); do
    if curl -fsS "http://127.0.0.1:31337/healthz" >/dev/null 2>&1 || (echo > /dev/tcp/127.0.0.1/31337) 2>/dev/null; then
      break
    fi
    sleep 0.5
  done
fi

TOKEN="$(cat "${TOKEN_FILE}")"
ENCODED_FOLDER="$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "${TARGET_FOLDER}")"
TARGET_URL="http://127.0.0.1:31337/?tkn=${TOKEN}&folder=${ENCODED_FOLDER}"

DISP="${DISPLAY:-}"
if [ -z "${DISP}" ]; then
  if [ -S /tmp/.X11-unix/X1 ]; then DISP=":1";
  elif [ -S /tmp/.X11-unix/X0 ]; then DISP=":0";
  else DISP=":1"; fi
fi
export DISPLAY="${DISP}"

CHROME_BIN="$(command -v chromium || command -v chromium-browser || command -v google-chrome || true)"
if [ -z "${CHROME_BIN}" ]; then
  echo "Chromium binary not found on VM" >&2
  exit 3
fi

# Check if an existing GUI window is already showing this exact folder
EXISTING_CMD="$(pgrep -af 'user-data-dir=/data/cortex-studio/configuration/gui-profile' 2>/dev/null | grep -v -- '--type=' || true)"
if [ -n "${EXISTING_CMD}" ]; then
  if [ "$REOPEN" -eq 0 ] && echo "${EXISTING_CMD}" | grep -Fq "folder=${ENCODED_FOLDER}"; then
    exit 0
  fi
  pkill -f 'user-data-dir=/data/cortex-studio/configuration/gui-profile' 2>/dev/null || true
  sleep 1
fi

nohup "${CHROME_BIN}" \
  --app="${TARGET_URL}" \
  --new-window \
  --user-data-dir="${STUDIO_ROOT}/configuration/gui-profile" \
  --class="cortex-studio" \
  --window-size=1220,760 \
  --no-first-run \
  --no-default-browser-check \
  > "${STUDIO_ROOT}/logs/ide-gui.log" 2>&1 &

echo "${TARGET_FOLDER}" > "${RUNTIME_ROOT}/sessions/ide-opened-folder.txt"
echo "CORTEX_OPENED_FOLDER: ${TARGET_FOLDER}"
EOF
chmod 755 "${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh"

DESKTOP_ENTRY="[Desktop Entry]
Version=1.0
Type=Application
Name=Cortex Studio
Comment=Cortex Studio IDE (AIRCIMPco · Opens Latest Project)
Exec=${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh --reopen
Icon=${STUDIO_ROOT}/application/cortex-studio.svg
Terminal=false
Categories=Development;IDE;
StartupNotify=true
"

for TARGET_HOME in "/data/home" "${HOME:-/data/home}"; do
  [ -n "${TARGET_HOME}" ] || continue
  mkdir -p "${TARGET_HOME}/Desktop" "${TARGET_HOME}/.local/share/applications" "${TARGET_HOME}/.config/autostart" 2>/dev/null || true
  printf '%s' "${DESKTOP_ENTRY}" > "${TARGET_HOME}/Desktop/Cortex Studio.desktop" 2>/dev/null || true
  printf '%s' "${DESKTOP_ENTRY}" > "${TARGET_HOME}/.local/share/applications/cortex-studio.desktop" 2>/dev/null || true
  printf '%s' "${DESKTOP_ENTRY}" > "${TARGET_HOME}/.config/autostart/cortex-studio.desktop" 2>/dev/null || true
  chmod 755 "${TARGET_HOME}/Desktop/Cortex Studio.desktop" "${TARGET_HOME}/.local/share/applications/cortex-studio.desktop" "${TARGET_HOME}/.config/autostart/cortex-studio.desktop" 2>/dev/null || true
  if command -v gio >/dev/null 2>&1; then
    gio set "${TARGET_HOME}/Desktop/Cortex Studio.desktop" metadata::trusted true 2>/dev/null || true
  fi
done

echo "[7/7] Starting headless Cortex Studio IDE server on ${IDE_HOST}:${IDE_PORT}..."
PID_FILE="${RUNTIME_ROOT}/processes/cortex-studio-ide.pid"
pkill -f '/data/cortex-studio/server/.*/out/server-main.js' 2>/dev/null || true
sleep 1

LATEST_FOLDER="$(node "${STUDIO_ROOT}/application/resolve-active-workspace.js" 2>/dev/null || echo "${WORKSPACES_ROOT}")"
[ -d "${LATEST_FOLDER}" ] || LATEST_FOLDER="${WORKSPACES_ROOT}"

nohup "${STUDIO_ROOT}/server/current/bin/openvscode-server" \
  --host "${IDE_HOST}" \
  --port "${IDE_PORT}" \
  --connection-token-file "${TOKEN_FILE}" \
  --extensions-dir "${STUDIO_ROOT}/extensions" \
  --user-data-dir "${STUDIO_ROOT}/configuration/user-data" \
  --server-data-dir "${STUDIO_ROOT}/configuration/server-data" \
  --default-folder "${LATEST_FOLDER}" \
  --disable-telemetry \
  > "${STUDIO_ROOT}/logs/ide-server.log" 2>&1 &
echo $! > "${PID_FILE}"
sleep 2

# If an X11 desktop session (:1 or :0) is already running, open Cortex Studio IDE window on the latest project
if [ -S /tmp/.X11-unix/X1 ] || [ -S /tmp/.X11-unix/X0 ]; then
  bash "${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh" --reopen || true
fi

INSTALLED_BYTES="$(du -sbL "${STUDIO_ROOT}/server/current" | awk '{print $1}')"
TOTAL_STUDIO_BYTES="$(du -sb "${STUDIO_ROOT}" | awk '{print $1}')"
RUNNING_OK="false"
if kill -0 "$(cat "${PID_FILE}")" 2>/dev/null; then
  RUNNING_OK="true"
fi

echo "CORTEX_STUDIO_INSTALL_REPORT: {\"ok\":true,\"running\":${RUNNING_OK},\"tag\":\"${UPSTREAM_TAG}\",\"compressedBytes\":${COMPRESSED_BYTES},\"installedBytes\":${INSTALLED_BYTES},\"totalStudioBytes\":${TOTAL_STUDIO_BYTES},\"host\":\"${IDE_HOST}\",\"port\":${IDE_PORT},\"activeFolder\":\"${LATEST_FOLDER}\",\"desktopShortcut\":\"/data/home/Desktop/Cortex Studio.desktop\"}"
