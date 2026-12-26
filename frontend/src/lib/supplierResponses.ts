export function parseSupplierList<T extends { _id: string; name: string }>(body: unknown): T[] {
  if (!body || typeof body !== "object" || !("success" in body) || body.success !== true || !("suppliers" in body) || !Array.isArray(body.suppliers)) {
    throw new Error("Supplier data could not be loaded. Existing records are unchanged.");
  }
  if ("count" in body && body.count !== body.suppliers.length) {
    throw new Error("The supplier count does not match the response. Existing records are unchanged.");
  }
  if (body.suppliers.some(supplier => !supplier || typeof supplier._id !== "string" || typeof supplier.name !== "string")) {
    throw new Error("The supplier response is invalid. Existing records are unchanged.");
  }
  return body.suppliers as T[];
}
