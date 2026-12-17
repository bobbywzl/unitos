// Stop on a running add (SPEC.md §15). The browser gives each add's request
// an id in this header; Stop writes the id to AddCancel, and the add's own
// request, which may run on another server instance, reads it between its
// stages. In a module without the database, so the browser reads it too.
export const ADD_ID_HEADER = "x-add-id";

/** The line an add the reader stopped ends on, as its `code`. */
export const ADD_STOPPED = "stopped";

export function isAddId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}
