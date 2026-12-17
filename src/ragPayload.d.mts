export const RAG_INSTRUCTIONS: string;
export function buildCloudPayload(model: string, material: string): {
  model: string;
  messages: { role: "system" | "user"; content: string }[];
  stream: false;
};
