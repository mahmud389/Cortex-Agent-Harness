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

echo "[1/6] Inspecting VM capacity & runtimes..."
mkdir -p \
  "${STUDIO_ROOT}/application" \
  "${STUDIO_ROOT}/server" \
  "${STUDIO_ROOT}/extensions" \
  "${STUDIO_ROOT}/configuration" \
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

echo "[2/6] Downloading lightweight OpenVSCode Server (${TARBALL_NAME})..."
TMP_TAR="${STUDIO_ROOT}/cache/${TARBALL_NAME}"
if [ ! -f "${TMP_TAR}" ]; then
  curl -fsSL "${DOWNLOAD_URL}" -o "${TMP_TAR}"
fi
COMPRESSED_BYTES="$(stat -c %s "${TMP_TAR}" 2>/dev/null || wc -c < "${TMP_TAR}")"

echo "[3/6] Extracting headless server runtime (preserving existing data)..."
EXTRACT_DIR="${STUDIO_ROOT}/server/openvscode-${UPSTREAM_TAG}"
if [ ! -x "${EXTRACT_DIR}/bin/openvscode-server" ]; then
  rm -rf "${EXTRACT_DIR}.tmp"
  mkdir -p "${EXTRACT_DIR}.tmp"
  tar -xzf "${TMP_TAR}" -C "${EXTRACT_DIR}.tmp" --strip-components=1
  mv "${EXTRACT_DIR}.tmp" "${EXTRACT_DIR}"
fi
ln -sfn "${EXTRACT_DIR}" "${STUDIO_ROOT}/server/current"

echo "[4/6] Applying Cortex Studio branding overlay & preserving MIT notices..."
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

echo "[5/6] Configuring loopback-only connection token & server settings..."
TOKEN_FILE="${RUNTIME_ROOT}/sessions/ide-connection.token"
if [ ! -f "${TOKEN_FILE}" ]; then
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "${TOKEN_FILE}"
  chmod 600 "${TOKEN_FILE}"
fi

cat > "${STUDIO_ROOT}/configuration/settings.json" <<'EOF'
{
  "workbench.colorTheme": "Default Dark Modern",
  "telemetry.telemetryLevel": "off",
  "files.autoSave": "afterDelay",
  "files.autoSaveDelay": 800,
  "editor.fontFamily": "'Geist Mono', 'JetBrains Mono', monospace",
  "editor.tabSize": 2,
  "terminal.integrated.defaultProfile.linux": "bash"
}
EOF

echo "[6/7] Installing Cortex Studio GUI launcher & VM Desktop shortcut..."
cat > "${STUDIO_ROOT}/application/cortex-studio.svg" <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="14" fill="#0a0a0a"/>
  <rect x="2" y="2" width="60" height="60" rx="12" stroke="#3f3f46" stroke-width="2"/>
  <path d="M23 22L13 32L23 42" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M41 22L51 32L41 42" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M35 18L29 46" stroke="#a1a1aa" stroke-width="3.5" stroke-linecap="round"/>
</svg>
EOF

cat > "${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
STUDIO_ROOT="/data/cortex-studio"
WORKSPACES_ROOT="/data/cortex-workspaces"
RUNTIME_ROOT="/data/cortex-runtime"
TOKEN_FILE="${RUNTIME_ROOT}/sessions/ide-connection.token"
PID_FILE="${RUNTIME_ROOT}/processes/cortex-studio-ide.pid"

mkdir -p "${STUDIO_ROOT}/logs" "${STUDIO_ROOT}/configuration/gui-profile" "${WORKSPACES_ROOT}/projects"

if [ ! -f "${TOKEN_FILE}" ]; then
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "${TOKEN_FILE}"
  chmod 600 "${TOKEN_FILE}"
fi

