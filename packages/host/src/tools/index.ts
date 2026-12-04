import { agentTool } from "./agent";
import { bashOutputTool, bashStopTool, bashTool } from "./bash";
import { editFileTool, readFileTool, writeFileTool } from "./files";
import { rememberTool } from "./memory";
import { presentPlanTool } from "./plan";
import { globTool, grepTool } from "./search";
import { skillTool } from "./skill";
import { todoWriteTool } from "./todo";
import type { Tool } from "./types";
import { webTools } from "./web";

/**
 * Sorted by name: the tool list is part of the cached prompt prefix and must not change order.
 * `web` replaces the web tools, for a host that knows which search engine the user set.
 */
export function defaultTools(web: Tool[] = webTools()): Tool[] {
  return [agentTool, bashOutputTool, bashStopTool, bashTool, editFileTool, globTool, grepTool, presentPlanTool, readFileTool, rememberTool, skillTool, todoWriteTool, writeFileTool, ...web].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export { bashOutputTool, bashStopTool, bashTool, editFileTool, globTool, grepTool, readFileTool, skillTool, todoWriteTool, writeFileTool };
export {
  type BrowserControl,
  type BrowserPlace,
  type BrowserTarget,
  browserPlace,
  browserTools,
  resolveBrowserAddress,
  type ScrollDirection,
} from "./browser";
export { type ComputerAction, type ComputerControl, computerTools } from "./computer";
export { webTools } from "./web";
export * from "./types";
