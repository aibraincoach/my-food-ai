# Optional Codex review mechanics

[Perplexity remains the required review](../REVIEW_POLICY.md).

```bash
N=<PR>
HEAD=$(gh pr view "$N" --json headRefOid -q .headRefOid)
D=$(mktemp -d)
git clone -q https://github.com/aibraincoach/my-food-ai "$D/repo"
(
  cd "$D/repo"
  git fetch -q origin "pull/$N/head"
  git checkout -q FETCH_HEAD
  test "$(git rev-parse HEAD)" = "$HEAD"
  codex exec -s read-only review --base origin/main -o "$D/out.txt"
)
gh pr comment "$N" --body-file "$D/out.txt"
rm -rf "$D"
```
