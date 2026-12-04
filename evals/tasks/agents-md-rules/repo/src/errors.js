/** An error reported to callers of cartkit. `code` is stable; `message` is for people. */
export class AppError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}
