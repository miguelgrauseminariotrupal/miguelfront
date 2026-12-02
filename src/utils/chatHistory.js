// Identificador corto de 5 letras derivado del id de la conversación (el backend usa el mismo cálculo).
export function codigoConversacion(id) {
  const hex = String(id).replace(/[^0-9a-f]/gi, "");
  let code = "";
  for (let i = 0; i < 5; i++) code += String.fromCharCode(97 + (parseInt(hex.slice(i * 2, i * 2 + 2) || "0", 16) % 26));
  return code;
}

export function saveChatMessages(chats, id, messages) {
  const index = chats.findIndex(chat => chat.id === id);
  if (index < 0) return chats;
  const chat = chats[index];
  if (chat.messages === messages || JSON.stringify(chat.messages) === JSON.stringify(messages)) return chats;
  const first = messages.find(message => message.role === "user");
  const text = first?.parts.filter(part => part.type === "text").map(part => part.text).join("").slice(0, 80);
  const title = text ? `[${codigoConversacion(id)}] - ${text}` : "";
  const next = [...chats];
  next[index] = { ...chat, messages, title: title || chat.title };
  return next;
}
