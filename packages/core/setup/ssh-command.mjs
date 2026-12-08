/**
 * SSH command helpers shared by the installer wizard and the repo-level
 * core.sshCommand refresher.
 *
 * GitHub's SSH-over-443 endpoint is ssh.github.com, not github.com:443
 * (github.com:443 speaks HTTPS). A command that keeps HostName=github.com and
 * adds "-p 443" therefore fails with "Connection closed ... port 443".
 */

export function isSshRemote(repo) {
  return /^(?:git@|ssh:\/\/)/i.test(String(repo || ''));
}

/** Parse host/port from scp-style (git@host:path) or ssh:// remotes. */
export function parseSshRemote(repo) {
  const value = String(repo || '').trim();
  if (!value) return null;
  if (/^ssh:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      return {
        host: url.hostname.toLowerCase(),
        port: url.port ? Number(url.port) : null,
      };
    } catch {
      return null;
    }
  }
  const match = /^(?:[^@\s]+@)?([^:/\s]+):/.exec(value);
  return match ? { host: match[1].toLowerCase(), port: null } : null;
}

export function isGitHubRemote(repo) {
  return parseSshRemote(repo)?.host === 'github.com';
}

export function buildSshCommand(repo, keyPath) {
  const key = String(keyPath || '').replace(/\\/g, '/');
  const base = `ssh -i "${key}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new`;
  const remote = parseSshRemote(repo);
  if (!remote || remote.host !== 'github.com') return base;
  // Honour an explicit non-443 port (22 stays 22); otherwise use GitHub's
  // SSH-over-HTTPS endpoint so restricted networks still work.
  if (remote.port && remote.port !== 443) return base;
  return `${base} -p 443 -o HostName=ssh.github.com -o HostKeyAlias=github.com`;
}
