// Native TS7 helpers shared by the SDK test suites.
import { API } from 'typescript/sync';
import type { ScriptKind, SourceFile } from 'typescript/ast';
import type { Diagnostic, RawCompilerOptions } from 'typescript/sync';
import { createFileSystemLayer } from 'typescript/fs';

export const native = new API({ runExternalCode: true });
process.once('exit', () => native.close());

/** Parse with parent pointers; the returned AST is local and needs no remote lease. */
export function parseSource(fileName: string, text: string, scriptKind?: ScriptKind): SourceFile {
  const lease = native.createSourceFile(fileName, text, { scriptKind });
  try {
    return lease.sourceFile;
  } finally {
    lease.dispose();
  }
}

/** Typecheck virtual sources against the real repository, without temporary files. */
export function checkSources(
  files: ReadonlyMap<string, string>,
  compilerOptions: RawCompilerOptions,
): Array<Diagnostic> {
  const snapshot = native.createSnapshot({
    fileSystem: createFileSystemLayer([...files]),
    createPrograms: [{ rootFiles: [...files.keys()], compilerOptions }],
  });
  try {
    const program = snapshot.operation.createdPrograms[0];
    return [
      ...program.getGlobalDiagnostics(),
      ...program.getSyntacticDiagnostics(),
      ...program.getSemanticDiagnostics(),
    ];
  } finally {
    snapshot.dispose();
  }
}

/** Native syntax diagnostics, independent of the local AST representation. */
export function syntaxDiagnostics(fileName: string, text: string): ReadonlyArray<Diagnostic> {
  return native.transpileModule(text, { fileName, reportDiagnostics: true }).diagnostics ?? [];
}
