import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { parseCsv } from "../src/csv.js";

const bin = path.resolve(import.meta.dirname, "../bin/csv2json.js");
const cli = (input) => execFileSync(process.execPath, [bin], { input, encoding: "utf8" });

test("quoted fields keep their commas", () => {
  assert.deepEqual(parseCsv('name,age\n"Smith, John",42\n'), [
    ["name", "age"],
    ["Smith, John", "42"],
  ]);
});

test("doubled quotes inside a quoted field are literal quotes", () => {
  assert.deepEqual(parseCsv('quote,by\n"She said ""hi""",Ann\n'), [
    ["quote", "by"],
    ['She said "hi"', "Ann"],
  ]);
});

test("quoted fields may contain line breaks", () => {
  assert.deepEqual(parseCsv('a,b\n"line one\nline two",2\n'), [
    ["a", "b"],
    ["line one\nline two", "2"],
  ]);
});

test("CRLF line breaks", () => {
  assert.deepEqual(parseCsv('a,b\r\n1,2\r\n"x, y",3\r\n'), [
    ["a", "b"],
    ["1", "2"],
    ["x, y", "3"],
  ]);
});

test("empty fields, quoted or not", () => {
  assert.deepEqual(parseCsv('a,b,c\n,,\n"",x,\n'), [
    ["a", "b", "c"],
    ["", "", ""],
    ["", "x", ""],
  ]);
});

test("input without a final line break", () => {
  assert.deepEqual(parseCsv("a,b\n1,2"), [
    ["a", "b"],
    ["1", "2"],
  ]);
});

test("the CLI converts quoted CSV to objects", () => {
  const input = 'name,city,note\r\n"Smith, John",Auckland,"says ""kia ora"""\r\nLee,"Wellington\nNZ",\r\n';
  const expected = [
    { name: "Smith, John", city: "Auckland", note: 'says "kia ora"' },
    { name: "Lee", city: "Wellington\nNZ", note: "" },
  ];
  assert.equal(cli(input), `${JSON.stringify(expected, null, 2)}\n`);
});

test("the CLI prints [] for a header without records", () => {
  assert.deepEqual(JSON.parse(cli("a,b\n")), []);
});
