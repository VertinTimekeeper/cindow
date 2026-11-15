export const assert = {
  ok(condition, message) {
    if (!condition) throw new Error(message);
  },
  equal(actual, expected, message) {
    if (actual !== expected) {
      throw new Error(`${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
    }
  },
  includes(haystack, needle, message) {
    if (typeof haystack !== "string" || !haystack.includes(needle)) {
      throw new Error(`${message}（未找到 ${JSON.stringify(needle)}）`);
    }
  },
};
