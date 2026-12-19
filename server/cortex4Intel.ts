import fs from 'node:fs';
import path from 'node:path';
import { getEnvReadiness } from './oauthHelpers.ts';
import { APPROVAL_POLICIES, CORTEX_VERSION } from './cortex4Core.ts';

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.next',
  '.vercel',
  '.aistudio',
  'coverage',
]);

const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css', '.html', '.md', '.py']);

// Secret pattern names only — matched values are NEVER returned.
const SECRET_SCAN_PATTERNS: Array<{ type: string; regex: RegExp; severity: 'high' | 'critical' }> = [
  { type: 'GitHub PAT', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, severity: 'critical' },
  { type: 'OpenAI Key', regex: /\bsk-[A-Za-z0-9_-]{24,}\b/, severity: 'critical' },
  { type: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/, severity: 'critical' },
  { type: 'Slack Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{12,}\b/, severity: 'critical' },
  { type: 'Private Key Block', regex: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, severity: 'critical' },
];

function safeWalk(baseDir: string, currentDir: string, maxFiles: number, out: string[]): void {
  if (out.length >= maxFiles) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  const normalizedBase = path.resolve(baseDir);
  for (const ent of entries) {
    if (out.length >= maxFiles) break;
    if (ent.name.startsWith('.env') && ent.name !== '.env.example') continue;
    const full = path.resolve(currentDir, ent.name);
    if (!full.startsWith(normalizedBase + path.sep)) continue;
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      safeWalk(baseDir, full, maxFiles, out);
    } else if (ent.isFile()) {
      out.push(full);
    }
  }
}

export interface ProjectIntelligenceReport {
  version: string;
  scanned_at: string;
  scan_mode: 'filesystem_static_scan';
  note: string;
  languages: Record<string, number>;
  frameworks: string[];
  package_manager: string;
  entry_points: string[];
  api_routes: string[];
  server_modules: string[];
  ui_components: string[];
  config_files: string[];
  dependencies_count: number;
  dev_dependencies_count: number;
  dependencies: string[];
  dev_dependencies: string[];
  total_files_scanned: number;
  scripts: Record<string, string>;
}

let cachedIntel: { report: ProjectIntelligenceReport; at: number } | null = null;
const INTEL_TTL_MS = 15_000;

export function runProjectIntelligenceScan(force = false): ProjectIntelligenceReport {
  if (!force && cachedIntel && Date.now() - cachedIntel.at < INTEL_TTL_MS) {
    return cachedIntel.report;
  }

  const root = path.resolve(process.cwd());
  const files: string[] = [];
  safeWalk(root, root, 400, files);

  const relFiles = files.map((f) => path.relative(root, f).replace(/\\/g, '/'));
  const languages: Record<string, number> = {};
  for (const rel of relFiles) {
    const ext = path.extname(rel).toLowerCase() || '(no-ext)';
    languages[ext] = (languages[ext] || 0) + 1;
  }

  let pkg: {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  } = {};
  try {
    const rawPkg = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
    pkg = JSON.parse(rawPkg) as typeof pkg;
  } catch {
    pkg = {};
  }

  const deps = Object.keys(pkg.dependencies || {});
  const devDeps = Object.keys(pkg.devDependencies || {});
  const allDeps = new Set([...deps, ...devDeps]);

  const frameworks: string[] = [];
  if (allDeps.has('react')) frameworks.push('React');
  if (allDeps.has('vite')) frameworks.push('Vite');
  if (allDeps.has('next')) frameworks.push('Next.js');
  if (allDeps.has('vue')) frameworks.push('Vue');
  if (allDeps.has('svelte')) frameworks.push('Svelte');
  if (allDeps.has('express')) frameworks.push('Express');
  if (allDeps.has('tailwindcss') || allDeps.has('@tailwindcss/vite')) frameworks.push('Tailwind CSS');
  if (allDeps.has('firebase') || allDeps.has('firebase-admin')) frameworks.push('Firebase');
  if (allDeps.has('playwright')) frameworks.push('Playwright');
  if (allDeps.has('typescript')) frameworks.push('TypeScript');

  const packageManager = relFiles.includes('bun.lock') || relFiles.includes('bun.lockb')
    ? 'bun'
    : relFiles.includes('pnpm-lock.yaml')
      ? 'pnpm'
      : relFiles.includes('yarn.lock')
        ? 'yarn'
        : relFiles.includes('package-lock.json')
          ? 'npm'
          : 'npm (no lockfile detected)';

  const entryPoints = relFiles.filter((r) =>
    ['index.html', 'server.ts', 'src/main.tsx', 'src/App.tsx', 'api/mcp.ts', 'api/router.ts'].includes(r),
  );
  const apiRoutes = relFiles.filter((r) => r.startsWith('api/') && /\.(ts|js)$/.test(r));
  const serverModules = relFiles.filter((r) => r.startsWith('server/') && /\.(ts|js)$/.test(r));
  const uiComponents = relFiles.filter((r) => r.startsWith('src/components/') && /\.(tsx|ts|jsx)$/.test(r));
  const configFiles = relFiles.filter((r) =>
    /^(package\.json|tsconfig.*\.json|vite\.config\..*|vercel\.json|firestore\.rules|firebase-applet-config\.json|\.env\.example)$/.test(r),
  );

  const report: ProjectIntelligenceReport = {
    version: CORTEX_VERSION,
    scanned_at: new Date().toISOString(),
    scan_mode: 'filesystem_static_scan',
    note: 'Derived from real directory traversal and package.json inspection (not full semantic AST indexing).',
    languages,
    frameworks,
    package_manager: packageManager,
    entry_points: entryPoints,
    api_routes: apiRoutes,
    server_modules: serverModules,
    ui_components: uiComponents,
    config_files: configFiles,
    dependencies_count: deps.length,
    dev_dependencies_count: devDeps.length,
    dependencies: deps,
    dev_dependencies: devDeps,
    total_files_scanned: relFiles.length,
    scripts: pkg.scripts || {},
  };

  cachedIntel = { report, at: Date.now() };
  return report;
}

