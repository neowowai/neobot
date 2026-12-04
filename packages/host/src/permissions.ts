import type { PermissionDecision, PermissionMode, PermissionRequest } from "@neobot/protocol";
import type { ToolAccess } from "./tools/types";
import type { Workspace } from "./workspace";

export type Approver = (request: PermissionRequest) => Promise<PermissionDecision>;

/** A session's permission rules. Guest sessions for other people's avatars get a stricter instance of this. */
export class PermissionPolicy {
  private readonly alwaysAllowed = new Set<string>();
  private current: PermissionMode;
  /** The mode an approved plan goes back to: the last one that was not plan mode. */
  private beforePlan: PermissionMode;

  /** `remembered` is what the user already always allows here; `onRemember` hears of each addition. */
  constructor(
    mode: PermissionMode,
    remembered: Iterable<string> = [],
    private readonly onRemember: (rule: string) => void = () => {},
  ) {
    for (const rule of remembered) this.alwaysAllowed.add(rule);
    this.current = mode;
    this.beforePlan = mode === "plan" ? "ask" : mode;
  }

  get mode(): PermissionMode {
    return this.current;
  }

  set mode(mode: PermissionMode) {
    if (mode !== "plan") this.beforePlan = mode;
    this.current = mode;
  }

  /** Ends plan mode, as the user's approval of a plan does, and returns the mode now in force. */
  leavePlan(): PermissionMode {
    this.current = this.beforePlan;
    return this.current;
  }

  /**
   * Why a call may not run at all in this mode, whatever the user would answer; null when it may
   * run, perhaps after asking. In plan mode nothing that could change anything runs.
   */
  refusal(access: ToolAccess): string | null {
    if (this.current !== "plan") return null;
    const changes =
      access.kind === "edit" || access.kind === "computer" || ((access.kind === "exec" || access.kind === "connector") && !access.readOnly);
    return changes ? `Not run: plan mode is on, and this would change something (${access.summary}). Put it in the plan instead.` : null;
  }

  async needsApproval(access: ToolAccess, workspace: Workspace): Promise<boolean> {
    // A plan is the user's to approve in every mode it can be presented in.
    if (access.kind === "plan") return true;
    if (this.mode === "bypass") return false;
    switch (access.kind) {
      case "read":
        return !(await everyPath(access.paths, (p) => workspace.readable(p)));
      case "edit":
        // Git runs its hooks and obeys its config later, as the user and outside the sandbox.
        if (await somePath(access.paths, (p) => workspace.guards(p))) return true;
        return !(this.mode === "accept-edits" && (await everyPath(access.paths, (p) => workspace.contains(p))));
      case "browser":
        // A page loaded from a file shows that file, so it is allowed where reading the file is.
        if (access.paths.length > 0 && (await everyPath(access.paths, (p) => workspace.readable(p)))) return false;
        return !(access.readOnly || this.remembered(access));
      case "exec":
        // Held by the sandbox, a command can do no more than the file edits this mode already lets through.
        if (access.sandboxed && this.mode === "accept-edits") return false;
        return !(access.readOnly || this.remembered(access));
      case "connector":
      case "computer":
      case "web":
        return !(access.readOnly || this.remembered(access));
      case "memory":
        // A note is read by every later task, so no mode but bypass keeps one unasked.
        return !this.remembered(access);
    }
  }

  /** Whether an "allow always" answer to this call would be kept (see rememberAllow), not taken as a plain "allow". */
  canRemember(access: ToolAccess): boolean {
    if (access.kind === "edit") return this.mode === "ask";
    return access.kind !== "read" && access.kind !== "plan" && access.ruleKey !== undefined;
  }

  /**
   * Applies an "allow always" answer: commands remember their prefix, connector tools their
   * name, browser pages their site, computer actions their app, and file edits switch on
   * accept-edits. Where canRemember says no it is a plain "allow".
   */
  rememberAllow(access: ToolAccess): void {
    if (!this.canRemember(access)) return;
    if (access.kind === "edit") {
      this.mode = "accept-edits";
    } else if (access.ruleKey && !this.alwaysAllowed.has(access.ruleKey)) {
      this.alwaysAllowed.add(access.ruleKey);
      this.onRemember(access.ruleKey);
    }
  }

  /** Takes back an "always allow". */
  forget(rule: string): void {
    this.alwaysAllowed.delete(rule);
  }

  private remembered(access: ToolAccess): boolean {
    return access.ruleKey !== undefined && this.alwaysAllowed.has(access.ruleKey);
  }
}

async function everyPath(paths: string[], test: (p: string) => Promise<boolean>): Promise<boolean> {
  for (const p of paths) if (!(await test(p))) return false;
  return true;
}

async function somePath(paths: string[], test: (p: string) => Promise<boolean>): Promise<boolean> {
  for (const p of paths) if (await test(p)) return true;
  return false;
}
