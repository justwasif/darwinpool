import { AgentMode, HederaLangchainToolkit, coreAccountPlugin, coreConsensusPlugin, coreTokenPlugin, coreEVMPlugin, type Plugin } from 'hedera-agent-kit';
import type { Client } from '@hashgraph/sdk';
export interface AgentKitBridgeOptions { allowedTools: string[]; plugins?: Plugin[]; authorize: (tool: string, args: unknown) => Promise<boolean> }
export class HederaAgentKitBridge {
  readonly toolkit: HederaLangchainToolkit;
  constructor(readonly client: Client, readonly options: AgentKitBridgeOptions) {
    if (!client.operatorAccountId) throw new Error('Agent Kit requires a configured operator/agent client');
    if (options.allowedTools.length === 0) throw new Error('An explicit tool allowlist is required');
    this.toolkit = new HederaLangchainToolkit({ client, configuration: {
      tools: options.allowedTools, plugins: [coreAccountPlugin, coreConsensusPlugin, coreTokenPlugin, coreEVMPlugin, ...(options.plugins ?? [])],
      context: { mode: AgentMode.AUTONOMOUS, accountId: client.operatorAccountId.toString() },
    } });
  }
  listTools(): { name: string; description: string; schema: unknown }[] { return this.toolkit.getTools().filter((tool) => this.options.allowedTools.includes(tool.name)).map(({ name, description, schema }) => ({ name, description, schema })); }
  async execute(name: string, args: unknown) {
    const tool = this.toolkit.getTools().find((candidate) => candidate.name === name && this.options.allowedTools.includes(name));
    if (!tool) throw new Error(`Tool is not allowed: ${name}`);
    const parsed = tool.schema.parse(args);
    if (!await this.options.authorize(name, parsed)) throw new Error('Agent action blocked by spending/approval guardrail');
    return tool.invoke(parsed);
  }
}
