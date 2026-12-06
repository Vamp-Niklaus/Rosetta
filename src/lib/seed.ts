export type Difficulty = "Easy" | "Medium" | "Hard";

type SeedProblem = [title: string, platform: string, url: string, difficulty: Difficulty];

type SeedSubtopic = {
  name: string;
  article: string;
  problems: SeedProblem[];
};

export type SeedCategory = {
  key: string;
  label: string;
  subtopics: SeedSubtopic[];
};

const lc = (slug: string) => `https://leetcode.com/problems/${slug}/`;
const cf = (q: string) => `https://codeforces.com/problemset?tags=${q}`;

export const SEED: SeedCategory[] = [
  {
    key: "ARRAY",
    label: "Array",
    subtopics: [
      {
        name: "Prefix / Difference",
        article: "https://cp-algorithms.com/data_structures/prefix_sum.html",
        problems: [
          ["Subarray Sum Equals K", "LeetCode", lc("subarray-sum-equals-k"), "Medium"],
          ["Range Sum Query - Immutable", "LeetCode", lc("range-sum-query-immutable"), "Easy"],
          ["Corporate Flight Bookings", "LeetCode", lc("corporate-flight-bookings"), "Medium"],
        ],
      },
      {
        name: "Two Pointers",
        article: "https://cp-algorithms.com/others/two_pointers.html",
        problems: [
          ["Container With Most Water", "LeetCode", lc("container-with-most-water"), "Medium"],
          ["3Sum", "LeetCode", lc("3sum"), "Medium"],
          ["Trapping Rain Water", "LeetCode", lc("trapping-rain-water"), "Hard"],
        ],
      },
      {
        name: "Sliding Window",
        article: "https://cp-algorithms.com/data_structures/sliding_window.html",
        problems: [
          [
            "Longest Substring Without Repeating Characters",
            "LeetCode",
            lc("longest-substring-without-repeating-characters"),
            "Medium",
          ],
          ["Minimum Window Substring", "LeetCode", lc("minimum-window-substring"), "Hard"],
          ["Sliding Window Maximum", "LeetCode", lc("sliding-window-maximum"), "Hard"],
        ],
      },
      {
        name: "Monotonic Structures",
        article: "https://cp-algorithms.com/data_structures/stack_queue_modification.html",
        problems: [
          ["Daily Temperatures", "LeetCode", lc("daily-temperatures"), "Medium"],
          [
            "Largest Rectangle in Histogram",
            "LeetCode",
            lc("largest-rectangle-in-histogram"),
            "Hard",
          ],
          ["Sum of Subarray Minimums", "LeetCode", lc("sum-of-subarray-minimums"), "Medium"],
        ],
      },
    ],
  },
  {
    key: "STRING",
    label: "String",
    subtopics: [
      {
        name: "KMP",
        article: "https://cp-algorithms.com/string/prefix-function.html",
        problems: [
          ["Find the Index of the First Occurrence", "LeetCode", lc("implement-strstr"), "Easy"],
          ["Shortest Palindrome", "LeetCode", lc("shortest-palindrome"), "Hard"],
          ["Repeated Substring Pattern", "LeetCode", lc("repeated-substring-pattern"), "Easy"],
        ],
      },
      {
        name: "Z-Algorithm",
        article: "https://cp-algorithms.com/string/z-function.html",
        problems: [
          ["Sum of Scores of Built Strings", "LeetCode", lc("sum-of-scores-of-built-strings"), "Hard"],
          ["String Matching (Z-function)", "Codeforces", cf("strings"), "Medium"],
        ],
      },
      {
        name: "Hashing",
        article: "https://cp-algorithms.com/string/string-hashing.html",
        problems: [
          ["Longest Duplicate Substring", "LeetCode", lc("longest-duplicate-substring"), "Hard"],
          ["Distinct Echo Substrings", "LeetCode", lc("distinct-echo-substrings"), "Hard"],
        ],
      },
      {
        name: "Manacher's",
        article: "https://cp-algorithms.com/string/manacher.html",
        problems: [
          ["Longest Palindromic Substring", "LeetCode", lc("longest-palindromic-substring"), "Medium"],
          ["Palindromic Substrings", "LeetCode", lc("palindromic-substrings"), "Medium"],
        ],
      },
      {
        name: "Aho-Corasick",
        article: "https://cp-algorithms.com/string/aho_corasick.html",
        problems: [
          ["Stream of Characters", "LeetCode", lc("stream-of-characters"), "Hard"],
          ["Multi-pattern Matching Drill", "Codeforces", cf("string+suffix+structures"), "Hard"],
        ],
      },
      {
        name: "Suffix Structures",
        article: "https://cp-algorithms.com/string/suffix-array.html",
        problems: [
          ["Longest Common Subpath", "LeetCode", lc("longest-common-subpath"), "Hard"],
          ["Suffix Array Sorting", "Codeforces", cf("string+suffix+structures"), "Hard"],
        ],
      },
    ],
  },
  {
    key: "MATH",
    label: "Math",
    subtopics: [
      {
        name: "GCD / LCM",
        article: "https://cp-algorithms.com/algebra/euclid-algorithm.html",
        problems: [
          ["Greatest Common Divisor of Strings", "LeetCode", lc("greatest-common-divisor-of-strings"), "Easy"],
          ["Water and Jug Problem", "LeetCode", lc("water-and-jug-problem"), "Medium"],
        ],
      },
      {
        name: "Sieve",
        article: "https://cp-algorithms.com/algebra/sieve-of-eratosthenes.html",
        problems: [
          ["Count Primes", "LeetCode", lc("count-primes"), "Medium"],
          ["Closest Prime Numbers in Range", "LeetCode", lc("closest-prime-numbers-in-range"), "Medium"],
        ],
      },
      {
        name: "Modular Arithmetic",
        article: "https://cp-algorithms.com/algebra/module-inverse.html",
        problems: [
          ["Super Pow", "LeetCode", lc("super-pow"), "Medium"],
          ["Count Anagrams", "LeetCode", lc("count-anagrams"), "Hard"],
        ],
      },
      {
        name: "CRT",
        article: "https://cp-algorithms.com/algebra/chinese-remainder-theorem.html",
        problems: [
          ["Check if Point Is Reachable", "LeetCode", lc("check-if-point-is-reachable"), "Hard"],
          ["CRT Congruence Drill", "Codeforces", cf("chinese+remainder+theorem"), "Hard"],
        ],
      },
      {
        name: "Number Theory",
        article: "https://cp-algorithms.com/algebra/phi-function.html",
        problems: [
          ["Nth Magical Number", "LeetCode", lc("nth-magical-number"), "Hard"],
          ["Count Different Palindromic Subsequences", "LeetCode", lc("count-different-palindromic-subsequences"), "Hard"],
        ],
      },
    ],
  },
  {
    key: "BIT",
    label: "Bit",
    subtopics: [
      {
        name: "Masks / Submasks",
        article: "https://cp-algorithms.com/algebra/all-submasks.html",
        problems: [
          ["Subsets", "LeetCode", lc("subsets"), "Medium"],
          ["Maximum Rows Covered by Columns", "LeetCode", lc("maximum-rows-covered-by-columns"), "Medium"],
        ],
      },
      {
        name: "XOR Trie",
        article: "https://cp-algorithms.com/data_structures/trie.html",
        problems: [
          ["Maximum XOR of Two Numbers in an Array", "LeetCode", lc("maximum-xor-of-two-numbers-in-an-array"), "Medium"],
          ["Maximum XOR With an Element From Array", "LeetCode", lc("maximum-xor-with-an-element-from-array"), "Hard"],
        ],
      },
      {
        name: "XOR Basis",
        article: "https://cp-algorithms.com/linear_algebra/linear-system-gauss.html",
        problems: [
          ["Find the Maximum Subset XOR", "Codeforces", cf("matrices"), "Hard"],
          ["Maximum Genetic Difference Query", "LeetCode", lc("maximum-genetic-difference-query"), "Hard"],
        ],
      },
      {
        name: "SOS DP",
        article: "https://cp-algorithms.com/algebra/all-submasks.html",
        problems: [
          ["Count Subsets With Bit Constraints", "Codeforces", cf("bitmasks"), "Hard"],
          ["Smallest Sufficient Team", "LeetCode", lc("smallest-sufficient-team"), "Hard"],
        ],
      },
    ],
  },
  {
    key: "GRAPH",
    label: "Graph",
    subtopics: [
      {
        name: "BFS / DFS",
        article: "https://cp-algorithms.com/graph/breadth-first-search.html",
        problems: [
          ["Number of Islands", "LeetCode", lc("number-of-islands"), "Medium"],
          ["Rotting Oranges", "LeetCode", lc("rotting-oranges"), "Medium"],
          ["Word Ladder", "LeetCode", lc("word-ladder"), "Hard"],
        ],
      },
      {
        name: "Dijkstra",
        article: "https://cp-algorithms.com/graph/dijkstra.html",
        problems: [
          ["Network Delay Time", "LeetCode", lc("network-delay-time"), "Medium"],
          ["Path With Minimum Effort", "LeetCode", lc("path-with-minimum-effort"), "Medium"],
        ],
      },
      {
        name: "0-1 BFS",
        article: "https://cp-algorithms.com/graph/01_bfs.html",
        problems: [
          ["Minimum Cost to Make at Least One Valid Path", "LeetCode", lc("minimum-cost-to-make-at-least-one-valid-path-in-a-grid"), "Hard"],
          ["Minimum Obstacle Removal to Reach Corner", "LeetCode", lc("minimum-obstacle-removal-to-reach-corner"), "Hard"],
        ],
      },
      {
        name: "SCC (Tarjan/Kosaraju)",
        article: "https://cp-algorithms.com/graph/strongly-connected-components.html",
        problems: [
          ["Critical Connections in a Network", "LeetCode", lc("critical-connections-in-a-network"), "Hard"],
          ["Course Schedule II", "LeetCode", lc("course-schedule-ii"), "Medium"],
        ],
      },
      {
        name: "DSU",
        article: "https://cp-algorithms.com/data_structures/disjoint_set_union.html",
        problems: [
          ["Redundant Connection", "LeetCode", lc("redundant-connection"), "Medium"],
          ["Number of Provinces", "LeetCode", lc("number-of-provinces"), "Medium"],
          ["Accounts Merge", "LeetCode", lc("accounts-merge"), "Medium"],
        ],
      },
      {
        name: "Flows",
        article: "https://cp-algorithms.com/graph/edmonds_karp.html",
        problems: [
          ["Maximum Students Taking Exam", "LeetCode", lc("maximum-students-taking-exam"), "Hard"],
          ["Max Flow Drill", "Codeforces", cf("flows"), "Hard"],
        ],
      },
      {
        name: "Bipartite Matching",
        article: "https://cp-algorithms.com/graph/kuhn_maximum_bipartite_matching.html",
        problems: [
          ["Is Graph Bipartite?", "LeetCode", lc("is-graph-bipartite"), "Medium"],
          ["Maximum Number of Accepted Invitations", "LeetCode", lc("maximum-number-of-accepted-invitations"), "Medium"],
        ],
      },
    ],
  },
  {
    key: "TREE",
    label: "Tree",
    subtopics: [
      {
        name: "Euler Tour",
        article: "https://cp-algorithms.com/graph/euler_path.html",
        problems: [
          ["Subtree Sum Queries", "Codeforces", cf("trees"), "Medium"],
          ["Number of Nodes in the Sub-Tree", "LeetCode", lc("number-of-nodes-in-the-sub-tree-with-the-same-label"), "Medium"],
        ],
      },
      {
        name: "LCA",
        article: "https://cp-algorithms.com/graph/lca.html",
        problems: [
          ["Lowest Common Ancestor of a Binary Tree", "LeetCode", lc("lowest-common-ancestor-of-a-binary-tree"), "Medium"],
          ["Step-By-Step Directions From a Binary Tree Node", "LeetCode", lc("step-by-step-directions-from-a-binary-tree-node-to-another"), "Medium"],
        ],
      },
      {
        name: "Binary Lifting",
        article: "https://cp-algorithms.com/graph/lca_binary_lifting.html",
        problems: [
          ["Kth Ancestor of a Tree Node", "LeetCode", lc("kth-ancestor-of-a-tree-node"), "Hard"],
          ["Cycle Length Queries in a Tree", "LeetCode", lc("cycle-length-queries-in-a-tree"), "Hard"],
        ],
      },
      {
        name: "HLD",
        article: "https://cp-algorithms.com/graph/hld.html",
        problems: [
          ["Path Queries on Weighted Tree", "Codeforces", cf("trees"), "Hard"],
          ["Maximum Edge Weight on Path", "Codeforces", cf("data+structures"), "Hard"],
        ],
      },
      {
        name: "Centroid Decomposition",
        article: "https://cp-algorithms.com/graph/tree_centroid.html",
        problems: [
          ["Count Pairs of Nodes at Distance K", "Codeforces", cf("divide+and+conquer"), "Hard"],
          ["Minimum Height Trees", "LeetCode", lc("minimum-height-trees"), "Medium"],
        ],
      },
      {
        name: "Rerooting",
        article: "https://cp-algorithms.com/graph/tree_painting.html",
        problems: [
          ["Sum of Distances in Tree", "LeetCode", lc("sum-of-distances-in-tree"), "Hard"],
          ["Collect Coins in a Tree", "LeetCode", lc("collect-coins-in-a-tree"), "Hard"],
        ],
      },
    ],
  },
  {
    key: "RANGE",
    label: "Range",
    subtopics: [
      {
        name: "Fenwick Tree (BIT)",
        article: "https://cp-algorithms.com/data_structures/fenwick.html",
        problems: [
          ["Count of Smaller Numbers After Self", "LeetCode", lc("count-of-smaller-numbers-after-self"), "Hard"],
          ["Range Sum Query - Mutable", "LeetCode", lc("range-sum-query-mutable"), "Medium"],
        ],
      },
      {
        name: "Segment Tree (Lazy)",
        article: "https://cp-algorithms.com/data_structures/segment_tree.html",
        problems: [
          ["Range Module", "LeetCode", lc("range-module"), "Hard"],
          ["My Calendar III", "LeetCode", lc("my-calendar-iii"), "Hard"],
        ],
      },
      {
        name: "Sparse Table",
        article: "https://cp-algorithms.com/data_structures/sparse-table.html",
        problems: [
          ["Longest Subarray With Bounded Diff", "LeetCode", lc("longest-continuous-subarray-with-absolute-diff-less-than-or-equal-to-limit"), "Medium"],
          ["Static RMQ Drill", "Codeforces", cf("data+structures"), "Medium"],
        ],
      },
      {
        name: "Persistent Structures",
        article: "https://cp-algorithms.com/data_structures/segment_tree.html#preserving-the-history-of-its-values-persistent-segment-tree",
        problems: [
          ["Kth Smallest in Range", "Codeforces", cf("data+structures"), "Hard"],
          ["Online Majority Element In Subarray", "LeetCode", lc("online-majority-element-in-subarray"), "Hard"],
        ],
      },
    ],
  },
  {
    key: "DP",
    label: "DP",
    subtopics: [
      {
        name: "Digit DP",
        article: "https://cp-algorithms.com/dynamic_programming/intro-to-dp.html",
        problems: [
          ["Numbers With Repeated Digits", "LeetCode", lc("numbers-with-repeated-digits"), "Hard"],
          ["Count Special Integers", "LeetCode", lc("count-special-integers"), "Hard"],
        ],
      },
      {
        name: "Bitmask DP",
        article: "https://cp-algorithms.com/algebra/all-submasks.html",
        problems: [
          ["Partition to K Equal Sum Subsets", "LeetCode", lc("partition-to-k-equal-sum-subsets"), "Medium"],
          ["Find the Shortest Superstring", "LeetCode", lc("find-the-shortest-superstring"), "Hard"],
        ],
      },
      {
        name: "Tree DP",
        article: "https://cp-algorithms.com/graph/tree_painting.html",
        problems: [
          ["House Robber III", "LeetCode", lc("house-robber-iii"), "Medium"],
          ["Binary Tree Cameras", "LeetCode", lc("binary-tree-cameras"), "Hard"],
        ],
      },
      {
        name: "Profile DP",
        article: "https://cp-algorithms.com/dynamic_programming/profile-dynamics.html",
        problems: [
          ["Tiling a Rectangle with the Fewest Squares", "LeetCode", lc("tiling-a-rectangle-with-the-fewest-squares"), "Hard"],
          ["Broken Profile Tiling", "Codeforces", cf("bitmasks"), "Hard"],
        ],
      },
      {
        name: "D&C Optimization",
        article: "https://cp-algorithms.com/dynamic_programming/divide-and-conquer-dp.html",
        problems: [
          ["Split Array Largest Sum", "LeetCode", lc("split-array-largest-sum"), "Hard"],
          ["Allocate Mailboxes", "LeetCode", lc("allocate-mailboxes"), "Hard"],
        ],
      },
      {
        name: "Knuth Optimization",
        article: "https://cp-algorithms.com/dynamic_programming/knuth-optimization.html",
        problems: [
          ["Burst Balloons", "LeetCode", lc("burst-balloons"), "Hard"],
          ["Optimal BST Drill", "Codeforces", cf("dp"), "Hard"],
        ],
      },
      {
        name: "Convex Hull Trick",
        article: "https://cp-algorithms.com/geometry/convex_hull_trick.html",
        problems: [
          ["Frog Jump II (CHT)", "Codeforces", cf("dp"), "Hard"],
          ["Minimum Cost to Split an Array", "LeetCode", lc("minimum-cost-to-split-an-array"), "Hard"],
        ],
      },
    ],
  },
  {
    key: "OFFLINE",
    label: "Offline",
    subtopics: [
      {
        name: "Mo's Algorithm",
        article: "https://cp-algorithms.com/data_structures/sqrt_decomposition.html",
        problems: [
          ["Distinct Values in Range Queries", "Codeforces", cf("data+structures"), "Hard"],
          ["Powerful Array", "Codeforces", cf("data+structures"), "Hard"],
        ],
      },
      {
        name: "CDQ Divide & Conquer",
        article: "https://cp-algorithms.com/algebra/divide-and-conquer-dp.html",
        problems: [
          ["3D Partial Order Counting", "Codeforces", cf("divide+and+conquer"), "Hard"],
          ["Reverse Pairs", "LeetCode", lc("reverse-pairs"), "Hard"],
        ],
      },
      {
        name: "Offline Queries",
        article: "https://cp-algorithms.com/data_structures/disjoint_set_union.html",
        problems: [
          ["Maximum Value of a Query", "LeetCode", lc("maximum-value-of-a-query"), "Hard"],
          ["Checking Existence of Edge Length Limited Paths", "LeetCode", lc("checking-existence-of-edge-length-limited-paths"), "Hard"],
        ],
      },
    ],
  },
];

export const yt = (title: string) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(title + " explained")}`;
