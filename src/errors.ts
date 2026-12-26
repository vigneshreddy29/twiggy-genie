/** An expected refusal. `code` is for programs, `message` for people, `hint` says what to do next. */
export class AppError extends Error {
  code: string; hint: string; details: Record<string, unknown>;
  constructor(code: string, message: string, hint = '', details: Record<string, unknown> = {}) {
    super(message);
    this.code = code; this.hint = hint; this.details = details;
  }
}
