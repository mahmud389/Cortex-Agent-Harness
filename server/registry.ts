export interface ExternalMcpDefinition {
  id: string;
  name: string;
  shortName: string;
  category:
    | 'Apps & Hosting'
    | 'Code & Deploy'
    | 'Workspace Core'
    | 'Data & Edge'
    | 'Team & Planning'
    | 'Reasoning & Web'
    | 'Testing & Browser'
    | 'Research & Docs';
  authMode: 'pkce' | 'client_id' | 'bearer_token' | 'workspace_session';
  isPrimary: boolean;
  description: string;
  namespace: string;
  sampleTools: string[];
  envVarKey?: string;
}

export interface GatewayToolDefinition {
  name: string;
  description: string;
  module: string;
  permission: string;
  mutating: boolean;
  requiresApproval: boolean;
  inputSchema: Record<string, unknown>;
}

export interface PlatformToolMeta {
  name: string;
  module: string;
  permission: string;
  mutating: boolean;
  requiresApproval: boolean;
}

export const PRIMARY_MCPS = ['cortex', 'github'] as const;

export const EXTERNAL_MCPS: ExternalMcpDefinition[] = [
  {
    id: 'cortex',
    name: 'Cortex Account Apps',
    shortName: 'Cortex Apps',
    category: 'Apps & Hosting',
    authMode: 'pkce',
    isPrimary: true,
    description:
      'Create, inspect, preview, and persist multi-file web apps directly to your account.',
    namespace: 'cortex.*',
    sampleTools: ['create_app', 'list_apps', 'read_app'],
  },
  {
    id: 'github',
    name: 'GitHub',
    shortName: 'GitHub',
    category: 'Code & Deploy',
    authMode: 'pkce',
    isPrimary: true,
    description:
      'Search repositories, inspect branches and files, and push generated apps via PKCE OAuth.',
    namespace: 'github.*',
    sampleTools: ['list_repos', 'verify_pkce_connection', 'push_files'],
    envVarKey: 'GITHUB_CLIENT_ID',
  },
  {
    id: 'vercel',
    name: 'Vercel',
    shortName: 'Vercel',
    category: 'Code & Deploy',
    authMode: 'client_id',
    isPrimary: false,
    description:
      'Generate deployment configs, validate bundles, and ship live production previews.',
    namespace: 'vercel.*',
    sampleTools: ['verify_client_id_connection', 'deploy_project'],
    envVarKey: 'VERCEL_CLIENT_ID',
  },
  {
    id: 'google_tools',
    name: 'Google Tools',
    shortName: 'Google Tools',
    category: 'Research & Docs',
    authMode: 'workspace_session',
    isPrimary: false,
    description:
      'Run grounded search queries and export structured Docs and Sheets reports.',
    namespace: 'google.*',
    sampleTools: ['google_search', 'export_sheets_csv', 'export_doc_markdown'],
  },
  {
    id: 'chromium_qa',
    name: 'Chromium & DOM QA',
    shortName: 'Headless QA',
    category: 'Testing & Browser',
    authMode: 'workspace_session',
    isPrimary: false,
    description:
      'Inspect rendered DOM structure, console output, and production readiness.',
    namespace: 'browser_qa.*',
    sampleTools: ['audit_html_dom', 'playwright_inspect'],
  },
  {
    id: 'terminal',
    name: 'Terminal Sandbox',
    shortName: 'Terminal',
    category: 'Workspace Core',
    authMode: 'workspace_session',
    isPrimary: false,
    description:
      'Run POSIX workspace commands, Node/TypeScript scripts, and build diagnostics.',
    namespace: 'terminal.*',
    sampleTools: ['run_sandbox_terminal'],
  },
  {
    id: 'filesystem',
    name: 'Filesystem',
    shortName: 'Filesystem',
    category: 'Workspace Core',
    authMode: 'workspace_session',
    isPrimary: false,
    description:
      'Read, write, search, and manage project trees across your active workspace.',
    namespace: 'fs.*',
    sampleTools: ['list_tree', 'read_text'],
  },
  {
    id: 'code_intelligence',
    name: 'Code Intelligence',
    shortName: 'Code Intel',
    category: 'Workspace Core',
    authMode: 'workspace_session',
    isPrimary: false,
    description:
      'AST symbol extraction, reference lookup, and TypeScript/esbuild validation.',
    namespace: 'code.*',
    sampleTools: ['validate_syntax'],
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    shortName: 'Postgres',
    category: 'Data & Edge',
    authMode: 'bearer_token',
    isPrimary: false,
    description:
      'Validate SQL DDL schemas, generate migrations, and inspect table structures.',
    namespace: 'postgres.*',
    sampleTools: ['scaffold_schema'],
    envVarKey: 'POSTGRES_URL',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Workers',
    shortName: 'Cloudflare',
    category: 'Data & Edge',
    authMode: 'bearer_token',
    isPrimary: false,
    description:
      'Scaffold edge TypeScript handlers and wrangler deployment configurations.',
    namespace: 'cloudflare.*',
    sampleTools: ['scaffold_worker'],
    envVarKey: 'CLOUDFLARE_API_TOKEN',
  },
  {
    id: 'linear',
    name: 'Linear',
    shortName: 'Linear',
    category: 'Team & Planning',
    authMode: 'bearer_token',
    isPrimary: false,
    description:
      'Draft structured engineering sprint specs and issue checklists from context.',
    namespace: 'linear.*',
    sampleTools: ['create_issue_spec'],
    envVarKey: 'LINEAR_API_KEY',
  },
  {
    id: 'notion',
    name: 'Notion',
    shortName: 'Notion',
    category: 'Team & Planning',
    authMode: 'bearer_token',
    isPrimary: false,
    description:
      'Convert codebase architecture and release notes into Notion-ready Markdown.',
    namespace: 'notion.*',
    sampleTools: ['create_page_markdown'],
    envVarKey: 'NOTION_API_KEY',
  },
  {
    id: 'slack',
    name: 'Slack',
    shortName: 'Slack',
    category: 'Team & Planning',
    authMode: 'bearer_token',
    isPrimary: false,
    description:
      'Compose validated Slack Block Kit release summaries and deploy notifications.',
    namespace: 'slack.*',
    sampleTools: ['build_blockkit_payload'],
    envVarKey: 'SLACK_BOT_TOKEN',
  },
  {
    id: 'memory_graph',
    name: 'Memory Graph',
    shortName: 'Memory Graph',
    category: 'Reasoning & Web',
    authMode: 'workspace_session',
    isPrimary: false,
    description:
      'Persist project facts and session decisions across different AI agents.',
    namespace: 'memory.*',
    sampleTools: ['read_graph'],
  },
  {
    id: 'sequential_thinking',
    name: 'Sequential Thinking',
    shortName: 'Thinking',
    category: 'Reasoning & Web',
    authMode: 'workspace_session',
    isPrimary: false,
    description:
      'Record structured step-by-step architectural reasoning and hypothesis logs.',
    namespace: 'thinking.*',
    sampleTools: ['record_thought'],
  },
  {
    id: 'web_fetch',
    name: 'Web Fetch',
    shortName: 'Web Fetch',
    category: 'Reasoning & Web',
    authMode: 'workspace_session',
    isPrimary: false,
    description:
      'Guarded public HTTP fetcher turning external documentation into clean context.',
    namespace: 'web.*',
    sampleTools: ['fetch_url'],
  },
];

