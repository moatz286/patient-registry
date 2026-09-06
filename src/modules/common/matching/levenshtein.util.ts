/** Small edit-distance check used only for fuzzy duplicate-name flagging —
 *  not a security boundary, just a heuristic for DuplicateCandidate review. */
export function levenshteinDistance(a: string, b: string): number {
  const dp: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    dp.push(new Array<number>(b.length + 1).fill(0));
    dp[i][0] = i;
  }
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j - 1], dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

export function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isFuzzyNameMatch(
  a: string,
  b: string,
  maxDistance = 2,
): boolean {
  const normA = normalizeName(a);
  const normB = normalizeName(b);
  if (normA === normB) return true;
  return levenshteinDistance(normA, normB) <= maxDistance;
}
