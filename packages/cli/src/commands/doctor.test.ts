/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import yargs from 'yargs';
import { doctorCommand } from './doctor.js';

vi.mock('command-exists', () => ({
  default: vi.fn().mockResolvedValue(true),
}));

vi.mock('../utils/version.js', () => ({
  getCliVersion: vi.fn().mockResolvedValue('0.0.0-test'),
}));

vi.mock('../config/settings.js', () => ({
  loadSettings: vi.fn().mockReturnValue({
    user: { path: '/home/user/.gemini/settings.json' },
    workspace: { path: '/workspace/.gemini/settings.json' },
    system: { path: '/etc/gemini-cli/settings.json' },
    systemDefaults: { path: '/etc/gemini-cli/system-defaults.json' },
    isTrusted: true,
    merged: { security: { auth: { selectedType: 'oauth' } } },
  }),
}));

vi.mock('../config/auth.js', () => ({
  validateAuthMethod: vi.fn().mockReturnValue(null),
}));

vi.mock('../utils/installationInfo.js', () => ({
  getInstallationInfo: vi.fn().mockReturnValue({
    packageManager: 'npm',
    isGlobal: true,
    updateCommand: 'npm i -g @google/gemini-cli@latest',
  }),
}));

// Avoid exiting the test runner
const originalExit = process.exit;

describe('doctor command', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.exit = vi.fn() as unknown as typeof process.exit;
  });

  it('should define the command', () => {
    expect(doctorCommand.command).toBe('doctor');
    expect(typeof doctorCommand.handler).toBe('function');
  });

  it('runs and exits successfully', async () => {
    const parser = yargs([]).command(doctorCommand).fail(false).locale('en');
    await parser.parseAsync('doctor');
    expect(process.exit).toHaveBeenCalled();
  });

  it('outputs json when --json is passed', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const parser = yargs([]).command(doctorCommand).fail(false).locale('en');
    await parser.parseAsync('doctor --json');

    const calls = spy.mock.calls.map((c) => c[0]);
    const printed = calls.find((c) => typeof c === 'string');
    expect(printed).toBeTruthy();
    const parsed = JSON.parse(String(printed));
    expect(parsed).toHaveProperty('ok');
    spy.mockRestore();
  });
});

afterAll(() => {
  process.exit = originalExit;
});
