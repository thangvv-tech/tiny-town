import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import validator from 'gltf-validator';
import { loadOptimized } from './optimize.ts';
import { P, log, writeJson } from './util.ts';

export interface ValidationRecord {
  id: string;
  validator: string;
  errors: number;
  warnings: number;
  infos: number;
  messages: { code: string; severity: number; message: string; pointer?: string }[];
}

/** Khronos glTF-Validator over every processed GLB. Severity: 0 error, 1 warning, 2 info, 3 hint. */
export async function validateAll() {
  const out: Record<string, ValidationRecord> = {};
  let bad = 0;
  for (const rec of Object.values(loadOptimized())) {
    const bytes = new Uint8Array(readFileSync(join(P.assets, rec.output)));
    const report = await validator.validateBytes(bytes, {
      uri: rec.output,
      maxIssues: 50,
      // Meshopt-compressed buffers can't be decoded by the validator; that is expected, not a defect.
      ignoredIssues: ['UNSUPPORTED_EXTENSION', 'BUFFER_VIEW_TOO_BIG'],
      externalResourceFunction: () => Promise.reject(new Error('external resources not allowed in GLB')),
    });
    const issues = report.issues;
    out[rec.id] = {
      id: rec.id,
      validator: `${report.validatorVersion}`,
      errors: issues.numErrors,
      warnings: issues.numWarnings,
      infos: issues.numInfos,
      messages: issues.messages.filter((m: { severity: number }) => m.severity <= 1),
    };
    if (issues.numErrors) {
      bad++;
      log(`INVALID ${rec.id}: ${issues.messages.map((m: { code: string }) => m.code).join(', ')}`);
    }
  }
  writeJson(join(P.manifests, 'validation.json'), out);
  log(`validate: ${Object.keys(out).length} files, ${bad} with errors`);
  if (bad) process.exitCode = 1;
}
