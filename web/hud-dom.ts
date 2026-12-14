/** Compare the displayed values, so remounts and external changes are handled too. */
export function setText(node: Node, text: string) {
  if (node.textContent !== text) node.textContent = text;
}

export function setAttribute(node: Element, name: string, value: string) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

export function setIfChanged<T, K extends keyof T>(
  target: T,
  key: K,
  value: T[K],
) {
  if (target[key] !== value) target[key] = value;
}
