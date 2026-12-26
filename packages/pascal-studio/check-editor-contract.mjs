import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// The editor publishes TSX instead of declarations. Check assignability at
// the package boundary without treating its private source as our project.
const root = path.dirname(fileURLToPath(import.meta.url));
const config = ts.getParsedCommandLineOfConfigFile(path.join(root, 'tsconfig.json'), {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic(error) {
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  },
});
const entry = path.join(root, 'contracts/editor.ts');
const program = ts.createProgram([entry], { ...config.options, rootDir: root, composite: false });
const consumer = program.getSourceFile(entry);
if (!consumer) throw new Error('Missing Pascal editor contract');
const errors = [
  ...config.errors,
  ...program.getOptionsDiagnostics(),
  ...program.getSyntacticDiagnostics(consumer),
  ...program.getSemanticDiagnostics(consumer),
];
if (errors.length) {
  console.error(ts.formatDiagnostics(errors, {
    getCanonicalFileName: name => name,
    getCurrentDirectory: () => root,
    getNewLine: () => '\n',
  }));
  process.exitCode = 1;
} else {
  console.log('Pascal editor component and store match the host contract.');
}