if [ ! -f "${PID_FILE}" ] || ! kill -0 "$(cat "${PID_FILE}" 2>/dev/null)" 2>/dev/null; then
  nohup "${STUDIO_ROOT}/server/current/bin/openvscode-server" \
    --host 127.0.0.1 \
    --port 31337 \
    --connection-token-file "${TOKEN_FILE}" \
    --extensions-dir "${STUDIO_ROOT}/extensions" \
    --user-data-dir "${STUDIO_ROOT}/configuration/user-data" \
    --server-data-dir "${STUDIO_ROOT}/configuration/server-data" \
    --default-folder "${WORKSPACES_ROOT}/projects" \
    --disable-telemetry \
    > "${STUDIO_ROOT}/logs/ide-server.log" 2>&1 &
  echo $! > "${PID_FILE}"
  sleep 2
fi

TOKEN="$(cat "${TOKEN_FILE}")"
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

TARGET_URL="http://127.0.0.1:31337/?tkn=${TOKEN}&folder=${WORKSPACES_ROOT}/projects"
nohup "${CHROME_BIN}" \
  --app="${TARGET_URL}" \
  --new-window \
  --user-data-dir="${STUDIO_ROOT}/configuration/gui-profile" \
  --class="cortex-studio" \
  --window-size=1220,760 \
  --no-first-run \
  --no-default-browser-check \
  > "${STUDIO_ROOT}/logs/ide-gui.log" 2>&1 &
EOF
chmod 755 "${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh"

DESKTOP_ENTRY="[Desktop Entry]
Version=1.0
Type=Application
Name=Cortex Studio
Comment=Cortex Studio IDE (AIRCIMPco · Powered by OpenVSCode Server)
Exec=${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh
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
if [ -f "${PID_FILE}" ] && kill -0 "$(cat "${PID_FILE}")" 2>/dev/null; then
  kill "$(cat "${PID_FILE}")" 2>/dev/null || true
  sleep 1
fi

nohup "${STUDIO_ROOT}/server/current/bin/openvscode-server" \
  --host "${IDE_HOST}" \
  --port "${IDE_PORT}" \
  --connection-token-file "${TOKEN_FILE}" \
  --extensions-dir "${STUDIO_ROOT}/extensions" \
  --user-data-dir "${STUDIO_ROOT}/configuration/user-data" \
  --server-data-dir "${STUDIO_ROOT}/configuration/server-data" \
  --default-folder "${WORKSPACES_ROOT}/projects" \
  --disable-telemetry \
  > "${STUDIO_ROOT}/logs/ide-server.log" 2>&1 &
echo $! > "${PID_FILE}"
sleep 2

# If an X11 desktop session (:1 or :0) is already running, open Cortex Studio IDE window on it automatically
if [ -S /tmp/.X11-unix/X1 ] || [ -S /tmp/.X11-unix/X0 ]; then
  if ! pgrep -f "user-data-dir=${STUDIO_ROOT}/configuration/gui-profile" >/dev/null 2>&1; then
    bash "${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh" || true
  fi
fi

INSTALLED_BYTES="$(du -sbL "${STUDIO_ROOT}/server/current" | awk '{print $1}')"
TOTAL_STUDIO_BYTES="$(du -sb "${STUDIO_ROOT}" | awk '{print $1}')"
RUNNING_OK="false"
if kill -0 "$(cat "${PID_FILE}")" 2>/dev/null; then
  RUNNING_OK="true"
fi

echo "CORTEX_STUDIO_INSTALL_REPORT: {\"ok\":true,\"running\":${RUNNING_OK},\"tag\":\"${UPSTREAM_TAG}\",\"compressedBytes\":${COMPRESSED_BYTES},\"installedBytes\":${INSTALLED_BYTES},\"totalStudioBytes\":${TOTAL_STUDIO_BYTES},\"host\":\"${IDE_HOST}\",\"port\":${IDE_PORT},\"desktopShortcut\":\"/data/home/Desktop/Cortex Studio.desktop\"}"
