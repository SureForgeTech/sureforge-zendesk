import { ZendeskAuthError } from "./auth.js";

/**
 * Reports a server that could not start and returns the exit code.
 *
 * A missing or invalid setting is the operator's to fix, so it is one line
 * that says what is wrong, without a stack trace. The line goes to stderr:
 * stdout carries only protocol messages while the server runs. Anything else
 * is a defect in the connector, and it is thrown again so its stack survives.
 */
export function reportStartupFailure(
  error: unknown,
  writeError: (line: string) => void = (line) => void process.stderr.write(line),
): number {
  if (!(error instanceof ZendeskAuthError)) throw error;
  // A message can quote a setting, and a setting can hold a line break.
  const reason = error.message.replace(/\s*[\r\n]+\s*/g, " ");
  writeError(
    `Zendesk connector could not start: ${reason} Fix the setting, then run it with --doctor to check the whole setup.\n`,
  );
  return 1;
}
