export const backupPrefix = 'db-backups/';
const pattern = /^db-backups\/\d{4}-\d{2}-\d{2}-[a-f0-9]{32}\.tar\.age$/;
export const isBackupKey = key => pattern.test(key);

export function expiredBackupKeys(keys, verified) {
  if (!isBackupKey(verified) || !keys.includes(verified)) throw Error('Verified backup not listed');
  const date = key => key.slice(backupPrefix.length, backupPrefix.length+10);
  const kept = new Set([date(verified)]);
  const expired = [];
  for (const key of [...new Set(keys)].filter(isBackupKey).sort().reverse()) {
    if (key === verified || date(key) > date(verified)) continue;
    if (!kept.has(date(key)) && kept.size < 14) kept.add(date(key));
    else expired.push(key);
  }
  return expired;
}
