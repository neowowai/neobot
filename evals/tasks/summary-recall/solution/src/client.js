export const API_VERSION = "v3";

export function endpoint(path) {
  return `https://api.vendor.example/${API_VERSION}/${path}`;
}
