/**
 * @mentions in the team chat.
 *
 * A mention is plain text ("@Emil") that names a teammate. Whether it was picked
 * from the list or typed by hand makes no difference: the text is read the same
 * way when a message is sent and when it is drawn.
 */
export interface Mentionable { id: string; name: string; short: string; active: boolean }

/** What "@" is followed by: the first name, or the full one when two share it. */
export function mentionLabel(who: Mentionable, everyone: Iterable<Mentionable>): string {
  const first = who.short.toLocaleLowerCase();
  for (const x of everyone) {
    if (x.active && x.id !== who.id && x.short.toLocaleLowerCase() === first) return who.name;
  }
  return who.short;
}

export interface Mention { start: number; end: number; id: string }

const WORD = /[\p{L}\p{N}_]/u;

/** Every "@name" in the text that is one, and only one, active teammate. */
export function findMentions(text: string, members: Iterable<Mentionable>): Mention[] {
  if (!text.includes('@')) return [];
  const active = [...members].filter(m => m.active);
  const names = active
    .flatMap(m => [m.name, mentionLabel(m, active)].map(label => ({ id: m.id, label: label.toLocaleLowerCase() })))
    .filter(x => x.label && x.label !== '—')
    .sort((a, b) => b.label.length - a.label.length); // "Emil Strand" before "Emil"
  const lower = text.toLocaleLowerCase();
  const out: Mention[] = [];
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    if (at > 0 && WORD.test(text[at - 1])) continue; // an email address
    const hit = names.find(n => lower.startsWith(n.label, at + 1) && !WORD.test(text[at + 1 + n.label.length] ?? ' '));
    if (hit) out.push({ start: at, end: at + 1 + hit.label.length, id: hit.id });
  }
  return out;
}

/** The "@…" being typed just before the cursor, if there is one. */
export function typingMention(text: string, cursor: number): { start: number; query: string } | null {
  const m = /(?:^|[^\p{L}\p{N}_@])@([^\s@]*)$/u.exec(text.slice(0, cursor));
  return m ? { start: cursor - m[1].length - 1, query: m[1] } : null;
}
