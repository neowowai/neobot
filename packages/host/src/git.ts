/**
 * A remote git address as given (https, ssh, git or `user@host:path`), or `owner/repo` as its
 * GitHub address. Null for anything else, local paths and `file://` among them.
 */
export function gitAddress(source: string): string | null {
  if (/[\s\u0000-\u001f]/.test(source) || source.startsWith("-")) return null;
  if (/^(https?|ssh|git):\/\/[^/]/i.test(source) || /^[\w.-]+@[\w.-]+:./.test(source)) return source;
  if (/^[\w.-]+\/[\w.-]+$/.test(source) && !source.startsWith(".")) return `https://github.com/${source.replace(/\.git$/, "")}.git`;
  return null;
}

/** Where git clone has got to, from its --progress output: the last line and its percentage. */
export function cloneProgress(output: string): { text: string; percent: number | null } | null {
  const line = output
    .split(/[\r\n]+/)
    .map((l) => l.replace(/^remote:\s*/, "").trim())
    .filter((l) => l !== "")
    .at(-1);
  if (!line) return null;
  const percent = /(\d{1,3})%/.exec(line);
  return { text: line, percent: percent ? Math.min(100, Number(percent[1])) : null };
}

/** What went wrong between git and a server, in words a person can act on; null when it was something else. */
export function remoteFailure(output: string): string | null {
  if (/terminal prompts disabled|could not read (Username|Password)|Authentication failed/i.test(output)) {
    return "The repository needs a sign-in, which NeoBot cannot ask for. Sign in once with git in a terminal, or use an SSH address with a key, then try again.";
  }
  if (/Host key verification failed/i.test(output)) {
    return "This computer does not know the server's SSH key yet. Connect to it once with git or ssh in a terminal, then try again.";
  }
  if (/Permission denied \(publickey/i.test(output)) {
    return "The server refused your SSH key. Add the key to your account there, or use the https address.";
  }
  if (/repository .* not found|Repository not found|does not appear to be a git repository/i.test(output)) {
    return "There is no repository at that address, or you have no access to it.";
  }
  if (/Could not resolve host|Failed to connect|Connection refused|Network is unreachable/i.test(output)) {
    return "The server could not be reached. Check the address and the network.";
  }
  return null;
}

/** A failed clone in words a person can act on, from what git printed. */
export function cloneFailure(output: string): string {
  const known = remoteFailure(output);
  if (known) return known;
  const lines = output
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !/^(Cloning into|remote: (Enumerating|Counting|Compressing|Total))/.test(l) && !/\d+% \(/.test(l));
  return `git clone failed: ${lines.slice(-3).join("\n") || "it exited without saying why."}`;
}
