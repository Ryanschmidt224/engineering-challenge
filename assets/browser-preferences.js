// Browser settings are optional. Private browsing or a full disk can block
// storage even after a successful read. Keep in-memory UI state usable and
// tell the caller when it needs to show a retry for unsaved layout changes.
export function readPreference(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function savePreference(key, value) {
  try {
    const text = JSON.stringify(value);
    if (text === undefined) return false;
    localStorage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

export function clearPreference(key) {
  try {
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
