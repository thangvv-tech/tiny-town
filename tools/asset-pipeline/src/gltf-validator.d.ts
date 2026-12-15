declare module 'gltf-validator' {
  interface Message {
    code: string;
    severity: number;
    message: string;
    pointer?: string;
  }
  interface Report {
    validatorVersion: string;
    issues: { numErrors: number; numWarnings: number; numInfos: number; messages: Message[] };
  }
  interface Options {
    uri?: string;
    maxIssues?: number;
    ignoredIssues?: string[];
    externalResourceFunction?: (uri: string) => Promise<Uint8Array>;
  }
  const validator: { validateBytes(data: Uint8Array, options?: Options): Promise<Report> };
  export default validator;
}
