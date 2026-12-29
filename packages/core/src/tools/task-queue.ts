import type { ToolHandler } from "./registry.js";
import type { AgentContext } from "../types/agent-context.js";

/**
 * Layer 6 — Task Queue
 *
 * Runs long operations in the background while the agent polls for the result. Tasks live
 * in process memory: they are lost on restart and are only visible to the instance that
 * started them.
 */

export type TaskStatus = "running" | "completed" | "failed";

export interface Task {
  readonly id: string;
  readonly taskName: string;
  readonly submittedAt: string;
  readonly status: TaskStatus;
  readonly completedAt: string | null;
  readonly result: unknown;
  readonly error: string | null;
}

interface StoredTask {
  task: Task;
  readonly owner: string;
  /** Unix time in milliseconds after which the task is forgotten. Set when it finishes. */
  expiresAt: number;
}

/** Tasks kept at once. Agents choose how many they start, so the number has to be bounded. */
const MAX_TASKS = 1000;

export class InMemoryTaskQueue {
  private readonly storedTasks = new Map<string, StoredTask>();

  constructor(
    private readonly retentionSeconds: number = 86_400,
    private readonly timeoutMs: number = 300_000,
  ) {}

  /** Start a task. Returns its record immediately, or null if too many are running. */
  enqueue(
    taskName: string,
    input: Record<string, unknown>,
    handler: ToolHandler,
    context: AgentContext,
  ): Task | null {
    this.forgetExpiredTasks();
    if (this.storedTasks.size >= MAX_TASKS && !this.forgetOldestFinishedTask()) return null;

    const task: Task = {
      id: crypto.randomUUID(),
      taskName,
      submittedAt: new Date().toISOString(),
      status: "running",
      completedAt: null,
      result: null,
      error: null,
    };
    const storedTask: StoredTask = { task, owner: ownerOf(context), expiresAt: Infinity };
    this.storedTasks.set(task.id, storedTask);
    void this.run(storedTask, () => handler(input, context));
    return task;
  }

  /** Get a task that was started by the same caller. */
  getTask(id: string, context: AgentContext): Task | null {
    this.forgetExpiredTasks();
    const storedTask = this.storedTasks.get(id);
    return storedTask?.owner === ownerOf(context) ? storedTask.task : null;
  }

  private async run(storedTask: StoredTask, start: () => unknown): Promise<void> {
    let outcome: Pick<Task, "status" | "result" | "error">;
    try {
      const result = await withTimeout(Promise.resolve().then(start), this.timeoutMs);
      outcome = { status: "completed", result: result ?? null, error: null };
    } catch (error) {
      console.error(`[@agent-friendly/core] Task "${storedTask.task.taskName}" failed:`, error);
      const message = error instanceof TaskTimeoutError ? error.message : "The task failed.";
      outcome = { status: "failed", result: null, error: message };
    }
    storedTask.task = { ...storedTask.task, ...outcome, completedAt: new Date().toISOString() };
    storedTask.expiresAt = Date.now() + this.retentionSeconds * 1000;
  }

  private forgetExpiredTasks(): void {
    const now = Date.now();
    for (const [id, { expiresAt }] of this.storedTasks) {
      if (expiresAt <= now) this.storedTasks.delete(id);
    }
  }

  /** Make room for a new task. Returns false if all tasks are still running. */
  private forgetOldestFinishedTask(): boolean {
    for (const [id, { task }] of this.storedTasks) {
      if (task.status !== "running") return this.storedTasks.delete(id);
    }
    return false;
  }
}

/** Identifies the caller, so that one tenant or agent cannot read another's results. */
function ownerOf(context: AgentContext): string {
  const { tenantContext, verifiedIdentity } = context;
  return JSON.stringify([
    tenantContext?.tenantId ?? null,
    tenantContext?.userId ?? null,
    verifiedIdentity?.agentId ?? null,
  ]);
}

class TaskTimeoutError extends Error {}

async function withTimeout<Result>(work: Promise<Result>, timeoutMs: number): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new TaskTimeoutError(`The task did not finish within ${timeoutMs / 1000} seconds.`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