export const GATEWAY_TOOL_DEFINITIONS: GatewayToolDefinition[] = [
  {
    name: 'cortex.get_platform_status',
    description:
      'Returns Cortex platform status, /api/mcp server readiness, primary MCPs (Cortex and GitHub), and count of configured external MCPs.',
    module: 'gateway_auth',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.list_external_mcps',
    description:
      'Lists all 16 external MCP integrations available through /api/mcp, highlighting Cortex and GitHub as primary, with connection and auth status.',
    module: 'gateway_auth',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {
        only_primary: {
          type: 'boolean',
          default: false,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.create_pkce_consent_request',
    description:
      'Generates a PKCE code_verifier, S256 code_challenge, state, and consent payload for a target provider or MCP server.',
    module: 'gateway_auth',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['provider', 'scopes'],
      properties: {
        provider: { type: 'string' },
        scopes: { type: 'array', items: { type: 'string' } },
        redirect_uri: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.complete_pkce_consent',
    description:
      'Records explicit user consent and exchanges/verifies the PKCE code_verifier against the stored S256 code_challenge to establish an authenticated session.',
    module: 'gateway_auth',
    permission: 'write_project',
    mutating: true,
    requiresApproval: true,
    inputSchema: {
      type: 'object',
      required: ['state', 'code_verifier', 'approved'],
      properties: {
        state: { type: 'string' },
        code_verifier: { type: 'string' },
        approved: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.verify_connections',
    description:
      'Verifies both GitHub PKCE authentication and Vercel connection via its Vercel Client ID, returning detailed verification results for each.',
    module: 'gateway_auth',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {
        verify_github_pkce: { type: 'boolean', default: true },
        verify_vercel_client_id: { type: 'boolean', default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'github.verify_pkce_connection',
    description:
      'Verifies specifically that the GitHub connection is authenticated through PKCE (valid PKCE proof, PKCE auth method, and active credentials).',
    module: 'git_github',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'github.list_repos',
    description:
      'Lists GitHub repositories after verifying that GitHub is authenticated with PKCE.',
    module: 'git_github',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {
        owner: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'github.push_files',
    description:
      'Pushes repository file updates to a GitHub branch after verifying GitHub PKCE authentication.',
    module: 'git_github',
    permission: 'manage_repository',
    mutating: true,
    requiresApproval: true,
    inputSchema: {
      type: 'object',
      required: ['repo', 'branch', 'files'],
      properties: {
        repo: { type: 'string' },
        branch: { type: 'string' },
        message: { type: 'string' },
        files: {
          type: 'array',
          items: {
            type: 'object',
            required: ['path', 'content'],
            properties: {
              path: { type: 'string' },
              content: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'vercel.verify_client_id_connection',
    description:
      'Verifies that Vercel is connected and configured with a valid Vercel Client ID.',
    module: 'deployment',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {
        expected_client_id: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'vercel.deploy_project',
    description:
      'Creates/links a Vercel project if needed and triggers a live preview or production deployment, returning instant deployment_url, production_url, inspect_url, and done state. Set wait: true to poll briefly until READY/ERROR.',
    module: 'deployment',
    permission: 'deploy_preview',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['project'],
      properties: {
        project: { type: 'string' },
        environment: { type: 'string', enum: ['preview', 'production'], default: 'preview' },
        github_repo: { type: 'string', description: 'Optional owner/repo to link or deploy from GitHub' },
        repo_id: { type: 'number', description: 'Optional numeric GitHub repository ID (auto-resolved if omitted)' },
        branch: { type: 'string', default: 'main' },
        framework: { type: 'string', default: 'vite' },
        deploy: { type: 'boolean', default: true },
        wait: { type: 'boolean', default: false, description: 'If true, poll up to 25s until READY/ERROR' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.add_custom_mcp',
    description:
      'Registers a custom MCP server using Bearer token authentication (saved on Cortex).',
    module: 'gateway_auth',
    permission: 'manage_integrations',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['name', 'url'],
      properties: {
        name: { type: 'string' },
        url: { type: 'string' },
        bearer_token: { type: 'string', description: 'Optional Bearer token for authenticated MCP calls' },
        description: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.list_custom_mcps',
    description: 'Lists all custom MCP servers registered on Cortex.',
    module: 'gateway_auth',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.remove_custom_mcp',
    description: 'Removes a custom MCP server by ID.',
    module: 'gateway_auth',
    permission: 'manage_integrations',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.create_project',
    description:
      'Stores a timed disposable project (5 minutes min, 43200 minutes / 1 month max) and returns a working Cortex shareable link (/p/:id).',
    module: 'studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        ttl_minutes: { type: 'number', minimum: 5, maximum: 43200, default: 60 },
        html: { type: 'string', description: 'Self-contained HTML preview for the project' },
        files: {
          type: 'array',
          items: {
            type: 'object',
            required: ['path', 'content'],
            properties: {
              path: { type: 'string' },
              content: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.list_projects',
    description: 'Lists active (non-expired) disposable projects with their working Cortex links.',
    module: 'studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.delete_project',
    description: 'Deletes a disposable project immediately by ID.',
    module: 'studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'cortex.invoke_external_mcp',
    description:
      'Invokes a tool on one of the 16 external MCP servers routed through /api/mcp after verifying consent and connection requirements.',
    module: 'gateway_auth',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['external_mcp', 'tool'],
      properties: {
        external_mcp: { type: 'string' },
        tool: { type: 'string' },
        params: { type: 'object', additionalProperties: true },
      },
      additionalProperties: false,
    },
  },
];

export const CORTEX_PLATFORM_TOOLS: PlatformToolMeta[] = [
  { name: 'introduce_ai_agent', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'available_connected_mcps', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'playwright_navigate_and_inspect', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'playwright_capture_screenshot', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'deployment_diff_intelligence', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'visual_regression_test', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'execute_autonomous_loop', module: 'workflow_orchestration', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'create_app', module: 'legacy_compat', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'list_account_apps', module: 'legacy_compat', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'read_account_app', module: 'legacy_compat', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'patch_account_app_file', module: 'legacy_compat', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'run_sandbox_terminal', module: 'legacy_compat', permission: 'execute_safe_commands', mutating: true, requiresApproval: false },
  { name: 'preview_app_bundle', module: 'legacy_compat', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'google_search', module: 'legacy_compat', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'deploy_to_vercel', module: 'legacy_compat', permission: 'deploy_production', mutating: true, requiresApproval: false },
  { name: 'push_to_github', module: 'legacy_compat', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'create_project', module: 'studio', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'list_projects', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_project', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'search_project_files', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_project_tree', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'read_project_file', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'write_project_file', module: 'studio', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'move_project_file', module: 'studio', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'delete_project_file', module: 'studio', permission: 'write_project', mutating: true, requiresApproval: true },
  { name: 'apply_project_patch', module: 'studio', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'compare_project_snapshots', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'create_project_snapshot', module: 'studio', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'restore_project_snapshot', module: 'studio', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'import_project', module: 'studio', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'export_project', module: 'studio', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'detect_framework', module: 'framework_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'inspect_project', module: 'framework_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'detect_package_manager', module: 'framework_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'inspect_project_scripts', module: 'framework_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'inspect_runtime_requirements', module: 'framework_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'detect_monorepo', module: 'framework_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_project_capabilities', module: 'framework_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'recommend_project_configuration', module: 'framework_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_runtime_capabilities', module: 'runtime_build', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'run_command', module: 'runtime_build', permission: 'execute_safe_commands', mutating: true, requiresApproval: false },
  { name: 'install_dependencies', module: 'runtime_build', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'start_dev_server', module: 'runtime_build', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'stop_dev_server', module: 'runtime_build', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'run_build', module: 'runtime_build', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'run_project_script', module: 'runtime_build', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'run_tests', module: 'runtime_build', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'run_linter', module: 'runtime_build', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'run_typecheck', module: 'runtime_build', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'get_command_output', module: 'runtime_build', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'cancel_command', module: 'runtime_build', permission: 'execute_safe_commands', mutating: true, requiresApproval: false },
  { name: 'get_build_artifacts', module: 'runtime_build', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_preview_url', module: 'runtime_build', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'scan_env_requirements', module: 'environment_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_env_schema', module: 'environment_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_env_status', module: 'environment_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'list_env_targets', module: 'environment_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'set_env_variable', module: 'environment_intelligence', permission: 'write_secrets', mutating: true, requiresApproval: false },
  { name: 'update_env_variable', module: 'environment_intelligence', permission: 'write_secrets', mutating: true, requiresApproval: true },
  { name: 'delete_env_variable', module: 'environment_intelligence', permission: 'write_secrets', mutating: true, requiresApproval: true },
  { name: 'validate_env_variables', module: 'environment_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'compare_env_scopes', module: 'environment_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'sync_env_to_provider', module: 'environment_intelligence', permission: 'write_secrets', mutating: true, requiresApproval: false },
  { name: 'check_secret_exposure', module: 'environment_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_secret_reference', module: 'environment_intelligence', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'connect_github', module: 'git_github', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'list_repositories', module: 'git_github', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'clone_repository', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'create_repository', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'get_repository_status', module: 'git_github', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_git_diff', module: 'git_github', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'create_branch', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'switch_branch', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'commit_changes', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'push_changes', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'pull_changes', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'compare_commits', module: 'git_github', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'create_pull_request', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'get_pull_request', module: 'git_github', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'list_issues', module: 'git_github', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_ci_status', module: 'git_github', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'sync_project_to_github', module: 'git_github', permission: 'manage_repository', mutating: true, requiresApproval: false },
  { name: 'get_deployment_providers', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_deployment_capabilities', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'prepare_deployment', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'validate_deployment_config', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'deploy_project', module: 'deployment', permission: 'deploy_preview', mutating: true, requiresApproval: false },
  { name: 'deploy_preview', module: 'deployment', permission: 'deploy_preview', mutating: true, requiresApproval: false },
  { name: 'deploy_production', module: 'deployment', permission: 'deploy_production', mutating: true, requiresApproval: true },
  { name: 'get_deployment_status', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_deployment_logs', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'list_deployments', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_deployment_details', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'cancel_deployment', module: 'deployment', permission: 'deploy_preview', mutating: true, requiresApproval: false },
  { name: 'promote_deployment', module: 'deployment', permission: 'deploy_production', mutating: true, requiresApproval: true },
  { name: 'rollback_deployment', module: 'deployment', permission: 'deploy_production', mutating: true, requiresApproval: true },
  { name: 'configure_deployment_domain', module: 'deployment', permission: 'manage_domains', mutating: true, requiresApproval: true },
  { name: 'verify_deployment_url', module: 'deployment', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'inspect_page', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_accessibility_tree', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'check_broken_links', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'check_broken_images', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'open_browser', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'navigate_browser', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'click_element', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'fill_form_field', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'capture_screenshot', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_browser_console', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_network_failures', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'test_responsiveness', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'run_user_journey', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'compare_screenshots', module: 'browser_qa', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'diagnose_error', module: 'debugging', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'trace_error_to_source', module: 'debugging', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'suggest_patch', module: 'debugging', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'preview_patch', module: 'debugging', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'apply_patch', module: 'debugging', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'verify_patch', module: 'debugging', permission: 'execute_safe_commands', mutating: false, requiresApproval: false },
  { name: 'revert_patch', module: 'debugging', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'generate_debug_report', module: 'debugging', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_system_health', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_provider_health', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_active_operations', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_operation_status', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_operation_timeline', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_tool_metrics', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_workflow_metrics', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'search_logs', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_operation_logs', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_trace', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_deployment_metrics', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_build_metrics', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_alerts', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'acknowledge_alert', module: 'observability', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'get_audit_events', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'export_telemetry', module: 'observability', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'security_audit', module: 'security_quality', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'dependency_audit', module: 'security_quality', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'secret_scan', module: 'security_quality', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'accessibility_audit', module: 'security_quality', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'seo_audit', module: 'security_quality', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'performance_audit', module: 'security_quality', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'quality_report', module: 'security_quality', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'list_backend_providers', module: 'backend_integrations', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'inspect_backend', module: 'backend_integrations', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'inspect_database_schema', module: 'backend_integrations', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'generate_database_migration', module: 'backend_integrations', permission: 'manage_database', mutating: true, requiresApproval: false },
  { name: 'preview_database_migration', module: 'backend_integrations', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'apply_database_migration', module: 'backend_integrations', permission: 'manage_database', mutating: true, requiresApproval: true },
  { name: 'inspect_auth_configuration', module: 'backend_integrations', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'test_api_endpoint', module: 'backend_integrations', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'inspect_api_routes', module: 'backend_integrations', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_backend_health', module: 'backend_integrations', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'list_templates', module: 'templates_design', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_template', module: 'templates_design', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'create_from_template', module: 'templates_design', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'generate_design_system', module: 'templates_design', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'generate_ui_from_reference', module: 'templates_design', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'analyze_design_reference', module: 'templates_design', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_project_context', module: 'workspace_memory', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'update_project_context', module: 'workspace_memory', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'record_architecture_decision', module: 'workspace_memory', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'get_architecture_decisions', module: 'workspace_memory', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_recent_project_changes', module: 'workspace_memory', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'clear_project_context', module: 'workspace_memory', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'get_cortex_capabilities', module: 'workflow_orchestration', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_available_tools', module: 'workflow_orchestration', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'plan_workflow', module: 'workflow_orchestration', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'execute_workflow', module: 'workflow_orchestration', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'get_workflow_status', module: 'workflow_orchestration', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'get_workflow_logs', module: 'workflow_orchestration', permission: 'read', mutating: false, requiresApproval: false },
  { name: 'resume_workflow', module: 'workflow_orchestration', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'cancel_workflow', module: 'workflow_orchestration', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'request_action_approval', module: 'workflow_orchestration', permission: 'write_project', mutating: true, requiresApproval: false },
  { name: 'get_approval_status', module: 'workflow_orchestration', permission: 'read', mutating: false, requiresApproval: false },
];
