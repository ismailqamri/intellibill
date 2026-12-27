type ProductIdentity = {
  name: string;
  hsnCode?: string;
  sku?: string;
  barcode?: string;
};

export function productNameKey(value: string) {
  return value.normalize("NFKC").toLowerCase()
    .replace(/[.,](?=\s|$)/gu, " ").replace(/\s+/gu, " ").trim();
}

export function matchPurchaseProducts<T extends ProductIdentity>(products: T[], query: string) {
  const key = productNameKey(query);
  if (!key) return { exact: [], automatic: undefined, identifierMatches: [], suggestions: products.slice(0, 20) };

  const exact: T[] = [];
  const identifiers: T[] = [];
  const related: T[] = [];
  for (const product of products) {
    const name = productNameKey(product.name);
    if (name === key) exact.push(product);
    else if ([product.hsnCode, product.sku, product.barcode].some(value => value && productNameKey(value) === key)) {
      identifiers.push(product);
    } else if (key.split(" ").every(token => name.includes(token))) {
      related.push(product);
    }
  }

  const automatic = exact.length === 1 && identifiers.length === 0 ? exact[0] : undefined;
  return { exact, automatic, identifierMatches: identifiers, suggestions: [...exact, ...identifiers, ...related].slice(0, Math.max(20, exact.length)) };
}
