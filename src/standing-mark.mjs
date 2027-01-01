// standing-mark.mjs — THE MARK THAT STANDS UNDER A NAME, OR NONE (POS-1927).
//
// A door that takes a mark's name from somebody asks here. The store keeps a row for every mark there ever was, so a lookup by
// name alone finds the ones that have left too, and a door that looks at what it found can end up telling them apart from a name
// nobody left. Asked here, it finds the mark that stands or nothing, and has nothing to tell apart.
//
// Who may know more asks elsewhere, by name: the maker of a mark they took out themselves (makers-own-words.mjs), and whoever
// still holds a thing that left (held-view.mjs § goneThing). test/one-answer-for-a-name.test.mjs holds every other lookup by name.

/** `columns` of the mark standing under `id`, or null. `client` is anything with a pg `query`. */
export async function standingMark(client, id, columns = "slug") {
  return (await client.query(`SELECT ${columns} FROM marks WHERE slug = $1 AND status = 'standing'`, [String(id)])).rows[0] ?? null;
}
