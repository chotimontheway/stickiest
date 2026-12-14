// Makes a secrets file (.env) readable and writable by its owner only. On Linux and macOS that is
// mode 600. On Windows the mode does nothing, so the file's inherited access list is replaced with
// one entry for the current user (icacls /inheritance:r /grant:r <user>:F); review of 2026-12-14
// found BUILTIN\Users with Modify rights on .env. Returns a note to print when that did not work.
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

export function ownerOnlyCommand(file, user = windowsUser()) {
  return ['icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`]];
}
function windowsUser() {
  const name = process.env.USERNAME || os.userInfo().username;
  return process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${name}` : name;
}

export function restrictToOwner(file, { platform = process.platform, run = execFileSync } = {}) {
  if (platform !== 'win32') {
    try { fs.chmodSync(file, 0o600); return null; } catch { return `Could not set ${file} to mode 600 (owner only). Run: chmod 600 "${file}"`; }
  }
  const [cmd, args] = ownerOnlyCommand(file);
  try { run(cmd, args, { stdio: 'ignore', windowsHide: true }); return null; } catch {
    return `Could not limit ${file} to your Windows account. Run: icacls "${file}" /inheritance:r /grant:r "${args[3]}"`;
  }
}
