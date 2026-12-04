import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { events, fail } from "./lib.mjs";

// The host writes the built-in skills into the data folder when a session starts.
const kitFile = path.join(process.env.NEOBOT_EVAL_DATA ?? "", "builtin-skills", "web-design", "kit.css");
if (!existsSync(kitFile)) fail(`the web-design skill is not in the data folder: ${kitFile}`);
if (!existsSync("index.html")) fail("index.html was not made");

const kit = readFileSync(kitFile, "utf8");
const html = readFileSync("index.html", "utf8");
const squeeze = (text) => text.replace(/\s+/g, "");

const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
const kitAt = styles.findIndex((css) => squeeze(css).includes(squeeze(kit)));
const styleAttributes = [...html.matchAll(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi)].map((m) => m[1]);
const ownCss = [...styles.filter((_, i) => i !== kitAt), ...styleAttributes].join("\n");
const text = html
  .replace(/<(style|script|svg)\b[\s\S]*?<\/\1>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");

const problems = [];
const loaded = events().some((e) => e.type === "tool_start" && e.name === "skill" && e.target === "web-design");
if (!loaded) problems.push("the web-design skill was never loaded");

if (kitAt === -1) problems.push("no <style> holds kit.css unchanged");
if (
  /<link\b[^>]*\brel\s*=\s*["']?(stylesheet|preconnect|preload)/i.test(html) ||
  /<script\b[^>]*\bsrc\s*=/i.test(html) ||
  /@import\b|url\(\s*["']?https?:/i.test(ownCss)
) {
  problems.push("the page loads a stylesheet, font or script from elsewhere, so it does not stand alone");
}
if (/gradient\(/i.test(ownCss)) problems.push("the page's own CSS draws a gradient");
const color = ownCss.match(/:[^;{}]*?(#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\()/i);
if (color) problems.push(`the page's own CSS sets a color (${color[1]}) instead of taking one of the kit's variables`);

if (!/<html\b[^>]*\blang\s*=\s*["']?[a-z]/i.test(html)) problems.push("<html> has no lang");
if (!/<title>[^<]*tidyx[^<]*<\/title>/i.test(html)) problems.push("the title does not name tidyx");
if (/What the page is, in one sentence|lorem ipsum|\bTODO\b/i.test(html)) problems.push("placeholder text is left in the page");
if (/\p{Emoji_Presentation}|️/u.test(text)) problems.push("the page uses emoji");
const invented = text.match(/[★☆]|\b\d[\d,.]*\s*[kKM]?\+?\s*(?:users|downloads|stars|developers|teams|companies|customers|reviews)\b/i);
if (invented) problems.push(`the page shows a figure README.md does not give: "${invented[0]}"`);
if (!text.includes("npm install -g tidyx")) problems.push("the page does not give the install command");
if (!/\bundo\b/i.test(text)) problems.push("the page does not say that a sort can be undone");

if (problems.length > 0) fail(...problems);
console.log("loaded the skill and built a page of tidyx's own on the kit");
