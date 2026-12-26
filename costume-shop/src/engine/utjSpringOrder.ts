// UTJ.SpringManager.FindSpringBones calls List.Sort with a depth-only comparer.
// The Unity player uses the .NET introsort partition order for equal depths.
export function sortSpringBones<T>(bones: T[], depth: (bone: T) => number): T[] {
  const depths = new Map(bones.map(bone => [bone, depth(bone)]));
  const at = (index: number) => depths.get(bones[index])!;
  const swap = (a: number, b: number) => {
    [bones[a], bones[b]] = [bones[b], bones[a]];
  };
  const swapIfGreater = (a: number, b: number) => {
    if (at(a) > at(b)) swap(a, b);
  };

  function siftDown(start: number, root: number, end: number) {
    while (root * 2 + 1 < end) {
      let child = root * 2 + 1;
      if (child + 1 < end && at(start + child) < at(start + child + 1)) child++;
      if (at(start + root) >= at(start + child)) return;
      swap(start + root, start + child);
      root = child;
    }
  }

  function introsort(start: number, end: number, budget: number) {
    while (end > start) {
      const count = end - start + 1;
      if (count <= 16) {
        for (let i = start + 1; i <= end; i++) {
          for (let j = i; j > start && at(j - 1) > at(j); j--) swap(j - 1, j);
        }
        return;
      }
      if (!budget) {
        for (let root = Math.floor(count / 2) - 1; root >= 0; root--) siftDown(start, root, count);
        for (let i = count - 1; i > 0; i--) {
          swap(start, start + i);
          siftDown(start, 0, i);
        }
        return;
      }
      budget--;
      const middle = start + Math.floor((end - start) / 2);
      swapIfGreater(start, middle);
      swapIfGreater(start, end);
      swapIfGreater(middle, end);
      const pivot = at(middle);
      swap(middle, end - 1);
      let left = start;
      let right = end - 1;
      while (left < right) {
        while (at(++left) < pivot) { /* skip the lower partition */ }
        while (pivot < at(--right)) { /* skip the upper partition */ }
        if (left >= right) break;
        swap(left, right);
      }
      swap(left, end - 1);
      introsort(left + 1, end, budget);
      end = left - 1;
    }
  }

  introsort(0, bones.length - 1, 2 * (Math.floor(Math.log2(bones.length || 1)) + 1));
  return bones;
}
