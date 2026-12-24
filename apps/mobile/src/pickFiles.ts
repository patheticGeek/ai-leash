// Kept while Android's picker is open: nothing else holds on to it.
let input: HTMLInputElement | null = null;

/** The files the user picks in Android's own picker; none if they don't. */
export function pickFiles(accept = ""): Promise<File[]> {
  return new Promise((resolve) => {
    const picker = document.createElement("input");
    input = picker;
    picker.type = "file";
    picker.multiple = true;
    picker.accept = accept;
    const end = () => {
      if (input === picker) input = null;
      resolve([...(picker.files ?? [])]);
    };
    picker.addEventListener("change", end);
    picker.addEventListener("cancel", end);
    picker.click();
  });
}
