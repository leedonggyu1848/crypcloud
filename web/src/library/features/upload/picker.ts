let activePicker: HTMLInputElement | null = null;

export function pickFiles(
  directory: boolean,
  onFiles: (files: File[]) => void,
) {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.multiple = !directory;
  if (directory) picker.webkitdirectory = true;
  activePicker = picker;
  const finish = () => {
    if (activePicker === picker) activePicker = null;
  };
  picker.addEventListener("change", () => {
    const files = [...(picker.files ?? [])];
    finish();
    if (files.length) onFiles(files);
  });
  picker.addEventListener("cancel", finish);
  picker.click();
}