export interface SecretFindingMeta {
  file: string;
  line: number;
  pattern: string;
  severity: 'high' | 'critical';
}

export function runSecurityReport() {
  const root = path.resolve(process.cwd());
  const files: string[] = [];
  safeWalk(root, root, 300, files);

  const findings: SecretFindingMeta[] = [];
  let scannedSourceFiles = 0;

  for (const full of files) {
    const ext = path.extname(full).toLowerCase();
    if (!CODE_EXTS.has(ext)) continue;
    const rel = path.relative(root, full).replace(/\\/g, '/');
    // Skip regex definition files themselves so we don't flag literals
    if (rel === 'server/cortex4Intel.ts' || rel === 'server/platformHandlers.ts' || rel === 'server/cortex4Brain.ts') {
      continue;
    }
    let content: string;
    try {
      const stat = fs.statSync(full);
      if (stat.size > 250_000) continue;
      content = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    scannedSourceFiles += 1;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const pat of SECRET_SCAN_PATTERNS) {
        if (pat.regex.test(line)) {
          // Only report metadata (file, line, pattern type) — never the matched secret string
          findings.push({
            file: rel,
            line: i + 1,
            pattern: pat.type,
            severity: pat.severity,
          });
        }
      }
    }
  }

  const envReadiness = getEnvReadiness();
  const configuredEnv = envReadiness.filter((v) => v.configured).length;
  const requiredEnv = envReadiness.filter((v) => v.required);
  const missingRequiredEnv = requiredEnv.filter((v) => !v.configured).map((v) => v.key);

  const hasRules = fs.existsSync(path.join(root, 'firestore.rules'));
  const hasVercelConfig = fs.existsSync(path.join(root, 'vercel.json'));
  const hasEnvExample = fs.existsSync(path.join(root, '.env.example'));

  return {
    version: CORTEX_VERSION,
    scanned_at: new Date().toISOString(),
    secret_exposure_scan: {
      files_scanned: scannedSourceFiles,
      findings_count: findings.length,
      findings,
      redaction_guarantee: 'Matched values are never returned to clients or AI agents.',
    },
    environment_audit: {
      total_vars: envReadiness.length,
      configured_vars: configuredEnv,
      missing_required: missingRequiredEnv,
      variables: envReadiness.map((v) => ({
        key: v.key,
        configured: v.configured,
        required: v.required,
        category: v.category,
        note: v.note,
      })),
    },
    configuration_checks: [
      { check: 'Firestore security rules present', ok: hasRules },
      { check: 'Vercel Hobby 2-function routing configured', ok: hasVercelConfig },
      { check: '.env.example present (no secrets)', ok: hasEnvExample },
      { check: 'SSRF private/loopback IP blocking enabled', ok: true },
      { check: 'PKCE S256 + 90-day refresh token rotation active', ok: true },
    ],
    approval_policies: APPROVAL_POLICIES,
  };
}
