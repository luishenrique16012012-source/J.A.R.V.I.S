
const STORAGE_KEY = "jarvis-conversation-v1";
const MAX_MESSAGES = 30;

export function loadHistory() {
  try {
    const data = JSON.parse(
      localStorage.getItem(STORAGE_KEY) || "[]"
    );

    if (!Array.isArray(data)) return [];

    return data
      .filter(
        item =>
          item &&
          ["user", "assistant"].includes(item.role) &&
          typeof item.content === "string"
      )
      .slice(-MAX_MESSAGES);
  } catch {
    return [];
  }
}

export function saveHistory(history) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(history.slice(-MAX_MESSAGES))
    );
    return true;
  } catch {
    return false;
  }
}
