export const API_VERSION = "v2";

export function endpoint(path) {
  return `https://api.vendor.example/${API_VERSION}/${path}`;
}
