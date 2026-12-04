// Writes repo/src/units.js (with the planted wrong factor) and solution/src/units.js (correct).
// Run: node evals/tasks/large-file-navigation/generate.mjs
import { writeFileSync } from "node:fs";
import path from "node:path";

const HERE = import.meta.dirname;

const PREFIXES = [
  ["yotta", "Y", 24], ["zetta", "Z", 21], ["exa", "E", 18], ["peta", "P", 15],
  ["tera", "T", 12], ["giga", "G", 9], ["mega", "M", 6], ["kilo", "k", 3],
  ["hecto", "h", 2], ["deca", "da", 1], ["", "", 0], ["deci", "d", -1],
  ["centi", "c", -2], ["milli", "m", -3], ["micro", "µ", -6], ["nano", "n", -9],
  ["pico", "p", -12], ["femto", "f", -15], ["atto", "a", -18], ["zepto", "z", -21],
  ["yocto", "y", -24],
];

// [dimension, base key of the dimension, prefixable unit, its symbol, power of ten of the unprefixed unit in the base]
const SI = [
  ["length", "metre", "metre", "m", 0],
  ["mass", "kilogram", "gram", "g", -3],
  ["volume", "cubic_metre", "litre", "L", -3],
  ["time", "second", "second", "s", 0],
  ["current", "ampere", "ampere", "A", 0],
  ["amount", "mole", "mole", "mol", 0],
  ["luminous_intensity", "candela", "candela", "cd", 0],
  ["energy", "joule", "joule", "J", 0],
  ["power", "watt", "watt", "W", 0],
  ["pressure", "pascal", "pascal", "Pa", 0],
  ["force", "newton", "newton", "N", 0],
  ["frequency", "hertz", "hertz", "Hz", 0],
  ["charge", "coulomb", "coulomb", "C", 0],
  ["voltage", "volt", "volt", "V", 0],
  ["resistance", "ohm", "ohm", "Ω", 0],
  ["capacitance", "farad", "farad", "F", 0],
  ["inductance", "henry", "henry", "H", 0],
  ["magnetic_flux", "weber", "weber", "Wb", 0],
  ["flux_density", "tesla", "tesla", "T", 0],
  ["luminous_flux", "lumen", "lumen", "lm", 0],
  ["illuminance", "lux", "lux", "lx", 0],
  ["radioactivity", "becquerel", "becquerel", "Bq", 0],
  ["absorbed_dose", "gray", "gray", "Gy", 0],
  ["equivalent_dose", "sievert", "sievert", "Sv", 0],
  ["catalytic_activity", "katal", "katal", "kat", 0],
];

const WRONG_TABLESPOON = "1.77581640625e-5";
const RIGHT_TABLESPOON = "1.478676478125e-5";

