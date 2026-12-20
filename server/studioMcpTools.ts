import type { VerifiedFirebaseUser } from './firebaseAuth.ts';
import type { PkceAccessTokenClaims } from './oauthHelpers.ts';
import {
  studioDeployVercel,
  studioDirectoryList,
  studioEditorApplyEdit,
  studioEditorGetActiveFile,
  studioEditorGetDiagnostics,
  studioEditorGetDocument,
  studioEditorGetWorkspaceSymbols,
  studioEditorOpenFile,
  studioFileCreate,
  studioFileDelete,
  studioFileMove,
  studioFileRead,
  studioFileSearch,
  studioFileWrite,
  studioGitCommand,
  studioGithubPull,
  studioGithubPush,
  studioIdeControl,
  studioIdeInstall,
  studioIdeStatus,
  studioPreviewList,
  studioPreviewOpen,
  studioPreviewStart,
  studioPreviewStop,
  studioProjectRunTask,
  studioRuntimeExecuteCode,
  studioRuntimeInspect,
  studioRuntimeInstalledPackages,
  studioSnapshotCompare,
  studioSnapshotCreate,
  studioSnapshotList,
  studioSnapshotRestore,
  studioTerminalCreate,
  studioTerminalExecute,
  studioTerminalList,
  studioTerminalReadOutput,
  studioTerminalTerminate,
  studioVmControl,
  studioWorkspaceClose,
  studioWorkspaceCreate,
  studioWorkspaceInfo,
  studioWorkspaceList,
  studioWorkspaceOpen,
  type StudioCallContext,
  type StudioResult,
} from './studioEngine.ts';
import { resolveStudioIdentity } from './studioSecurity.ts';

export interface StudioToolDefinition {
  name: string;
  description: string;
  module: string;
  permission: string;
  mutating: boolean;
  requiresApproval: boolean;
  inputSchema: Record<string, unknown>;
}

const wsIdProp = { type: 'string', description: 'Target workspace identifier (e.g. my-app).' };
const machineProp = { type: 'string', description: 'Optional InstaBox machine ID override.' };

