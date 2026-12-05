const KEY = "medilink-client-id";
let memory = null;

const randomId = () =>
  Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

export function getClientId() {
  try {
    let id = sessionStorage.getItem(KEY);
    if (!id) {
      id = randomId();
      sessionStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    if (!memory) memory = randomId();
    return memory;
  }
}