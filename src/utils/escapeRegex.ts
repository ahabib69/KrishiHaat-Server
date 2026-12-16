// Makes user input safe to use inside a MongoDB $regex.
// Without this, a search like "a+(b" would be read as a regular expression instead of plain text.
const escapeRegex = (text: string) => {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

export default escapeRegex;
