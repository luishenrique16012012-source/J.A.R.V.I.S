const STORAGE_KEY = "jarvis-memories-v1";
const MAX_ITEMS = 50;
const MAX_LENGTH = 300;

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function clean(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function isSensitive(value) {
  return /\b(senha|password|passcode|token|api key|chave de api|numero do cartao|cvv|codigo de seguranca)\b/i.test(normalize(value));
}

export function loadMemories() {
  try {
    const data = JSON.parse(
      localStorage.getItem(STORAGE_KEY) || "[]"
    );

    if (!Array.isArray(data)) return [];

    return data
      .filter(item => typeof item === "string")
      .map(clean)
      .filter(item => item.length > 0)
      .slice(-MAX_ITEMS);
  } catch {
    return [];
  }
}

function saveMemories(items) {
  try {
    const unique = [];

    for (const item of items) {
      if (!unique.some(saved => normalize(saved) === normalize(item))) {
        unique.push(item);
      }
    }

    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(unique.slice(-MAX_ITEMS))
    );

    return true;
  } catch {
    return false;
  }
}

export function getMemoryContext() {
  const memories = loadMemories();

  if (memories.length === 0) return "";

  return "Informacoes que o usuario pediu para lembrar:\n" +
    memories.map((item, i) => `${i + 1}. ${item}`).join("\n");
}

export function processMemoryCommand(input) {
  const original = clean(input);
  const text = normalize(original);
  let memories = loadMemories();

  const remember = original.match(
    /^(?:jarvis[, ]*)?(?:lembre(?:-se)?|lembra|guarde|memorize)(?:\s+que|\s+de)?\s+(.+)$/i
  );

  if (remember) {
    const item = clean(remember[1]).replace(/[.!?]+$/, "");

    if (!item) {
      return "Qual informacao devo guardar?";
    }

    if (item.length > MAX_LENGTH) {
      return `A informacao deve ter no maximo ${MAX_LENGTH} caracteres.`;
    }

    if (isSensitive(item)) {
      return "Por seguranca, nao armazeno senhas, tokens ou dados financeiros.";
    }

    if (memories.some(m => normalize(m) === normalize(item))) {
      return "Essa informacao ja esta na minha memoria.";
    }

    memories.push(item);

    if (!saveMemories(memories)) {
      return "Nao consegui salvar a informacao neste navegador.";
    }

    return "Informacao armazenada na minha memoria.";
  }

  if (
    /\b(o que voce lembra|o que voce lembra de mim|o que voce sabe sobre mim|quais memorias|listar memorias|minhas memorias|mostre minhas memorias)\b/.test(text)
  ) {
    if (memories.length === 0) {
      return "Minha memoria ainda esta vazia.";
    }

    return "Aqui esta o que lembro:\n" +
      memories.map((item, i) => `${i + 1}. ${item}`).join("\n");
  }

  if (
    /^(?:jarvis[, ]*)?(?:apague|apagar|limpe|limpar)\s+(?:todas?\s+)?(?:as?\s+)?memorias$/.test(text)
  ) {
    return saveMemories([])
      ? "Todas as memorias foram apagadas."
      : "Nao consegui apagar as memorias.";
  }

  const forget = text.match(
    /^(?:jarvis[, ]*)?(?:esqueca|esquecer|apague da memoria|remova da memoria)\s+(.+)$/
  );

  if (forget) {
    const term = forget[1];

    const updated = memories.filter(
      item => !normalize(item).includes(term)
    );

    if (updated.length === memories.length) {
      return "Nao encontrei essa informacao na memoria.";
    }

    return saveMemories(updated)
      ? "Informacao removida da memoria."
      : "Nao consegui atualizar a memoria.";
  }

  return null;
}
