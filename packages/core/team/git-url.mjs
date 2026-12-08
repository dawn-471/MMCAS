/**
 * Git URL / ref validation shared by the installer, relay probe and sync paths.
 *
 * Git parses options before positional repository arguments. A value such as
 * `--upload-pack=<command>` therefore executes a local command even when it is
 * supplied as the "repository" (verified with `git ls-remote` on Windows).
 * We reject leading dashes, control characters and Git's `ext::` transport,
 * then keep an explicit scheme allowlist.
 */

const SCHEME_RE = /^([a-z][a-z0-9+.-]*):\/\//i;
const EXT_TRANSPORT_RE = /^[a-z][a-z0-9+.-]*::/i;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;

function reject(message) {
  return { ok: false, error: message, url: '' };
}

/**
 * Validate a repository URL or local repository path.
 * Local paths are intentionally supported for offline relay/bare repos.
 */
export function validateGitUrl(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) return reject('仓库地址为空');
  if (text.startsWith('-')) return reject('仓库地址不能以 - 开头（防止 Git 选项注入）');
  if (/[\u0000-\u001f\u007f]/.test(text)) return reject('仓库地址包含控制字符');
  if (EXT_TRANSPORT_RE.test(text)) return reject('不允许 Git ext:: 传输');

  const schemeMatch = SCHEME_RE.exec(text);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (!['https', 'http', 'ssh', 'git', 'file'].includes(scheme)) {
      return reject(`不支持的 Git 协议: ${scheme}`);
    }
    if (scheme === 'file') {
      // file://host/path and file:///C:/path are both used by tests/relay.
      return { ok: true, url: text, kind: 'file', scheme };
    }
    let parsed;
    try {
      parsed = new URL(text);
    } catch {
      return reject('仓库 URL 无法解析');
    }
    if (!parsed.hostname) return reject('仓库 URL 缺少主机名');
    if (parsed.hostname.startsWith('-')) return reject('仓库主机名不能以 - 开头');
    // team.json / workspace-repo.txt are committed to the shared workspace and
    // copied into invite bundles and logs. A token embedded in an HTTPS URL
    // would therefore be published; SSH URLs may carry the conventional user
    // name (git@) but never a password.
    if (parsed.password) {
      return reject('仓库 URL 不能包含密码或访问令牌；请使用 SSH deploy key 或系统凭据管理器');
    }
    if ((scheme === 'http' || scheme === 'https' || scheme === 'git') && parsed.username) {
      return reject('仓库 URL 不能包含用户名或访问令牌；请使用 SSH deploy key 或系统凭据管理器');
    }
    for (const name of ['token', 'access_token', 'private_token', 'auth', 'password', 'key', 'api_key', 'apikey']) {
      if (parsed.searchParams.has(name)) {
        return reject('仓库 URL 不能包含访问令牌参数；请使用 SSH deploy key 或系统凭据管理器');
      }
    }
    if (scheme === 'http' || scheme === 'https' || scheme === 'ssh' || scheme === 'git') {
      return { ok: true, url: text, kind: 'url', scheme };
    }
  }

  // scp-like (`git@host:path`) and local paths (absolute/relative). Both are
  // safe as long as they do not start with `-` and contain no control chars.
  return { ok: true, url: text, kind: 'path', scheme: '' };
}

/** Validate a Git branch/ref used in `git ls-remote` / `git fetch`. */
export function validateGitRef(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) return { ok: false, error: '分支为空', ref: '' };
  if (text.startsWith('-') || !REF_RE.test(text)) {
    return { ok: false, error: '非法分支名', ref: '' };
  }
  if (text.includes('..') || text.includes('//') || text.endsWith('/') || text.endsWith('.lock')) {
    return { ok: false, error: '非法分支名', ref: '' };
  }
  return { ok: true, ref: text };
}