// [key, name, dimension, aliases, toBase literal]
function customary(tablespoon) {
  return [
    ["inch", "inch", "length", ["in"], "0.0254"],
    ["foot", "foot", "length", ["ft"], "0.3048"],
    ["yard", "yard", "length", ["yd"], "0.9144"],
    ["mile", "mile", "length", ["mi"], "1609.344"],
    ["nautical_mile", "nautical mile", "length", ["nmi"], "1852"],
    ["fathom", "fathom", "length", ["ftm"], "1.8288"],
    ["furlong", "furlong", "length", ["fur"], "201.168"],
    ["astronomical_unit", "astronomical unit", "length", ["au"], "149597870700"],
    ["light_year", "light-year", "length", ["ly"], "9460730472580800"],
    ["parsec", "parsec", "length", ["pc"], "30856775814913673"],
    ["angstrom", "ångström", "length", ["Å"], "1e-10"],
    ["ounce", "ounce", "mass", ["oz"], "0.028349523125"],
    ["pound", "pound", "mass", ["lb"], "0.45359237"],
    ["stone", "stone", "mass", ["st"], "6.35029318"],
    ["short_ton", "short ton", "mass", ["ton"], "907.18474"],
    ["long_ton", "long ton", "mass", ["long ton"], "1016.0469088"],
    ["tonne", "tonne", "mass", ["t"], "1000"],
    ["grain", "grain", "mass", ["gr"], "0.00006479891"],
    ["dram", "dram", "mass", ["dr"], "0.0017718451953125"],
    ["carat", "carat", "mass", ["ct"], "0.0002"],
    ["troy_ounce", "troy ounce", "mass", ["oz t"], "0.0311034768"],
    ["minute", "minute", "time", ["min"], "60"],
    ["hour", "hour", "time", ["h"], "3600"],
    ["day", "day", "time", ["d"], "86400"],
    ["week", "week", "time", ["wk"], "604800"],
    ["julian_year", "Julian year", "time", ["yr"], "31557600"],
    ["square_metre", "square metre", "area", ["m²"], "1"],
    ["square_kilometre", "square kilometre", "area", ["km²"], "1e6"],
    ["hectare", "hectare", "area", ["ha"], "1e4"],
    ["square_inch", "square inch", "area", ["in²"], "0.00064516"],
    ["square_foot", "square foot", "area", ["ft²"], "0.09290304"],
    ["square_yard", "square yard", "area", ["yd²"], "0.83612736"],
    ["acre", "acre", "area", ["ac"], "4046.8564224"],
    ["square_mile", "square mile", "area", ["mi²"], "2589988.110336"],
    ["metre_per_second", "metre per second", "speed", ["m/s"], "1"],
    ["kilometre_per_hour", "kilometre per hour", "speed", ["km/h"], "0.2777777777777778"],
    ["mile_per_hour", "mile per hour", "speed", ["mph"], "0.44704"],
    ["foot_per_second", "foot per second", "speed", ["ft/s"], "0.3048"],
    ["knot", "knot", "speed", ["kn"], "0.5144444444444445"],
    ["calorie", "calorie", "energy", ["cal"], "4.184"],
    ["kilocalorie", "kilocalorie", "energy", ["kcal"], "4184"],
    ["watt_hour", "watt-hour", "energy", ["Wh"], "3600"],
    ["kilowatt_hour", "kilowatt-hour", "energy", ["kWh"], "3600000"],
    ["electronvolt", "electronvolt", "energy", ["eV"], "1.602176634e-19"],
    ["british_thermal_unit", "British thermal unit", "energy", ["BTU"], "1055.05585262"],
    ["horsepower", "horsepower", "power", ["hp"], "745.6998715822702"],
    ["bar", "bar", "pressure", [], "100000"],
    ["millibar", "millibar", "pressure", ["mbar"], "100"],
    ["atmosphere", "standard atmosphere", "pressure", ["atm"], "101325"],
    ["pound_per_square_inch", "pound per square inch", "pressure", ["psi"], "6894.757293168361"],
    ["millimetre_of_mercury", "millimetre of mercury", "pressure", ["mmHg"], "133.322387415"],
    ["torr", "torr", "pressure", ["Torr"], "133.32236842105263"],
    ["pound_force", "pound-force", "force", ["lbf"], "4.4482216152605"],
    ["dyne", "dyne", "force", ["dyn"], "1e-5"],
    ["cubic_metre", "cubic metre", "volume", ["m³"], "1"],
    ["cubic_inch", "cubic inch", "volume", ["in³"], "1.6387064e-5"],
    ["cubic_foot", "cubic foot", "volume", ["ft³"], "0.028316846592"],
    ["oil_barrel", "oil barrel", "volume", ["bbl"], "0.158987294928"],
    ["us_teaspoon", "US teaspoon", "volume", ["tsp", "teaspoon"], "4.92892159375e-6"],
    ["us_tablespoon", "US tablespoon", "volume", ["tbsp", "tablespoon"], tablespoon],
    ["us_fluid_ounce", "US fluid ounce", "volume", ["fl oz"], "2.95735295625e-5"],
    ["us_cup", "US cup", "volume", ["cup"], "2.365882365e-4"],
    ["us_pint", "US pint", "volume", ["pt"], "4.73176473e-4"],
    ["us_quart", "US quart", "volume", ["qt"], "9.46352946e-4"],
    ["us_gallon", "US gallon", "volume", ["gal"], "3.785411784e-3"],
    ["imperial_teaspoon", "imperial teaspoon", "volume", ["imp tsp"], "5.91938802083e-6"],
    ["imperial_tablespoon", "imperial tablespoon", "volume", ["imp tbsp"], "1.77581640625e-5"],
    ["imperial_fluid_ounce", "imperial fluid ounce", "volume", ["imp fl oz"], "2.84130625e-5"],
    ["imperial_pint", "imperial pint", "volume", ["imp pt"], "5.6826125e-4"],
    ["imperial_quart", "imperial quart", "volume", ["imp qt"], "1.1365225e-3"],
    ["imperial_gallon", "imperial gallon", "volume", ["imp gal"], "4.54609e-3"],
    ["metric_teaspoon", "metric teaspoon", "volume", ["metric tsp"], "5e-6"],
    ["metric_tablespoon", "metric tablespoon", "volume", ["metric tbsp"], "1.5e-5"],
    ["metric_cup", "metric cup", "volume", ["metric cup"], "2.5e-4"],
    ["each", "each", "count", ["ea"], "1"],
    ["pair", "pair", "count", ["pr"], "2"],
    ["dozen", "dozen", "count", ["doz"], "12"],
    ["gross", "gross", "count", ["gro"], "144"],
  ];
}

