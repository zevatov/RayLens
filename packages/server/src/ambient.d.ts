declare module 'gltf-validator' {
  export function validateBytes(data: Uint8Array, options?: Record<string, unknown>): Promise<{
    issues?: {
      numErrors?: number;
      numWarnings?: number;
      numInfos?: number;
      numHints?: number;
      messages?: Array<{ code: string; message: string; severity: number; pointer?: string }>;
    };
  }>;
}
