/**
 * Shortest Common Supersequence (SCS) module.
 *
 * The exact SCS of k sequences is NP-hard in k, and a naive k-way DP memoises
 * on a position tuple, so its state space is the product of all k input
 * lengths, unusable for real inputs. We instead fold pairwise: each fold is
 * the exact two-sequence SCS, computed with an iterative O(n*m) table (no
 * recursion, no memo-size guard, bounded memory). Folding is
 * not guaranteed to yield the globally shortest supersequence, but the result
 * always contains every input, and it runs in predictable time and space for
 * any input. Enhanced entry point additionally returns alignment information.
 */

export type Sequence<T> = T[];

/**
 * Common supersequence of many sequences, built by pairwise folding of the
 * exact two-sequence SCS. Deduplicates identical inputs first. The result
 * contains every input; it is not guaranteed to be globally shortest.
 * @param sequences Array of sequences to find a common supersequence for
 * @returns A common supersequence of every input
 */
export function shortestCommonSupersequence<T>(
  sequences: Sequence<T>[]
): Sequence<T> {
  if (sequences.length === 0) {
    return [];
  }
  if (sequences.length === 1) {
    return [...sequences[0]];
  }

  // Filter out empty sequences
  const nonEmptySequences = sequences.filter((seq) => seq.length > 0);
  if (nonEmptySequences.length === 0) {
    return [];
  }
  if (nonEmptySequences.length === 1) {
    return [...nonEmptySequences[0]];
  }

  // Deduplicate sequences - only keep unique sequences
  const uniqueSequences: Sequence<T>[] = [];
  const seenSequences = new Set<string>();

  for (const seq of nonEmptySequences) {
    const seqStr = JSON.stringify(seq);
    if (!seenSequences.has(seqStr)) {
      seenSequences.add(seqStr);
      uniqueSequences.push(seq);
    }
  }

  if (uniqueSequences.length === 0) {
    return [];
  }
  if (uniqueSequences.length === 1) {
    return [...uniqueSequences[0]];
  }

  // Fold pairwise: each fold is the exact two-sequence SCS. Order follows
  // first appearance in the input, which lets a caller front-load the
  // dominant sequence to steer fold quality.
  let acc = uniqueSequences[0];
  for (let i = 1; i < uniqueSequences.length; i++) {
    acc = shortestCommonSupersequencePair(acc, uniqueSequences[i]);
  }
  return acc;
}

/** Stable equality key for an element (primitives compare directly). */
function elementKey<T>(element: T): string {
  return typeof element === 'string' ? element : JSON.stringify(element);
}

/**
 * Exact shortest common supersequence of two sequences.
 *
 * `suffix[i][j]` is the longest common subsequence of `a` from `i` and `b`
 * from `j`. Walking it forward matches each common element as early in `a` as
 * it can; between two matches, `a`'s unmatched elements come first, then
 * `b`'s. Folding with the dominant sequence as `a` so keeps its order at the
 * front. O(n*m) time and memory, with no recursion.
 */
function shortestCommonSupersequencePair<T>(
  a: Sequence<T>,
  b: Sequence<T>
): Sequence<T> {
  const n = a.length;
  const m = b.length;
  if (n === 0) {
    return [...b];
  }
  if (m === 0) {
    return [...a];
  }

  const keyA = a.map(elementKey);
  const keyB = b.map(elementKey);

  const width = m + 1;
  const suffix = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      suffix[i * width + j] =
        keyA[i] === keyB[j]
          ? suffix[(i + 1) * width + j + 1] + 1
          : Math.max(suffix[(i + 1) * width + j], suffix[i * width + j + 1]);
    }
  }

  const result: T[] = [];
  let i = 0;
  let j = 0;
  let fromA = 0;
  let fromB = 0;
  while (i < n && j < m) {
    if (keyA[i] === keyB[j]) {
      result.push(...a.slice(fromA, i), ...b.slice(fromB, j), a[i]);
      i++;
      j++;
      fromA = i;
      fromB = j;
    } else if (suffix[(i + 1) * width + j] >= suffix[i * width + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  result.push(...a.slice(fromA), ...b.slice(fromB));
  return result;
}
