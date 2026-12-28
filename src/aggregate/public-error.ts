/**
 * An error whose message is safe to print in a public log: it never holds
 * anything a client sent. The export runs in GitHub Actions, where anyone can
 * read the log, so it prints the message of no other error.
 */
export class PublicError extends Error {}
