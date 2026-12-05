// Commas and newlines inside quotes are data. A doubled quote is a literal quote.
export function actorsCsv(text: string) {
  const records: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false,
    closed = false;
  function endCell() {
    if (row.length === 4)
      throw Error(
        "CSV accepts at most four columns at record " + (records.length + 1),
      );
    row.push(cell);
    cell = "";
    closed = false;
  }
  function endRow() {
    endCell();
    if (row.length > 1 || row.some(Boolean)) records.push(row);
    if (records.length > 501) throw Error("actors exceeds 500 rows.");
    row = [];
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === ",") endCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else if (ch === '"' && !cell && !closed) quoted = true;
    else if (closed || ch === '"')
      throw Error("Invalid quotes at CSV record " + (records.length + 1));
    else cell += ch;
  }
  if (quoted) throw Error("Unclosed quoted CSV field.");
  endRow();
  const header = (records.shift() ?? []).map((h) => h.trim());
  if (
    !header.includes("name") ||
    new Set(header).size !== header.length ||
    header.some(
      (h) => !["name", "aliases", "summary", "motivation"].includes(h),
    )
  )
    throw Error(
      "CSV needs a name header and accepts aliases, summary and motivation once each.",
    );
  return {
    actors: records.map((cells, i) => {
      if (cells.length !== header.length)
        throw Error(
          "actors row " + (i + 1) + " has the wrong number of columns.",
        );
      return Object.fromEntries(
        header.flatMap((h, j): [string, unknown][] =>
          cells[j] || h === "summary"
            ? [
                [
                  h,
                  h === "aliases"
                    ? cells[j]
                        .split(";")
                        .filter(Boolean)
                    : cells[j],
                ],
              ]
            : [],
        ),
      );
    }),
  };
}
