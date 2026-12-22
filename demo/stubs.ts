// The real modules read server environment variables. Nothing in the demo calls these.
export const config = {} as any;
export const llmJson = async () => null;
export const llmAvailable = () => false;
export const llmProviders: string[] = [];
