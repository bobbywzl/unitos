// The most a pasted article may hold (SPEC.md §15), in a module without the
// model clients: the dialog reads it in the browser, the tidy pass on the server.
export const MAX_PASTE_CHARS = 400_000;

// Words pasted into the dialog's link field queue as a pasted article from
// this length on; shorter words stay in the field as typed.
export const MIN_FIELD_PASTE_CHARS = 200;
