export class AiError extends Error {
  constructor(message, kind = "api") {
    super(message);
    this.name = "AiError";
    this.kind = kind;
  }
}
