/** Small helpers for settings that hold secrets. Nothing here prints or returns a value it was not given. */

/** Undoes common slips when a line is pasted into .env: `NAME=NAME=value`, quotes and stray spaces. */
export function cleanSetting(name: string, value: string): string {
  let v = value.trim();
  for (;;) {
    const before = v;
    if (v.startsWith(`${name}=`)) v = v.slice(name.length + 1).trim();
    const quoted = /^(["'])([\s\S]*)\1$/.exec(v);
    if (quoted) v = quoted[2].trim();
    if (v === before) return v;
  }
}

/** Takes user names and passwords out of any address in a message, and any secret given, before it is logged. */
export const scrub = (text: string, ...secrets: (string | null | undefined)[]) =>
  secrets.filter((s): s is string => !!s && s.length > 5).reduce((t, s) => t.replaceAll(s, '***'), text).replace(/\/\/[^\s/@]*@/g, '//***@');