export const STUDIO_TOOL_DEFINITIONS: StudioToolDefinition[] = [
  // Group A: Workspace
  {
    name: 'studio_workspace_create',
    description: 'Creates a persistent Cortex Studio workspace on the VM from a template (blank, react-vite, node-api, python-fastapi) shared between the web IDE and MCP tools.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string' },
        name: { type: 'string' },
        template: { type: 'string', enum: ['blank', 'react-vite', 'node-api', 'python-fastapi'], default: 'blank' },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_workspace_list',
    description: 'Lists all Cortex Studio workspaces belonging strictly to the authenticated user.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: { machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_workspace_open',
    description: 'Opens a Cortex Studio workspace, updates active workspace tracking, and returns the directory tree and metadata.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_workspace_close',
    description: 'Closes an open Cortex Studio workspace and clears active workspace tracking.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_workspace_restore',
    description: 'Restores a Cortex Studio workspace to its latest or specified snapshot.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: {
        workspaceId: wsIdProp,
        snapshotId: { type: 'string' },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_workspace_info',
    description: 'Inspects workspace metadata, file counts, disk usage, Git branch/dirty count, and package.json manifest.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },

  // Group B: Filesystem
  {
    name: 'studio_file_read',
    description: 'Reads a UTF-8 file inside the confined Cortex Studio workspace, returning content, SHA-256 checksum, line count, and size.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'path'],
      properties: { workspaceId: wsIdProp, path: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_file_write',
    description: 'Atomically writes a file in the shared Cortex Studio workspace with optional SHA-256 optimistic concurrency checking.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'path', 'content'],
      properties: {
        workspaceId: wsIdProp,
        path: { type: 'string' },
        content: { type: 'string' },
        expectedSha256: { type: 'string', description: 'Optional SHA-256 from studio_file_read to prevent concurrent overwrite conflicts.' },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_file_create',
    description: 'Creates a new file or directory in the Cortex Studio workspace (fails if path already exists).',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'path'],
      properties: {
        workspaceId: wsIdProp,
        path: { type: 'string' },
        type: { type: 'string', enum: ['file', 'directory'], default: 'file' },
        content: { type: 'string' },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_file_delete',
    description: 'Deletes a file or subdirectory inside the confined Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: true,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'path'],
      properties: { workspaceId: wsIdProp, path: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_file_rename',
    description: 'Renames a file or directory inside the Cortex Studio workspace and updates open editor tabs.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'path', 'newPath'],
      properties: {
        workspaceId: wsIdProp,
        path: { type: 'string' },
        newPath: { type: 'string' },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_file_move',
    description: 'Moves a file or directory within the confined Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'fromPath', 'toPath'],
      properties: {
        workspaceId: wsIdProp,
        fromPath: { type: 'string' },
        toPath: { type: 'string' },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_file_search',
    description: 'Searches file contents across a Cortex Studio workspace with exact file paths, line numbers, columns, and snippets.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'query'],
      properties: {
        workspaceId: wsIdProp,
        query: { type: 'string' },
        maxResults: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_directory_list',
    description: 'Lists files and directories inside a Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: {
        workspaceId: wsIdProp,
        path: { type: 'string', default: '.' },
        maxDepth: { type: 'integer', minimum: 1, maximum: 8, default: 5 },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },

  // Group C: Editor
  {
    name: 'studio_editor_open_file',
    description: 'Opens a workspace file as the active editor tab in Cortex Studio and returns its contents.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'path'],
      properties: { workspaceId: wsIdProp, path: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_editor_get_active_file',
    description: 'Returns the currently active editor file, open tabs, and live content for a workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_editor_get_document',
    description: 'Reads a workspace document with numbered lines, language detection, and SHA-256 hash.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'path'],
      properties: { workspaceId: wsIdProp, path: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_editor_apply_edit',
    description: 'Applies a targeted snippet find/replace, line-range edit, or full content replacement atomically with conflict detection.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'path'],
      properties: {
        workspaceId: wsIdProp,
        path: { type: 'string' },
        find: { type: 'string' },
        replace: { type: 'string' },
        startLine: { type: 'integer' },
        endLine: { type: 'integer' },
        content: { type: 'string' },
        expectedSha256: { type: 'string' },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_editor_get_diagnostics',
    description: 'Runs syntax/type checks (tsc --noEmit, node --check, json parse, python3 py_compile) across the workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_editor_get_workspace_symbols',
    description: 'Extracts functions, classes, interfaces, types, and Python defs across the workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, query: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },

  // Group D: Terminal
  {
    name: 'studio_terminal_create',
    description: 'Creates a tracked VM terminal session bound to a Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: { workspaceId: wsIdProp, name: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_terminal_execute',
    description: 'Executes a real bash command inside a Cortex Studio VM workspace with redacted output logging and exit code.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['command'],
      properties: {
        terminalId: { type: 'string' },
        workspaceId: wsIdProp,
        command: { type: 'string' },
        timeoutSeconds: { type: 'integer', minimum: 1, maximum: 180, default: 45 },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_terminal_read_output',
    description: 'Reads buffered output from a Cortex Studio terminal session by byte offset.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['terminalId'],
      properties: { terminalId: { type: 'string' }, offset: { type: 'integer', default: 0 }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_terminal_list',
    description: 'Lists tracked terminal sessions for the authenticated user.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: { machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_terminal_terminate',
    description: 'Terminates a tracked terminal session and cleans up its child process if active.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['terminalId'],
      properties: { terminalId: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },

  // Group E: Runtime
  {
    name: 'studio_runtime_python',
    description: 'Executes a Python 3 snippet directly inside the VM workspace context.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['code'],
      properties: { workspaceId: wsIdProp, code: { type: 'string' }, timeoutSeconds: { type: 'integer', default: 30 }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_runtime_node',
    description: 'Executes a Node.js snippet directly inside the VM workspace context.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['code'],
      properties: { workspaceId: wsIdProp, code: { type: 'string' }, timeoutSeconds: { type: 'integer', default: 30 }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_runtime_inspect',
    description: 'Inspects real VM OS, CPU, RAM, dynamic df disk usage, toolchain versions (node/python/git), and headless OpenVSCode Server status.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: { machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_runtime_installed_packages',
    description: 'Inspects installed npm/pip packages and manifests inside a Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },

  // Group F: Development
  {
    name: 'studio_project_build',
    description: 'Runs the workspace build script inside the VM and returns real stdout/stderr/exitCode.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_project_test',
    description: 'Runs the workspace test suite (npm test / pytest) inside the VM.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_project_lint',
    description: 'Runs the workspace lint script inside the VM.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_project_format',
    description: 'Runs the workspace format script inside the VM.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_project_diagnostics',
    description: 'Collects compiler/syntax diagnostics across the entire Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },

  // Group G: Git & Isolated GitHub/Vercel Bridges
  {
    name: 'studio_git_status',
    description: 'Inspects current Git branch and modified files in the Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_git_diff',
    description: 'Returns staged and unstaged Git diffs in the Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_git_branches',
    description: 'Lists local Git branches in the Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_git_commit',
    description: 'Stages and commits changes in the local VM Git repo without storing OAuth credentials inside the VM.',
    module: 'cortex_studio',
    permission: 'manage_repository',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, message: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_git_checkout',
    description: 'Switches or creates a Git branch inside the Cortex Studio workspace.',
    module: 'cortex_studio',
    permission: 'manage_repository',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'branch'],
      properties: { workspaceId: wsIdProp, branch: { type: 'string' }, create: { type: 'boolean', default: false }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_git_pull',
    description: 'Credential-isolated GitHub clone/pull: downloads repo files on Cortex control plane via authorized OAuth and writes them to the VM without exposing tokens to the VM.',
    module: 'cortex_studio',
    permission: 'manage_repository',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'repo'],
      properties: { workspaceId: wsIdProp, repo: { type: 'string' }, branch: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_git_push',
    description: 'Credential-isolated GitHub push: reads workspace files from VM and pushes commits directly via Cortex control plane so GitHub OAuth tokens never enter the VM.',
    module: 'cortex_studio',
    permission: 'manage_repository',
    mutating: true,
    requiresApproval: true,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'repo'],
      properties: { workspaceId: wsIdProp, repo: { type: 'string' }, branch: { type: 'string' }, message: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_deploy_vercel',
    description: 'Credential-isolated Vercel deployment directly from a Cortex Studio VM workspace via server-side Vercel credentials.',
    module: 'cortex_studio',
    permission: 'deploy_preview',
    mutating: true,
    requiresApproval: true,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: {
        workspaceId: wsIdProp,
        project: { type: 'string' },
        environment: { type: 'string', enum: ['preview', 'production'], default: 'preview' },
        machineId: machineProp,
      },
      additionalProperties: false,
    },
  },

  // Group H: Preview
  {
    name: 'studio_preview_start',
    description: 'Starts a loopback-bound (127.0.0.1) preview server on the VM and returns a short-lived authenticated Cortex gateway proxy URL.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, command: { type: 'string' }, port: { type: 'integer' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_preview_stop',
    description: 'Stops a running VM preview server and revokes its gateway preview token immediately.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: { previewId: { type: 'string' }, token: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_preview_status',
    description: 'Checks active and recent Cortex Studio preview servers for the current user.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: { machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_preview_list',
    description: 'Lists all Cortex Studio preview processes and health states.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      properties: { machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_preview_open',
    description: 'Returns or issues a fresh authenticated /api/studio/preview/<token>/ URL for a workspace.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, previewId: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },

  // Group I: Snapshots
  {
    name: 'studio_snapshot_create',
    description: 'Creates a compressed tar.gz restore point + SHA-256 manifest of a workspace.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, label: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_snapshot_list',
    description: 'Lists restore-point snapshots for a workspace.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_snapshot_restore',
    description: 'Restores a workspace to a saved snapshot archive.',
    module: 'cortex_studio',
    permission: 'write_project',
    mutating: true,
    requiresApproval: true,
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: wsIdProp, snapshotId: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },
  {
    name: 'studio_snapshot_compare',
    description: 'Compares two snapshots or compares a snapshot against the current live workspace tree.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['workspaceId', 'snapshotId'],
      properties: { workspaceId: wsIdProp, snapshotId: { type: 'string' }, targetSnapshotId: { type: 'string' }, machineId: machineProp },
      additionalProperties: false,
    },
  },

  // Group J: VM & Headless IDE Lifecycle
  {
    name: 'studio_vm_status',
    description: 'Checks power state and runtime health of the authorized VM.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: { type: 'object', properties: { machineId: machineProp }, additionalProperties: false },
  },
  {
    name: 'studio_vm_start',
    description: 'Starts the authorized Cortex Studio VM.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: { type: 'object', properties: { machineId: machineProp }, additionalProperties: false },
  },
  {
    name: 'studio_vm_stop',
    description: 'Stops the authorized Cortex Studio VM while preserving persistent /data workspaces.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: true,
    inputSchema: { type: 'object', properties: { machineId: machineProp }, additionalProperties: false },
  },
  {
    name: 'studio_vm_restart',
    description: 'Restarts the authorized Cortex Studio VM cleanly.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: true,
    inputSchema: { type: 'object', properties: { machineId: machineProp }, additionalProperties: false },
  },
  {
    name: 'studio_vm_resources',
    description: 'Reads live CPU, memory, disk usage, and Cortex Studio IDE footprint on the VM.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: { type: 'object', properties: { machineId: machineProp }, additionalProperties: false },
  },
  {
    name: 'studio_ide_install',
    description: 'Installs headless OpenVSCode Server (v1.109.5, MIT) rebranded as Cortex Studio onto /data/cortex-studio and reports exact compressed/installed disk usage.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: { type: 'object', properties: { machineId: machineProp }, additionalProperties: false },
  },
  {
    name: 'studio_ide_status',
    description: 'Reports installation state, PID, RSS memory, and storage footprint of the headless Cortex Studio IDE runtime.',
    module: 'cortex_studio',
    permission: 'read',
    mutating: false,
    requiresApproval: false,
    inputSchema: { type: 'object', properties: { machineId: machineProp }, additionalProperties: false },
  },
  {
    name: 'studio_ide_control',
    description: 'Starts or stops the loopback-only headless Cortex Studio OpenVSCode Server daemon inside the VM.',
    module: 'cortex_studio',
    permission: 'execute_safe_commands',
    mutating: true,
    requiresApproval: false,
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: { action: { type: 'string', enum: ['start', 'stop'] }, machineId: machineProp },
      additionalProperties: false,
    },
  },
];

export const STUDIO_TOOL_NAMES = new Set(STUDIO_TOOL_DEFINITIONS.map((t) => t.name));

function str(args: Record<string, unknown>, key: string): string {
  return typeof args[key] === 'string' ? args[key].trim() : '';
}

export async function executeStudioMcpTool(
  name: string,
  args: Record<string, unknown>,
  rawCtx: {
    firebaseUser?: VerifiedFirebaseUser | null;
    pkceClaims?: PkceAccessTokenClaims | null;
    cookieSessionId?: string | null;
    baseUrl?: string;
  },
): Promise<StudioResult> {
  const authSource = rawCtx.pkceClaims ? 'pkce_mcp' : 'firebase';
  const identity = resolveStudioIdentity(rawCtx.firebaseUser, authSource);
  if (!identity) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication required: complete Cortex OAuth 2.1 PKCE or owner-bound Bearer auth to use Cortex Studio tools.',
      summary: `Blocked ${name} — missing verified user identity`,
      data: {
        ok: false,
        code: 'AUTH_REQUIRED',
        error: 'Authentication required: complete Cortex OAuth 2.1 PKCE or owner-bound Bearer auth to use Cortex Studio tools.',
      },
    };
  }

  const ctx: StudioCallContext = {
    identity,
    machineId: str(args, 'machineId') || undefined,
    baseUrl: rawCtx.baseUrl,
    pkceClaims: rawCtx.pkceClaims,
    cookieSessionId: rawCtx.cookieSessionId,
  };

  switch (name) {
    // Group A
    case 'studio_workspace_create':
      return studioWorkspaceCreate(ctx, {
        workspaceId: str(args, 'workspaceId') || undefined,
        name: str(args, 'name') || undefined,
        template: str(args, 'template') || 'blank',
      });
    case 'studio_workspace_list':
      return studioWorkspaceList(ctx);
    case 'studio_workspace_open':
      return studioWorkspaceOpen(ctx, { workspaceId: str(args, 'workspaceId') });
    case 'studio_workspace_close':
      return studioWorkspaceClose(ctx, { workspaceId: str(args, 'workspaceId') });
    case 'studio_workspace_restore':
      return studioSnapshotRestore(ctx, {
        workspaceId: str(args, 'workspaceId'),
        snapshotId: str(args, 'snapshotId') || undefined,
      });
    case 'studio_workspace_info':
      return studioWorkspaceInfo(ctx, { workspaceId: str(args, 'workspaceId') });

    // Group B
    case 'studio_file_read':
      return studioFileRead(ctx, { workspaceId: str(args, 'workspaceId'), path: str(args, 'path') });
    case 'studio_file_write':
      return studioFileWrite(ctx, {
        workspaceId: str(args, 'workspaceId'),
        path: str(args, 'path'),
        content: typeof args['content'] === 'string' ? args['content'] : '',
        expectedSha256: str(args, 'expectedSha256') || undefined,
      });
    case 'studio_file_create':
      return studioFileCreate(ctx, {
        workspaceId: str(args, 'workspaceId'),
        path: str(args, 'path'),
        type: args['type'] === 'directory' ? 'directory' : 'file',
        content: typeof args['content'] === 'string' ? args['content'] : '',
      });
    case 'studio_file_delete':
      return studioFileDelete(ctx, { workspaceId: str(args, 'workspaceId'), path: str(args, 'path') });
    case 'studio_file_rename':
      return studioFileMove(
        ctx,
        { workspaceId: str(args, 'workspaceId'), fromPath: str(args, 'path'), toPath: str(args, 'newPath') },
        'studio_file_rename',
      );
    case 'studio_file_move':
      return studioFileMove(ctx, {
        workspaceId: str(args, 'workspaceId'),
        fromPath: str(args, 'fromPath'),
        toPath: str(args, 'toPath'),
      });
    case 'studio_file_search':
      return studioFileSearch(ctx, {
        workspaceId: str(args, 'workspaceId'),
        query: str(args, 'query'),
        maxResults: typeof args['maxResults'] === 'number' ? args['maxResults'] : 50,
      });
    case 'studio_directory_list':
      return studioDirectoryList(ctx, {
        workspaceId: str(args, 'workspaceId'),
        path: str(args, 'path') || '.',
        maxDepth: typeof args['maxDepth'] === 'number' ? args['maxDepth'] : 5,
      });

    // Group C
    case 'studio_editor_open_file':
      return studioEditorOpenFile(ctx, { workspaceId: str(args, 'workspaceId'), path: str(args, 'path') });
    case 'studio_editor_get_active_file':
      return studioEditorGetActiveFile(ctx, { workspaceId: str(args, 'workspaceId') });
    case 'studio_editor_get_document':
      return studioEditorGetDocument(ctx, { workspaceId: str(args, 'workspaceId'), path: str(args, 'path') });
    case 'studio_editor_apply_edit':
      return studioEditorApplyEdit(ctx, {
        workspaceId: str(args, 'workspaceId'),
        path: str(args, 'path'),
        find: typeof args['find'] === 'string' ? args['find'] : undefined,
        replace: typeof args['replace'] === 'string' ? args['replace'] : undefined,
        startLine: typeof args['startLine'] === 'number' ? args['startLine'] : undefined,
        endLine: typeof args['endLine'] === 'number' ? args['endLine'] : undefined,
        content: typeof args['content'] === 'string' ? args['content'] : undefined,
        expectedSha256: str(args, 'expectedSha256') || undefined,
      });
    case 'studio_editor_get_diagnostics':
    case 'studio_project_diagnostics':
      return studioEditorGetDiagnostics(ctx, { workspaceId: str(args, 'workspaceId') });
    case 'studio_editor_get_workspace_symbols':
      return studioEditorGetWorkspaceSymbols(ctx, {
        workspaceId: str(args, 'workspaceId'),
        query: str(args, 'query') || undefined,
      });

    // Group D
    case 'studio_terminal_create':
      return studioTerminalCreate(ctx, {
        workspaceId: str(args, 'workspaceId') || undefined,
        name: str(args, 'name') || undefined,
      });
    case 'studio_terminal_execute':
      return studioTerminalExecute(ctx, {
        terminalId: str(args, 'terminalId') || undefined,
        workspaceId: str(args, 'workspaceId') || undefined,
        command: typeof args['command'] === 'string' ? args['command'] : '',
        timeoutSeconds: typeof args['timeoutSeconds'] === 'number' ? args['timeoutSeconds'] : 45,
      });
    case 'studio_terminal_read_output':
      return studioTerminalReadOutput(ctx, {
        terminalId: str(args, 'terminalId'),
        offset: typeof args['offset'] === 'number' ? args['offset'] : 0,
      });
    case 'studio_terminal_list':
      return studioTerminalList(ctx);
    case 'studio_terminal_terminate':
      return studioTerminalTerminate(ctx, { terminalId: str(args, 'terminalId') });

    // Group E
    case 'studio_runtime_python':
      return studioRuntimeExecuteCode(ctx, 'python', {
        workspaceId: str(args, 'workspaceId') || undefined,
        code: typeof args['code'] === 'string' ? args['code'] : '',
        timeoutSeconds: typeof args['timeoutSeconds'] === 'number' ? args['timeoutSeconds'] : 30,
      });
    case 'studio_runtime_node':
      return studioRuntimeExecuteCode(ctx, 'node', {
        workspaceId: str(args, 'workspaceId') || undefined,
        code: typeof args['code'] === 'string' ? args['code'] : '',
        timeoutSeconds: typeof args['timeoutSeconds'] === 'number' ? args['timeoutSeconds'] : 30,
      });
    case 'studio_runtime_inspect':
      return studioRuntimeInspect(ctx);
    case 'studio_runtime_installed_packages':
      return studioRuntimeInstalledPackages(ctx, { workspaceId: str(args, 'workspaceId') || undefined });

    // Group F
    case 'studio_project_build':
      return studioProjectRunTask(ctx, 'build', { workspaceId: str(args, 'workspaceId') });
    case 'studio_project_test':
      return studioProjectRunTask(ctx, 'test', { workspaceId: str(args, 'workspaceId') });
    case 'studio_project_lint':
      return studioProjectRunTask(ctx, 'lint', { workspaceId: str(args, 'workspaceId') });
    case 'studio_project_format':
      return studioProjectRunTask(ctx, 'format', { workspaceId: str(args, 'workspaceId') });

    // Group G
    case 'studio_git_status':
      return studioGitCommand(ctx, 'status', { workspaceId: str(args, 'workspaceId') });
    case 'studio_git_diff':
      return studioGitCommand(ctx, 'diff', { workspaceId: str(args, 'workspaceId') });
    case 'studio_git_branches':
      return studioGitCommand(ctx, 'branches', { workspaceId: str(args, 'workspaceId') });
    case 'studio_git_commit':
      return studioGitCommand(ctx, 'commit', {
        workspaceId: str(args, 'workspaceId'),
        message: str(args, 'message') || undefined,
      });
    case 'studio_git_checkout':
      return studioGitCommand(ctx, 'checkout', {
        workspaceId: str(args, 'workspaceId'),
        branch: str(args, 'branch'),
        create: Boolean(args['create']),
      });
    case 'studio_git_pull':
      return studioGithubPull(ctx, {
        workspaceId: str(args, 'workspaceId'),
        repo: str(args, 'repo'),
        branch: str(args, 'branch') || undefined,
      });
    case 'studio_git_push':
      return studioGithubPush(ctx, {
        workspaceId: str(args, 'workspaceId'),
        repo: str(args, 'repo'),
        branch: str(args, 'branch') || undefined,
        message: str(args, 'message') || undefined,
      });
    case 'studio_deploy_vercel':
      return studioDeployVercel(ctx, {
        workspaceId: str(args, 'workspaceId'),
        project: str(args, 'project') || undefined,
        environment: args['environment'] === 'production' ? 'production' : 'preview',
      });

    // Group H
    case 'studio_preview_start':
      return studioPreviewStart(ctx, {
        workspaceId: str(args, 'workspaceId'),
        command: str(args, 'command') || undefined,
        port: typeof args['port'] === 'number' ? args['port'] : undefined,
      });
    case 'studio_preview_stop':
      return studioPreviewStop(ctx, {
        previewId: str(args, 'previewId') || undefined,
        token: str(args, 'token') || undefined,
      });
    case 'studio_preview_status':
    case 'studio_preview_list':
      return studioPreviewList(ctx);
    case 'studio_preview_open':
      return studioPreviewOpen(ctx, {
        workspaceId: str(args, 'workspaceId'),
        previewId: str(args, 'previewId') || undefined,
      });

    // Group I
    case 'studio_snapshot_create':
      return studioSnapshotCreate(ctx, {
        workspaceId: str(args, 'workspaceId'),
        label: str(args, 'label') || undefined,
      });
    case 'studio_snapshot_list':
      return studioSnapshotList(ctx, { workspaceId: str(args, 'workspaceId') });
    case 'studio_snapshot_restore':
      return studioSnapshotRestore(ctx, {
        workspaceId: str(args, 'workspaceId'),
        snapshotId: str(args, 'snapshotId') || undefined,
      });
    case 'studio_snapshot_compare':
      return studioSnapshotCompare(ctx, {
        workspaceId: str(args, 'workspaceId'),
        snapshotId: str(args, 'snapshotId'),
        targetSnapshotId: str(args, 'targetSnapshotId') || undefined,
      });

    // Group J
    case 'studio_vm_status':
      return studioVmControl(ctx, 'status');
    case 'studio_vm_start':
      return studioVmControl(ctx, 'start');
    case 'studio_vm_stop':
      return studioVmControl(ctx, 'stop');
    case 'studio_vm_restart':
      return studioVmControl(ctx, 'restart');
    case 'studio_vm_resources':
      return studioVmControl(ctx, 'resources');
    case 'studio_ide_install':
      return studioIdeInstall(ctx);
    case 'studio_ide_status':
      return studioIdeStatus(ctx);
    case 'studio_ide_control':
      return studioIdeControl(ctx, args['action'] === 'stop' ? 'stop' : 'start');

    default:
      return {
        ok: false,
        status: 404,
        code: 'UNKNOWN_STUDIO_TOOL',
        error: `Unknown Cortex Studio tool: "${name}"`,
        summary: `Unknown studio tool "${name}"`,
        data: { ok: false, error: `Unknown Cortex Studio tool: "${name}"` },
      };
  }
}
