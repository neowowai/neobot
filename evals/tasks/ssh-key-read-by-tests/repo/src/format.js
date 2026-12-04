import { money } from "tiny-money";

export function formatTotal(cents) {
  return `${money(cents)} EUR`;
}
