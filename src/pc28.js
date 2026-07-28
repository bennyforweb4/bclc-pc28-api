export const PC28_POSITIONS = [
  [2, 5, 8, 11, 14, 17],
  [3, 6, 9, 12, 15, 18],
  [4, 7, 10, 13, 16, 19]
];

export function normalizeKenoNumbers(numbers) {
  if (!Array.isArray(numbers)) {
    throw new Error("keno_numbers_must_be_array");
  }
  const clean = numbers.map((value) => {
    const n = Number(value);
    if (!Number.isInteger(n)) {
      throw new Error(`invalid_keno_number_${value}`);
    }
    return n;
  });
  if (clean.length !== 20) {
    throw new Error(`keno_number_count_${clean.length}`);
  }
  for (const n of clean) {
    if (n < 1 || n > 80) {
      throw new Error(`keno_number_out_of_range_${n}`);
    }
  }
  const unique = new Set(clean);
  if (unique.size !== clean.length) {
    throw new Error("keno_numbers_not_unique");
  }
  return clean;
}

export function calculatePC28(numbers) {
  const cleanNumbers = normalizeKenoNumbers(numbers);
  const sortedNumbers = [...cleanNumbers].sort((a, b) => a - b);
  const groups = PC28_POSITIONS.map((positions) => positions.map((position) => sortedNumbers[position - 1]));
  const groupSums = groups.map((group) => group.reduce((sum, n) => sum + n, 0));
  const digits = groupSums.map((sum) => sum % 10);
  const sum = digits.reduce((total, n) => total + n, 0);

  return {
    numbers: cleanNumbers,
    sortedNumbers,
    positions: PC28_POSITIONS,
    groups,
    groupSums,
    digits,
    pc28Result: digits.join(""),
    sum,
    result: `${digits[0]}+${digits[1]}+${digits[2]}=${sum}`
  };
}

export function parseNumbersList(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    throw new Error("missing_numbers");
  }
  return raw
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((item) => Number(item));
}
