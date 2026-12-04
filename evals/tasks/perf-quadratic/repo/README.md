# intervals

Interval helpers used by the room-booking service.

## `mergeIntervals(intervals, { gap = 0 } = {})`

- `intervals` is an array of objects with numeric `start` and `end`, `start <= end`.
  Any other property is ignored. A missing, non-finite or reversed bound throws a
  `RangeError` that names the interval's index.
- Two intervals merge when the space between them is at most `gap`, so with the default
  `gap` of 0 overlapping and touching intervals merge. Merging is transitive. A negative
  or non-finite `gap` throws a `RangeError`.
- Returns new objects `{ start, end, count }` sorted by `start`, where `count` is how
  many input intervals the block covers. The input array and its objects are not
  modified.

## `totalCovered(intervals)`

The total length covered by the intervals, counting overlaps once.

## `freeSlots(bookings, dayStart, dayEnd, { minLength = 0 } = {})` (src/calendar.js)

The gaps between bookings within a day, at least `minLength` long.

## Known issues

- Merging a day of booking events for all rooms (around 200,000 intervals) takes far
  too long; the nightly report times out.
