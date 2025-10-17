/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// File for 'gemini doctor' command
import type { CommandModule } from 'yargs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';
import { execSync } from 'node:child_process';
import commandExists from 'command-exists';

import { getCliVersion } from '../utils/version.js';
import { loadSettings } from '../config/settings.js';
import { validateAuthMethod } from '../config/auth.js';
import { getInstallationInfo } from '../utils/installationInfo.js';
import { Storage } from '@google/gemini-cli-core';

type DoctorResult = {
  ok: boolean;
  summary: string[];
  details: Record<string, unknown>;
  warnings: string[];
  errors: string[];
};

async function checkCommandExists(cmd: string): Promise<boolean> {
  try {
    // command-exists has both default and named export differences across bundlers; support both.
    const fn: (c: string) => Promise<boolean> =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((commandExists as any)?.default ?? commandExists) as unknown as (
        c: string,
      ) => Promise<boolean>;
    await fn(cmd);
    return true;
  } catch {
    return false;
  }
}

async function checkRipgrep(): Promise<{
  installed: boolean;
  location?: string;
}> {
  try {
    // Prefer rg on PATH
    const onPath = await checkCommandExists('rg');
    if (onPath) {
      return { installed: true, location: 'PATH' };
    }

    // Fallback to CLI-managed global bin dir
    const rgPath = path.join(Storage.getGlobalBinDir(), 'rg');
    if (fs.existsSync(rgPath)) {
      return { installed: true, location: rgPath };
    }
    return { installed: false };
  } catch {
    return { installed: false };
  }
}

function getNpmVersion(): string | null {
  try {
    return execSync('npm -v', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

async function runDoctor(_json: boolean): Promise<DoctorResult> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const summary: string[] = [];
  const details: Record<string, unknown> = {};

  // Versions and platform
  const nodeVersion = process.version.replace(/^v/, '');
  const npmVersion = getNpmVersion();
  const cliVersion = await getCliVersion();
  const platform = `${os.platform()} ${os.release()}`;

  details['versions'] = {
    node: nodeVersion,
    npm: npmVersion ?? 'unknown',
    geminiCli: cliVersion,
    os: platform,
  };

  // Basic version checks
  try {
    const [major] = nodeVersion.split('.').map((s) => Number(s));
    if (!major || major < 20) {
      warnings.push('Node.js < 20 detected. Please upgrade to Node 20+.');
    }
  } catch {
    // ignore parse errors
  }

  // Installation info
  try {
    const install = getInstallationInfo(process.cwd(), false);
    details['installation'] = install;
  } catch {
    // ignore
  }

  // Tools availability
  const hasDocker = await checkCommandExists('docker');
  const hasPodman = await checkCommandExists('podman');
  const ripgrepInfo = await checkRipgrep();
  details['tools'] = {
    docker: hasDocker,
    podman: hasPodman,
    ripgrepInstalled: ripgrepInfo.installed,
    ripgrepLocation: ripgrepInfo.location || '',
  };

  if (!ripgrepInfo.installed) {
    warnings.push(
      "ripgrep not found. Enable 'tools.useRipgrep' after installing rg for faster searches.",
    );
  }

  // Settings and auth
  try {
    const loaded = loadSettings();
    details['settings'] = {
      userPath: loaded.user.path,
      workspacePath: loaded.workspace.path,
      systemPath: loaded.system.path,
      systemDefaultsPath: loaded.systemDefaults.path,
      trustedWorkspace: loaded.isTrusted,
    };

    const authType = loaded.merged.security?.auth?.selectedType;
    details['auth'] = {
      selectedType: authType || '',
    };
    if (authType) {
      const authError = validateAuthMethod(authType);
      if (authError) {
        warnings.push(`Auth configuration issue: ${authError}`);
      }
    } else {
      warnings.push('No auth method selected. You may be prompted to login.');
    }
  } catch (e) {
    errors.push(
      `Failed to load settings: ${(e as Error).message || String(e)}`,
    );
  }

  // Proxy info
  const proxyVars = [
    'HTTPS_PROXY',
    'https_proxy',
    'HTTP_PROXY',
    'http_proxy',
    'NO_PROXY',
    'no_proxy',
  ];
  const proxies: Record<string, string> = {};
  for (const key of proxyVars) {
    if (process.env[key]) proxies[key] = String(process.env[key]);
  }
  if (Object.keys(proxies).length > 0) {
    details['proxies'] = proxies;
    warnings.push('Proxy environment variables detected.');
  }

  // Sandbox capability
  if (!hasDocker && !hasPodman) {
    warnings.push(
      'Neither Docker nor Podman found. Sandbox features will be limited.',
    );
  }

  // Summarize
  summary.push(`Gemini CLI ${cliVersion} on ${platform}`);
  summary.push(`Node ${nodeVersion}${npmVersion ? `, npm ${npmVersion}` : ''}`);
  summary.push(
    `Containers: docker=${hasDocker ? 'yes' : 'no'}, podman=${
      hasPodman ? 'yes' : 'no'
    }`,
  );
  summary.push(
    `ripgrep: ${ripgrepInfo.installed ? `yes (${ripgrepInfo.location || 'PATH'})` : 'no'}`,
  );

  const ok = errors.length === 0;
  return { ok, summary, details, warnings, errors };
}

export const doctorCommand: CommandModule = {
  command: 'doctor',
  describe: 'Diagnose environment and configuration issues',
  builder: (yargs) =>
    yargs.option('json', {
      type: 'boolean',
      describe: 'Output machine-readable JSON',
      default: false,
    }),
  handler: async (argv) => {
    const json = Boolean((argv as { json?: boolean }).json);
    const result = await runDoctor(json);

    if (json) {
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.ok ? 0 : 1);
      return;
    }

    const COLOR_YELLOW = '\u001b[33m';
    const COLOR_RED = '\u001b[31m';
    const RESET = '\u001b[0m';

    console.log('Environment diagnostics:\n');
    for (const line of result.summary) {
      console.log(`• ${line}`);
    }

    if (result.warnings.length > 0) {
      console.log('\nWarnings:');
      for (const w of result.warnings) {
        console.log(`${COLOR_YELLOW}- ${w}${RESET}`);
      }
    }
    if (result.errors.length > 0) {
      console.log('\nErrors:');
      for (const e of result.errors) {
        console.log(`${COLOR_RED}- ${e}${RESET}`);
      }
    }

    // Exit with non-zero on errors
    process.exit(result.ok ? 0 : 1);
  },
};

export {};
