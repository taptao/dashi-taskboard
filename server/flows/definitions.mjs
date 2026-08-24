// 内置 Flow 定义及版本快照。第一阶段只有一个 research-execution 定义，
// 使用内部注册接口；等第二个独立 Flow 证明协议可复用后再开放插件贡献协议。

import { contentHashOf, validateFlowDefinition } from "./domain.mjs";

export const RESEARCH_EXECUTION_FLOW_ID = "research-execution";

export const RESEARCH_EXECUTION_VERSION = 1;

export function researchExecutionDefinition() {
  return {
    pluginId: "builtin",
    flowId: RESEARCH_EXECUTION_FLOW_ID,
    version: RESEARCH_EXECUTION_VERSION,
    title: "Research → Execution",
    description: "线索经 Research Wave 整理成提案，人工立项后由 Execution Wave 执行并验收。",
    nodes: [
      {
        id: "source",
        role: "source",
        title: "来源",
        description: "手动输入或数据源进入的线索",
        trigger: { type: "manual", description: "用户向 Research Wave 手动输入线索" },
        inputTypes: [],
        outputTypes: ["clue"],
      },
      {
        id: "research",
        role: "process",
        title: "Research Wave",
        description: "收集线索、运行 Codex 研究执行器、产出提案 Artifact",
        capabilityId: "wave:research",
        trigger: { type: "manual", description: "用户触发或定时调度运行" },
        inputTypes: ["clue"],
        outputTypes: ["proposal"],
      },
      {
        id: "gate",
        role: "gate",
        title: "立项 Gate",
        description: "人工批准 promote_task 后任务进入 todo",
        capabilityId: "wave:review",
        trigger: { type: "event", description: "Wave Run 完成并等待审批" },
        inputTypes: ["proposal"],
        outputTypes: ["task"],
      },
      {
        id: "task",
        role: "task",
        title: "Task",
        description: "承载研究结果的 backlog 任务，批准后成为可执行任务",
        capabilityId: "task",
        trigger: { type: "upstream", description: "立项 Gate 批准后推进" },
        inputTypes: ["task"],
        outputTypes: ["task"],
      },
      {
        id: "execution",
        role: "process",
        title: "Execution Wave",
        description: "执行 Wave 认领 todo 任务并产出结果",
        capabilityId: "wave:execution",
        trigger: { type: "event", description: "任务进入 todo 后可运行" },
        inputTypes: ["task"],
        outputTypes: ["deliverable"],
      },
    ],
    edges: [
      { id: "source-to-research", from: "source", to: "research", condition: "always", label: "输入线索" },
      { id: "research-to-gate", from: "research", to: "gate", condition: "success", label: "提案" },
      { id: "gate-to-research", from: "gate", to: "research", condition: "rejected", label: "拒绝重试" },
      { id: "gate-to-task", from: "gate", to: "task", condition: "approved", label: "立项" },
      { id: "task-to-execution", from: "task", to: "execution", condition: "always", label: "todo" },
    ],
  };
}

/** 返回已校验的内置定义列表，便于注册到 FlowStore。 */
export function builtinFlowDefinitions() {
  const definitions = [researchExecutionDefinition()];
  for (const definition of definitions) {
    validateFlowDefinition(definition);
    definition.contentHash = contentHashOf(definition);
  }
  return definitions;
}