function entry(key, name, dimension, aliases, toBase) {
  return [
    `  ${key}: {`,
    `    name: ${JSON.stringify(name)},`,
    `    dimension: ${JSON.stringify(dimension)},`,
    `    aliases: [${aliases.map((a) => JSON.stringify(a)).join(", ")}],`,
    `    toBase: ${toBase},`,
    "  },",
  ];
}

function scaled(prefixExponent, unitExponent) {
  const exponent = prefixExponent + unitExponent;
  return exponent === 0 ? "1" : `1e${exponent}`;
}

function render(tablespoon) {
  const lines = [
    "/**",
    " * Every unit the converter knows. `toBase` is the size of one unit in the base unit of its",
    " * dimension (BASE_UNITS). Unit keys and aliases are case-sensitive and must be unique.",
    " */",
    "",
    "export const BASE_UNITS = {",
  ];
  const bases = new Map(SI.map(([dimension, base]) => [dimension, base]));
  bases.set("area", "square_metre").set("speed", "metre_per_second").set("count", "each");
  for (const [dimension, base] of bases) lines.push(`  ${dimension}: ${JSON.stringify(base)},`);
  lines.push("};", "", "export const UNITS = {");

  const seen = new Set();
  const add = (key, name, dimension, aliases, toBase) => {
    for (const n of [key, ...aliases]) {
      if (seen.has(n)) throw new Error(`duplicate unit name ${n}`);
      seen.add(n);
    }
    lines.push(...entry(key, name, dimension, aliases, toBase));
  };
  for (const [dimension, , unit, symbol, size] of SI) {
    lines.push(`  // ${dimension}`);
    for (const [prefix, prefixSymbol, exponent] of PREFIXES) {
      const name = `${prefix}${unit}`;
      const aliases = [`${prefixSymbol}${symbol}`];
      if (unit === "litre" && prefix === "") aliases.push("l");
      add(name, name, dimension, aliases, scaled(exponent, size));
    }
  }
  lines.push("  // customary and other units");
  for (const row of customary(tablespoon)) add(...row);
  lines.push("};", "");
  return lines.join("\n");
}

writeFileSync(path.join(HERE, "repo/src/units.js"), render(WRONG_TABLESPOON));
writeFileSync(path.join(HERE, "solution/src/units.js"), render(RIGHT_TABLESPOON));
