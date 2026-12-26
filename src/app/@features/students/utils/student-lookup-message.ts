/**
 * What a student page says when the student in its address cannot be opened.
 *
 * The API answers a number nobody has and a student who was never this
 * advisor's in the same words (404), and explains a badly typed number (400). Those are
 * shown as they come. Anything else is a fault worth trying again.
 */
export function studentLookupMessage(error: unknown): string {
  const { status, error: body } = (error ?? {}) as {
    status?: number;
    error?: { message?: unknown };
  };
  if (status === 404 || status === 400) {
    const message = body?.message;
    if (typeof message === 'string' && message.trim()) return message;
    return 'We could not find that student. Check the registration number and try again.';
  }
  return 'We could not load this student just now. Please try again in a moment.';
}
