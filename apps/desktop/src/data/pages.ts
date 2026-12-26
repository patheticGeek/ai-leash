/** Every page of what the host tells in pages, in order. A window's list comes
 * in one, which the host doesn't promise. */
export async function everyPage<Page extends { nextCursor?: string }>(
  read: (cursor: string | undefined) => Promise<Page>,
): Promise<Page[]> {
  const pages: Page[] = [];
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    pages.push(page);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return pages;
}
