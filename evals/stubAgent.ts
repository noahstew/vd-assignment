import type { Agent } from "../server/types.js";

/** Placeholder until the real agent exists (F3): calls no tools and gives a fixed reply, so the baseline shows what fails. */
export const stubAgent: Agent = async () => ({
  reply: "Stub agent: the real agent is built in F3.",
  toolCalls: [],
});
