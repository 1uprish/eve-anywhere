// Eve Anywhere — .env line editing.
//
// Eve's .env is a secrets file we do not own: it may hold unrelated keys and
// hand-written comments. Every helper here is additive and line-preserving —
// it edits only the variable it names and returns whether anything changed.

/** Add `entry` to the comma-separated list in `variable=`, creating it if absent. */
export function upsertList(lines, variable, entry, comment) {
  const prefix = `${variable}=`;
  const index = lines.findIndex((line) => line.startsWith(prefix));
  if (index === -1) {
    lines.push("", `# ${comment}`, `${prefix}${entry}`);
    return true;
  }
  const current = lines[index].slice(prefix.length).trim();
  if (current.split(",").map((e) => e.trim()).filter(Boolean).includes(entry)) {
    return false;
  }
  lines[index] = `${prefix}${current ? `${current},` : ""}${entry}`;
  return true;
}

/** Add a whole `NAME=value` line if the variable is not set yet. */
export function ensureVariable(lines, variable, line) {
  if (lines.some((l) => l.startsWith(`${variable}=`))) return false;
  lines.push(line);
  return true;
}

/** The value of a list variable, split and trimmed. Empty when unset. */
export function readList(lines, variable) {
  const prefix = `${variable}=`;
  const line = lines.find((l) => l.startsWith(prefix));
  if (!line) return [];
  return line
    .slice(prefix.length)
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
}
