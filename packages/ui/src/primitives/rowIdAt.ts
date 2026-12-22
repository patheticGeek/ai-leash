// The row of a `TreeRows` or `RowList` an event happened on, for a handler
// on a container around the list (a drag, F2 or Delete): the innermost row
// around `target`, null outside any.
export function rowIdAt(target: EventTarget | null): string | null {
  const frame = (target as Element | null)?.closest?.<HTMLElement>(
    "[data-row-frame]",
  );
  return frame?.dataset.rowFrame ?? null;
}
