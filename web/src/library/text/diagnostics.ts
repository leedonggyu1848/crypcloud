function checkAssignments(text: string, ini: boolean) {
  const valid = ini
    ? /^(?:\[[^\]]+\]|[^:=]+[:=].*|[;#].*)$/
    : /^(?:#.*|(?:export\s+)?[\w.-]+\s*=.*)$/;
  const line = text
    .split("\n")
    .findIndex((row) => row.trim() && !valid.test(row.trim()));
  if (line >= 0) throw Error(`${line + 1}행의 형식이 잘못되었습니다.`);
}

function describe(error: unknown) {
  return error instanceof Error
    ? error.message.slice(0, 180)
    : "내용을 확인하세요.";
}
export async function diagnostic(format: string | null, text: string) {
  try {
    switch (format) {
      case "json":
        JSON.parse(text);
        break;
      case "yaml": {
        const { parseAllDocuments } = await import("yaml");
        const error = parseAllDocuments(text).flatMap((doc) => doc.errors)[0];
        if (error) throw error;
        break;
      }
      case "toml":
        (await import("smol-toml")).parse(text);
        break;
      case "ini":
      case "env":
        checkAssignments(text, format === "ini");
        break;
      case "xml": {
        const doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.querySelector("parsererror"))
          throw Error("XML 태그와 속성을 확인하세요.");
        break;
      }
    }
    return "";
  } catch (error) {
    return "문법 오류 · " + describe(error);
  }
}
