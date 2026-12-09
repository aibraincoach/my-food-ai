// Deliberately limited DDL reader, not a SQL parser. Unknown profile-default
// mutations require publication review rather than retaining an older value.
export function profileAudienceDefault(sources) {
  let audience;
  for (const source of sources) {
    const tokens = [];
    const lex = /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\$([a-zA-Z_][\w]*|)\$[\s\S]*?\$\1\$|[a-zA-Z_][\w$]*|./g;
    for (const match of source.matchAll(lex)) {
      const raw = match[0];
      if (/^\s|^--|^\/\*/.test(raw)) continue;
      if (raw.startsWith('$')) {
        if (/alter\s+table/i.test(raw) && /default_visibility/i.test(raw)) throw Error('Dynamic profile DDL requires publication review');
        tokens.push('<body>');
      } else if (raw.startsWith('"')) tokens.push(raw.slice(1,-1).replaceAll('""','"'));
      else tokens.push(raw.startsWith("'") ? raw : raw.toLowerCase());
    }
    for (const statement of tokens.join(' ').split(';')) {
      if (!/\bdefault_visibility\b/.test(statement)) continue;
      if (!/^\s*alter table (?:if exists )?(?:only )?public \. profiles\b/.test(statement)) {
        if (/\b(?:alter|create|drop) table\b/.test(statement) && /\bprofiles\b/.test(statement)) throw Error('Unrecognized profile DDL requires publication review');
        continue;
      }
      const clauses = statement.replace(/^\s*alter table (?:if exists )?(?:only )?public \. profiles\b/, '');
      // Parenthesized CHECK/IN clauses can contain commas, but the mutation
      // prefix is still detected. Unknown targeted clauses never pass silently.
      for (const clause of clauses.split(/,(?=\s*(?:add|alter|drop|rename)\b)/)) {
        if (!/\bdefault_visibility\b/.test(clause)) continue;
        const add = /^\s*add (?:column )?(?:if not exists )?default_visibility text (?:not null )?default ('(?:''|[^'])*')(?=\s|$)([\s\S]*)$/.exec(clause);
        const set = /^\s*alter (?:column )?default_visibility set default ('(?:''|[^'])*')\s*$/.exec(clause);
        if (add && !/^\s*(?:$|check\b|not null\b|constraint\b)/.test(add[2])) throw Error('Unsupported profile default expression');
        const value = (set || add)?.[1];
        if (!value || !["'only_me'", "'everyone'", "'followers'"].includes(value)) throw Error('Unknown/absent profile audience default requires publication review');
        audience = value.slice(1,-1);
      }
    }
  }
  if (!audience) throw Error('Profile audience default not found');
  return audience;
}
