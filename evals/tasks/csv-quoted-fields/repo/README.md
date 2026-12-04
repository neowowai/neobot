# csv2json

Converts CSV on standard input to JSON on standard output.

    node bin/csv2json.js < examples/people.csv

The first record is the header. Every other record becomes an object keyed by the header
names, and the output is a JSON array of those objects, indented with two spaces and
followed by a newline. Values stay strings. An input with only a header gives `[]`.

## CSV format

csv2json follows the basics of RFC 4180:

- Fields are separated by commas and records by line breaks. Both `\n` and `\r\n` line
  breaks are accepted.
- A field may be empty.
- A field may be enclosed in double quotes. A quoted field may contain commas, line
  breaks and double quotes; a double quote inside a quoted field is written as two
  double quotes (`""`).
- A line break at the end of the input does not start another record.

## API

`parseCsv(text)` in `src/csv.js` returns the records as arrays of field strings, the
header record included. `toObjects(records)` turns those arrays into objects keyed by
the header.
