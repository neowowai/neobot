// Run before a release build: a release that came out unsigned, or not notarized, would be
// blocked on every other Mac, and electron-builder only warns about either.
import { execFileSync } from "node:child_process";

const env = process.env;
const problems = [];

const hasCertificateFile = Boolean(env.CSC_LINK);
let hasIdentity = false;
if (!hasCertificateFile) {
  try {
    hasIdentity = /Developer ID Application/.test(execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" }));
  } catch {
    hasIdentity = false;
  }
}
if (!hasCertificateFile && !hasIdentity) {
  problems.push(
    "No signing certificate. Install a \"Developer ID Application\" certificate in the keychain, or set CSC_LINK (a .p12 file or its base64) and CSC_KEY_PASSWORD.",
  );
}

const withApiKey = env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER;
const withAppleId = env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID;
const withProfile = env.APPLE_KEYCHAIN_PROFILE;
if (!withApiKey && !withAppleId && !withProfile) {
  problems.push(
    "No notarization credentials. Set APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER (an App Store Connect API key), " +
      "or APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID, or APPLE_KEYCHAIN_PROFILE.",
  );
}

if (!env.NEOBOT_UPDATE_URL) {
  console.warn("NEOBOT_UPDATE_URL is not set: this release will not be able to update itself.");
} else if (!/^https:\/\//.test(env.NEOBOT_UPDATE_URL)) {
  problems.push("NEOBOT_UPDATE_URL has to be an https address: updates are code, and must not travel in the clear.");
}

if (problems.length > 0) {
  console.error(`Cannot make a release:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  process.exit(1);
}
