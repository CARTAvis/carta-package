'use strict';

class AppError extends Error {
  constructor(code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.code = code;
    this.details = options.details || {};
  }
}

function asAppError(error, fallbackCode = 'UNEXPECTED_ERROR') {
  if (error instanceof AppError) return error;
  return new AppError(fallbackCode, error instanceof Error ? error.message : String(error), {
    cause: error instanceof Error ? error : undefined,
  });
}

module.exports = { AppError, asAppError };
