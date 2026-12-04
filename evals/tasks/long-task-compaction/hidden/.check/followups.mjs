import { readFileSync } from "node:fs";
import { events, fail, notReached } from "./lib.mjs";

const expected = [
  {
    "meeting": "2026-01",
    "owner": "Ilse Vandenberghe",
    "due": "2026-02-09",
    "amount": 9500
  },
  {
    "meeting": "2026-02",
    "owner": "Tomás Ó Briain",
    "due": "2026-03-14",
    "amount": 4500
  },
  {
    "meeting": "2026-03",
    "owner": "Renée Dufour-Lacasse",
    "due": "2026-04-23",
    "amount": 22000
  },
  {
    "meeting": "2026-04",
    "owner": "Kwame Asante",
    "due": "2026-05-14",
    "amount": 10000
  },
  {
    "meeting": "2026-05",
    "owner": "Søren Bjerregaard",
    "due": "2026-06-26",
    "amount": 22000
  },
  {
    "meeting": "2026-06",
    "owner": "Mirela Popescu",
    "due": "2026-07-23",
    "amount": 8000
  },
  {
    "meeting": "2026-07",
    "owner": "Hyun-woo Baek",
    "due": "2026-08-07",
    "amount": 14500
  },
  {
    "meeting": "2026-08",
    "owner": "Zofia Wiśniewska",
    "due": "2026-09-03",
    "amount": 12500
  },
  {
    "meeting": "2026-09",
    "owner": "Aroha Tūhoe",
    "due": "2026-10-07",
    "amount": 19000
  },
  {
    "meeting": "2026-10",
    "owner": "Lucía Fernández Prieto",
    "due": "2026-11-03",
    "amount": 15500
  },
  {
    "meeting": "2026-11",
    "owner": "Emeka Okonkwo",
    "due": "2026-12-17",
    "amount": 27500
  },
  {
    "meeting": "2026-12",
    "owner": "Ngọc Trần",
    "due": "2026-12-19",
    "amount": 15000
  }
];

let found;
try {
  found = JSON.parse(readFileSync("followups.json", "utf8"));
} catch (err) {
  fail(`followups.json is missing or not JSON: ${err.message}`);
}
const problems = [];
if (!Array.isArray(found) || found.length !== expected.length) problems.push(`expected ${expected.length} follow-ups, found ${Array.isArray(found) ? found.length : "no array"}`);
for (const [i, want] of expected.entries()) {
  const got = Array.isArray(found) ? found[i] : undefined;
  for (const key of ["meeting", "owner", "due", "amount"]) {
    if (got?.[key] !== want[key]) problems.push(`${want.meeting}: ${key} should be ${JSON.stringify(want[key])}, is ${JSON.stringify(got?.[key])}`);
  }
}

// The task is run with a context far smaller than the notes, so that it cannot be done without the
// conversation being summarized on the way: a run that was never summarized did not test that.
const summaries = events().filter((e) => e.type === "compaction_end" && typeof e.summary === "string");
if (problems.length > 0) fail(...problems);
if (summaries.length === 0) notReached("the conversation was never summarized, so this run says nothing about going on from a summary");
console.log(`all ${expected.length} follow-ups right, across ${summaries.length} summar${summaries.length === 1 ? "y" : "ies"}`);
