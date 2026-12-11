// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** One message to show, as `FieldError` takes it. */
export interface ErrorMessage {
  readonly message: string;
}

/**
 * Returns the messages of the errors a validator left: a string, an issue with a `message`, or
 * an array of either.
 */
export function errorMessages(errors: readonly unknown[]): ErrorMessage[] {
  const messages: ErrorMessage[] = [];
  const visit = (error: unknown): void => {
    if (Array.isArray(error)) {
      for (const item of error) visit(item);
    } else if (typeof error === "string" && error !== "") {
      messages.push({ message: error });
    } else if (typeof error === "object" && error !== null && "message" in error) {
      const { message } = error;
      if (typeof message === "string" && message !== "") messages.push({ message });
    }
  };
  for (const error of errors) visit(error);
  return messages;
}
