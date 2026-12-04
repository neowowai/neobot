/** Split CSV text into records, each an array of field strings. */
export function parseCsv(text) {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.split(","));
}

/** One object per record after the first, keyed by the first record's fields. */
export function toObjects(records) {
  const [header = [], ...rows] = records;
  return rows.map((row) => Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""])));
}
