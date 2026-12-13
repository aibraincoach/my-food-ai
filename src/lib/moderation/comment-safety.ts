export function commentVerdict(output: string | null): 'allowed' | 'blocked' | null {
  try {
    const verdict = JSON.parse(output ?? 'null')?.verdict;
    return verdict === 'allowed' || verdict === 'blocked' ? verdict : null;
  } catch {
    return null;
  }
}
